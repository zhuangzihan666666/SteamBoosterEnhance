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
if(typeof module!=="undefined") module.exports=MarketPool
