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
