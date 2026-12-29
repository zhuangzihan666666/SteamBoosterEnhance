const fs = require("node:fs")
const path = require("node:path")
const root = path.resolve(__dirname,"..")
const source = file => fs.readFileSync(path.join(root,file),"utf8").replace(/\r\n/g,"\n").trimEnd()
const repo="zhuangzihan666666/SteamBoosterEnhance"
const output = "dist/SteamBoosterEnhance.user.js"

function build() {
  // 与扩展共用版本、匹配地址和加载顺序，避免两种发布形式的业务规则分叉。
  const manifest=JSON.parse(source("extension/manifest.json"))
  const url="https://raw.githubusercontent.com/"+repo+"/main/"+output
  const matches=new Set(manifest.content_scripts.flatMap(group=>group.matches))
  const metadata=[
    ["name",manifest.name],["namespace","https://github.com/"+repo],
    ["version",manifest.version],["description",manifest.description],
    ["homepageURL","https://github.com/"+repo],["supportURL","https://github.com/"+repo+"/issues"],
    ["updateURL",url],["downloadURL",url],
    ...[...matches].map(pattern=>["match",pattern]),
    ["run-at","document-idle"],["noframes",""],
    ...["unsafeWindow","GM_listValues","GM_getValue","GM_setValue","GM_deleteValue","GM_addValueChangeListener"]
      .map(grant=>["grant",grant])
  ]
  const lines=["// ==UserScript==",
    ...metadata.map(([key,value])=>("// @"+key.padEnd(14)+value).trimEnd()),
    "// ==/UserScript==","","// 由 npm run build:userscript 生成，请修改源文件后重新构建。",
    '(() => {','"use strict"','if (document.getElementById("steam-card-pack-panel")) return',
    source("userscript/storage.js"),";"]
  for(const group of manifest.content_scripts) {
    // 仅 Steam 桥接代码需要访问页面的全局对象。其余模块与脚本存储都留在私有作用域。
    if(group.world==="MAIN") lines.push(";(window => {")
    for(const file of group.js) {
      const code=source("extension/"+file).replace(/^if\s*\(typeof module\b.*module\.exports\s*=.*$/gm,"")
      lines.push("// extension/"+file,code.trimEnd(),";")
    }
    if(group.world==="MAIN") lines.push("})(unsafeWindow);")
  }
  return [...lines,"})()",""].join("\n")
}
if(require.main===module) {
  const file=path.join(root,output)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const script=build()
  fs.writeFileSync(file,script)
  // 旧版篡改猴仍从原文件名检查更新。两条路径返回同一份完整脚本，元数据只指向新地址。
  fs.writeFileSync(path.join(root,"dist/SteamCardPack.user.js"),script)
  console.log(output)
}
module.exports=build
