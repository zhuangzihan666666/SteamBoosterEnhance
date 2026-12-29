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
if (typeof module !== "undefined") module.exports = Market
