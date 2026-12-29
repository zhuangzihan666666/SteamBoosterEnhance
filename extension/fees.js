const MarketFees=(()=>{
  // 只保留计费参数，不存储钱包余额。Steam 的价格和货币步长都以百分之一货币单位表示。
  function wallet(w) {
    if(!w) return null
    const currency=Number(w.wallet_currency)
    const minimum=Number(w.wallet_market_minimum)
    const step=Number(w.wallet_currency_increment ?? 1)
    const steam=Number(w.wallet_fee_percent ?? 0.05)
    const publisher=Number(w.wallet_publisher_fee_percent_default ?? 0.10)
    if(![currency,minimum,step].every(n=>Number.isSafeInteger(n) && n>0) ||
       ![steam,publisher].every(n=>n>=0 && n<1)) return null
    return {currency,minimum,step,steam,publisher}
  }

  function fromInventory(html) {
    const json=html.match(/\bg_rgWalletInfo\s*=\s*(\{[^;]*?\})\s*;/)?.[1]
    return json ? wallet(JSON.parse(json)) : null
  }

  function policy(config,currency) {
    if(config) return config.currency===currency ? config : null
    // 未提供钱包参数时仅对已知币种做明确标注的估算，其他币种不猜测最低手续费。
    const minimum=({1:1,23:7})[currency]
    return minimum ? {currency,minimum,step:1,steam:0.05,publisher:0.10,estimate:true} : null
  }

  // 对照 Steam economy_common.js 的正向计价。两笔费用分别向下取整，
  // 各自应用最低收费和货币步长，不能把三张卡的求购价先相加再扣费。
  function gross(net,rules) {
    const {minimum,step,steam,publisher}=rules
    const fee=rate=>{
      if(!rate) return 0
      const raw=Math.floor(net*rate)
      return raw<=minimum ? minimum : Math.max(step,Math.round(raw/step)*step)
    }
    return net+fee(steam)+fee(publisher)
  }

  function received(bid,rules) {
    if(!rules || !Number.isSafeInteger(bid) || bid<gross(rules.minimum,rules)) return null
    // 求不超过买单总价的最大可成交实收。遇到手续费跳档时，不向上多算一分。
    let best=rules.minimum
    let lo=Math.ceil(best/rules.step), hi=Math.floor(bid/rules.step)
    while(lo<=hi) {
      const mid=Math.floor((lo+hi)/2)
      const net=mid*rules.step
      if(gross(net,rules)<=bid) {best=net;lo=mid+1}
      else hi=mid-1
    }
    return best
  }

  function evaluate(groups,gems,sack,config,getOrder) {
    const result={}
    if(groups.pack.length!==1) return result
    const pack=groups.pack[0]
    const book=getOrder(pack.hash)
    if(!book) return {next:pack.hash}
    if(book.delisted) return result
    const rules=policy(config,book.currency)
    if(!rules) return {unknown:true}
    result.currency=book.currency
    result.estimate=rules.estimate
    const net=received(book.bid,rules)
    // 宝石成本不提前舍入。买入补充包及宝石时使用含费卖价，不再扣一次手续费。
    if(net && sack?.ask && sack.currency===book.currency && net*1000>gems*sack.ask) {
      // 先用整数相减，再换回分。按未舍入利润排序，避免接近一分钱的价差被抹平。
      result.craft={bid:book.bid,net,cost:gems*sack.ask/1000,profit:(net*1000-gems*sack.ask)/1000}
    }
    const cards=groups.normal
    if(!book.ask || cards.length!==Math.round(6000/gems) ||
        new Set(cards.map(c=>c.hash)).size!==cards.length) return result
    let lowest=Infinity
    // 先验证已缓存的买单。任意一种普通卡不足以覆盖三分之一包价，即可停止补查。
    // 仅在完整套卡都有同币种买单时才标记，闪亮卡不参与。
    for(const card of cards) {
      const order=getOrder(card.hash)
      if(!order) {
        if(!result.next || card.ask<result.nextAsk) {
          result.next=card.hash
          result.nextAsk=card.ask
        }
        continue
      }
      const proceeds=received(order.bid,rules)
      if(order.currency!==book.currency || !proceeds || proceeds*3<=book.ask) {
        delete result.next
        return result
      }
      lowest=Math.min(lowest,order.bid)
    }
    if(!result.next) {
      const cardNet=received(lowest,rules)
      result.open={ask:book.ask,bid:lowest,net:cardNet,profit:cardNet*3-book.ask}
    }
    return result
  }
  return {wallet,fromInventory,policy,gross,received,evaluate}
})()
if(typeof module!=="undefined") module.exports=MarketFees
