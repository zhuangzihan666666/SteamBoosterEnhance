const { test } = require("node:test")
const assert = require("node:assert/strict")
const path = require("node:path")
const { chromium } = require("playwright-core")

// 真实扩展与独立临时浏览器配置，网络全部由本地样本响应，不接触个人账户。
test("Edge 制作器、浮窗、收藏、隐藏、账号隔离", async () => {
  const dir = path.resolve("extension")
  const ctx = await chromium.launchPersistentContext("", {
    channel:process.env.BROWSER_CHANNEL || "msedge", headless:true,
    args:["--disable-extensions-except="+dir, "--load-extension="+dir]
  })
  try {
    let account=123, packRequests=0
    const page=await ctx.newPage()
    page.setDefaultTimeout(8000)
    // 手动放行首轮行情与买单，确保能稳定测量三个阶段，不依赖网络时序。
    let releaseSearch,releasePack
    const searchGate=new Promise(resolve=>{releaseSearch=resolve})
    const packGate=new Promise(resolve=>{releasePack=resolve})
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    const html=(data,queryKey)=>JSON.stringify(JSON.stringify({state:{data,dataUpdateCount:1},queryKey}))
    await ctx.route("**/*",async route=>{
      const url=new URL(route.request().url())
      let body=""
      if(url.pathname.includes("search")) await searchGate
      if(url.pathname.includes("Booster")) {packRequests++;await packGate}
      if(url.pathname.includes("search") && account===789) return route.fulfill({body:"<div>No Listings Found</div>"})
      if(url.pathname.includes("listings/753/730") && account===987) return route.fulfill({contentType:"text/html; charset=utf-8",body:"此物品再也无法在社区市场上购买或出售。"})
      if(url.pathname.includes("boostercreator")) body=`<!doctype html><meta charset=utf-8>
        <main><select id="booster_game_selector"><option value="730">Test</option></select></main><div id="footer">Steam</div>
        <script>window.g_steamID="${account}"; window.g_rgWalletInfo={wallet_currency:23,wallet_market_minimum:7,wallet_currency_increment:1}; window.CBoosterCreatorPage={sm_flUserGooAmount:632,
          sm_rgBoosterData:{730:{appid:730,name:"Test",price:1200,unavailable:true,available_at_time:"12月29日 08:00"}}}</script>`
      else if(account===456) return route.fulfill({status:429})
      else if(url.pathname.includes("Booster")) body=html({amtMaxBuyOrder:600,amtMinSellOrder:620,eCurrency:23,cSellOrders:30},["market","orderbook"])
      else if(/listings\/753\/730-\d$/.test(url.pathname)) body=html({amtMaxBuyOrder:250,amtMinSellOrder:260,eCurrency:23,cSellOrders:15},["market","orderbook"])
      else if(url.pathname.includes("listings")) body=html({amtMaxBuyOrder:18,amtMinSellOrder:420,eCurrency:23,cSellOrders:886},["market","orderbook"])
      else if(url.pathname.includes("search")) body=html({pages:[{eResult:1,total_count:13,results:
        Array.from({length:13},(_,i)=>i>10
          ? {strHash:"730-BG"+i,asset_description:{type:"Rare Profile Background"},eCurrency:23,cSellOrders:9,strMinSellSubtotal:i===11?"0.10":"0.50"}
          : {strHash:"730-"+i+(i===10?" Booster Pack":i>=5?" (Foil)":""),eCurrency:23,cSellOrders:15,strMinSellSubtotal:i>=5?"¥ 4.20":"¥ 0.15"})}]},["market_search"])
      return route.fulfill({contentType:"text/html; charset=utf-8",body})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    const click=s=>page.locator(s).click()
    const open=()=>page.locator("#allCount:not(:empty)").waitFor()
    await open()
    const geometry=async()=>{
      const original=page.viewportSize()
      const heights=[]
      for(const width of [1280,820,390,320]) {
        await page.setViewportSize({width,height:844})
        heights.push(await page.locator("#rows tr").evaluate(row=>[
          row.getBoundingClientRect().height,row.cells[0].getBoundingClientRect().height
        ]))
      }
      await page.setViewportSize(original)
      return heights
    }
    const initial=await geometry()
    releaseSearch()
    await page.locator(".checking").waitFor()
    assert.deepEqual(await geometry(),initial,"核对买单时不能增高游戏行")
    releasePack()
    await page.getByText("¥0.15",{exact:true}).waitFor()
    assert.ok((await page.locator("#rows").innerText()).includes("¥5.04"))
    assert.match(await page.locator("#rows").innerText(),/12月29日/)
    const checkNewTab=async(link,url)=>{
      const [tab]=await Promise.all([ctx.waitForEvent("page",{timeout:8000}),link.click()])
      await tab.waitForURL(url,{timeout:8000})
      await tab.close()
    }
    await checkNewTab(page.locator("#rows").getByRole("link",{name:"Test",exact:true}),"https://store.steampowered.com/app/730/")
    await checkNewTab(page.getByRole("link",{name:"Test · Steam Card Exchange"}),"https://www.steamcardexchange.net/index.php?gamepage-appid-730")
    assert.equal(page.url(),"https://steamcommunity.com/tradingcards/boostercreator/")
    assert.equal(await page.locator("dialog[open]").count(),0)
    assert.ok((await page.locator("#main").boundingBox()).y>(await page.locator("main").boundingBox()).y)
    await page.getByText("拆包 +¥0.37",{exact:true}).waitFor()
    assert.deepEqual(await geometry(),initial,"展示两种利润后应保持行高")
    assert.equal(await page.locator(".checking").count(),0)
    assert.equal(await page.locator(".craft-profit").innerText(),"制包 +¥0.18")
    assert.equal(await page.locator(".craft-profit").count(),1)
    assert.equal(await page.locator(".price.pack").innerText(),"¥6.20")
    assert.match(await page.locator(".open-profit").getAttribute("title"),/¥2\.19/)
    if(process.env.PREVIEW) await page.locator("#main").screenshot({path:".tmp/preview.png"})
    assert.equal(await page.locator(".price.background").innerText(),"¥0.30")
    await click(".price.background")
    await page.locator("#detail tbody tr:nth-child(2)").getByText("¥0.18",{exact:true}).waitFor()
    assert.equal(await page.locator("#detail tbody tr").count(),2)
    await click("#title")
    assert.ok(await page.locator("#detail").isVisible())
    // 在明细打开时改变宽度，两种视图都应保留价格和标签，不能把关闭按钮挤出视口。
    const desktop=page.viewportSize()
    await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"})
    await page.setViewportSize({width:390,height:844})
    const dialog=page.locator("#detail")
    const badge=dialog.locator("a#badgeLink")
    assert.ok(await badge.isHidden())
    assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
    assert.equal(await dialog.locator("tbody tr:first-child td:last-child").getAttribute("data-label"),"扣费实收")
    if(process.env.PREVIEW) await dialog.screenshot({path:".tmp/detail.png"})
    await page.mouse.click(5,5)
    await page.locator("#detail").waitFor({state:"hidden"})
    if(process.env.PREVIEW) await page.locator("#main").screenshot({path:".tmp/compact.png"})
    await page.setViewportSize(desktop)
    if(process.env.PREVIEW) await page.locator("#main").screenshot({path:".tmp/dark.png"})
    // 普通卡与闪亮卡共用当前账号入口。实际打开新标签页，核对闪亮参数和原浮窗的保留状态。
    for(const [kind,label,suffix] of [["normal","普通徽章",""],["foil","闪亮徽章","?border=1"]]) {
      await click(".price."+kind)
      const url="https://steamcommunity.com/my/gamecards/730/"+suffix
      assert.ok((await badge.innerText()).includes(label))
      assert.equal(await badge.getAttribute("href"),url)
      assert.equal(await badge.getAttribute("target"),"_blank")
      assert.ok(await badge.evaluate(a=>a.relList.contains("noopener")))
      if(kind==="foil") await page.setViewportSize({width:320,height:844})
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
      if(process.env.PREVIEW) await dialog.screenshot({path:".tmp/badge-"+kind+".png"})
      await checkNewTab(badge,url)
      assert.ok(await dialog.isVisible())
      await click("#back")
    }
    await page.setViewportSize(desktop)
    await click(".price.pack")
    await page.locator("#detail").getByText("¥6.00",{exact:true}).waitFor()
    assert.ok(await badge.isHidden())
    await click("#back")
    await page.reload()
    await open()
    await click(".price.pack")
    await page.locator("#detail").getByText("¥6.00",{exact:true}).waitFor()
    assert.equal(packRequests,1)
    await click("#back")
    await click(".star")
    await page.locator("#body input[type=text]").fill("组一")
    await click("#body form button")
    assert.ok(await page.locator("#detail").isVisible())
    await page.mouse.click(page.viewportSize().width-5,page.viewportSize().height-5)
    await page.locator("#detail").waitFor({state:"hidden"})
    await click(".hide")
    assert.ok(await page.locator("#loaded").isHidden())
    await page.reload()
    await open()
    assert.equal(await page.locator(".hide").count(),0)
    await click("#hidden")
    assert.equal(await page.locator(".star").getAttribute("title"),"组一")
    await click(".hide")
    const folders=page.locator("#folders")
    const customPicker=await page.evaluate(()=>CSS.supports("appearance","base-select"))
    if(customPicker) {
      // 实际展开选单验证弹层与键盘行为，单用 selectOption 会跳过弹层渲染。
      const target=folders.locator("option").filter({hasText:"组一"})
      const height=(await page.locator("#main").boundingBox()).height
      await folders.click()
      await target.waitFor()
      assert.equal(await target.locator("svg").count(),1)
      assert.notEqual(await folders.evaluate(el=>getComputedStyle(el,"::picker(select)").borderRadius),"0px")
      assert.equal((await page.locator("#main").boundingBox()).height,height)
      const rect=await target.boundingBox()
      await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2)
      await page.locator("#folders:not(:open)").waitFor()
      assert.equal(await folders.evaluate(el=>el.selectedOptions[0].text),"组一")
      if(process.env.PREVIEW) {
        await folders.click()
        await target.waitFor()
        const trigger=await folders.boundingBox()
        await page.screenshot({path:".tmp/folders-dark.png",clip:{
          x:Math.floor(trigger.x)-32,y:Math.floor(trigger.y)-20,width:292,height:270
        }})
        await page.keyboard.press("Escape")
      }
      await page.emulateMedia({colorScheme:"light"})
      await page.setViewportSize({width:320,height:700})
      await folders.click()
      await target.waitFor()
      const narrow=await target.boundingBox()
      assert.ok(narrow.x>=0 && narrow.x+narrow.width<=320)
      if(process.env.PREVIEW) await page.screenshot({path:".tmp/folders-light.png"})
      await page.keyboard.press("Escape")
      await page.locator("#folders:not(:open)").waitFor()
      assert.equal(await folders.evaluate(el=>el.selectedOptions[0].text),"组一")
      await page.setViewportSize(desktop)
    } else await folders.selectOption({label:"组一"})
    assert.equal(await page.locator(".star").count(),1)
    for(account of [789,987]) {
      await page.reload()
      await page.locator("#delistedCount:text-is('1')").waitFor()
      assert.equal(await page.locator(".star").count(),0)
      await page.reload()
      await open()
      await click("#delisted")
      assert.match(await page.locator("#rows").innerText(),account===789?/市场无结果/:/卡牌已停售/)
      await click(".hide")
      assert.equal(await page.locator(".star").count(),0)
      await click("#hidden")
      assert.equal(await page.locator(".star").count(),1)
    }
    account=456
    await page.reload()
    await open()
    assert.equal(await page.locator(".star.on").count(),0)
    await page.getByText(/暂停至/).waitFor()
    assert.equal(await page.locator("#parallel").innerText(),"并发 2 / 4")
    assert.equal(await page.locator(".price.pack").innerText(),"…")
    assert.deepEqual(errors,[])
  } finally { await ctx.close() }
})

test("确认后仅制作选中的补充包，校验宝石、拦截重复提交并同步冷却", async () => {
  const dir=path.resolve("extension")
  const ctx=await chromium.launchPersistentContext("",{
    channel:process.env.BROWSER_CHANNEL || "msedge",headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir]
  })
  try {
    const page=await ctx.newPage()
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    let lookups=0, serverCooldown=false
    // 只模拟 Steam 的页面接口。故意让下拉框选中另一款游戏，确保按行绑定原生数据。
    await ctx.route("**/*",route=>{
      const url=new URL(route.request().url())
      if(!url.pathname.includes("boostercreator")) return route.fulfill({status:429})
      if(route.request().resourceType()==="fetch") {
        lookups++
        assert.equal(route.request().method(),"GET")
        return route.fulfill({
          contentType:"text/html; charset=utf-8",body:`<script>var g_steamID = "999";
            CBoosterCreatorPage.Init( [{"appid":20,"unavailable":${serverCooldown},"available_at_time":"12月30日 11:09"}], parseFloat("300") );
          </script>`
        })
      }
      return route.fulfill({contentType:"text/html; charset=utf-8",body:`
        <!doctype html><meta charset="utf-8"><select id="booster_game_selector">
          <option value="10">A</option><option value="20">B</option>
          <option value="30">C</option><option value="40">D</option>
        </select><script>
          window.g_steamID="999"
          const listeners=new Set()
          window.$J=()=>({on:(type,fn)=>listeners.add(fn),off:(type,fn)=>listeners.delete(fn)})
          window.calls=[]
          window.CBoosterCreatorPage={
            sm_flUserGooAmount:1500,sm_flUserTradableGooAmount:1500,sm_flUserUntradableGooAmount:0,
            sm_rgBoosterData:{
              10:{appid:10,name:"A",price:600},
              20:{appid:20,name:"B & Co.",price:"1200",series:3},
              30:{appid:30,name:"C",price:600,unavailable:true},
              40:{appid:40,name:"D",price:1600}
            },
            ExecuteCreateBooster(game,preference){
              if(game!==this.sm_rgBoosterData[20]) throw Error("游戏不匹配")
              calls.push([game.appid,game.series,preference])
              window.receipt=appid=>{
                const responseJSON={success:1,purchase_result:{appid},goo_amount:300}
                for(const fn of listeners) fn(null,{status:200,responseJSON},{
                  url:"/tradingcards/ajaxcreatebooster/?l=schinese",data:"appid="+appid+"&series=3"
                })
              }
              window.finish=status=>{
                const success=status===200
                if(success){
                  game.unavailable=true
                  this.sm_flUserGooAmount=300
                  this.sm_flUserUntradableGooAmount=0
                  this.sm_flUserTradableGooAmount=300
                  document.querySelector('option[value="20"]').className="unavailable"
                }
                for(const fn of listeners) fn(null,{status},{
                  url:"https://steamcommunity.com/tradingcards/ajaxcreatebooster/",data:"appid=20&series=3"
                })
              }
            }
          }
        </script>`})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    const dialog=page.locator("#detail")
    const confirm=dialog.getByRole("button",{name:"确认制作"})
    const row=page.locator("#rows tr").filter({hasText:"B & Co."})
    const make=row.getByRole("button",{name:"可制作"})
    const calls=()=>page.evaluate(()=>window.calls)
    await make.click()
    assert.equal(await page.locator(".make").count(),2)
    assert.match(await dialog.innerText(),/B & Co\.[\s\S]*1,200 宝石[\s\S]*300 宝石/)
    await confirm.evaluate(button=>button.click())
    await dialog.getByText("取消").click()
    await make.click()
    await page.keyboard.press("Escape")
    await make.click()
    await page.evaluate(()=>{CBoosterCreatorPage.sm_flUserGooAmount=1000})
    await confirm.click()
    await dialog.getByText(/条件已变化/).waitFor()
    await page.locator("#back").click()
    assert.equal(await make.count(),0)
    assert.deepEqual(await calls(),[])
    await page.reload()
    // 切换账号后不能用上一个账号的确认发起制作。
    await make.click()
    await page.evaluate(()=>{window.g_steamID="888"})
    await confirm.click()
    await dialog.getByText(/条件已变化/).waitFor()
    assert.deepEqual(await calls(),[])
    await page.reload()
    // 回包丢失时锁住入口，迟到的成功结果通过 Steam 更新下拉项同步。
    await make.click()
    await confirm.click()
    await page.evaluate(()=>finish(0))
    await page.getByText(/请核对 Steam 库存/).waitFor()
    assert.equal(await page.locator(".make:enabled").count(),0)
    await page.evaluate(()=>finish(200))
    await row.getByText("冷却中").waitFor()
    assert.equal(await page.locator("#craftNotice").innerText(),"")
    await page.reload()
    // 制作成功回执可能先于原生数据到达，下拉项也可能完全不变。
    serverCooldown=true
    await make.click()
    await confirm.click()
    await page.evaluate(()=>receipt(10))
    await row.getByText("制作中…").waitFor()
    await page.evaluate(()=>receipt(20))
    await row.getByText("冷却中").waitFor({timeout:1500})
    await row.getByText("12月30日 11:09").waitFor()
    assert.equal(await page.locator("#balance").innerText(),"300 宝石")
    // 重新读取尚未更新的原生数据后，已确认的冷却不能被覆盖。
    await page.evaluate(()=>{document.querySelector("option").className="unavailable"})
    await page.locator("#ready").check()
    assert.equal(await row.count(),0)
    await page.locator("#ready").uncheck()
    await row.getByText("冷却中").waitFor()
    assert.equal(await page.locator("#balance").innerText(),"300 宝石")
    assert.deepEqual(await calls(),[[20,3,2]])
    await page.reload()
    // 部分页面只有游戏对象变化，不触发下拉项变更和 jQuery 全局完成事件。
    await make.click()
    await confirm.click()
    await page.evaluate(()=>{CBoosterCreatorPage.sm_rgBoosterData[20].unavailable=true})
    await row.getByText("冷却中").waitFor({timeout:1500})
    await row.getByText("12月30日 11:09").waitFor()
    await page.reload()
    // 即使原生回调完全丢失，也能通过一次只读核对恢复，不得再次提交制作。
    const before=lookups
    await make.click()
    await confirm.click()
    await row.getByText("12月30日 11:09").waitFor()
    await row.getByText("冷却中").waitFor()
    assert.equal(lookups,before+1)
    assert.deepEqual(await calls(),[[20,3,2]])
    await page.reload()
    await make.click()
    if(process.env.PREVIEW) await dialog.screenshot({path:".tmp/craft.png"})
    await confirm.click()
    await row.getByText("制作中…").waitFor()
    assert.equal(await page.locator(".make:enabled").count(),0)
    assert.deepEqual(await calls(),[[20,3,2]])
    await page.evaluate(()=>finish(400))
    await page.setViewportSize({width:360,height:780})
    await page.emulateMedia({colorScheme:"dark"})
    await page.evaluate(()=>Object.assign(CBoosterCreatorPage,{sm_flUserTradableGooAmount:1300,sm_flUserUntradableGooAmount:200}))
    await make.click()
    assert.ok(await confirm.isDisabled())
    await dialog.getByLabel(/^使用可交易宝石/).check()
    await confirm.click()
    await page.evaluate(()=>finish(400))
    await page.evaluate(()=>Object.assign(CBoosterCreatorPage,{sm_flUserTradableGooAmount:900,sm_flUserUntradableGooAmount:600}))
    await make.click()
    assert.ok(await dialog.getByLabel(/^使用可交易宝石/).isDisabled())
    await dialog.getByLabel(/^优先使用不可交易宝石/).check()
    assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
    if(process.env.PREVIEW) await dialog.screenshot({path:".tmp/craft-mixed.png"})
    await confirm.click()
    await page.evaluate(()=>finish(200))
    await row.getByText("冷却中").waitFor()
    assert.equal(await page.locator("#balance").innerText(),"300 宝石")
    assert.equal(await page.locator(".make").count(),0)
    assert.deepEqual(await calls(),[[20,3,2],[20,3,1],[20,3,3]])
    assert.deepEqual(errors,[])
  } finally {await ctx.close()}
})

test("制作队列按账号保存顺序，逐包等待回执，不越过余额不足项，可停止且不重试",async()=>{
  const dir=path.resolve("extension")
  const ctx=await chromium.launchPersistentContext("",{
    channel:process.env.BROWSER_CHANNEL || "msedge",headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir]
  })
  try {
    const page=await ctx.newPage()
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    await ctx.route("**/*",route=>{
      if(route.request().resourceType()!=="document") return route.fulfill({status:429})
      return route.fulfill({contentType:"text/html; charset=utf-8",body:`
        <!doctype html><select id="booster_game_selector"></select>
        <script>
        window.g_steamID="77"
        window.calls=[]
        window.dialogs=[]
        const listeners=new Set()
        window.$J=()=>({on:(type,fn)=>listeners.add(fn),off:(type,fn)=>listeners.delete(fn)})
        window.original=result=>dialogs.push(result.appid)
        window.CBoosterCreatorPage={
          sm_flUserGooAmount:1500,sm_flUserTradableGooAmount:1500,sm_flUserUntradableGooAmount:0,
          sm_rgBoosterData:{},ShowBoosterCreatedDialog:original,
          ExecuteCreateBooster(game,choice){
            const appid=game.appid
            calls.push([appid,choice])
            window.finish=(status=200)=>{
              const success=status===200
              if(success) {
                this.ShowBoosterCreatedDialog({appid})
                this.sm_flUserGooAmount-=game.price
                if(choice===3) this.sm_flUserUntradableGooAmount=Math.max(0,this.sm_flUserUntradableGooAmount-game.price)
                this.sm_flUserTradableGooAmount=this.sm_flUserGooAmount-this.sm_flUserUntradableGooAmount
                game.unavailable=true
              }
              for(const fn of listeners) fn(null,{status,responseJSON:status===503?{}:{success}},{
                url:"/tradingcards/ajaxcreatebooster/",data:"appid="+appid
              })
            }
          }
        }
        for(const [appid,name,price] of [[1,"星空列车",500],[2,"月光",600],[3,"星河",600],
          [4,"微风",300],[5,"雪山",400],[6,"远方",500]]) {
          document.querySelector("select").add(new Option(name,appid))
          CBoosterCreatorPage.sm_rgBoosterData[appid]={appid,name,price,unavailable:appid===5}
        }
        </script>`})
    })
    const el=selector=>page.locator(selector)
    const click=selector=>el(selector).click()
    const calls=()=>page.evaluate(()=>calls)
    const row=name=>el("#rows tr").filter({hasText:name})
    const queued=name=>el("#queueRows li").filter({hasText:name})
    const status=text=>el("#queueStatus").filter({hasText:text}).waitFor()
    const start=async()=>{await click("#queueStart");await click("#confirmQueue")}
    const reload=async()=>{await page.reload();await click("#queue")}
    await page.emulateMedia({colorScheme:"dark"})
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    await click("#queue")
    assert.ok(await el("#queueStart").isDisabled())
    await click("#queueBack")
    for(const name of ["星空列车","月光","雪山","远方","星河","微风"]) await row(name).locator(".enqueue").click()
    await row("远方").locator(".hide").click()
    await click("#queue")
    await queued("月光").getByRole("button",{name:"上移"}).click()
    await reload()
    assert.deepEqual(await el(".queue-name strong").allTextContents(),["月光","星空列车","雪山","远方","星河","微风"])
    assert.match(await queued("雪山").innerText(),/冷却中/)
    assert.match(await queued("远方").innerText(),/已隐藏/)
    await status("本次可制作 2 包")
    if(process.env.PREVIEW) await el("#main").screenshot({path:".tmp/queue.png"})
    await page.setViewportSize({width:320,height:844})
    assert.ok(await el("#main,#queueRows,.queue-row").evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth)))
    await page.setViewportSize({width:1280,height:860})
    await click("#queueStart")
    assert.deepEqual(await el(".queue-preview li").allTextContents(),["月光 · 600 宝石","星空列车 · 500 宝石"])
    await el("#confirmQueue").evaluate(b=>b.click())
    await page.keyboard.press("Escape")
    assert.deepEqual(await calls(),[])
    await start()
    assert.ok(await el("#queueBack").isDisabled())
    assert.ok(await queued("月光").locator(".remove").isDisabled())
    await page.waitForTimeout(750)
    assert.deepEqual(await calls(),[[2,2]])
    await page.evaluate(()=>finish())
    await page.waitForFunction(()=>calls.length===2)
    await page.evaluate(()=>finish())
    await status("剩余宝石不足")
    assert.deepEqual(await calls(),[[2,2],[1,2]])
    assert.deepEqual(await page.evaluate(()=>[dialogs,CBoosterCreatorPage.ShowBoosterCreatedDialog===original]),[[],true])
    assert.equal(await el("#balance").innerText(),"400 宝石")
    assert.ok(await el("#queueStart").isDisabled())
    assert.match(await queued("月光").innerText(),/冷却中/)
    await queued("星河").locator(".remove").click()
    await start()
    await page.evaluate(()=>finish())
    await status("制作完成")
    assert.deepEqual(await calls(),[[2,2],[1,2],[4,2]])
    await click("#queueBack")
    assert.equal(await el("#queueCount").innerText(),"5")
    assert.equal(await row("微风").locator(".make").count(),0)

    // 模拟新的一天。限定可交易宝石时不能把受限部分计入预算。
    await page.reload()
    await page.evaluate(()=>Object.assign(CBoosterCreatorPage,{sm_flUserTradableGooAmount:500,sm_flUserUntradableGooAmount:1000}))
    await click("#queue")
    assert.ok(await el("#queueStart").isDisabled())
    await el("#queueRestricted").check()
    await start()
    await click("#queueStop")
    await page.evaluate(()=>finish())
    await status("已停止")
    assert.deepEqual(await calls(),[[2,3]])

    await reload()
    await start()
    await page.evaluate(()=>{CBoosterCreatorPage.sm_rgBoosterData[1].price++;finish()})
    await status("制作条件已变化")
    assert.deepEqual(await calls(),[[2,2]])
    for(const code of [400,503]) {
      await reload()
      await start()
      await page.evaluate(value=>finish(value),code)
      await status(code===400?"制作失败":"结果未确认")
      assert.equal(await el("#queueStart").isDisabled(),code===503)
      assert.deepEqual(await calls(),[[2,2]])
    }
    assert.deepEqual(errors,[])
  } finally {await ctx.close()}
})

test("无需翻页即可加载全库，切页优先且筛选不丢任务", async () => {
  const dir=path.resolve("extension")
  const ctx=await chromium.launchPersistentContext("",{
    channel:process.env.BROWSER_CHANNEL || "msedge", headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir]
  })
  try {
    const page=await ctx.newPage()
    const ids=Array.from({length:13},(_,i)=>String(100+i))
    const data=Object.fromEntries(ids.map(id=>[id,{appid:id,name:"Game "+id,price:1200}]))
    const requests=[]
    let running=0, peak=0
    const payload=(data,queryKey)=>JSON.stringify(JSON.stringify({state:{data,dataUpdateCount:1},queryKey}))
    await ctx.route("**/*",async route=>{
      const url=new URL(route.request().url())
      let body=""
      if(url.pathname.includes("boostercreator")) body=`<select id="booster_game_selector">
        ${ids.map(id=>"<option>"+id+"</option>").join("")}</select>
        <script>window.g_steamID="777";window.CBoosterCreatorPage={sm_flUserGooAmount:1500,sm_rgBoosterData:${JSON.stringify(data)}}</script>`
      if(url.pathname.includes("listings")) body=payload({amtMinSellOrder:url.pathname.includes("Booster")?20:400,eCurrency:23},["market","orderbook"])
      if(url.pathname.includes("search")) {
        const id=url.searchParams.get("category_Game[]").slice(4)
        requests.push(id)
        peak=Math.max(peak,++running)
        await new Promise(resolve=>setTimeout(resolve,600))
        running--
        const results=[{strHash:id+"-Game Booster Pack",cSellOrders:2,eCurrency:23,strMinSellSubtotal:"0.20"}]
        body=payload({pages:[{eResult:1,total_count:1,results}]},["market_search"])
      }
      return route.fulfill({contentType:"text/html",body})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    const rowHeights=()=>page.locator("#rows tr").evaluateAll(rows=>rows.map(row=>row.getBoundingClientRect().height))
    await page.locator("#rows tr:nth-child(12) .make").waitFor()
    const loadingHeights=await rowHeights()
    await page.locator("#next").click()
    await page.getByText("¥0.20",{exact:true}).waitFor({timeout:9000})
    assert.ok(requests.indexOf("112")<=1)
    await page.locator("#batch").click()
    await page.locator("#query").fill("Game 112")
    await page.getByText("继续自动加载").click()
    // 保持筛选结果只有一行，后台仍需跑完另外 12 款，且每款只搜索一次。
    await page.getByText("全库已加载 13 / 13",{exact:true}).waitFor({timeout:45000})
    assert.deepEqual(requests.slice().sort(),ids)
    assert.ok(peak>=2 && peak<=4,"峰值并发 "+peak)
    await page.reload()
    await page.getByText("全库已加载 13 / 13",{exact:true}).waitFor()
    await page.locator(".checking").first().waitFor({state:"hidden"})
    assert.deepEqual(await rowHeights(),loadingHeights,"无价差的游戏加载完成后整页行高应保持不变")
    assert.equal(requests.length,13)
  } finally {await ctx.close()}
})

test("错误页和 503 自动补查，失败期间不虚报进度，成功项不重复查询",async()=>{
  const dir=path.resolve("extension")
  const ctx=await chromium.launchPersistentContext("",{
    channel:process.env.BROWSER_CHANNEL || "msedge",headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir]
  })
  try {
    const page=await ctx.newPage()
    const counts={}
    const ids=["2483190","3489700","1776970"]
    const games=Object.fromEntries(ids.map(id=>[id,{appid:id,name:id,price:600}]))
    const payload=(data,queryKey)=>JSON.stringify(JSON.stringify({state:{data,dataUpdateCount:1},queryKey}))
    await ctx.route("**/*",route=>{
      const url=new URL(route.request().url())
      let body=""
      if(url.pathname.includes("boostercreator")) body=`<select id="booster_game_selector">
        ${ids.map(id=>"<option>"+id+"</option>").join("")}</select>
        <script>window.g_steamID="111";window.CBoosterCreatorPage={sm_flUserGooAmount:1000,sm_rgBoosterData:${JSON.stringify(games)}}</script>`
      if(url.pathname.includes("listings")) body=payload({amtMinSellOrder:400,eCurrency:23},["market","orderbook"])
      if(url.pathname.includes("search")) {
        const id=url.searchParams.get("category_Game[]").slice(4)
        counts[id]=(counts[id]||0)+1
        if(id===ids[0] && counts[id]===1) return route.fulfill({body:"<html>error</html>"})
        if(id===ids[1] && counts[id]===1) return route.fulfill({status:503})
        const results=Array.from({length:35},(_,i)=>({strHash:id+"-"+i,eCurrency:23,cSellOrders:3,
          asset_description:{type:"Profile Background"},strMinSellSubtotal:"0.20"}))
        const limit=Number(url.searchParams.get("count"))||30
        body=payload({pages:[{eResult:1,total_count:35,results:results.slice(0,limit)}]},["market_search"])
      }
      return route.fulfill({contentType:"text/html",body})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    await page.locator("#note").filter({hasText:"全库已加载 1 / 3 · 自动重试 2"}).waitFor()
    assert.equal(await page.locator("#loaded").getAttribute("value"),"1")
    assert.equal(await page.locator("#loaded").getAttribute("max"),"3")
    await page.locator("#query").fill(ids[2])
    await page.getByText("全库已加载 3 / 3",{exact:true}).waitFor({timeout:12000})
    assert.deepEqual(ids.map(id=>counts[id]),[2,2,1])
    await page.locator("#query").fill("")
    assert.deepEqual(await page.locator(".price.background").allTextContents(),["¥0.20","¥0.20","¥0.20"])
  } finally {await ctx.close()}
})

test("先筛选再加载买单，两种利润独立排序、切换和取消",async()=>{
  const dir=path.resolve("extension")
  const ctx=await chromium.launchPersistentContext("",{
    channel:process.env.BROWSER_CHANNEL || "msedge",headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir]
  })
  try {
    const page=await ctx.newPage()
    page.setDefaultTimeout(20000)
    // A 两者满足，B 只有拆包，C 只有制包，D 两者都不满足。
    const games=[["A",250,600],["B",300,400],["C",100,610],["D",100,400]]
    const catalog=Object.fromEntries(games.map(([name],i)=>[i+1,{appid:i+1,name,price:1200}]))
    const html=(data,queryKey)=>JSON.stringify(JSON.stringify({state:{data,dataUpdateCount:1},queryKey}))
    await ctx.route("**/*",route=>{
      const url=new URL(route.request().url())
      let body=""
      if(url.pathname.includes("boostercreator")) body=`<select id="booster_game_selector">
        ${Object.keys(catalog).map(id=>"<option>"+id+"</option>").join("")}</select>
        <script>window.g_steamID="151";window.g_rgWalletInfo={wallet_currency:23,wallet_market_minimum:7};
        window.CBoosterCreatorPage={sm_flUserGooAmount:1500,sm_rgBoosterData:${JSON.stringify(catalog)}}</script>`
      if(url.pathname.includes("search")) {
        const id=url.searchParams.get("category_Game[]").slice(4)
        const results=Array.from({length:6},(_,i)=>({strHash:id+"-"+(i===5?"Game Booster Pack":i),
          cSellOrders:2,eCurrency:23,strMinSellSubtotal:i===5?"6.20":"3.10"}))
        body=html({pages:[{eResult:1,total_count:6,results}]},["market_search"])
      }
      if(url.pathname.includes("listings")){
        const id=Number(url.pathname.split("/").pop().split("-")[0])
        const pack=url.pathname.includes("Booster")
        body=html({amtMinSellOrder:id===753?420:pack?620:310,
          amtMaxBuyOrder:games[id-1]?.[pack?2:1],eCurrency:23,cSellOrders:8},["market","orderbook"])
      }
      return route.fulfill({contentType:"text/html",body})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    const click=id=>page.locator("#"+id).click()
    const names=()=>page.locator(".game-link").allTextContents()
    await click("openFilter")
    await page.locator("#openCount:text-is('2')").waitFor()
    assert.deepEqual(await names(),["B","A"])
    await click("openSort")
    assert.deepEqual(await names(),["A","B"])
    await click("craftFilter")
    await page.locator("#craftCount:text-is('2')").waitFor()
    assert.deepEqual(await names(),["C","A"])
    await click("craftSort")
    assert.deepEqual(await names(),["A","C"])
    await click("craftFilter")
    await click("openSort")
    assert.deepEqual(await names(),["B","A","C","D"])
    await click("openSort")
    assert.deepEqual(await names(),["A","B","C","D"])
    // 缩放只改变呈现方式。利润、普通列和升降序在两种布局间保持同步。
    for(const width of [1024,820,390,320]) {
      await page.setViewportSize({width,height:844})
      assert.ok(await page.locator("#main,#grid").evaluateAll(nodes=>nodes.every(el=>el.scrollWidth<=el.clientWidth)),"窗口宽度 "+width)
      if(!await page.locator("#sortField").isVisible()) continue
      // 紧凑模式的队列、收藏按钮和游戏名共用首行，防止自动排版额外占一行或覆盖链接。
      // 买单完成时会重建整行，在同一帧从稳定的 tbody 读取两个位置，避免混用两次渲染的节点。
      const aligned=await page.locator("#rows").evaluate(rows=>{
        const row=rows.rows[0]
        const name=row.querySelector(".game-link").getBoundingClientRect()
        const star=row.querySelector(".star").getBoundingClientRect()
        const queue=row.querySelector(".enqueue").getBoundingClientRect()
        return name.width>0 && queue.width>0 && name.right<=queue.left && queue.right<=star.left &&
          name.top<star.bottom && star.top<name.bottom
      })
      assert.ok(aligned,"游戏名与收藏按钮应同排且不重叠，窗口宽度 "+width)
    }
    assert.equal(await page.locator("#sortField").inputValue(),"open")
    if(await page.evaluate(()=>CSS.supports("appearance","base-select"))) {
      await click("sortField")
      await page.locator("#sortField:open").waitFor()
      const selected=await page.locator("#sortField option:checked").boundingBox()
      assert.ok(selected.x>=0 && selected.x+selected.width<=320 && selected.y+selected.height<=844)
      if(process.env.PREVIEW) await page.screenshot({path:".tmp/sort-picker.png"})
      await page.mouse.click(3,3)
      await page.locator("#sortField:not(:open)").waitFor()
      assert.equal(await page.locator("#sortField").inputValue(),"open")
    }
    await click("sortDirection")
    assert.deepEqual(await names(),["B","A","C","D"])
    await page.locator("#sortField").selectOption({label:"游戏名"})
    await click("sortDirection")
    assert.deepEqual(await names(),["D","C","B","A"])
    await page.setViewportSize({width:1280,height:800})
    assert.equal(await page.locator("#head th:first-child").getAttribute("aria-sort"),"descending")
    await page.locator("#head button").first().click()
    assert.deepEqual(await names(),["A","B","C","D"])
  } finally {await ctx.close()}
})
