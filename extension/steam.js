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

  // 跨环境事件仅用于绑定确认按钮，不能凭事件直接扣宝石。只接受当前弹窗内的真实点击。
  document.addEventListener("scp:prepare", event => {
    const button = event.composedPath()[0]
    if (!(button instanceof HTMLButtonElement) || button.id !== "confirmCraft") return
    const snapshot = JSON.parse(event.detail)
    const report = state => button.dispatchEvent(new CustomEvent("scp:craftState", {detail:state}))
    button.addEventListener("click", click => {
      const dialog = button.closest("dialog[open]")
      if (!click.isTrusted || !dialog || button.disabled) return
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

      // 原生函数没有返回 Promise，只监听本次制作请求。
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
          if (!created.get(key)) verify()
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
        page.ExecuteCreateBooster(game, preference)
      } catch {
        finish("unknown")
      }
    })
    report("bound")
  })
})()
