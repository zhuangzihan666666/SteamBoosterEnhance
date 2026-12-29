const test = require("node:test")
const assert = require("node:assert/strict")
const market = require("../extension/market")
const html = (data,queryKey) => JSON.stringify(JSON.stringify({state:{data,dataUpdateCount:1},queryKey}))
const row = (ask,currency=23) => ({ask,currency})

test("整套同币种均价，不按销量加权，缺价、缺卡或币种不同不混算",()=>{
  assert.deepEqual(market.mean([{...row(10),count:200},row(25)],2),row(17.5))
  assert.equal(market.mean([row(20)],2),null)
  assert.equal(market.mean([row(20),row(null)],2),null)
  assert.equal(market.mean([row(10),row(10,1)],2),null)
})

test("按 1000 宝石折算，保留中间精度",()=>{
  assert.deepEqual(market.cost(462,row(423)),row(195.426))
  assert.equal(market.cost(462,null),null)
})

test("本地化价格和空价格",()=>{
  assert.equal(market.cents("1.234,56€"),123456)
  assert.equal(market.cents("¥ 1,200"),120000)
  assert.equal(market.cents("¥ 4.2"),420)
  assert.equal(market.cents("—"),null)
})

test("兼容两类闪亮后缀，识别截断和错误游戏",()=>{
  const results=["A","B (Foil)","C (Foil Trading Card)","D Booster Pack"].map(name=>({
    strHash:"730-"+name,eCurrency:23,cSellOrders:5,strMinSellSubtotal:"¥ 0.23"
  }))
  const source=html({pages:[{results,eResult:1,total_count:5}]},["market_search"])
  const result=market.results(source,"730")
  assert.deepEqual(Object.values(result.groups).map(a=>a.length),[1,2,1,0])
  assert.equal(result.partial,true)
  assert.throws(()=>market.results(source,"440"))
  assert.throws(()=>market.results("<html>error</html>","730"))
})

test("订单簿没有买单时显示暂无，不用零替代",()=>{
  const source=html({eCurrency:23,cSellOrders:13,amtMinSellOrder:20},["market","orderbook"])
  assert.deepEqual(market.order(source),{currency:23,bid:null,count:13,ask:20})
  assert.throws(()=>market.order("error"))
})

test("只在整款游戏无结果或物品明确停售时判定下架",()=>{
  assert.equal(market.results("<div>No Listings Found</div>","730").delisted,true)
  assert.equal(market.results("No Listings Found","730","foil").delisted,false)
  const empty=html({pages:[{eResult:1,total_count:0,results:[]}]},["market_search"])
  assert.equal(market.results(empty,"730").delisted,true)
  assert.throws(()=>market.results("<script>No Listings Found</script>","730"))
  assert.equal(market.order("此物品再也无法在社区市场上购买或出售。").delisted,true)
  assert.equal(market.order("This item can no longer be bought or sold on the Community Market.").delisted,true)
  assert.throws(()=>market.order("HTTP 429"))
})

test("均价、成本、日元和未知币种均显示两位小数",()=>{
  assert.equal(market.format(market.mean([row(10),row(11)],2)),"¥0.11")
  assert.equal(market.format(market.cost(462,row(423))),"¥1.95")
  assert.match(market.format(row(10400,8)),/104\.00/)
  assert.match(market.format(row(123,999)),/1\.23/)
})

test("背景独立分类与等权均价，不混入套卡或使用卡牌边框筛选",()=>{
  const results=["Profile Background","Rare Profile Background","Trading Card"].map((type,i)=>({
    strHash:"730-Item "+i,asset_description:{type:"Game "+type},
    cSellOrders:i+1,eCurrency:23,strMinSellSubtotal:["0.11","0.49","0.25"][i]
  }))
  const {groups}=market.results(html({pages:[{eResult:1,total_count:3,results}]},["market_search"]),"730")
  assert.equal(groups.normal.length,1)
  assert.deepEqual(market.mean(groups.background,2),row(30))
  assert.match(market.search(730),/item_class_3/)
  assert.doesNotMatch(market.search(730,"background"),/cardborder|item_class_[25]/)
})
