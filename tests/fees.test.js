const test=require("node:test")
const assert=require("node:assert/strict")
const fees=require("../extension/fees")
const config=fees.wallet({wallet_currency:23,wallet_market_minimum:7,wallet_currency_increment:1})

test("低价分别扣最低费，两档百分比及跳档按买家总价反推",()=>{
  assert.equal(fees.received(20,config),null)
  assert.equal(fees.received(21,config),7)
  assert.equal(fees.received(31,config),17)
  assert.equal(fees.received(107,config),91)
  assert.equal(fees.received(250,config),219)
  assert.equal(fees.received(1150,config),1000)
  for(let bid=21;bid<=3000;bid++){
    const net=fees.received(bid,config)
    assert.ok(fees.gross(net,config)<=bid && fees.gross(net+1,config)>bid)
  }
})

test("库存页钱包最小值和价格步长优先，不使用余额",()=>{
  const wallet=fees.fromInventory('var g_rgWalletInfo = {"wallet_currency":8,"wallet_market_minimum":100,"wallet_currency_increment":100,"wallet_balance":10000};')
  assert.equal(fees.received(900,wallet),700)
  assert.equal(wallet.wallet_balance,undefined)
  assert.equal(fees.policy(wallet,23),null)
  assert.equal(fees.policy(null,23).estimate,true)
})

function evaluate({ask=50,bid=45,min=31,sack=25,missing=false,currency=23,count=5}={}) {
  const groups={pack:[{hash:"pack"}],normal:Array.from({length:count},(_,i)=>({hash:String(i)}))}
  const get=hash=>hash==="pack"?{ask,bid,currency:23}:hash==="4" && missing?null:{bid:hash==="4"?min:60,currency}
  return fees.evaluate(groups,1200,{ask:sack,currency:23},config,get)
}
test("两种价差独立判断，严格大于且按单卡扣费，等价不亮标",()=>{
  const both=evaluate()
  assert.equal(both.open.net,17)
  assert.equal(both.open.profit,1)
  assert.equal(both.craft.profit,1)
  assert.equal(evaluate({sack:24,bid:43}).craft.profit,0.2)
  assert.equal(both.craft.net,31)
  assert.equal(evaluate({ask:51}).open,undefined)
  assert.equal(evaluate({bid:44}).craft,undefined)
  assert.equal(evaluate({min:29}).open,undefined)
  assert.equal(evaluate({sack:26}).craft,undefined)
})
test("缺卡、缺单、跨币种时不误标，已知一张低价即可排除",()=>{
  assert.equal(evaluate({count:4}).open,undefined)
  assert.equal(evaluate({min:null}).open,undefined)
  assert.equal(evaluate({currency:1}).open,undefined)
  assert.equal(evaluate({missing:true}).next,"4")
  assert.equal(evaluate({missing:true,ask:200}).next,undefined)
  assert.ok(evaluate({missing:true}).craft)
})
