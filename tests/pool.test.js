const test=require("node:test")
const assert=require("node:assert/strict")
const MarketPool=require("../extension/pool")

test("同批限流只降一次，支持秒数和日期，冷却到期后恢复原队列", async t=>{
  let now=Date.UTC(2026,1,1), resumed=0, sent=0
  t.mock.method(Date,"now",()=>now)
  const pool=new MarketPool(done=>{if(done) resumed++},async()=>{
    sent++
    return new Response("",{status:429,headers:{"Retry-After":"80"}})
  })
  t.after(()=>clearTimeout(pool.timer))
  const results=await Promise.allSettled([1,2,3].map(()=>pool.request("/",()=>true)))
  assert.ok(results.every(r=>r.status==="rejected"))
  assert.equal(sent,1)
  assert.equal(pool.limit,2)
  assert.equal(pool.until,now+80000)
  pool.throttle(new Date(now+90000).toUTCString())
  assert.equal(pool.until,now+90000)
  assert.equal(pool.limit,2)
  now+=90000
  pool.pump()
  assert.equal(resumed,1)
  assert.equal(pool.until,0)
  pool.throttle(null)
  assert.equal(pool.limit,1)
  assert.equal(pool.until,now+120000)
})

test("连续成功 12 次才提升一级，并发上限为 4", async t=>{
  let now=Date.UTC(2026,1,1)
  t.mock.method(Date,"now",()=>now)
  const pool=new MarketPool(()=>{},async()=>new Response("ok"))
  pool.limit=1
  for(let i=1;i<=48;i++){
    now+=3000
    await pool.request("/",()=>true)
    assert.equal(pool.limit,Math.min(4,1+Math.floor(i/12)))
  }
})

test("HTTP 200 但解析失败时降低并发，不计为成功",async t=>{
  let now=Date.UTC(2026,1,1)
  t.mock.method(Date,"now",()=>now)
  const pool=new MarketPool(()=>{},async()=>new Response("<html>error</html>"))
  for(let i=0;i<3;i++){
    now+=3000
    await assert.rejects(pool.request("/",()=>true,()=>{throw Error("无行情")}),/无行情/)
  }
  assert.equal(pool.limit,2)
  assert.equal(pool.successes,0)
  assert.ok(pool.nextStart>=now+10000)
})
