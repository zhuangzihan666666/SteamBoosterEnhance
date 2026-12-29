// ==UserScript==
// @name          Steam补充包增强版
// @namespace     https://github.com/zhuangzihan666666/SteamBoosterEnhance
// @version       1.6.1
// @description   在 Steam 补充包制作器中比较卡牌、背景和补充包行情，管理收藏夹和制作队列，确认后按顺序制作补充包。
// @homepageURL   https://github.com/zhuangzihan666666/SteamBoosterEnhance
// @supportURL    https://github.com/zhuangzihan666666/SteamBoosterEnhance/issues
// @updateURL     https://raw.githubusercontent.com/zhuangzihan666666/SteamBoosterEnhance/main/dist/SteamBoosterEnhance.user.js
// @downloadURL   https://raw.githubusercontent.com/zhuangzihan666666/SteamBoosterEnhance/main/dist/SteamBoosterEnhance.user.js
// @match         https://steamcommunity.com/tradingcards/boostercreator*
// @run-at        document-idle
// @noframes
// @grant         unsafeWindow
// @grant         GM_listValues
// @grant         GM_getValue
// @grant         GM_setValue
// @grant         GM_deleteValue
// @grant         GM_addValueChangeListener
// ==/UserScript==

// 由 npm run build:userscript 生成，请修改源文件后重新构建。
(() => {
"use strict"
if (document.getElementById("steam-card-pack-panel")) return
// 脚本版使用篡改猴独立存储，沿用扩展的账号、币种和行情键。不会读写 Steam 站点的 localStorage。
const userscriptStore = (() => {
  const sizes = new Map()
  const encoder = new TextEncoder()
  let bytes = 0
  // 写入时只统计当前条目，避免每更新一张卡就重新序列化整库。
  function measure(key,value) {
    bytes -= sizes.get(key) || 0
    if(value===undefined) return sizes.delete(key)
    const size=encoder.encode(key+JSON.stringify(value)).length
    sizes.set(key,size)
    bytes+=size
  }
  return {
    // 这里是脚本主动清理旧行情的预算，实际存储上限由脚本管理器决定。
    QUOTA_BYTES:10*1024*1024,
    getBytesInUse:()=>bytes,
    get() {
      const data=Object.create(null)
      sizes.clear()
      bytes=0
      for(const key of GM_listValues()) {
        if(!key.startsWith("prices1:") && !key.startsWith("prefs1:")) continue
        data[key]=GM_getValue(key)
        measure(key,data[key])
      }
      return data
    },
    set(items) {
      for(const [key,value] of Object.entries(items)) {
        GM_setValue(key,value)
        measure(key,value)
      }
    },
    remove(keys) {
      for(const key of keys) {
        GM_deleteValue(key)
        measure(key,undefined)
      }
    },
    watch(key,listener) {
      GM_addValueChangeListener(key,(_,oldValue,value,remote)=>{
        if (!remote) return
        measure(key,value)
        listener(value)
      })
    }
  }
})()
;
;(window => {
// extension/steam.js
// 只有页面环境能访问 Steam 原生制作器。会话凭据和制作请求始终留在 Steam 页面。
(() => {
  if (document.getElementById("steam-card-pack-panel")) return
  const accountId = () => window.g_steamID || window.g_AccountID
  // 原生页面有时比制作回执更新得晚。只在当前页面内保留已确认的结果，按账号隔离。
  const created = new Map()
  let receipt = null
  function gemAmounts(page) {
    const balance = Number(page.sm_flUserGooAmount)
    if (receipt && receipt.account===String(accountId()) && receipt.before===balance) return receipt.amounts
    receipt = null
    return {
      balance, tradable: Number(page.sm_flUserTradableGooAmount),
      untradable: Number(page.sm_flUserUntradableGooAmount)
    }
  }

  // 只读核对同一账号的制作器初始数据，不执行返回的页面脚本，也不按本地时间推算冷却。
  async function lookupCooldown(snapshot) {
    const response=await fetch(location.pathname+location.search,{cache:"no-store",signal:AbortSignal.timeout(10000)})
    if (!response.ok) return
    const html=await response.text()
    const user=html.match(/\bg_steamID\s*=\s*["']?(\d+)/)?.[1] || html.match(/\bg_AccountID\s*=\s*["']?(\d+)/)?.[1]
    if (user!==snapshot.account || String(accountId())!==user) return
    const init=html.match(/CBoosterCreatorPage\.Init\s*\(\s*(\[[\s\S]*?\])\s*,\s*((?:parseFloat\s*\([^)]+\)\s*,?\s*){1,3})/)
    if (!init) return
    const game=JSON.parse(init[1]).find(g=>String(g.appid)===snapshot.id)
    if (!game?.unavailable) return
    const amounts=Array.from(init[2].matchAll(/parseFloat\s*\(\s*["']?(\d+)/g),m=>Number(m[1]))
    return {next:game.available_at_time || "", goo_amount:amounts[0],
      tradable_goo_amount:amounts[1], untradable_goo_amount:amounts[2]}
  }

  document.addEventListener("scp:read", () => {
    const page = window.CBoosterCreatorPage
    const select = document.querySelector("#booster_game_selector")
    const account = accountId()
    if (!page?.sm_rgBoosterData || !select || !account) return
    const games = []
    for (const option of select.options) {
      const game = page.sm_rgBoosterData[option.value]
      if (!game) continue
      const key = account+":"+game.appid
      games.push({
        id: String(game.appid), name: game.name, series: game.series, gems: Number(game.price),
        cooldown: Boolean(game.unavailable) || created.has(key), next: game.available_at_time || created.get(key) || ""
      })
    }
    const w=window.g_rgWalletInfo
    document.dispatchEvent(new CustomEvent("scp:data", {detail: JSON.stringify({
      account: String(account), games, ...gemAmounts(page),
      currency:w?.wallet_currency || "",
      // 只同步计算手续费所需的字段。
      fees:w && {
        wallet_currency:w.wallet_currency, wallet_market_minimum:w.wallet_market_minimum,
        wallet_currency_increment:w.wallet_currency_increment, wallet_fee_percent:w.wallet_fee_percent,
        wallet_publisher_fee_percent_default:w.wallet_publisher_fee_percent_default
      }
    })}))
  })

  let running=false
  // 仅执行用户在同一个确认框内看到的有序清单。外部事件只能绑定按钮或停止，不能发起制作。
  document.addEventListener("scp:prepareQueue",event=>{
    const button=event.composedPath()[0]
    const host=document.getElementById("steam-card-pack-panel")
    if (!(button instanceof HTMLButtonElement) || button!==host?.shadowRoot?.getElementById("confirmQueue")) return
    const plan=JSON.parse(event.detail)
    const report=(state,id)=>button.dispatchEvent(new CustomEvent("scp:queueState",{detail:JSON.stringify({state,id})}))
    let stopped=false
    button.addEventListener("scp:stopQueue",()=>{stopped=true})
    button.addEventListener("click",async click=>{
      if(!click.isTrusted || button.disabled || running || !button.closest("dialog[open]")) return
      button.disabled=true
      const page=window.CBoosterCreatorPage
      if(typeof page?.ExecuteCreateBooster!=="function") return report("unsupported")
      const {items,account,restricted}=plan
      if(!items.length || new Set(items.map(g=>g.id)).size!==items.length) return report("changed")
      let expected=plan.balance
      running=true
      try {
        for(const item of items) {
          if(stopped || !host.isConnected) return report("stopped")
          const game=page.sm_rgBoosterData[item.id]
          const {balance,tradable,untradable}=gemAmounts(page)
          // 每包重新核对账号、价格、余额和宝石类型，不根据预计余额继续花费。
          if(page!==window.CBoosterCreatorPage || String(accountId())!==account ||
             !game || String(game.appid)!==item.id || game.name!==item.name || game.series!==item.series ||
             !Number.isSafeInteger(item.gems) || item.gems<=0 || Number(game.price)!==item.gems ||
             game.unavailable || created.has(account+":"+item.id) || balance!==expected ||
             !Number.isSafeInteger(tradable) || !Number.isSafeInteger(untradable) ||
             // 纯可交易余额有时只更新总数。混合余额则必须等两类数量都与总数相符。
             tradable<0 || untradable<0 || (untradable>0 && tradable+untradable!==balance) ||
             balance<item.gems || (!restricted && tradable<item.gems)) return report("changed",item.id)
          const preference=untradable>0 ? (restricted ? 3 : 1) : 2
          report("pending",item.id)
          const state=await new Promise(resolve=>{
            let settled=false
            submit(page,game,{...item,account},preference,s=>{
              // 迟到的补查结果只更新余额与冷却，绝不重启已经停止的队列。
              if(s==="updated" || (settled && s==="created")) report("updated",item.id)
              else if(s!=="pending") {settled=true;resolve(s)}
            },true)
          })
          if(state!=="created") return report(state,item.id)
          expected-=item.gems
          report("created",item.id)
          if(item!==items.at(-1) && !stopped) await new Promise(resolve=>setTimeout(resolve,600))
        }
        report("done")
      } catch {report("unknown")}
      finally {running=false}
    })
    report("bound")
  })

  // 跨环境事件仅用于绑定确认按钮，不能凭事件直接扣宝石。只接受当前弹窗内的真实点击。
  document.addEventListener("scp:prepare", event => {
    const button = event.composedPath()[0]
    if (!(button instanceof HTMLButtonElement) || button.id !== "confirmCraft") return
    const snapshot = JSON.parse(event.detail)
    const report = state => button.dispatchEvent(new CustomEvent("scp:craftState", {detail:state}))
    button.addEventListener("click", click => {
      const dialog = button.closest("dialog[open]")
      if (!click.isTrusted || !dialog || button.disabled || running) return
      button.disabled = true
      const page = window.CBoosterCreatorPage
      const game = page?.sm_rgBoosterData?.[snapshot.id]
      const key = snapshot.account+":"+snapshot.id
      if (!game || typeof page.ExecuteCreateBooster !== "function") return report("unsupported")
      // 确认期间可能已在原生页面制作过。核对弹窗展示的账号、游戏、价格和各类余额。
      const {balance, tradable, untradable} = gemAmounts(page)
      if (String(accountId()) !== snapshot.account || String(game.appid) !== snapshot.id ||
          game.name !== snapshot.name || game.series !== snapshot.series ||
          Number(game.price) !== snapshot.gems || game.unavailable || created.has(key) ||
          balance !== snapshot.balance || balance < snapshot.gems ||
          tradable !== snapshot.tradable || untradable !== snapshot.untradable) return report("changed")

      // Steam 默认值 2。存在受限宝石时，1 仅使用可交易宝石，3 优先使用不可交易宝石。
      const preference = untradable > 0
        ? Number(dialog.querySelector('input[name="gems"]:checked')?.value) : 2
      if (untradable > 0 && preference !== 3 && !(preference === 1 && tradable >= snapshot.gems)) {
        return report("changed")
      }

      submit(page,game,snapshot,preference,report,false)
    })
    report("bound")
  })

  // 单包和队列复用同一条 Steam 原生制作路径。每次调用只监听当前 AppID 的结果。
  function submit(page,game,snapshot,preference,report,batch) {
    const key=snapshot.account+":"+snapshot.id
    const {untradable}=gemAmounts(page)
    // 队列用行内进度代替连续弹出的拆包窗口，其他游戏的弹窗仍交给 Steam。
    const original=page.ShowBoosterCreatedDialog
    function showResult(result) {
      if(String(result?.appid)!==snapshot.id) return original.apply(this,arguments)
    }
    const events = window.$J?.(document)
    const onCooldown = () => window.CBoosterCreatorPage?.sm_rgBoosterData?.[snapshot.id]?.unavailable
    // 部分页面只更新游戏对象，既不修改下拉项，也不派发全局 AJAX 事件。
    const poll = setInterval(()=>{ if (onCooldown()) finish("created") }, 250)
    const timer = setTimeout(()=>finish("unknown"), 30000)
    // 优先用回执立即更新。若页面无回调，或回执缺少下次时间，最多额外读取一次制作器。
    let checked=false, failed=false
    const fallback = setTimeout(verify, 2500)
    async function verify() {
      if (checked) return
      checked=true
      try {
        const result=await lookupCooldown(snapshot)
        if (!result || failed) return
        if (!created.has(key)) return finish("created",result)
        if (result.next) {
          created.set(key,result.next)
          report("updated")
        }
      } catch { /* 补查失败不撤销已确认的冷却，也不重发制作请求。 */ }
    }
    function finish(state, data) {
      if(page.ShowBoosterCreatedDialog===showResult) page.ShowBoosterCreatedDialog=original
      clearTimeout(timer)
      clearTimeout(fallback)
      clearInterval(poll)
      events?.off("ajaxComplete", complete)
      if (String(accountId())!==snapshot.account) return report("unknown")
      if (state==="created" || onCooldown()) {
        created.set(key,game.available_at_time || data?.next || "")
        // 回执未提供宝石分类时不能猜测受限余额。无受限宝石时，剩余宝石均可交易。
        const total = Number(data?.goo_amount)
        if (data?.goo_amount!=null && Number.isFinite(total) && total>=0 && total!==Number(page.sm_flUserGooAmount)) {
          receipt = {account:snapshot.account, before:Number(page.sm_flUserGooAmount), amounts:{
            balance:total, tradable:untradable ? Number(data.tradable_goo_amount) : total,
            untradable:untradable ? Number(data.untradable_goo_amount) : 0
          }}
        }
        report("created")
        if (!batch && !created.get(key)) verify()
        return
      }
      failed=state==="failed"
      report(state)
      if (!failed) verify()
    }
    function complete(_, xhr, settings) {
      const url = new URL(settings.url, location.href)
      if (url.origin!==location.origin || !/^\/tradingcards\/ajaxcreatebooster\/?$/.test(url.pathname) ||
          new URLSearchParams(settings.data).get("appid") !== snapshot.id) return
      let data = xhr.responseJSON
      if (!data && xhr.responseText) {
        try { data=JSON.parse(xhr.responseText) } catch { /* 非 JSON 响应不能据此判定成功。 */ }
      }
      // HTTP 200 本身不能证明制作成功，还要核对 Steam 返回的业务结果与卡包归属。
      const id = data?.purchase_result?.appid
      if (id!=null && String(id)!==snapshot.id) return
      const success = data?.success===true || Number(data?.success)===1
      if (xhr.status>=200 && xhr.status<300 && (success || (data?.success==null && id!=null))) {
        return finish("created", data)
      }
      // 连接中断或异常响应时，服务端可能已扣除宝石，不能直接恢复按钮让用户重试。
      if (xhr.status>=400 && xhr.status<500 || data?.success!=null && !success) finish("failed")
      else if (!xhr.status || xhr.status>=500) finish("unknown")
    }
    events?.on("ajaxComplete", complete)
    report("pending")
    try {
      if(batch && typeof original==="function") page.ShowBoosterCreatedDialog=showResult
      page.ExecuteCreateBooster(game, preference)
    } catch {
      finish("unknown")
    }
  }
})()
;
})(unsafeWindow);
// extension/market.js
const Market = (() => {
  const units = " USD GBP EUR CHF RUB PLN BRL JPY NOK IDR MYR PHP SGD THB VND KRW TRY UAH MXN CAD AUD NZD CNY INR CLP PEN COP ZAR HKD TWD SAR AED SEK ARS ILS BYN KZT KWD QAR CRC UYU BGN HRK CZK DKK HUF RON".split(" ")
  const listing = hash => "/market/listings/753/" + encodeURIComponent(hash) + "?appid=753&l=english"
  // 默认只返回 30 项，套卡较多的游戏会被截断，尽量在一次请求中取齐四类。
  function search(id, kind) {
    const q = new URLSearchParams({appid:753, count:100, l:"english", "category_Game[]":"app_" + id})
    for (const n of kind === "pack" ? [5] : kind === "background" ? [3] : kind ? [2] : [2,3,5]) q.append("category_item_class[]", "item_class_" + n)
    if (kind === "normal" || kind === "foil") q.set("category_cardborder[]", "cardborder_" + Number(kind === "foil"))
    return "/market/search?" + q
  }

  // Steam 将查询缓存作为 JSON 字符串嵌入 HTML，只截取目标查询的数据，避免执行网页脚本或解析数 MB 的游戏筛选列表。
  function payload(html, key) {
    const marker = '{\\"state\\":{\\"data\\":'
    const end = html.indexOf('\\"queryKey\\":[\\"' + key)
    const start = html.lastIndexOf(marker, end)
    const stop = html.lastIndexOf(',\\"dataUpdateCount\\"', end)
    if (end < 0 || start < 0 || stop <= start) {
      if (/too many requests|too many searches|exceeded the rate limit/i.test(notices(html))) {
        throw Object.assign(Error("Steam 限流"),{rateLimited:true})
      }
      throw Error("市场页面未包含有效行情")
    }
    return JSON.parse(JSON.parse('"' + html.slice(start + marker.length, stop) + '"'))
  }

  // 仅匹配页面正文，避免把脚本内未使用的翻译文案当成下架通知。
  function notices(html) {
    return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ")
      .replace(/<[^>]*>|&nbsp;|\s+/gi," ").replace(/\s+/g," ")
  }
  function order(html) {
    if (/此物品再也无法在社区市场上购买或出售|this item can no longer be (?:bought|purchased) or sold on the (?:steam )?community market/i.test(notices(html))) {
      return {delisted:true}
    }
    const data = payload(html, 'market\\",\\"orderbook')
    if (!data?.eCurrency) throw Error("订单数据不完整")
    return {currency:data.eCurrency, ask:Number(data.amtMinSellOrder) || null,
      bid:Number(data.amtMaxBuyOrder) || null, count:Number(data.cSellOrders || 0)}
  }

  // 搜索结果是本地化价格文本，订单簿以百分之一货币单位计价。兼容逗号小数和无小数货币。
  function cents(label) {
    const n = String(label ?? "").replace(/[^\d.,]/g, "")
    const fraction = n.match(/[.,](\d{1,2})$/)
    const whole = (fraction ? n.slice(0, -fraction[0].length) : n).replace(/\D/g,"")
    return Number(whole) * 100 + Number(fraction?.[1].padEnd(2,"0") || 0) || null
  }

  function results(html, id, kind) {
    const groups = {normal:[], foil:[], pack:[], background:[]}
    // 单个类别为空不代表整款游戏下架，只有游戏级搜索为空时才归类。
    if (/No Listings Found/i.test(html) && /No Listings Found/i.test(notices(html))) return {groups, delisted:!kind, partial:false}
    const page = payload(html, "market_search")?.pages?.[0]
    if (page?.eResult !== 1 || !Array.isArray(page.results)) throw Error("市场搜索失败")
    if (!kind && page.total_count===0 && !page.results.length) return {groups, delisted:true, partial:false}
    if (!page.results.length && page.total_count!==0) throw Error("市场未返回物品明细")
    for (const r of page.results) {
      if (!r.strHash?.startsWith(id + "-") || !r.eCurrency) throw Error("市场游戏或币种异常")
      const asset = r.asset_description
      const type = asset?.type || ""
      const group = kind || (/Profile Background$/i.test(type) ? "background"
        : /Booster Pack$/i.test(type) || / Booster Pack$/i.test(r.strHash) ? "pack"
        : /Foil Trading Card$/i.test(type) || /\(Foil( Trading Card)?\)$/i.test(r.strHash) ? "foil" : "normal")
      groups[group].push({name:asset?.name || r.strHash, hash:r.strHash, count:Number(r.cSellOrders || 0),
        currency:r.eCurrency, ask:r.cSellOrders ? cents(r.strMinSellSubtotal) : null})
    }
    return {groups, partial:page.total_count > page.results.length}
  }

  function mean(rows, expected) {
    // 无在售或缺卡时不按剩余样本估算整套均价。每款游戏整套卡牌对应约 6000 宝石。
    if (!rows?.length || rows.length !== expected || rows.some(r => !r.ask || r.currency !== rows[0].currency)) return null
    return {ask:rows.reduce((sum,r) => sum + r.ask, 0) / rows.length, currency:rows[0].currency}
  }
  const cost = (gems, sack) => sack?.ask ? {ask:gems * sack.ask / 1000, currency:sack.currency} : null
  function format(value) {
    if (!value?.ask) return "—"
    const code = units[value.currency]
    const n = value.ask / 100
    return code ? n.toLocaleString("zh-CN",{style:"currency",currency:code,
      currencyDisplay:code==="CNY"?"symbol":"code", minimumFractionDigits:2, maximumFractionDigits:2})
      : n.toFixed(2) + " (#" + value.currency + ")"
  }
  return {search, listing, order, results, mean, cost, format, cents}
})()
;
// extension/fees.js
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
;
// extension/pool.js
// 同一制作器页中的全库、宝石、分类补查和明细查询共享同一个并发上限。
class MarketPool {
  constructor(onChange, send=fetch) {
    this.onChange=onChange
    this.send=(...args)=>send(...args)
    this.limit=4
    this.running=0
    this.until=0
    this.nextStart=0
    this.successes=0
    this.penalty=0
    this.misses=0
    this.queue=[]
  }

  request(url,active,decode=text=>text) {
    return new Promise((resolve,reject)=>{
      this.queue.push({url,active,decode,resolve,reject})
      this.pump()
    })
  }

  pump() {
    clearTimeout(this.timer)
    const now=Date.now()
    if(this.until>now) {
      // 同批尚未发出的任务退回上层。冷却结束后按最新可见页重排。
      for(const job of this.queue.splice(0)) job.reject(Error("市场请求暂停中"))
      this.timer=setTimeout(()=>this.pump(),Math.min(this.until-now,2147483647))
      return
    }
    if(this.until) {
      this.until=0
      this.onChange(true)
    }
    while(this.queue.length && this.running<this.limit) {
      if(this.nextStart>now) {
        this.timer=setTimeout(()=>this.pump(),this.nextStart-now)
        return
      }
      const job=this.queue.shift()
      if(!job.active()) {job.reject(Error("已取消"));continue}
      this.running++
      // 并发数只约束在途请求。额外错开发送时间，避免快速响应时瞬间产生大量请求。
      this.nextStart=now+[0,2100,850,400,200][this.limit]
      this.execute(job.url,job.decode).then(job.resolve,e=>{
        this.successes=0
        if(e.rateLimited) this.throttle(null)
        // HTTP 200 也可能只返回错误页。连续失败先降速、短暂停顿，再继续未完成任务。
        if(!this.until && ++this.misses>=3) {
          this.misses=0
          this.limit=Math.max(1,Math.floor(this.limit/2))
          this.nextStart=Math.max(this.nextStart,Date.now()+10000)
          this.onChange(false)
        }
        job.reject(e)
      }).finally(()=>{
        this.running--
        this.pump()
      })
    }
  }

  throttle(retryAfter) {
    const now=Date.now()
    // 一批并发请求可能同时收到限流，只减半一次，并取最长的服务端等待时间。
    if(!this.until) {
      this.limit=Math.max(1,Math.floor(this.limit/2))
      this.misses=0
      this.penalty=Math.min(5,this.penalty+1)
      this.successes=0
    }
    const requested=/^\d+$/.test(retryAfter) ? Number(retryAfter)*1000 : Date.parse(retryAfter)-now
    const delay=Math.max(60000*2**(this.penalty-1),Number.isFinite(requested)?requested:0)
    this.until=Math.max(this.until,now+delay)
    this.onChange(false)
  }

  async execute(url,decode) {
    const response=await this.send(url,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(20000)})
    if(response.status===429 || response.status===403) {
      this.throttle(response.headers.get("Retry-After"))
      throw Error("Steam 限流")
    }
    if(!response.ok) throw Error("市场请求失败 HTTP "+response.status)
    // 仅把能解析出对应业务数据的响应计入成功次数。
    const value=decode(await response.text())
    this.misses=0
    // 恢复阶段连续成功后逐级加一，避免冷却结束立即再次满速。
    if(!this.until && ++this.successes>=12) {
      this.successes=0
      this.limit=Math.min(4,this.limit+1)
      this.penalty=Math.max(0,this.penalty-1)
      this.onChange(false)
    }
    return value
  }
}
;
// extension/styles.js
// 样式仅写入面板的 Shadow DOM，避免修改 Steam 原有的表格和控件。
const panelStyles = `
:host {
  all:initial;
  display:block;
  clear:both;
  container-type:inline-size;
  width:calc(100% - 32px);
  max-width:1340px;
  margin:30px auto 55px;
  color-scheme:light dark;
  --canvas:#f2f2f7;
  --surface:#fff;
  --text:#1c1c1e;
  --secondary:#60616a;
  --line:#3c3c431f;
  --fill:#7676801a;
  --hover:#76768026;
  --selected:#fff;
  --accent:#0064d7;
  --tint:#007aff16;
  --primary:#006de6;
  --green:#087a42;
  --purple:#7840be;
  --orange:#a95400;
  --red:#c02a25;
  --shadow:0 1px 3px #0000000a,0 0 0 1px #00000008;
  --glass:#ffffffb8;
  --gutter:24px;
}
@media (prefers-color-scheme:dark) {
  :host {
    --canvas:#1c1c1e;
    --surface:#29292c;
    --text:#f5f5f7;
    --secondary:#b4b4be;
    --line:#e5e5ef21;
    --fill:#aaaab31f;
    --hover:#aaaab331;
    --selected:#535358;
    --accent:#64b0ff;
    --tint:#0a84ff30;
    --green:#55dc8c;
    --purple:#ca9aff;
    --orange:#ffb34a;
    --red:#ff8079;
    --shadow:0 1px 3px #0002,0 0 0 1px #ffffff0d;
    --glass:#434348b8;
  }
}
*,*::before,*::after { box-sizing:border-box }
[hidden] { display:none!important }
#main,dialog {
  font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
  font-variant-numeric:tabular-nums;
  text-align:left;
  color:var(--text);
  background:var(--canvas);
  border:1px solid #ffffff26;
  border-radius:26px;
  box-shadow:0 16px 48px #0002;
  padding:var(--gutter);
}
svg { width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle;flex:none }
button,input,select {
  font:inherit;
  color:inherit;
  background:var(--fill);
  border:0;
  border-radius:22px;
  min-height:36px;
  padding:6px 14px;
  min-width:0;
}
button,select,label,input[type=checkbox] { cursor:pointer }
button {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:6px;
  white-space:nowrap;
  font-weight:500;
}
button:disabled { opacity:.4;cursor:default }
:focus-visible { outline:3px solid var(--accent);outline-offset:2px }
button.primary { background:var(--primary);color:white;font-weight:600;padding-inline:17px }
a { color:var(--accent);text-decoration:none }
a:hover { text-decoration:underline;text-underline-offset:3px }
header,.metrics,.metrics>span,.tools,nav,.group,label,.profit-tools,.caption,footer,.line,#fee-note {
  display:flex;
  align-items:center;
  gap:10px;
}
header,.tools,.metrics,.profit-tools,footer,.line,#fee-note { flex-wrap:wrap }
.right,.search { margin-left:auto }
header { gap:14px }
.app-icon {
  display:grid;
  place-items:center;
  width:54px;
  height:54px;
  color:white;
  border-radius:14px;
  background:linear-gradient(155deg,#5ccaff,#007aff 60%,#0053d9);
  box-shadow:inset 0 1px 2px #ffffff9c,0 3px 8px #007aff30;
}
.app-icon svg { width:34px;height:34px;stroke-width:1.55 }
h2 { margin:0;font-size:26px;line-height:1.25;letter-spacing:-.5px;font-weight:700 }
.metrics { color:var(--secondary);font-size:13px;gap:4px 12px;margin-top:4px }
.metrics>span { gap:5px;font-weight:600;color:var(--accent) }
.metrics svg { width:16px;height:16px }
#sack { color:inherit;border-left:1px solid var(--line);padding-left:12px }
#sack::after { content:" ↗" }
.search,.pick { display:inline-flex;position:relative;align-items:center }
.search svg,.pick>svg { position:absolute;z-index:1;pointer-events:none;left:12px;color:var(--secondary) }
.pick>svg:last-child { left:auto;right:11px;width:14px }
#query { padding-left:36px;width:100% }
.search { width:clamp(220px,23cqi,310px) }
#query,#refresh { min-height:40px }
input::placeholder { color:var(--secondary);opacity:1 }
select { appearance:none;padding-right:32px;max-width:175px;text-overflow:ellipsis }
#folders { padding-left:36px }
#folders:has(option:checked:not([value=""])) { background:var(--tint);color:var(--accent) }
option { background:var(--surface);color:var(--text) }

/* 让浏览器负责弹层定位、键盘导航和点击外部收起。旧版浏览器继续使用系统菜单。 */
@supports (appearance:base-select) {
  .pick select,.pick select::picker(select) { appearance:base-select }
  .pick select { align-items:center;white-space:nowrap;overflow:hidden }
  .pick select::picker-icon { display:none }
  #folders { width:140px }
  #sortField { width:124px }
  .pick:has(select:open)>svg,.pick:has(#folders option:checked:not([value=""]))>svg { color:var(--accent) }
  .pick select:open+svg { transform:rotate(180deg) }
  .pick select:open { box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 50%,transparent) }
  .pick select::picker(select) {
    width:min(222px,calc(100vw - 24px));
    max-height:min(360px,50dvh);
    margin-block:7px;
    padding:6px;
    border:1px solid var(--line);
    border-radius:17px;
    background:var(--surface);
    color:var(--text);
    box-shadow:0 12px 32px #0003,0 2px 6px #0001;
    font:inherit;
    overflow:auto;
    overscroll-behavior:contain;
    scrollbar-width:thin;
  }
  #sortField::picker(select) { width:min(176px,calc(100vw - 24px)) }
  .pick option {
    display:flex;align-items:center;gap:10px;
    min-height:38px;padding:8px 11px;border-radius:11px;
    background:transparent;color:var(--text);
    white-space:normal;overflow-wrap:anywhere;cursor:pointer;
  }
  .pick option svg { width:17px;height:17px;color:var(--secondary) }
  .pick option:hover { background:var(--hover) }
  .pick option:checked { background:var(--tint);color:var(--accent);font-weight:600 }
  .pick option:checked svg { color:inherit }
  .pick option:focus-visible { outline:2px solid var(--accent);outline-offset:-2px }
  .pick option::checkmark {
    content:"";order:1;margin-left:auto;flex:none;
    width:7px;height:12px;border:solid currentColor;border-width:0 2px 2px 0;
    transform:translate(-3px,-1px) rotate(45deg);
  }
  /* 将预设入口与自建收藏夹分开，排序菜单则将利润放在一组。 */
  #folders option:nth-child(3),#sortField option[value="open"] { position:relative;margin-top:9px }
  #folders option:nth-child(3)::before,#sortField option[value="open"]::before {
    content:"";position:absolute;inset:-5px 10px auto;height:1px;background:var(--line)
  }
}

/* 分段选择和收藏控件使用轻薄材质，数据列表保持实色。 */
.tools { margin:22px 0 16px;gap:12px 18px }
nav { padding:3px;gap:2px;background:var(--fill);border-radius:24px }
nav button { background:transparent;min-height:32px;padding:4px 15px }
nav button.active { background:var(--selected);box-shadow:0 2px 5px #0002,0 0 0 1px #00000008 }
nav svg { width:16px;height:16px }
nav .active svg,nav .active b { color:var(--accent) }
@media (prefers-color-scheme:dark) {
  nav .active svg,nav .active b { color:inherit }
}
b { font-size:13px;font-weight:600 }
nav b { color:var(--secondary) }
.group { gap:8px }
#manage,#folders,.pages button { background:var(--glass);backdrop-filter:blur(16px) saturate(150%);box-shadow:var(--shadow) }
#manage,#back,#prev,#next,#sortDirection,.star,.hide,.enqueue,.queue-row button { width:36px;height:36px;padding:0;border-radius:50%;flex:none }
#manage,.pages button { color:var(--accent) }
input[type=checkbox] { margin:0;padding:0;min-height:0;width:20px;height:20px;flex:none;accent-color:var(--primary) }
#ready { appearance:none;width:44px;height:26px;padding:2px;background:#84848e73 }
#ready::after {
  content:"";
  display:block;
  width:22px;
  height:22px;
  background:white;
  border-radius:50%;
  box-shadow:0 1px 4px #0003;
}
#ready:checked { background:#30b859 }
#ready:checked::after { transform:translateX(18px) }
.list { border-radius:18px;background:var(--surface);box-shadow:var(--shadow) }
#main.in-queue > :is(.tools,.list,#fee-note),#main.in-queue :is(.search,#refresh) { display:none }
#queue,.enqueue.on,.queue-row.current { color:var(--accent);background:var(--tint) }
#queueCount { padding-inline:3px }
#queueStop,.queue-row .remove { color:var(--red) }
#queuePage { margin-top:20px }
#queueGemChoice,#queueStatus { margin-top:12px;color:var(--secondary);font-size:13px }
#queueRows { margin:14px 0 0;padding:0;list-style:none;overflow:hidden }
#queueRows>li { padding:14px 18px }
#queueRows>li+li { border-top:1px solid var(--line) }
.queue-row { display:grid;grid-template-columns:28px minmax(0,1fr) auto auto;gap:16px;align-items:center }
.queue-name,.queue-preview { overflow-wrap:anywhere }
.queue-row .group { gap:6px }
.queue-row .group button { background:transparent }
.queue-preview { max-height:35vh;overflow:auto;margin:14px 0;padding:8px 12px 8px 40px;background:var(--surface);border-radius:14px }
.queue-preview li { padding:5px 0 }
.profit-tools,footer { padding:14px 18px;font-size:13px }
.caption { gap:5px;color:var(--secondary);margin-right:4px }
.profit-tools button { min-height:32px;padding:4px 12px;background:var(--fill) }
.filters b { color:var(--secondary) }
.profit-tools button[aria-pressed=true] { background:var(--tint);color:var(--accent);box-shadow:inset 0 0 0 1px currentColor }
.filters [aria-pressed=true] b { color:inherit }
.sorts span:not(.caption) { font-size:16px;line-height:1 }
.sorts button { background:transparent }
.compact-sort { display:none }

.scroll { overflow:auto }
table { border-spacing:0;width:100%;white-space:nowrap }
td,th { text-align:right;padding:12px 8px;border-bottom:1px solid var(--line) }
th { background:var(--fill);color:var(--secondary);font-size:13px;font-weight:500;padding-block:4px }
td:first-child,th:first-child { text-align:left;padding-left:20px }
td:last-child,th:last-child { padding-right:20px }
td:first-child { white-space:normal;overflow-wrap:anywhere;min-width:180px;max-width:300px }
#grid :is(td,th):nth-child(n+9) { text-align:center;width:52px }
#grid th:first-child { width:28% }
th button,.price,.star,.hide,.enqueue { background:transparent;padding:4px;min-height:32px }
th button.active,.price { color:var(--accent) }
.game-link { color:inherit;font-size:15px;font-weight:600 }
.game-link:hover,#sack:hover { color:var(--accent) }
.exchange-link {
  display:inline-block;
  margin-left:8px;
  padding:1px 5px;
  vertical-align:middle;
  border-radius:5px;
  background:var(--fill);
  color:var(--secondary);
  font-size:11px;
  font-weight:600;
}
.price { min-width:58px;font-weight:600;justify-content:flex-end }
.price.unavailable { color:var(--secondary);font-weight:400 }
.star,.hide,.enqueue { color:var(--secondary) }
.star.on { color:#ffad00 }
.star.on svg { fill:currentColor }
.state { font-size:13px;font-weight:600 }
.state.warn::before { content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:currentColor;margin-right:6px;vertical-align:2px }
.make { min-height:32px;padding:4px 12px;font-weight:600;background:color-mix(in srgb,currentColor 11%,transparent) }
.state small { max-width:150px;white-space:normal;overflow-wrap:anywhere }
small,.muted,footer,#fee-note { color:var(--secondary);font-weight:400 }
small { display:block;font-size:12px;margin-top:3px }
.ok,.open-profit { color:var(--green) }
.warn { color:var(--orange) }
.craft-profit { color:var(--purple) }
/* AppID、时间、买单进度和利润共用一行。隔离内容宽度，避免加载时撑宽首列，导致游戏名反复换行。 */
.game-meta { container-type:inline-size;display:flex;align-items:center;gap:5px;white-space:nowrap;margin-top:3px;min-height:21px }
.game-meta small { margin:0 }
.game-meta>* { min-width:0;overflow:hidden;text-overflow:ellipsis }
.game-meta .checking { flex:none;color:var(--accent);cursor:help }
.game-meta span { flex:none;font-size:12px;font-weight:600;padding:1px 5px;border-radius:6px;cursor:help;background:color-mix(in srgb,currentColor 11%,transparent) }
.game-meta:has(span+span) span { max-width:calc(50% - 5px) }
@container (max-width:270px) {
  .game-meta span { font-size:11px;padding-inline:3px }
}
#rows td.empty { text-align:center;max-width:none;width:auto;padding:42px 16px }
footer { gap:12px }
footer button { color:var(--accent);min-height:32px }
.progress { max-width:430px;overflow-wrap:anywhere }
progress { display:block;appearance:none;width:100%;height:4px;margin-top:6px;border:none }
progress::-webkit-progress-bar { background:var(--fill);border-radius:4px }
progress::-webkit-progress-value { background:var(--accent);border-radius:4px }
#total { margin-right:8px }
#page { min-width:44px;text-align:center;color:var(--text) }
#fee-note { margin:16px 4px 0;font-size:12px;gap:4px 24px }

/* 浮窗在顶层显示，按视口宽度适配，不受制作器内容宽度限制。 */
#detail { padding:0;width:min(760px,94vw);max-width:none;max-height:90dvh;overflow:auto;box-shadow:0 24px 100px #0005 }
#detail::backdrop { background:#090d1859;backdrop-filter:blur(6px) }
#detail header { padding:20px 22px 0;flex-wrap:nowrap }
#title { font-size:20px;overflow-wrap:anywhere }
#detail section { padding:16px 22px }
#badgeLink {
  display:inline-flex;
  align-items:center;
  gap:6px;
  padding:7px 14px;
  border-radius:22px;
  background:var(--tint);
  font-weight:600;
  white-space:nowrap;
}
#badgeLink svg { width:15px;height:15px;stroke-width:2 }
#detail:has(form,.craft) { width:min(500px,94vw) }
.craft { overflow-wrap:anywhere }
.craft strong { font-size:17px }
.craft .line { margin-top:20px }
.craft label:first-of-type { border-radius:12px 12px 0 0 }
.craft label:last-of-type { border-radius:0 0 12px 12px }
.craft label+small,#craftNotice:not(:empty) { margin-top:10px }
.craft label:has(:disabled) { color:var(--secondary);cursor:default }
.craft input { margin:0;min-height:0;accent-color:var(--primary);flex:none }
.craft small:empty { display:none }
#detail label,p.line { margin:0;background:var(--surface);padding:12px 14px;overflow-wrap:anywhere;border-bottom:1px solid var(--line) }
#detail :is(label,p.line):first-child { border-radius:14px 14px 0 0 }
#detail :is(label,p.line):has(+form) { border-radius:0 0 14px 14px;border-bottom:none }
#detail :is(label,p.line):first-child:has(+form) { border-radius:14px }
p.line span { flex:1;min-width:80px }
p.line button { color:var(--accent);background:transparent;padding-inline:6px }
p.line button:last-child { color:var(--red) }
#detail form:not(:first-child) { margin-top:16px }
#detail input[type=text] { flex:1;min-width:110px }
#detail .scroll { max-height:55dvh;background:var(--surface) }
#detail th { position:sticky;top:0;background:var(--canvas);padding-block:10px }

@media (hover:hover) {
  button:enabled:hover,select:hover,#manage:hover,#folders:hover,.pages button:enabled:hover { background-color:var(--hover) }
  button.primary:hover:enabled { background-color:#005fc9 }
  #badgeLink:hover { background:color-mix(in srgb,var(--accent) 20%,transparent);text-decoration:none }
  .make:enabled:hover { background:color-mix(in srgb,currentColor 20%,transparent) }
  nav button.active:hover { background:var(--selected) }
  tbody tr:hover { background:color-mix(in srgb,var(--accent) 4%,transparent) }
  .price:enabled:hover,.star:hover,.hide:hover,.enqueue:hover,.exchange-link:hover,.queue-row .group button:enabled:hover { background:var(--tint);color:var(--accent);text-decoration:none }
  .star:enabled:hover { color:var(--orange) }
}
@container (max-width:1100px) {
  #main { --gutter:16px }
  td,th { padding-inline:5px }
  td:first-child,th:first-child { padding-left:14px }
  td:last-child,th:last-child { padding-right:14px }
  nav button { padding-inline:11px }
}
/* 窄窗口与页面放大时把每款游戏分行展示，报价与排序沿用同一组列定义。 */
@container (max-width:990px) {
  .compact-sort { display:flex }
  .sorts,#grid thead { display:none }
  #grid table,#rows { display:block }
  #grid tr {
    display:grid;
    grid-template-columns:repeat(4,minmax(0,1fr));
    padding:16px;
    gap:14px 8px;
    border-block:1px solid var(--line);
  }
  #grid tr+tr { border-top:0 }
  #grid td,#grid td:first-child,#grid td:nth-child(n+9) {
    width:auto;
    min-width:0;
    max-width:none;
    text-align:left;
    border:0;
    padding:0;
    white-space:normal;
    overflow-wrap:anywhere;
  }
  /* 操作按钮与名称同占首行，右侧预留队列、收藏、隐藏三枚按钮的宽度。 */
  #grid td:first-child { grid-area:1/1/2/-1;padding-right:126px }
  #grid td:nth-child(n+9) { grid-area:1/4;justify-self:end }
  #grid td:nth-last-child(3) { margin-right:84px }
  #grid td:nth-last-child(2) { margin-right:42px }
  #grid td.state { grid-column:3/5 }
  #grid td[data-label]::before { content:attr(data-label);display:block;font-size:12px;color:var(--secondary);margin-bottom:4px }
  #grid td.empty { grid-area:auto/1/auto/-1;text-align:center;padding:28px 0 }
  .price { padding:0;min-width:0;max-width:100%;min-height:32px;white-space:normal;text-align:left }
  .state small { max-width:none }
  .tools { gap:12px }
  #folders { max-width:145px }
}
/* 中等宽度留出独立的游戏名行，六项数值仍可逐列比较。 */
@container (680px <= width <= 990px) {
  #grid tr { grid-template-columns:repeat(6,minmax(0,1fr)) minmax(110px,1.5fr);gap:10px 8px }
  #grid td:nth-child(n+9) { grid-area:1/7 }
  #grid td[data-label] { line-height:32px }
  #grid td[data-label]::before { line-height:1.45 }
  #grid td.state { grid-column:7;align-self:center }
}
@container (max-width:780px) {
  .search { order:1;width:100% }
  #refresh { margin-left:auto }
  nav { width:100% }
  nav button { flex:auto;padding-inline:6px }
  .tools { margin:14px 0 }
  .pages { margin-inline:auto }
  .profit-tools,footer { padding:12px }
}
@container (max-width:580px) {
  #queueRows>li { padding:12px }
  .queue-row { grid-template-columns:18px minmax(0,1fr) auto;gap:6px }
  .queue-row .group { grid-area:2/2/3/4;justify-self:end }
  .queue-heading button { padding-inline:10px }
  #main { --gutter:12px;border-radius:20px }
  header { gap:10px }
  h2 { font-size:21px }
  .app-icon { width:42px;height:42px;border-radius:11px }
  .app-icon svg { width:27px;height:27px }
  .heading { flex:1;min-width:0 }
  .metrics { gap:2px 6px;font-size:12px }
  #sack { border:0;padding:0 }
  #refresh { font-size:0;gap:0;padding:0;width:40px }
  nav svg { display:none }
  nav button,b { font-size:12px }
  nav button { gap:4px;white-space:normal;flex-wrap:wrap }
  label { font-size:13px;gap:6px }
  .tools { gap:10px 6px }
  #folders { max-width:120px }
  .profit-tools { gap:8px }
  .filters,.compact-sort { width:100% }
  .profit-tools .caption { margin-right:auto }
  .filters button { padding:6px 10px }
  #grid tr { padding:14px 12px;gap:12px 6px }
  #grid td[data-label]::before { margin-bottom:2px }
  .progress { flex:1 }
  #parallel { font-size:12px }
  footer { gap:10px }
  footer button { padding-inline:10px }
  .pages { width:100%;justify-content:center }
}
@container (max-width:340px) {
  nav button { padding-inline:3px }
  .caption svg,.pick>svg:first-child { display:none }
  #folders { padding-left:10px;max-width:94px }
  .filters button { padding-inline:6px }
  #grid tr { grid-template-columns:repeat(2,minmax(0,1fr)) }
  #grid td:nth-child(n+9) { grid-area:1/2 }
  #grid td.state { grid-column:1/-1 }
  .progress { flex-basis:100% }
}
@media (max-width:600px) {
  :host { width:calc(100% - 12px) }
  #detail header,#detail section { padding-inline:16px }
  #badgeLink { margin-left:0 }
  #detail thead { display:none }
  #detail table,#detail tbody { display:block }
  #detail tr { display:grid;grid-template-columns:1fr 1fr;gap:10px;border-bottom:1px solid var(--line);padding:14px 16px }
  #detail td { border:none;padding:0;text-align:left;white-space:normal;overflow-wrap:anywhere;min-width:0 }
  #detail td:first-child { grid-column:1/-1;max-width:none }
  #detail td[data-label]::before { content:attr(data-label);display:block;font-size:12px;color:var(--secondary) }
}
@media (prefers-reduced-motion:no-preference) {
  .pick>svg:last-child { transition:transform .16s }
  button { transition:background-color .16s,color .16s,transform .16s }
  button:active:enabled { transform:scale(.97) }
  #ready::after { transition:transform .2s }
  progress::-webkit-progress-value { transition:width .2s }
}
@media (prefers-reduced-transparency:reduce), (prefers-contrast:more) {
  :host { --glass:var(--surface) }
  #detail::backdrop { backdrop-filter:none;background:#0009 }
}
@media (prefers-contrast:more) {
  :host { --secondary:var(--text);--line:currentColor }
}
@media (forced-colors:active) {
  button,select,input { border:1px solid ButtonText }
  button[aria-pressed=true] { outline:2px solid Highlight }
  #ready { appearance:auto;width:24px }
  #ready::after { display:none }
}
`
;
// extension/view.js
// 图标路径为本地常量，所有来自 Steam 的名称和价格均通过 textContent 写入。
const paths = {
  cards:"M5 17 2.7 7.6a2 2 0 0 1 1.5-2.4L14 3 M10 6.5h9a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z M14.5 11l2.5 3.2-2.5 3.3-2.5-3.3z",
  gem:"M2 9l5-6h10l5 6-10 12z M2 9h20 M8 9l4-6 4 6-4 12z",
  refresh:"M20 10a8 8 0 1 0-2 8 M20 4v6h-6",
  grid:"M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  archive:"M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  star:"M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3L2.8 9.7l6.4-.9z",
  hide:"M3 3l18 18 M10 5.5Q17 4 22 12l-2.5 3.2 M6 6l-4 6q6 10 15 6 M10 10a3 3 0 0 0 4 4",
  eye:"M2 12q10-14 20 0-10 14-20 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  folder:"M2 6q0-2 2-2h5l2 2h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2z M2 9h20",
  manage:"M3 7h4m6 0h8M3 17h8m6 0h4 M13 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M17 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  filter:"M3 6h18 M6 12h12 M9 18h6",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  close:"M6 6l12 12 M6 18L18 6",
  external:"M5 19 19 5M6 5h13v13",
  queue:"M4 6h16M4 12h9M4 18h9M16 12l5 3-5 3z",
  enqueue:"M4 6h16M4 12h8M4 18h8M18 12v8M14 16h8",
  queued:"M4 6h16M4 12h8M4 18h8M14 16l3 3 5-6",
  up:"M6 15l6-6 6 6",
  down:"M6 9l6 6 6-6", left:"M15 6l-6 6 6 6", right:"M9 6l6 6-6 6"
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
const panelMarkup = `
<style>${panelStyles}</style>
<section id="main" aria-label="补充包行情">
  <header>
    <span class="app-icon">${icon("cards")}</span>
    <div class="heading">
      <h2 id="panelTitle">补充包行情</h2>
      <div class="metrics">
        <span>${icon("gem")}<span id="balance"></span></span>
        <a id="sack" target="_blank" rel="noopener"></a>
      </div>
    </div>
    <span class="search">${icon("search")}<input type="search" placeholder="搜索游戏名或 AppID" id="query" aria-label="搜索游戏"></span>
    <button id="refresh" class="primary">${icon("refresh")}刷新本页</button>
  </header>
  <div id="craftNotice" role="alert" class="warn"></div>
  <div class="tools">
    <nav aria-label="游戏分类">
      <button id="all">${icon("grid")}全部游戏<b id="allCount"></b></button>
      <button id="delisted">${icon("archive")}已下架<b id="delistedCount"></b></button>
      <button id="hidden">${icon("hide")}已隐藏<b id="hiddenCount"></b></button>
    </nav>
    <div class="group">
      <span class="pick">${icon("folder")}<select id="folders" aria-label="切换收藏夹"></select>${icon("down")}</span>
      <button id="manage" title="管理收藏夹" aria-label="管理收藏夹">${icon("manage")}</button>
    </div>
    <button id="queue" aria-controls="queuePage" aria-expanded="false">${icon("queue")}制作队列<b id="queueCount">0</b></button>
    <label class="right">仅可制作<input type="checkbox" role="switch" id="ready"></label>
  </div>
  <section id="queuePage" aria-label="制作队列" hidden>
    <div class="line queue-heading">
      <button id="queueBack">${icon("left")}返回行情</button>
      <button class="primary right" id="queueStart">${icon("queue")}一键制作</button>
      <button class="right" id="queueStop" hidden>停止制作</button>
    </div>
    <label id="queueGemChoice" hidden><input type="checkbox" id="queueRestricted"><span id="queueGemText"></span></label>
    <div id="queueStatus" role="status"></div>
    <ol id="queueRows" class="list"></ol>
  </section>
  <div class="list">
    <div class="profit-tools" role="group" aria-label="利润筛选与排序">
      <div class="group filters">
        <span class="caption">${icon("filter")}筛选</span>
        <button id="openFilter" aria-pressed="false">拆包价差 <b id="openCount"></b></button>
        <button id="craftFilter" aria-pressed="false">制包价差 <b id="craftCount"></b></button>
      </div>
      <div class="group right sorts">
        <span class="caption">按利润排序</span>
        <button id="openSort" aria-pressed="false">拆包利润 <span id="openArrow"></span></button>
        <button id="craftSort" aria-pressed="false">制包利润 <span id="craftArrow"></span></button>
      </div>
      <div class="group right compact-sort">
        <span class="caption">排序</span>
        <span class="pick"><select id="sortField" aria-label="排序依据"></select>${icon("down")}</span>
        <button id="sortDirection" aria-label="反转排序"></button>
      </div>
    </div>
    <div class="scroll" id="grid"><table><thead><tr id="head"></tr></thead><tbody id="rows"></tbody></table></div>
    <footer>
      <div class="progress"><span id="note" role="status">正在读取制作器…</span><progress id="loaded" aria-label="全库行情加载进度"></progress></div>
      <span id="parallel"></span>
      <button id="retryFailed" hidden>重试失败项</button>
      <button id="batch">暂停自动加载</button>
      <div class="group right pages">
        <span id="total"></span>
        <button id="prev" aria-label="上一页">${icon("left")}</button><span id="page"></span><button id="next" aria-label="下一页">${icon("right")}</button>
      </div>
    </footer>
  </div>
  <div id="fee-note">
    <span>拆包价差 · 三张普通卡按最低买单扣费后的实收高于买包价</span>
    <span>制包价差 · 卖包扣费后的实收高于制作成本</span>
    <span>* 表示采用默认费率估算</span>
  </div>
</section>
<dialog id="detail" aria-labelledby="title">
  <header><h2 id="title"></h2><button id="back" class="right" aria-label="关闭浮窗">${icon("close")}</button></header>
  <div id="body"></div>
</dialog>
`
;
// extension/panel.js
;(() => {
  const select = document.querySelector("#booster_game_selector")
  // 脚本版与扩展版可能同时启用，同一页面只挂载一个面板和一套行情队列。
  if (!select || document.getElementById("steam-card-pack-panel")) return
  const host = document.createElement("div")
  host.id = "steam-card-pack-panel"
  // 挂在制作器内容之后、Steam 页脚之前，避开原页面限宽和下拉框的事件。
  const footer = document.querySelector("#footer")
  if (footer) footer.before(host)
  else (select.closest(".pagecontent, .page_content, main") || document.body).append(host)
  const root = host.attachShadow({mode:"open"})
  root.innerHTML = panelMarkup
  const $ = id => root.getElementById(id)
  const detail = $("detail"), store = typeof userscriptStore==="undefined" ? chrome.storage.local : userscriptStore
  const kinds = ["normal","foil","pack","background"]
  const titles = ["游戏名","普通卡均价","闪亮卡均价","补充包售价","背景均价","所需宝石","制作成本","制作状态","队列","收藏","隐藏"]
  const detailTitles = ["物品","当前售价","在售数量","最高求购价","扣费实收"]
  const sackHash = "753-Sack of Gems"
  const size = 12, ttl = 30 * 60000
  let games = [], balance, owner, prefix, prefs, sack, page = 0, mode = "all", sort = 0, direction = 1
  let account, tradable, untradable, crafting = null
  let queueRun=null, queueMessage=""
  let visible = [], filtered = [], paused = false, busy = false
  let feedback = "", feeConfig=null, profitFilter=null
  const profitKinds=["open","craft"]
  const checks=new Set(), checkErrors=new Map(), orderJobs=new Map()
  let checking=false
  const retries = new Map(), retryDelays = [3000,12000,45000]
  // 每次进入页面只扫描一次全库，避免大型库前面的报价过期后挤占后续任务。
  const remaining = new Set()
  const categories = ["all","delisted","hidden"]
  const quotes = new Map(), errors = new Map(), orders = new Map()
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms))
  const time = t => new Date(t).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})
  const fresh = item => item && !item.expired && Date.now() - item.at < ttl
  function add(parent, tag, text, cls, click) {
    const element = document.createElement(tag)
    if (tag==="a") { element.target="_blank"; element.rel="noopener" }
    element.textContent = text
    if (cls) element.className = cls
    if (click) element.onclick = click
    parent.append(element)
    return element
  }

  function action(parent, cls, glyph, title, click) {
    const btn=add(parent,"button","",cls,click)
    btn.innerHTML=icon(glyph)
    btn.title=title
    btn.setAttribute("aria-label",title)
    return btn
  }

  // 页面脚本与扩展处于不同的 JS 环境，按需同步 Steam 制作后的余额和冷却状态。
  function read() {
    let data
    function receive(e) { data = JSON.parse(e.detail) }
    document.addEventListener("scp:data", receive, {once:true})
    document.dispatchEvent(new Event("scp:read"))
    document.removeEventListener("scp:data", receive)
    if (!data?.games.length || !/^\d+$/.test(data.account) || !Number.isFinite(data.balance)) return false
    const key = "prefs1:" + data.account
    if (owner && key !== owner) return false
    owner = key
    account = data.account
    prefix = "prices1:" + data.account + ":" + data.currency + ":"
    games = data.games.filter(g => /^\d+$/.test(g.id) && g.gems > 0)
    balance = data.balance
    tradable = data.tradable
    untradable = data.untradable
    if (crafting && games.some(g=>g.id===crafting && g.cooldown)) {
      crafting=null
      $("craftNotice").textContent=""
    }
    feeConfig=MarketFees.wallet(data.fees) || feeConfig
    return true
  }

  function folders() {
    const menu=$("folders")
    // 保留原生选项的值和键盘行为。图标只来自本地常量，用户创建的名称始终作为纯文本。
    const item=(label,value,glyph)=>{
      const option=new Option(label,value)
      if(CSS.supports("appearance","base-select")) option.insertAdjacentHTML("afterbegin",icon(glyph))
      return option
    }
    menu.replaceChildren(item("收藏夹","","grid"),item("全部收藏","favorites","star"),
      ...prefs.folders.map(f=>item(f.name,f.id,"folder")))
    menu.value = categories.includes(mode) ? "" : mode
    menu.title=menu.selectedOptions[0]?.text || "切换收藏夹"
  }
  async function save() {
    folders()
    render()
    try { await store.set({[owner]:prefs}) }
    catch {
      feedback = "本地保存失败，请检查扩展存储空间"
      if(!$("queuePage").hidden) {queueMessage=feedback;renderQueue()}
      else status()
    }
  }
  function syncPreferences(value) {
    if (!value) return
    // 其他标签页调整了队列或隐藏状态时，不能继续按旧清单扣宝石。
    if(JSON.stringify(value.queue)!==JSON.stringify(prefs.queue) || JSON.stringify(value.hidden)!==JSON.stringify(prefs.hidden)) {
      queueMessage=""
      if(queueRun) stopQueue()
      else if(detail.open && $("confirmQueue")) detail.close()
    }
    prefs = value
    if (!categories.includes(mode) && mode!=="favorites" && !prefs.folders.some(f=>f.id===mode)) mode="all"
    folders()
    render()
  }

  function popup(title) {
    $("title").textContent = title
    $("body").replaceChildren()
    if (!detail.open) detail.showModal()
    return $("body")
  }
  function edit(game) {
    const area = add(popup(game ? "收藏 · " + game.name : "管理收藏夹"), "section","")
    for (const f of prefs.folders) {
      if (game) {
        const label = add(area,"label","")
        const box = add(label,"input","")
        box.type = "checkbox"
        box.checked = f.ids.includes(game.id)
        box.onchange = () => {
          const folder = prefs.folders.find(item=>item.id===f.id)
          if (!folder) return edit(game)
          folder.ids = folder.ids.filter(id=>id!==game.id)
          if (box.checked) folder.ids.push(game.id)
          save()
        }
        label.append(" " + f.name)
      } else {
        const line = add(area,"p","","line")
        add(line,"span",f.name + " (" + f.ids.length + ")")
        add(line,"button","重命名","right",()=>{
          const name = prompt("收藏夹名称", f.name)?.trim()
          if (!name || name.length > 40 || prefs.folders.some(x=>x.name===name)) return
          f.name = name
          save()
          edit()
        })
        add(line,"button","删除","",()=>{
          if (!confirm("删除收藏夹「" + f.name + "」及其中的收藏记录？")) return
          prefs.folders = prefs.folders.filter(x=>x.id!==f.id)
          if (mode===f.id) mode="all"
          save()
          edit()
        })
      }
    }
    const form = add(area,"form","","line")
    const input = add(form,"input","")
    input.type="text"
    input.placeholder="新收藏夹名称"
    input.setAttribute("aria-label",input.placeholder)
    input.maxLength=40
    add(form,"button",game ? "新建并收藏" : "新建收藏夹","primary")
    const msg = add(area,"small","","warn")
    form.onsubmit = e=>{
      e.preventDefault()
      const name = input.value.trim()
      if (!name || prefs.folders.some(x=>x.name===name)) {
        msg.textContent="请输入不重复的收藏夹名称"
        return
      }
      prefs.folders.push({id:crypto.randomUUID(), name, ids:game?[game.id]:[]})
      save()
      edit(game)
    }
  }

  const ready = g => !g.cooldown && balance >= g.gems

  // 队列按账号保存，顺序与行情排序、搜索、收藏夹和分页完全独立。成功后保留条目供下次使用。
  const queuedIds=()=>[...new Set(prefs.queue || [])]
  function setQueue(ids) {
    if(queueRun) return
    prefs.queue=ids
    queueMessage=""
    save()
  }
  function queuePlan() {
    const byId=new Map(games.map(g=>[g.id,g]))
    const restricted=untradable>0 && $("queueRestricted").checked
    const known=Number.isFinite(tradable) && Number.isFinite(untradable)
    const items=[], hidden=new Set(prefs.hidden)
    let left=known ? (restricted ? balance : Math.min(balance,tradable)) : 0
    let cost=0,blocked=false
    const rows=queuedIds().map(id=>{
      const game=byId.get(id)
      let state=""
      if(!game) state="已不可用"
      else if(hidden.has(id)) state="已隐藏"
      else if(game.cooldown) state="冷却中"
      else if(!known) state="余额未知"
      else if(blocked) state="等待补充"
      else if(game.gems>left) {
        // 严格按行执行，余额不足时不能越过队首改做后面更便宜的包。
        blocked=true
        state="宝石不足"
      } else {
        left-=game.gems
        cost+=game.gems
        items.push(game)
      }
      return {id,game,state}
    })
    return {items,rows,restricted,known,cost,blocked}
  }
  function renderQueue() {
    const {rows,items,cost,known,blocked}=queuePlan()
    const run=queueRun
    $("queueGemChoice").hidden=!known || !(untradable>0)
    if(!$("queueGemChoice").hidden) {
      $("queueGemText").textContent="优先使用不可交易宝石（"+untradable.toLocaleString()+"），制成的补充包可能受交易限制。未勾选时仅使用可交易宝石（"+tradable.toLocaleString()+"）。"
    }
    $("queueRestricted").disabled=$("queueBack").disabled=Boolean(run)
    $("queueStart").hidden=Boolean(run)
    $("queueStart").disabled=Boolean(crafting) || !items.length
    $("queueStop").hidden=!run
    $("queueStop").disabled=Boolean(run?.stopping)
    $("queueStatus").textContent=run
      ? (run.stopping?"正在停止，等待当前制作结果":"正在制作")+" · 已完成 "+run.done.size+" / "+run.total
      : queueMessage || (crafting?"等待上次制作结果":!known?"无法读取宝石类型，请刷新制作器":
        "共 "+rows.length+" 款 · 本次可制作 "+items.length+" 包 · 消耗 "+cost.toLocaleString()+" 宝石"+
        (blocked?" · 宝石不足时按顺序停止":""))
    const list=$("queueRows")
    list.replaceChildren()
    if(!rows.length) add(list,"li","队列为空。返回行情，点击游戏旁的队列图标即可添加。","muted")
    rows.forEach(({id,game,state},index)=>{
      const row=add(list,"li","","queue-row")
      const active=run?.current===id
      const done=run?.done.has(id)
      row.classList.toggle("current",active)
      add(row,"b",String(index+1),"muted")
      const title=add(row,"div","","queue-name")
      add(title,"strong",game?.name || "AppID "+id)
      add(title,"small",game?game.gems.toLocaleString()+" 宝石"+(game.next?" · "+game.next:""):"不在当前制作器中")
      add(row,"b",done?"已制作":active?"制作中…":state || "待制作",done?"ok":active?"current":state?"warn":"muted")
      const actions=add(row,"div","","group")
      const move=step=>{
        const ids=queuedIds()
        ids.splice(index,1)
        ids.splice(index+step,0,id)
        setQueue(ids)
      }
      action(actions,"","up","上移",()=>move(-1)).disabled=Boolean(run) || index===0
      action(actions,"","down","下移",()=>move(1)).disabled=Boolean(run) || index===rows.length-1
      action(actions,"remove","close","移出制作队列",()=>setQueue(queuedIds().filter(x=>x!==id))).disabled=Boolean(run)
    })
  }
  function stopQueue() {
    if(!queueRun) return
    queueRun.stopping=true
    queueRun.button.dispatchEvent(new Event("scp:stopQueue"))
    renderQueue()
  }
  function confirmQueue() {
    if(queueRun || crafting || detail.open) return
    if(!read()) {queueMessage="账号或余额已变化，请刷新 Steam 页面";renderQueue();return}
    const {items,cost,restricted,blocked}=queuePlan()
    if(!items.length) {queueMessage="当前没有可制作的补充包";render();return}
    const area=add(popup("确认一键制作"),"section","","craft")
    add(area,"strong","按顺序制作 "+items.length+" 包，共消耗 "+cost.toLocaleString()+" 宝石")
    add(area,"small","制作后剩余 "+(balance-cost).toLocaleString()+" 宝石"+(blocked?"，下一包宝石不足，将在此停止。":""))
    if(untradable>0) add(area,"small",restricted?"优先使用不可交易宝石，补充包可能受交易限制。":"仅使用可交易宝石。",restricted?"warn":"")
    const list=add(area,"ol","","queue-preview")
    for(const game of items) add(list,"li",game.name+" · "+game.gems.toLocaleString()+" 宝石")
    const actions=add(area,"div","","line")
    add(actions,"button","取消","right",()=>detail.close())
    const button=add(actions,"button","确认制作","primary")
    button.id="confirmQueue"
    button.disabled=true
    const message=add(area,"small","无法连接制作器，请刷新 Steam 页面。","warn")
    const run={button,done:new Set(),total:items.length}
    button.addEventListener("scp:queueState",event=>{
      const {state,id}=JSON.parse(event.detail)
      if(state==="bound") {button.disabled=false;message.textContent="";return}
      if(state==="updated") {
        const pending=crafting===id
        if(read()) {
          if(pending && !crafting) queueMessage="已确认上一包制作成功，队列已停止"
          render()
        }
        return
      }
      if(state==="pending") {
        queueRun=run
        run.current=id
        if(detail.open) detail.close()
      } else if(state==="created") {
        run.done.add(id)
        run.current=null
      } else {
        if(detail.open) detail.close()
        queueRun=null
        $("queueRestricted").checked=false
        const result={done:blocked?"剩余宝石不足，已停止":"制作完成",stopped:"已停止",failed:"制作失败，已停止",
          changed:"制作条件已变化，已停止",unsupported:"Steam 制作器不可用",unknown:"结果未确认，请核对库存并刷新页面"}
        queueMessage=(result[state] || result.unknown)+" · 已制作 "+run.done.size+" 包"
        // 结果不明时，保留单包锁直到 Steam 确认冷却或用户刷新页面，绝不自动重试。
        if(state==="unknown") {
          crafting=id || run.current || "unknown"
          $("craftNotice").textContent="队列中有一包制作结果未确认，请核对 Steam 库存并刷新页面。"
        }
      }
      read()
      render()
    })
    button.dispatchEvent(new CustomEvent("scp:prepareQueue",{bubbles:true,composed:true,
      detail:JSON.stringify({account,items,balance,restricted})}))
  }
  function toggleQueue(open) {
    if(queueRun) return
    $("queuePage").hidden=!open
    $("panelTitle").textContent=open?"制作队列":"补充包行情"
    $("main").setAttribute("aria-label",$("panelTitle").textContent)
    $("queue").setAttribute("aria-expanded",String(open))
    $("main").classList.toggle("in-queue",open)
    if(open) {
      $("queueRestricted").checked=false
      queueMessage=read()?"":"请刷新 Steam 页面"
    }
    render()
    if(!open) load()
  }
  $("queue").onclick=()=>toggleQueue(true)
  $("queueBack").onclick=()=>toggleQueue(false)
  $("queueRestricted").onchange=()=>{queueMessage="";renderQueue()}
  $("queueStart").onclick=confirmQueue
  $("queueStop").onclick=stopQueue

  function confirmCraft(game) {
    if (crafting || queueRun || detail.open) return
    const current = read() && games.find(g=>g.id===game.id)
    const area = add(popup("制作补充包"),"section","","craft")
    if (!current || !ready(current) || current.gems!==game.gems || current.name!==game.name || current.series!==game.series) {
      render()
      add(area,"div","制作状态已变化，请刷新 Steam 页面后重试。","warn")
      return
    }
    if (!Number.isFinite(tradable) || !Number.isFinite(untradable)) {
      add(area,"div","无法读取宝石类型，请使用 Steam 原生制作器。","warn")
      return
    }
    add(area,"strong",game.name)
    add(area,"small","AppID "+game.id+" · 制作 1 个补充包")
    add(area,"p","消耗 "+game.gems.toLocaleString()+" 宝石，制作后剩余 "+(balance-game.gems).toLocaleString()+" 宝石。")
    // 受限宝石会影响成品的交易时间，不能静默代选，也不沿用上一次的选择。
    if (untradable>0) {
      const choice = (value,text,disabled) => {
        const label=add(area,"label","")
        const radio=add(label,"input","")
        radio.type="radio"
        radio.name="gems"
        radio.value=value
        radio.disabled=disabled
        label.append(text)
      }
      choice("1","使用可交易宝石（"+tradable.toLocaleString()+"）"+(tradable<game.gems?" · 不足":""),tradable<game.gems)
      choice("3","优先使用不可交易宝石（"+untradable.toLocaleString()+"）",false)
      add(area,"small","使用不可交易宝石会使补充包受到交易限制。"+
        (untradable<game.gems?"不足部分将使用 "+(game.gems-untradable).toLocaleString()+" 个可交易宝石补足。":""),"warn")
    }
    const actions=add(area,"div","","line")
    add(actions,"button","取消","right",()=>detail.close())
    const confirmButton=add(actions,"button","确认制作","primary")
    confirmButton.id="confirmCraft"
    confirmButton.disabled=true
    const message=add(area,"small","无法连接制作器，请刷新 Steam 页面。","warn")
    message.setAttribute("role","alert")
    confirmButton.addEventListener("scp:craftState",event=>{
      const state=event.detail
      if (state==="bound") {
        message.textContent=""
        confirmButton.disabled=untradable>0
        area.onchange=()=>{confirmButton.disabled=false}
      } else if (state==="changed" || state==="unsupported") {
        area.onchange=null
        message.textContent=state==="changed"?"制作条件已变化，未提交。请重新核对。":"Steam 制作器不可用，请刷新页面。"
        area.querySelectorAll("input").forEach(input=>{input.disabled=true})
        if(read()) render()
      } else if (state==="pending") {
        // 各行共享宝石余额，Steam 返回前锁住所有制作入口，避免连点和超支。
        crafting=game.id
        detail.close()
        render()
      } else if (state==="updated") {
        // 补查时间可能晚于下拉框更新，此时制作锁已经释放，仍需重绘当前筛选结果。
        if(read()) render()
      } else if (crafting===game.id) {
        // 未确认结果时保持锁定。迟到的成功响应仍可通过下拉项变化同步冷却。
        const synced=read()
        if(state==="failed" && synced) crafting=null
        if(crafting) $("craftNotice").textContent="无法确认「"+game.name+"」的制作结果，请核对 Steam 库存并刷新页面。"
        render()
      }
    })
    confirmButton.dispatchEvent(new CustomEvent("scp:prepare",{
      bubbles:true,composed:true,
      detail:JSON.stringify({account,id:game.id,name:game.name,series:game.series,gems:game.gems,balance,tradable,untradable})
    }))
  }
  // 背景数量与套卡张数无关，以市场返回的不同背景为分母。
  const expectedCount=(g,k,rows)=>k==="background"?rows?.length:k==="pack"?1:Math.round(6000/g.gems)
  function price(g,k) {
    const rows=quotes.get(g.id)?.groups[k]
    if(k==="pack" && rows?.length===1) {
      const book=orders.get(rows[0].hash)
      if(fresh(book)) return book.ask?book:null
    }
    return Market.mean(rows,expectedCount(g,k,rows))
  }
  function signals(g) {
    const quote=quotes.get(g.id)
    if(!fresh(quote) || prefs.delisted?.[g.id]) return {}
    return MarketFees.evaluate(quote.groups,g.gems,fresh(sack)?sack:null,feeConfig,hash=>{
      const book=orders.get(hash)
      return fresh(book)?book:null
    })
  }

  function badges(box,info) {
    const money=ask=>Market.format({ask,currency:info.currency})
    const suffix=info.estimate?" · 按默认费率估算":""
    const gain=profit=>profit<1?"<"+money(1):"+"+money(profit)
    if(info.open) {
      const {ask,bid,net}=info.open
      add(box,"span","拆包 "+gain(info.open.profit)+(info.estimate?"*":""),"open-profit").title=
        "买包 "+money(ask)+" < 普通卡最低求购 "+money(bid)+"，单张实收 "+money(net)+" × 3 = "+money(net*3)+suffix
    }
    if(info.craft) {
      const {bid,net,cost}=info.craft
      add(box,"span","制包 "+gain(info.craft.profit)+(info.estimate?"*":""),"craft-profit").title=
        "补充包最高求购 "+money(bid)+"，扣费实收 "+money(net)+" > 制作成本 "+money(cost)+suffix
    }
    if(info.unknown) add(box,"small","缺少同币种费率")
    if(info.next) {
      if(checkErrors.get(info.next)?.count>=3) add(box,"small","买单查询失败","warn")
      else {
        // 核对进度只占用信息行内的一个省略号，避免每轮买单查询都增删一行。
        const pending=add(box,"small","…","checking")
        pending.title="核对买单中"
        pending.setAttribute("role","img")
        pending.setAttribute("aria-label",pending.title)
      }
    }
  }

  function render() {
    if (!prefs) return
    $("balance").textContent = balance.toLocaleString() + " 宝石"
    const queued=new Set(queuedIds())
    $("queueCount").textContent=queued.size
    if(!$("queuePage").hidden) {renderQueue();return}
    $("sack").href = Market.listing(sackHash)
    $("sack").textContent = "一袋宝石 " + Market.format(sack) + (sack ? " · " + time(sack.at) : "")
    const query = $("query").value.trim().toLowerCase()
    const hidden = new Set(prefs.hidden)
    // 隐藏优先于下架，避免在下架列表和收藏夹中泄露已隐藏的行。
    const group = g=>hidden.has(g.id) ? "hidden" : prefs.delisted?.[g.id] ? "delisted" : "all"
    for (const id of categories) {
      $(id).classList.toggle("active",mode===id)
      $(id).setAttribute("aria-pressed",String(mode===id))
      $(id+"Count").textContent=games.filter(g=>group(g)===id).length
    }
    const members = new Set(prefs.folders.filter(f=>mode==="favorites" || mode===f.id).flatMap(f=>f.ids))
    filtered = games.filter(g=>(categories.includes(mode) ? group(g)===mode : group(g)==="all" && members.has(g.id))
      && (!$("ready").checked || ready(g)) && (g.name.toLowerCase().includes(query) || g.id.includes(query)))
    // 在分页前对整个筛选范围计算一次。数量、标签与排序共享同一份买单快照。
    const profitSort=profitKinds.includes(sort)
    const results=new Map()
    const counts={open:0,craft:0}
    let waiting=false
    for(const g of filtered) {
      const info=signals(g)
      results.set(g.id,info)
      for(const key of profitKinds) if(info[key]) counts[key]++
      if(info.next) checks.add(g.id)
      if((info.next && !checkErrors.has(info.next)) || (remaining.has(g.id) && !errors.has(g.id))) waiting=true
    }
    for(const key of profitKinds) {
      $(key+"Count").textContent=counts[key]
      $(key+"Filter").setAttribute("aria-pressed",String(profitFilter===key))
      $(key+"Filter").disabled=mode==="delisted"
      $(key+"Sort").setAttribute("aria-pressed",String(sort===key))
      $(key+"Arrow").textContent=sort===key?(direction<0?"↓":"↑"):"↕"
    }
    if(profitFilter) filtered=filtered.filter(g=>results.get(g.id)[profitFilter])
    const value = g=>sort===0 ? g.name : sort<=kinds.length ? price(g,kinds[sort-1]) : sort<=kinds.length+2 ? g.gems : Number(ready(g))
    filtered.sort((a,b)=>{
      if(profitSort) {
        const aInfo=results.get(a.id), bInfo=results.get(b.id)
        const x=aInfo[sort]?.profit, y=bInfo[sort]?.profit
        // 不同币种分组，未获正利润标记的游戏始终排在队尾。
        if(x==null || y==null) return Number(x==null)-Number(y==null)
        return aInfo.currency-bInfo.currency || direction*(x-y)
      }
      const x=value(a), y=value(b)
      if (x==null || y==null) return Number(x==null)-Number(y==null)
      if (sort>=1 && sort<=kinds.length) return x.currency-y.currency || direction*(x.ask-y.ask)
      return direction * (sort===0 ? x.localeCompare(y,"zh-CN") : x-y)
    })
    const pages=Math.max(1,Math.ceil(filtered.length/size))
    page=Math.min(page,pages-1)
    visible=filtered.slice(page*size,(page+1)*size)
    $("page").textContent=(page+1)+" / "+pages
    $("total").textContent="共 "+filtered.length+" 款"
    $("prev").disabled=!page
    $("next").disabled=page+1>=pages
    // 表头和窄屏选择器共享排序状态，调整窗口大小时无需重新筛选或请求行情。
    $("sortField").value=String(sort)
    $("sortDirection").textContent=direction===1?"↑":"↓"
    $("sortDirection").setAttribute("aria-label",direction===1?"当前升序，切换为降序":"当前降序，切换为升序")
    $("head").querySelectorAll("button").forEach((btn,i)=>{
      btn.classList.toggle("active",sort===i)
      btn.textContent=titles[i]+(i===sort?direction===1?" ↑":" ↓":"")
      if(i===sort) btn.parentElement.setAttribute("aria-sort",direction===1?"ascending":"descending")
      else btn.parentElement.removeAttribute("aria-sort")
    })
    $("rows").replaceChildren()
    for(const g of visible) {
      const tr=add($("rows"),"tr","")
      const cell=(txt="",cls="")=>{
        const column=tr.cells.length
        const td=add(tr,"td",txt,cls)
        // 紧凑布局收起表头，保留四种报价、宝石和成本各自的列名。
        if(column>=1 && column<=kinds.length+2) td.dataset.label=titles[column]
        return td
      }
      const name=cell()
      // 按 AppID 定位商店页，避免同名游戏或本地化名称导致跳转错误。
      const storeLink=add(name,"a",g.name,"game-link")
      storeLink.href="https://store.steampowered.com/app/"+g.id+"/"
      storeLink.title="在新标签页打开 Steam 商店"
      // Steam Card Exchange 将 AppID 直接拼在查询串末尾，不使用键值对。
      const exchange=add(name,"a","SCE","exchange-link")
      exchange.href="https://www.steamcardexchange.net/index.php?gamepage-appid-"+g.id
      exchange.title="在新标签页打开 Steam Card Exchange"
      exchange.setAttribute("aria-label",g.name+" · Steam Card Exchange")
      const quote=quotes.get(g.id)
      const reason=prefs.delisted?.[g.id]
      if(reason) add(name,"small","已下架 · "+reason,"warn")
      const stale=quote && !fresh(quote)
      const retry=retries.get(g.id)
      const label=errors.has(g.id)?" · 更新失败":retry?" · 自动重试 "+retry.count+"/3":stale?" · 缓存":""
      const meta=add(name,"div","","game-meta")
      const caption=add(meta,"small",g.id+(quote?" · "+time(quote.at):"")+label,errors.has(g.id)||retry||stale?"warn":"")
      caption.title=errors.get(g.id) || retry?.message || caption.textContent
      if(!reason) badges(meta,results.get(g.id))
      for(const k of kinds) {
        if(reason) {cell("—","muted"); continue}
        const p=price(g,k)
        const btn=add(cell(),"button",p?Market.format(p):quote?"—":errors.has(g.id)?"重试":"…","price "+k,()=>show(g,k))
        btn.classList.toggle("unavailable",!p)
        btn.setAttribute("aria-label",g.name+" · "+titles[kinds.indexOf(k)+1]+" "+btn.textContent)
        btn.title="查看逐项行情和最高求购价"
      }
      cell(g.gems.toLocaleString())
      cell(Market.format(Market.cost(g.gems,sack)))
      const state=cell("",ready(g)?"state ok":"state warn")
      if (ready(g)) {
        const button=add(state,"button",crafting===g.id?"制作中…":"可制作","make",()=>confirmCraft(g))
        button.disabled=Boolean(crafting)
        button.title="制作「"+g.name+"」补充包"
        button.setAttribute("aria-haspopup","dialog")
      } else state.textContent=g.cooldown?"冷却中":"宝石不足"
      if(g.cooldown && g.next) add(state,"small",g.next)
      if(balance<g.gems) add(state,"small","还差 "+(g.gems-balance)+" 宝石")
      const inQueue=queued.has(g.id)
      const queueBtn=action(cell(),"enqueue"+(inQueue?" on":""),inQueue?"queued":"enqueue",inQueue?"移出制作队列":"加入制作队列",
        ()=>setQueue(inQueue?queuedIds().filter(id=>id!==g.id):[...queuedIds(),g.id]))
      queueBtn.setAttribute("aria-pressed",String(inQueue))
      const names=prefs.folders.filter(f=>f.ids.includes(g.id)).map(f=>f.name)
      action(cell(),"star"+(names.length?" on":""),"star",names.join("、")||"加入收藏夹",()=>edit(g))
      action(cell(),"hide",mode==="hidden"?"eye":"hide",mode==="hidden"?"恢复":"隐藏",()=>{
        prefs.hidden=hidden.has(g.id)?prefs.hidden.filter(id=>id!==g.id):[...prefs.hidden,g.id]
        if(hidden.has(g.id) && !fresh(quotes.get(g.id))) remaining.add(g.id)
        else remaining.delete(g.id)
        save()
        load()
      })
    }
    if(!visible.length) {
      const empty=add(add($("rows"),"tr",""),"td",profitFilter?(waiting?"暂无匹配价差，行情与买单仍在核对中":"暂无符合条件的正利润游戏"):mode==="delisted"?"当前没有匹配的已下架游戏 · 查询市场时自动归类":"没有符合条件的游戏","muted")
      empty.colSpan=titles.length
      empty.classList.add("empty")
    }
    status()
    queueMicrotask(scanOrders)
  }

  function status() {
    const scope=games.filter(g=>!prefs.hidden.includes(g.id) && !prefs.delisted?.[g.id])
    // 直接核对已拿到的行情；任务出队、请求完成和数据可用是三个不同的状态。
    const loaded=scope.filter(g=>quotes.has(g.id) && !quotes.get(g.id).expired && !errors.has(g.id) && !retries.has(g.id) && !remaining.has(g.id)).length
    // 全部隐藏或下架时没有可统计的任务，避免将 0 / 0 画成仍在加载。
    $("loaded").hidden=!scope.length
    $("loaded").max=scope.length || 1
    $("loaded").value=loaded
    const failed=scope.filter(g=>errors.has(g.id)).length
    const retrying=scope.filter(g=>retries.has(g.id)).length
    const progress="全库已加载 "+loaded+" / "+scope.length+
      (retrying?" · 自动重试 "+retrying:"")+(failed?" · 失败 "+failed:"")
    $("retryFailed").hidden=!errors.size
    const waiting=Date.now()<pool.until
    $("batch").textContent=paused?"继续自动加载":"暂停自动加载"
    const gemStatus=errors.has("sack")?"宝石价格更新失败":retries.has("sack")?"宝石价格重试中":feedback
    const state=paused?"已暂停":waiting?"市场请求暂停至 "+time(pool.until):gemStatus
    $("parallel").textContent="并发 "+pool.limit+" / 4"
    $("note").textContent=progress+(state?" · "+state:"")
  }

  const pool=new MarketPool(resumed=>{
    if(resumed) feedback=""
    status()
    if(resumed) {load();scanOrders()}
  })
  // 单款失败不占住并发名额，等待期间继续查其他游戏。过期定时器不能覆盖新请求。
  function retryLater(id,e) {
    if(e.message==="已取消" || Date.now()<pool.until) return
    if(id!=="sack") remaining.add(id)
    const count=(retries.get(id)?.count || 0)+1
    if(count>retryDelays.length) {
      retries.delete(id)
      errors.set(id,e.message)
      return
    }
    const delay=retryDelays[count-1]
    const retry={count,at:Date.now()+delay,message:e.message}
    retries.set(id,retry)
    setTimeout(()=>{
      if(retries.get(id)===retry) load()
    },delay+20)
  }
  const eligible=id=>!errors.has(id) && !pending.has(id) && !(retries.get(id)?.at>Date.now())
  const request=(url,active,decode)=>pool.request(url,active,decode)
  async function cache(id,item) {
    try {
      // 大型游戏库只淘汰最早的行情，预留空间给收藏与隐藏记录。
      if (await store.getBytesInUse(null)>store.QUOTA_BYTES*0.8) {
        const data=await store.get(null)
        const keys=Object.keys(data).filter(key=>key.startsWith("prices1:"))
          .sort((a,b)=>data[a].at-data[b].at)
        await store.remove(keys.slice(0,Math.ceil(keys.length/4)))
      }
      await store.set({[prefix+id]:item})
    }
    catch { feedback="行情缓存空间不足，收藏记录优先保留" }
  }
  async function classify(id, reason) {
    // 下架记录独立于行情的过期和淘汰；只有重新查到可交易结果才清除。
    if ((prefs.delisted?.[id] || "")===reason) return
    prefs.delisted ??= {}
    if(reason) prefs.delisted[id]=reason
    else delete prefs.delisted[id]
    await save()
  }
  async function orderFor(hash,active) {
    const cached=orders.get(hash)
    if(fresh(cached)) return cached
    // 浮窗和后台标记共享同一个订单簿请求及缓存。
    if(orderJobs.has(hash)) return orderJobs.get(hash)
    const job=(async()=>{
      const item={...await request(Market.listing(hash),active,Market.order),at:Date.now()}
      orders.set(hash,item)
      checkErrors.delete(hash)
      await cache("order:"+hash,item)
      return item
    })().finally(()=>orderJobs.delete(hash))
    orderJobs.set(hash,job)
    return job
  }

  // 每次只额外占用一个并发位置；当前页优先，其他游戏继续在后台逐个验证。
  async function scanOrders() {
    if(checking || paused || detail.open || !$("queuePage").hidden || Date.now()<pool.until || !checks.size) return
    const byId=new Map(games.map(g=>[g.id,g]))
    for(const id of new Set([...visible.map(g=>g.id),...checks])) {
      if(!checks.has(id)) continue
      const game=byId.get(id)
      const hash=game && signals(game).next
      if(!hash || (prefs.hidden.includes(id) && mode!=="hidden")) {checks.delete(id);continue}
      const failed=checkErrors.get(hash)
      if(failed?.at>Date.now()) continue
      checking=true
      try {
        const book=await orderFor(hash,()=>!paused)
        const group=quotes.get(id)?.groups
        if(book.delisted && group?.normal.some(c=>c.hash===hash)) await classify(id,"卡牌已停售")
        if(!signals(game).next) checks.delete(id)
      } catch(e) {
        if(e.message!=="已取消" && Date.now()>=pool.until) {
          const count=(failed?.count || 0)+1
          const delay=count>=3?Infinity:retryDelays[count-1]
          checkErrors.set(hash,{at:Date.now()+delay,count})
          if(Number.isFinite(delay)) setTimeout(scanOrders,delay+20)
        }
      } finally {
        checking=false
        // 后台完成的游戏可能刚满足筛选条件，或应按新利润进入当前页。
        if(visible.some(g=>g.id===id) || !signals(game).next || profitFilter || profitKinds.includes(sort)) render()
        else queueMicrotask(scanOrders)
      }
      break
    }
  }
  const pending=new Map()
  function lookup(id,active,mayStart=active) {
    if(pending.has(id)) return pending.get(id)
    const job=(async()=>{
      const data=await request(Market.search(id),mayStart,html=>Market.results(html,id))
      // 搜索结果被截断时分别查询各类，绝不将第一页当成整套。
      if(data.partial) {
        for(const k of kinds) {
          const part=await request(Market.search(id,k),active,html=>Market.results(html,id,k))
          if(part.partial) throw Error("市场结果不完整")
          data.groups[k]=part.groups[k]
        }
      }
      let reason=data.delisted?"市场无结果":""
      // 即使搜索仍能返回历史卡牌，详情页的停售提示也足以确认下架。
      const sample=data.groups.normal[0] || data.groups.foil[0]
      if(sample && !reason) {
        try {
          const order=await orderFor(sample.hash,active)
          if(order.delisted) reason="卡牌已停售"
        } catch(e) {
          if(e.message==="已取消") throw e
          // 停售检查失败时保留已知分类和搜索报价，打开明细时重新核对。
          reason=prefs.delisted?.[id] || ""
        }
      }
      const item={groups:data.groups,at:Date.now()}
      quotes.set(id,item)
      checks.add(id)
      remaining.delete(id)
      errors.delete(id)
      retries.delete(id)
      await classify(id,reason)
      await cache(id,item)
      return item
    })().finally(()=>pending.delete(id))
    pending.set(id,job)
    return job
  }
  let forceSack=false, revision=0
  async function load() {
    // 查看制作队列时暂停派发新行情任务，返回后沿用原先的进度和手动暂停状态。
    if(!$("queuePage").hidden) return
    if(Date.now()<pool.until) {
      feedback="市场请求暂停至 "+time(pool.until)
      status()
      return
    }
    if(!prefs) return
    scanOrders()
    if(busy || paused || detail.open) return
    busy=true
    status()
    try {
      if(forceSack || ((!fresh(sack) || retries.has("sack")) && eligible("sack"))) {
        forceSack=false
        try {
          sack={...await request(Market.listing(sackHash),()=>true,Market.order),at:Date.now()}
          errors.delete("sack")
          retries.delete("sack")
          await cache("sack",sack)
        } catch(e) { retryLater("sack",e) }
        render()
      }
      const workers=new Set()
      while(true) {
        if(paused || forceSack || detail.open || !$("queuePage").hidden || Date.now()<pool.until) {
          if(!workers.size) break
          await Promise.all(workers)
          continue
        }
        if(workers.size>=pool.limit) {await Promise.race(workers);continue}
        // 当前页优先；其余游戏按原队列推进，搜索、收藏和分类只改变展示范围。
        let id=visible.find(g=>eligible(g.id) && !fresh(quotes.get(g.id)))?.id
        if(!id) {
          for(const next of remaining) {
            if(prefs.hidden.includes(next) || prefs.delisted?.[next] || fresh(quotes.get(next))) {
              remaining.delete(next)
              continue
            }
            if(eligible(next)) {id=next;break}
          }
        }
        if(!id) {
          if(!workers.size) break
          await Promise.race(workers)
          continue
        }
        // 只保留并发上限个游戏任务。任一任务完成即可补位，慢请求不会阻塞整批。
        // 翻页时只撤回尚未发出的旧页任务，已经开始下载的结果继续缓存。
        const version=revision
        const job=lookup(id,()=>true,()=>pendingDetail===id || (!paused && version===revision)).catch(e=>retryLater(id,e)).finally(()=>{
          workers.delete(job)
          render()
        })
        workers.add(job)
      }
    } finally {
      busy=false
      status()
      // 查询队列工作期间点击刷新，也要在当前请求结束后重查宝石价格。
      if(forceSack || (retries.has("sack") && eligible("sack") && Date.now()>=pool.until && !paused && !detail.open)) load()
    }
  }

  let ticket=0, pendingDetail=null
  async function show(g,k) {
    pendingDetail=g.id
    const token=++ticket
    const active=()=>detail.open && token===ticket
    const body=popup(g.name+" · "+titles[1+kinds.indexOf(k)])
    const tools=add(body,"section","","line")
    const message=add(tools,"div","正在读取市场…")
    // 合成页只依赖 AppID 和卡牌类型，行情加载中或查询失败时也能打开。
    if(k==="normal" || k==="foil") {
      const foil=k==="foil"
      const label=foil?"闪亮徽章合成页":"普通徽章合成页"
      const link=add(tools,"a",label,"right")
      link.id="badgeLink"
      link.title="在新标签页打开「"+g.name+"」的"+label
      // /my/ 由 Steam 解析到当前登录账号，border=1 指向同一游戏的闪亮徽章。
      link.href="https://steamcommunity.com/my/gamecards/"+g.id+"/"+(foil?"?border=1":"")
      link.insertAdjacentHTML("beforeend",icon("external"))
    }
    try {
      const data=fresh(quotes.get(g.id))?quotes.get(g.id):await lookup(g.id,active)
      if(!active()) return
      render()
      if(prefs.delisted?.[g.id]) {
        message.textContent="已下架 · "+prefs.delisted[g.id]
        return
      }
      const items=data.groups[k]
      const expected=expectedCount(g,k,items)
      message.textContent="市场返回 "+items.length+" / "+expected+" 项 · "+time(data.at)+" · "
      add(message,"a","打开市场搜索").href=Market.search(g.id,k)
      if(k==="background" && !items.length) add(message,"small","市场暂无可交易的个人资料背景。")
      else if(!price(g,k)) add(message,"small","缺少报价、物品数量不完整或币种不一致，暂不计算均价。","warn")
      if(!items.length) return
      const table=add(add(body,"div","","scroll"),"table","")
      const header=add(add(table,"thead",""),"tr","")
      for(const t of detailTitles) add(header,"th",t)
      const tbody=add(table,"tbody","")
      const lines=items.map(item=>{
        const row=add(tbody,"tr","")
        add(add(row,"td",""),"a",item.name).href=Market.listing(item.hash)
        return [Market.format(item),item.count.toLocaleString(),"…","—"].map((value,i)=>{
          const td=add(row,"td",value,i>=2?"ok":"")
          td.dataset.label=detailTitles[i+1]
          return td
        })
      })
      const tip=add(body,"section","逐项更新订单簿，报价以 Steam 返回的币种为准。","muted")
      let failed=0, oldest=Date.now()
      await Promise.all(items.map(async(item,i)=>{
        if(!active()) return
        const [ask,count,bid,net]=lines[i]
        try {
          const order=await orderFor(item.hash,active)
          oldest=Math.min(oldest,order.at)
          if(!active()) return
          if(order.delisted && (k==="normal" || k==="foil")) {
            ticket++
            body.replaceChildren(tools)
            message.textContent="该游戏已移至「已下架」，卡牌已停止交易。"
            await classify(g.id,"卡牌已停售")
            return
          }
          if(order.delisted) {item.ask=null;render();ask.textContent="已停售";count.textContent=bid.textContent="—";return}
          ask.textContent=Market.format(order)
          count.textContent=order.count.toLocaleString()
          bid.textContent=order.bid?Market.format({...order,ask:order.bid}):"暂无"
          const rules=MarketFees.policy(feeConfig,order.currency)
          const received=MarketFees.received(order.bid,rules)
          if(received) net.textContent=Market.format({...order,ask:received})+(rules.estimate?"*":"")
          // 只有同币种的最新订单才可回填列表，防止不同地区的报价被相加。
          if(item.currency===order.currency) {
            item.ask=order.ask
            item.count=order.count
            render()
          }
        } catch(e) {
          failed++
          bid.textContent="查询失败"
          tip.textContent=e.message+" · 可点击物品名称查看 Steam 原页"
          if(Date.now()<pool.until) bid.textContent="已暂停"
        }
      }))
      if(active() && !failed) tip.textContent="订单簿最早报价 "+time(oldest)+" · 点击物品名称查看 Steam 原页"
    } catch(e) { if(active()) message.textContent=e.message+"，请稍后重试。" }
  }
  function change(next=0) {
    revision++
    page=next
    $("grid").scrollTop=0
    folders()
    render()
    load()
  }
  // 普通列首次升序，利润首次降序。保留表头节点，避免行情更新时丢失键盘焦点。
  function changeSort(key) {
    direction=sort===key?-direction:profitKinds.includes(key)?-1:1
    sort=key
    change()
  }
  titles.forEach((title,i)=>{
    const sortable=i<=kinds.length+3
    const th=add($("head"),"th",sortable?"":title)
    if(!sortable) return
    add(th,"button",title,"",()=>changeSort(i))
    $("sortField").add(new Option(title,i))
  })
  $("sortField").onchange=()=>{
    const key=$("sortField").value
    changeSort(profitKinds.includes(key)?key:Number(key))
  }
  $("sortDirection").onclick=()=>changeSort(sort)
  for(const key of profitKinds) {
    $("sortField").add(new Option(key==="open"?"拆包利润":"制包利润",key))
    $(key+"Filter").onclick=()=>{
      profitFilter=profitFilter===key?null:key
      if(profitFilter) {sort=key;direction=-1}
      else if(profitKinds.includes(sort)) {sort=0;direction=1}
      change()
    }
    $(key+"Sort").onclick=()=>changeSort(key)
  }
  $("query").oninput=$("ready").onchange=()=>change()
  $("prev").onclick=()=>change(page-1)
  $("next").onclick=()=>change(page+1)
  $("manage").onclick=()=>edit()
  for(const id of categories) $(id).onclick=()=>{
    mode=id
    if(id==="delisted") profitFilter=null
    change()
  }
  $("folders").onchange=()=>{mode=$("folders").value||"all";change()}
  $("back").onclick=()=>detail.close()
  // 原生 dialog 会把遮罩点击也派发给自身。仅在按下和点击都位于窗外时关闭，
  // 避免点到内部留白或从窗内拖选文字到窗外时误关。
  function outsideDetail(event) {
    if(event.target!==detail) return false
    const rect=detail.getBoundingClientRect()
    return event.clientX<rect.left || event.clientX>=rect.right ||
      event.clientY<rect.top || event.clientY>=rect.bottom
  }
  let pressedOutside=false
  detail.addEventListener("pointerdown",event=>{
    pressedOutside=event.button===0 && outsideDetail(event)
  })
  detail.addEventListener("click",event=>{
    if(pressedOutside && outsideDetail(event)) detail.close()
    pressedOutside=false
  })
  detail.onclose=()=>{ticket++;pendingDetail=null;load()}
  $("batch").onclick=()=>{
    paused=!paused
    status()
    load()
  }
  $("retryFailed").onclick=()=>{
    // 重试跨页失败项，不清空成功的报价或中断正在等待的重试。
    for(const id of errors.keys()) if(id!=="sack") remaining.add(id)
    errors.clear()
    paused=false
    feedback=""
    render()
    load()
  }
  $("refresh").onclick=()=>{
    if(!read()) {feedback="请刷新制作器页面重新登录";status();return}
    if(Date.now()<pool.until) {feedback="市场请求暂停至 "+time(pool.until);status();return}
    feedback=""
    paused=false
    forceSack=true
    if(sack) sack.expired=true
    retries.delete("sack")
    errors.delete("sack")
    for(const g of visible) {
      retries.delete(g.id)
      errors.delete(g.id)
      remaining.add(g.id)
      const quote=quotes.get(g.id)
      if(!quote) continue
      quote.expired=true
      for(const item of Object.values(quote.groups).flat()) {orders.delete(item.hash);checkErrors.delete(item.hash)}
    }
    change(page)
  }
  async function initialize() {
    $("main").inert=true
    // Steam 与扩展的初始化先后不固定，等候游戏列表就绪后再读取账号缓存。
    for(let n=0;n<50 && !read();n++) await wait(200)
    if(!games.length) throw Error("无法读取游戏列表，请确认登录状态后刷新页面")
    const data=await store.get(null)
    prefs=data[owner] || {folders:[{id:"default",name:"我的收藏",ids:[]}],hidden:[]}
    // 脚本管理器按键监听，等账号确定后再订阅，避免不同 Steam 账号的收藏互相覆盖。
    if(store.watch) store.watch(owner,syncPreferences)
    else chrome.storage.onChanged.addListener((changes,area)=>{
      if(area==="local") syncPreferences(changes[owner]?.newValue)
    })
    const old=[]
    for(const [key,item] of Object.entries(data)) {
      if(!key.startsWith("prices1:")) continue
      if(Date.now()-item.at>86400000) {old.push(key); continue}
      if(!key.startsWith(prefix)) continue
      const id=key.slice(prefix.length)
      if(id==="sack") sack=item
      else if(id.startsWith("order:")) orders.set(id.slice(6),item)
      // 旧版本搜索没有请求背景，不能复用旧游戏行情；宝石、订单和收藏仍保留。
      else if(item.groups?.background) quotes.set(id,item)
    }
    if(old.length) await store.remove(old)
    errors.clear()
    feedback=""
    for(const g of games) {
      if(fresh(quotes.get(g.id))) checks.add(g.id)
      if(!prefs.hidden.includes(g.id) && !prefs.delisted?.[g.id] && !fresh(quotes.get(g.id))) remaining.add(g.id)
    }
    // 部分制作器没有钱包配置；只读同账号库存页的计费字段，不保存页面或余额。
    if(!feeConfig) {
      request("/my/inventory/",()=>true,MarketFees.fromInventory).then(config=>{
        if(config && !feeConfig) {feeConfig=config;render()}
      }).catch(()=>{ /* 无配置时仅对已知币种显示带星号的估算。 */ })
    }
    $("main").inert=false
    change(page)
    // 保留对 Steam 原生制作入口和迟到的下拉项更新的监听。
    const observer=new MutationObserver(()=>{
      if(read()) {render();load()}
    })
    observer.observe(select,{subtree:true,childList:true,attributes:true,attributeFilter:["class","disabled"]})
    // 页面长时间打开时，只为当前可见的表格续查到期行情。
    setInterval(()=>{
      if(document.hidden || detail.open || !$("queuePage").hidden || busy) return
      const rect=host.getBoundingClientRect()
      if(rect.bottom>0 && rect.top<innerHeight) {
        // 价差筛选会暂时隐藏过期行，刷新前将这些行放回队列，防止整页变空后停止加载。
        if(profitFilter || profitKinds.includes(sort)) {
          for(const g of games) {
            if(!prefs.delisted?.[g.id] && !prefs.hidden.includes(g.id) && !fresh(quotes.get(g.id))) remaining.add(g.id)
          }
        }
        render()
        if(remaining.size || !fresh(sack) || visible.some(g=>!fresh(quotes.get(g.id)))) load()
      }
    },60000)
  }
  initialize().catch(e=>{
    $("loaded").hidden=true
    $("note").textContent=e.message
  })
})()
;
})()
