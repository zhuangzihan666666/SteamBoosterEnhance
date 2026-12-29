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
