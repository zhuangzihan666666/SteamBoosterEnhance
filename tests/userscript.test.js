const {test} = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const {chromium} = require("playwright-core")
const build = require("../scripts/build-userscript.cjs")
const script = fs.readFileSync("dist/SteamBoosterEnhance.user.js","utf8").replace(/\r\n/g,"\n")

test("改名后新旧安装文件一致，更新和下载均指向新仓库",()=>{
  const legacy=fs.readFileSync("dist/SteamCardPack.user.js","utf8").replace(/\r\n/g,"\n")
  assert.ok(legacy===script,"旧版更新入口与新文件不一致")
  const url="https://raw.githubusercontent.com/zhuangzihan666666/SteamBoosterEnhance/main/dist/SteamBoosterEnhance.user.js"
  const metadata=Object.fromEntries([...script.matchAll(/^\/\/ @(\w+)[ \t]+(.+)$/gm)].map(m=>[m[1],m[2]]))
  assert.equal(metadata.name,"Steam补充包增强版")
  assert.equal(metadata.updateURL,url)
  assert.equal(metadata.downloadURL,url)
  assert.ok(fs.readFileSync("README.md","utf8").includes("]("+url+")"))
})

test("用户脚本与源码一致，并且只匹配补充包制作器",()=>{
  assert.ok(script===build(),"请运行 npm run build:userscript 后提交生成文件")
  assert.deepEqual(script.match(/^\/\/ @match\s+.*$/gm)?.map(line=>line.split(/\s+/).pop()),
    ["https://steamcommunity.com/tradingcards/boostercreator*"])
  assert.doesNotMatch(script,/module\.exports|@require\s|@connect\s/)
})

test("脚本版独立运行，保留收藏、隔离账号并只制作确认的游戏",async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || "msedge",headless:true})
  try {
    const page=await browser.newPage()
    const errors=[]
    page.on("pageerror",error=>errors.push(error.message))
    page.setDefaultTimeout(6000)
    // 只模拟脚本管理器和 Steam 的公开接口。所有网络都在独立浏览器内拦截。
    await page.route("**/*",route=>{
      if(route.request().resourceType()!=="document") return route.fulfill({status:429})
      return route.fulfill({contentType:"text/html; charset=utf-8",body:`
        <!doctype html><select id="booster_game_selector"><option value="20">Test</option></select>
        <script>
        const values=new Map([["prices1:11::old",{at:1}],["other","untouched"]])
        const watchers=new Map()
        const GM_listValues=()=>[...values.keys()]
        const GM_getValue=key=>structuredClone(values.get(key))
        const GM_setValue=(key,value)=>values.set(key,structuredClone(value))
        const GM_deleteValue=key=>values.delete(key)
        const GM_addValueChangeListener=(key,fn)=>watchers.set(key,fn)
        const unsafeWindow={g_steamID:"11",CBoosterCreatorPage:{
          sm_rgBoosterData:{20:{name:"Test",appid:20,price:600,series:1}},
          sm_flUserGooAmount:1500,sm_flUserTradableGooAmount:1500,sm_flUserUntradableGooAmount:0,
          ExecuteCreateBooster(game,choice){
            window.calls.push([game.appid,choice])
            game.unavailable=true
            game.available_at_time="明天"
            this.sm_flUserGooAmount-=game.price
          }
        }}
        window.calls=[]
        </script>`})
    })
    await page.goto("https://steamcommunity.com/tradingcards/boostercreator/")
    const inject=()=>page.addScriptTag({content:script})
    await inject()
    await inject()
    await page.locator(".make").waitFor()
    assert.equal(await page.locator("#steam-card-pack-panel").count(),1)
    assert.deepEqual(await page.evaluate(()=>[values.has("prices1:11::old"),values.get("other")]),[false,"untouched"])
    // 市场限流时合成页仍可访问，关闭详情后入口不能残留在收藏浮窗中。
    await page.locator(".price.foil").click()
    await page.locator("#detail").getByText(/请稍后重试/).waitFor()
    assert.equal(await page.locator("#badgeLink").getAttribute("href"),"https://steamcommunity.com/my/gamecards/20/?border=1")
    await page.locator("#back").click()
    await page.locator(".enqueue").click()
    assert.deepEqual(await page.evaluate(()=>values.get("prefs1:11").queue),["20"])
    await page.locator(".star").click()
    assert.equal(await page.locator("#badgeLink").count(),0)
    await page.locator("#body input[type=checkbox]").check()
    await page.locator("#back").click()
    assert.deepEqual(await page.evaluate(()=>values.get("prefs1:11").folders[0].ids),["20"])
    await page.evaluate(()=>watchers.get("prefs1:11")("prefs1:11",null,{folders:[],hidden:[]},true))
    assert.equal(await page.locator(".star.on").count(),0)
    // 模拟重开页面，保留脚本管理器内的数据。
    const reopen=async account=>{
      const saved=await page.evaluate(()=>[...values])
      await page.reload()
      await page.evaluate(([id,entries])=>{
        for(const [key,value] of entries) values.set(key,value)
        unsafeWindow.g_steamID=id
      },[account,saved])
      await inject()
      await page.locator(".make").waitFor()
    }
    await reopen("11")
    assert.equal(await page.locator(".enqueue.on").count(),1)
    assert.equal(await page.locator(".star.on").count(),1)
    // 模拟 Steam 只更新游戏对象与总数，没有 AJAX 事件。两包刚好用完宝石。
    await page.evaluate(()=>{
      unsafeWindow.CBoosterCreatorPage.sm_rgBoosterData[30]={name:"Second",appid:30,price:900}
      document.querySelector("select").add(new Option("Second","30"))
    })
    await page.locator(".enqueue:not(.on)").click()
    await page.locator("#queue").click()
    await page.locator("#queueStart").click()
    await page.locator("#confirmQueue").click()
    await page.locator("#queueStatus").filter({hasText:"制作完成"}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.calls),[[20,2],[30,2]])
    assert.equal(await page.locator("#balance").innerText(),"0 宝石")
    await reopen("22")
    assert.equal(await page.locator("#queueCount").innerText(),"0")
    assert.equal(await page.locator(".star.on").count(),0)
    await page.locator(".make").click()
    assert.deepEqual(await page.evaluate(()=>window.calls),[])
    await page.locator("#confirmCraft").click()
    await page.getByText("冷却中").waitFor()
    assert.deepEqual(await page.evaluate(()=>window.calls),[[20,2]])
    assert.equal(await page.locator("#balance").innerText(),"900 宝石")
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
