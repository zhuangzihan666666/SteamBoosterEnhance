// 图标路径为本地常量，所有来自 Steam 的名称和价格均通过 textContent 写入。
const paths = {
  cards:"M5 17 2.7 7.6a2 2 0 0 1 1.5-2.4L14 3 M10 6.5h9a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z M14.5 11l2.5 3.2-2.5 3.3-2.5-3.3z",
  gem:"M2 9l5-6h10l5 6-10 12z M2 9h20 M8 9l4-6 4 6-4 12z",
  refresh:"M20 10a8 8 0 1 0-2 8 M20 4v6h-6",
  grid:"M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  archive:"M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  star:"M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3L2.8 9.7l6.4-.9z",
  hide:"M3 3l18 18 M10 5.5Q17 4 22 12l-2.5 3.2 M6 6l-4 6q6 10 15 6 M10 10a3 3 0 0 0 4 4",
  eye:"M2 12q10-14 20 0-10 14-20 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  folder:"M2 6q0-2 2-2h5l2 2h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2z M2 9h20",
  manage:"M3 7h4m6 0h8M3 17h8m6 0h4 M13 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M17 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  filter:"M3 6h18 M6 12h12 M9 18h6",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  close:"M6 6l12 12 M6 18L18 6",
  external:"M5 19 19 5M6 5h13v13",
  queue:"M4 6h16M4 12h9M4 18h9M16 12l5 3-5 3z",
  enqueue:"M4 6h16M4 12h8M4 18h8M18 12v8M14 16h8",
  queued:"M4 6h16M4 12h8M4 18h8M14 16l3 3 5-6",
  up:"M6 15l6-6 6 6",
  down:"M6 9l6 6 6-6", left:"M15 6l-6 6 6 6", right:"M9 6l6 6-6 6"
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
const panelMarkup = `
<style>${panelStyles}</style>
<section id="main" aria-label="补充包行情">
  <header>
    <span class="app-icon">${icon("cards")}</span>
    <div class="heading">
      <h2 id="panelTitle">补充包行情</h2>
      <div class="metrics">
        <span>${icon("gem")}<span id="balance"></span></span>
        <a id="sack" target="_blank" rel="noopener"></a>
      </div>
    </div>
    <span class="search">${icon("search")}<input type="search" placeholder="搜索游戏名或 AppID" id="query" aria-label="搜索游戏"></span>
    <button id="refresh" class="primary">${icon("refresh")}刷新本页</button>
  </header>
  <div id="craftNotice" role="alert" class="warn"></div>
  <div class="tools">
    <nav aria-label="游戏分类">
      <button id="all">${icon("grid")}全部游戏<b id="allCount"></b></button>
      <button id="delisted">${icon("archive")}已下架<b id="delistedCount"></b></button>
      <button id="hidden">${icon("hide")}已隐藏<b id="hiddenCount"></b></button>
    </nav>
    <div class="group">
      <span class="pick">${icon("folder")}<select id="folders" aria-label="切换收藏夹"></select>${icon("down")}</span>
      <button id="manage" title="管理收藏夹" aria-label="管理收藏夹">${icon("manage")}</button>
    </div>
    <button id="queue" aria-controls="queuePage" aria-expanded="false">${icon("queue")}制作队列<b id="queueCount">0</b></button>
    <label class="right">仅可制作<input type="checkbox" role="switch" id="ready"></label>
  </div>
  <section id="queuePage" aria-label="制作队列" hidden>
    <div class="line queue-heading">
      <button id="queueBack">${icon("left")}返回行情</button>
      <button class="primary right" id="queueStart">${icon("queue")}一键制作</button>
      <button class="right" id="queueStop" hidden>停止制作</button>
    </div>
    <label id="queueGemChoice" hidden><input type="checkbox" id="queueRestricted"><span id="queueGemText"></span></label>
    <div id="queueStatus" role="status"></div>
    <ol id="queueRows" class="list"></ol>
  </section>
  <div class="list">
    <div class="profit-tools" role="group" aria-label="利润筛选与排序">
      <div class="group filters">
        <span class="caption">${icon("filter")}筛选</span>
        <button id="openFilter" aria-pressed="false">拆包价差 <b id="openCount"></b></button>
        <button id="craftFilter" aria-pressed="false">制包价差 <b id="craftCount"></b></button>
      </div>
      <div class="group right sorts">
        <span class="caption">按利润排序</span>
        <button id="openSort" aria-pressed="false">拆包利润 <span id="openArrow"></span></button>
        <button id="craftSort" aria-pressed="false">制包利润 <span id="craftArrow"></span></button>
      </div>
      <div class="group right compact-sort">
        <span class="caption">排序</span>
        <span class="pick"><select id="sortField" aria-label="排序依据"></select>${icon("down")}</span>
        <button id="sortDirection" aria-label="反转排序"></button>
      </div>
    </div>
    <div class="scroll" id="grid"><table><thead><tr id="head"></tr></thead><tbody id="rows"></tbody></table></div>
    <footer>
      <div class="progress"><span id="note" role="status">正在读取制作器…</span><progress id="loaded" aria-label="全库行情加载进度"></progress></div>
      <span id="parallel"></span>
      <button id="retryFailed" hidden>重试失败项</button>
      <button id="batch">暂停自动加载</button>
      <div class="group right pages">
        <span id="total"></span>
        <button id="prev" aria-label="上一页">${icon("left")}</button><span id="page"></span><button id="next" aria-label="下一页">${icon("right")}</button>
      </div>
    </footer>
  </div>
  <div id="fee-note">
    <span>拆包价差 · 三张普通卡按最低买单扣费后的实收高于买包价</span>
    <span>制包价差 · 卖包扣费后的实收高于制作成本</span>
    <span>* 表示采用默认费率估算</span>
  </div>
</section>
<dialog id="detail" aria-labelledby="title">
  <header><h2 id="title"></h2><button id="back" class="right" aria-label="关闭浮窗">${icon("close")}</button></header>
  <div id="body"></div>
</dialog>
`
