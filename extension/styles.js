// 样式仅写入面板的 Shadow DOM，避免修改 Steam 原有的表格和控件。
const panelStyles = `
:host {
  all:initial;
  display:block;
  clear:both;
  container-type:inline-size;
  width:calc(100% - 32px);
  max-width:1340px;
  margin:30px auto 55px;
  color-scheme:light dark;
  --canvas:#f2f2f7;
  --surface:#fff;
  --text:#1c1c1e;
  --secondary:#60616a;
  --line:#3c3c431f;
  --fill:#7676801a;
  --hover:#76768026;
  --selected:#fff;
  --accent:#0064d7;
  --tint:#007aff16;
  --primary:#006de6;
  --green:#087a42;
  --purple:#7840be;
  --orange:#a95400;
  --red:#c02a25;
  --shadow:0 1px 3px #0000000a,0 0 0 1px #00000008;
  --glass:#ffffffb8;
  --gutter:24px;
}
@media (prefers-color-scheme:dark) {
  :host {
    --canvas:#1c1c1e;
    --surface:#29292c;
    --text:#f5f5f7;
    --secondary:#b4b4be;
    --line:#e5e5ef21;
    --fill:#aaaab31f;
    --hover:#aaaab331;
    --selected:#535358;
    --accent:#64b0ff;
    --tint:#0a84ff30;
    --green:#55dc8c;
    --purple:#ca9aff;
    --orange:#ffb34a;
    --red:#ff8079;
    --shadow:0 1px 3px #0002,0 0 0 1px #ffffff0d;
    --glass:#434348b8;
  }
}
*,*::before,*::after { box-sizing:border-box }
[hidden] { display:none!important }
#main,dialog {
  font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
  font-variant-numeric:tabular-nums;
  text-align:left;
  color:var(--text);
  background:var(--canvas);
  border:1px solid #ffffff26;
  border-radius:26px;
  box-shadow:0 16px 48px #0002;
  padding:var(--gutter);
}
svg { width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle;flex:none }
button,input,select {
  font:inherit;
  color:inherit;
  background:var(--fill);
  border:0;
  border-radius:22px;
  min-height:36px;
  padding:6px 14px;
  min-width:0;
}
button,select,label,input[type=checkbox] { cursor:pointer }
button {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:6px;
  white-space:nowrap;
  font-weight:500;
}
button:disabled { opacity:.4;cursor:default }
:focus-visible { outline:3px solid var(--accent);outline-offset:2px }
button.primary { background:var(--primary);color:white;font-weight:600;padding-inline:17px }
a { color:var(--accent);text-decoration:none }
a:hover { text-decoration:underline;text-underline-offset:3px }
header,.metrics,.metrics>span,.tools,nav,.group,label,.profit-tools,.caption,footer,.line,#fee-note {
  display:flex;
  align-items:center;
  gap:10px;
}
header,.tools,.metrics,.profit-tools,footer,.line,#fee-note { flex-wrap:wrap }
.right,.search { margin-left:auto }
header { gap:14px }
.app-icon {
  display:grid;
  place-items:center;
  width:54px;
  height:54px;
  color:white;
  border-radius:14px;
  background:linear-gradient(155deg,#5ccaff,#007aff 60%,#0053d9);
  box-shadow:inset 0 1px 2px #ffffff9c,0 3px 8px #007aff30;
}
.app-icon svg { width:34px;height:34px;stroke-width:1.55 }
h2 { margin:0;font-size:26px;line-height:1.25;letter-spacing:-.5px;font-weight:700 }
.metrics { color:var(--secondary);font-size:13px;gap:4px 12px;margin-top:4px }
.metrics>span { gap:5px;font-weight:600;color:var(--accent) }
.metrics svg { width:16px;height:16px }
#sack { color:inherit;border-left:1px solid var(--line);padding-left:12px }
#sack::after { content:" ↗" }
.search,.pick { display:inline-flex;position:relative;align-items:center }
.search svg,.pick>svg { position:absolute;z-index:1;pointer-events:none;left:12px;color:var(--secondary) }
.pick>svg:last-child { left:auto;right:11px;width:14px }
#query { padding-left:36px;width:100% }
.search { width:clamp(220px,23cqi,310px) }
#query,#refresh { min-height:40px }
input::placeholder { color:var(--secondary);opacity:1 }
select { appearance:none;padding-right:32px;max-width:175px;text-overflow:ellipsis }
#folders { padding-left:36px }
#folders:has(option:checked:not([value=""])) { background:var(--tint);color:var(--accent) }
option { background:var(--surface);color:var(--text) }

/* 让浏览器负责弹层定位、键盘导航和点击外部收起。旧版浏览器继续使用系统菜单。 */
@supports (appearance:base-select) {
  .pick select,.pick select::picker(select) { appearance:base-select }
  .pick select { align-items:center;white-space:nowrap;overflow:hidden }
  .pick select::picker-icon { display:none }
  #folders { width:140px }
  #sortField { width:124px }
  .pick:has(select:open)>svg,.pick:has(#folders option:checked:not([value=""]))>svg { color:var(--accent) }
  .pick select:open+svg { transform:rotate(180deg) }
  .pick select:open { box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 50%,transparent) }
  .pick select::picker(select) {
    width:min(222px,calc(100vw - 24px));
    max-height:min(360px,50dvh);
    margin-block:7px;
    padding:6px;
    border:1px solid var(--line);
    border-radius:17px;
    background:var(--surface);
    color:var(--text);
    box-shadow:0 12px 32px #0003,0 2px 6px #0001;
    font:inherit;
    overflow:auto;
    overscroll-behavior:contain;
    scrollbar-width:thin;
  }
  #sortField::picker(select) { width:min(176px,calc(100vw - 24px)) }
  .pick option {
    display:flex;align-items:center;gap:10px;
    min-height:38px;padding:8px 11px;border-radius:11px;
    background:transparent;color:var(--text);
    white-space:normal;overflow-wrap:anywhere;cursor:pointer;
  }
  .pick option svg { width:17px;height:17px;color:var(--secondary) }
  .pick option:hover { background:var(--hover) }
  .pick option:checked { background:var(--tint);color:var(--accent);font-weight:600 }
  .pick option:checked svg { color:inherit }
  .pick option:focus-visible { outline:2px solid var(--accent);outline-offset:-2px }
  .pick option::checkmark {
    content:"";order:1;margin-left:auto;flex:none;
    width:7px;height:12px;border:solid currentColor;border-width:0 2px 2px 0;
    transform:translate(-3px,-1px) rotate(45deg);
  }
  /* 将预设入口与自建收藏夹分开，排序菜单则将利润放在一组。 */
  #folders option:nth-child(3),#sortField option[value="open"] { position:relative;margin-top:9px }
  #folders option:nth-child(3)::before,#sortField option[value="open"]::before {
    content:"";position:absolute;inset:-5px 10px auto;height:1px;background:var(--line)
  }
}

/* 分段选择和收藏控件使用轻薄材质，数据列表保持实色。 */
.tools { margin:22px 0 16px;gap:12px 18px }
nav { padding:3px;gap:2px;background:var(--fill);border-radius:24px }
nav button { background:transparent;min-height:32px;padding:4px 15px }
nav button.active { background:var(--selected);box-shadow:0 2px 5px #0002,0 0 0 1px #00000008 }
nav svg { width:16px;height:16px }
nav .active svg,nav .active b { color:var(--accent) }
@media (prefers-color-scheme:dark) {
  nav .active svg,nav .active b { color:inherit }
}
b { font-size:13px;font-weight:600 }
nav b { color:var(--secondary) }
.group { gap:8px }
#manage,#folders,.pages button { background:var(--glass);backdrop-filter:blur(16px) saturate(150%);box-shadow:var(--shadow) }
#manage,#back,#prev,#next,#sortDirection,.star,.hide,.enqueue,.queue-row button { width:36px;height:36px;padding:0;border-radius:50%;flex:none }
#manage,.pages button { color:var(--accent) }
input[type=checkbox] { margin:0;padding:0;min-height:0;width:20px;height:20px;flex:none;accent-color:var(--primary) }
#ready { appearance:none;width:44px;height:26px;padding:2px;background:#84848e73 }
#ready::after {
  content:"";
  display:block;
  width:22px;
  height:22px;
  background:white;
  border-radius:50%;
  box-shadow:0 1px 4px #0003;
}
#ready:checked { background:#30b859 }
#ready:checked::after { transform:translateX(18px) }
.list { border-radius:18px;background:var(--surface);box-shadow:var(--shadow) }
#main.in-queue > :is(.tools,.list,#fee-note),#main.in-queue :is(.search,#refresh) { display:none }
#queue,.enqueue.on,.queue-row.current { color:var(--accent);background:var(--tint) }
#queueCount { padding-inline:3px }
#queueStop,.queue-row .remove { color:var(--red) }
#queuePage { margin-top:20px }
#queueGemChoice,#queueStatus { margin-top:12px;color:var(--secondary);font-size:13px }
#queueRows { margin:14px 0 0;padding:0;list-style:none;overflow:hidden }
#queueRows>li { padding:14px 18px }
#queueRows>li+li { border-top:1px solid var(--line) }
.queue-row { display:grid;grid-template-columns:28px minmax(0,1fr) auto auto;gap:16px;align-items:center }
.queue-name,.queue-preview { overflow-wrap:anywhere }
.queue-row .group { gap:6px }
.queue-row .group button { background:transparent }
.queue-preview { max-height:35vh;overflow:auto;margin:14px 0;padding:8px 12px 8px 40px;background:var(--surface);border-radius:14px }
.queue-preview li { padding:5px 0 }
.profit-tools,footer { padding:14px 18px;font-size:13px }
.caption { gap:5px;color:var(--secondary);margin-right:4px }
.profit-tools button { min-height:32px;padding:4px 12px;background:var(--fill) }
.filters b { color:var(--secondary) }
.profit-tools button[aria-pressed=true] { background:var(--tint);color:var(--accent);box-shadow:inset 0 0 0 1px currentColor }
.filters [aria-pressed=true] b { color:inherit }
.sorts span:not(.caption) { font-size:16px;line-height:1 }
.sorts button { background:transparent }
.compact-sort { display:none }

.scroll { overflow:auto }
table { border-spacing:0;width:100%;white-space:nowrap }
td,th { text-align:right;padding:12px 8px;border-bottom:1px solid var(--line) }
th { background:var(--fill);color:var(--secondary);font-size:13px;font-weight:500;padding-block:4px }
td:first-child,th:first-child { text-align:left;padding-left:20px }
td:last-child,th:last-child { padding-right:20px }
td:first-child { white-space:normal;overflow-wrap:anywhere;min-width:180px;max-width:300px }
#grid :is(td,th):nth-child(n+9) { text-align:center;width:52px }
#grid th:first-child { width:28% }
th button,.price,.star,.hide,.enqueue { background:transparent;padding:4px;min-height:32px }
th button.active,.price { color:var(--accent) }
.game-link { color:inherit;font-size:15px;font-weight:600 }
.game-link:hover,#sack:hover { color:var(--accent) }
.exchange-link {
  display:inline-block;
  margin-left:8px;
  padding:1px 5px;
  vertical-align:middle;
  border-radius:5px;
  background:var(--fill);
  color:var(--secondary);
  font-size:11px;
  font-weight:600;
}
.price { min-width:58px;font-weight:600;justify-content:flex-end }
.price.unavailable { color:var(--secondary);font-weight:400 }
.star,.hide,.enqueue { color:var(--secondary) }
.star.on { color:#ffad00 }
.star.on svg { fill:currentColor }
.state { font-size:13px;font-weight:600 }
.state.warn::before { content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:currentColor;margin-right:6px;vertical-align:2px }
.make { min-height:32px;padding:4px 12px;font-weight:600;background:color-mix(in srgb,currentColor 11%,transparent) }
.state small { max-width:150px;white-space:normal;overflow-wrap:anywhere }
small,.muted,footer,#fee-note { color:var(--secondary);font-weight:400 }
small { display:block;font-size:12px;margin-top:3px }
.ok,.open-profit { color:var(--green) }
.warn { color:var(--orange) }
.craft-profit { color:var(--purple) }
/* AppID、时间、买单进度和利润共用一行。隔离内容宽度，避免加载时撑宽首列，导致游戏名反复换行。 */
.game-meta { container-type:inline-size;display:flex;align-items:center;gap:5px;white-space:nowrap;margin-top:3px;min-height:21px }
.game-meta small { margin:0 }
.game-meta>* { min-width:0;overflow:hidden;text-overflow:ellipsis }
.game-meta .checking { flex:none;color:var(--accent);cursor:help }
.game-meta span { flex:none;font-size:12px;font-weight:600;padding:1px 5px;border-radius:6px;cursor:help;background:color-mix(in srgb,currentColor 11%,transparent) }
.game-meta:has(span+span) span { max-width:calc(50% - 5px) }
@container (max-width:270px) {
  .game-meta span { font-size:11px;padding-inline:3px }
}
#rows td.empty { text-align:center;max-width:none;width:auto;padding:42px 16px }
footer { gap:12px }
footer button { color:var(--accent);min-height:32px }
.progress { max-width:430px;overflow-wrap:anywhere }
progress { display:block;appearance:none;width:100%;height:4px;margin-top:6px;border:none }
progress::-webkit-progress-bar { background:var(--fill);border-radius:4px }
progress::-webkit-progress-value { background:var(--accent);border-radius:4px }
#total { margin-right:8px }
#page { min-width:44px;text-align:center;color:var(--text) }
#fee-note { margin:16px 4px 0;font-size:12px;gap:4px 24px }

/* 浮窗在顶层显示，按视口宽度适配，不受制作器内容宽度限制。 */
#detail { padding:0;width:min(760px,94vw);max-width:none;max-height:90dvh;overflow:auto;box-shadow:0 24px 100px #0005 }
#detail::backdrop { background:#090d1859;backdrop-filter:blur(6px) }
#detail header { padding:20px 22px 0;flex-wrap:nowrap }
#title { font-size:20px;overflow-wrap:anywhere }
#detail section { padding:16px 22px }
#badgeLink {
  display:inline-flex;
  align-items:center;
  gap:6px;
  padding:7px 14px;
  border-radius:22px;
  background:var(--tint);
  font-weight:600;
  white-space:nowrap;
}
#badgeLink svg { width:15px;height:15px;stroke-width:2 }
#detail:has(form,.craft) { width:min(500px,94vw) }
.craft { overflow-wrap:anywhere }
.craft strong { font-size:17px }
.craft .line { margin-top:20px }
.craft label:first-of-type { border-radius:12px 12px 0 0 }
.craft label:last-of-type { border-radius:0 0 12px 12px }
.craft label+small,#craftNotice:not(:empty) { margin-top:10px }
.craft label:has(:disabled) { color:var(--secondary);cursor:default }
.craft input { margin:0;min-height:0;accent-color:var(--primary);flex:none }
.craft small:empty { display:none }
#detail label,p.line { margin:0;background:var(--surface);padding:12px 14px;overflow-wrap:anywhere;border-bottom:1px solid var(--line) }
#detail :is(label,p.line):first-child { border-radius:14px 14px 0 0 }
#detail :is(label,p.line):has(+form) { border-radius:0 0 14px 14px;border-bottom:none }
#detail :is(label,p.line):first-child:has(+form) { border-radius:14px }
p.line span { flex:1;min-width:80px }
p.line button { color:var(--accent);background:transparent;padding-inline:6px }
p.line button:last-child { color:var(--red) }
#detail form:not(:first-child) { margin-top:16px }
#detail input[type=text] { flex:1;min-width:110px }
#detail .scroll { max-height:55dvh;background:var(--surface) }
#detail th { position:sticky;top:0;background:var(--canvas);padding-block:10px }

@media (hover:hover) {
  button:enabled:hover,select:hover,#manage:hover,#folders:hover,.pages button:enabled:hover { background-color:var(--hover) }
  button.primary:hover:enabled { background-color:#005fc9 }
  #badgeLink:hover { background:color-mix(in srgb,var(--accent) 20%,transparent);text-decoration:none }
  .make:enabled:hover { background:color-mix(in srgb,currentColor 20%,transparent) }
  nav button.active:hover { background:var(--selected) }
  tbody tr:hover { background:color-mix(in srgb,var(--accent) 4%,transparent) }
  .price:enabled:hover,.star:hover,.hide:hover,.enqueue:hover,.exchange-link:hover,.queue-row .group button:enabled:hover { background:var(--tint);color:var(--accent);text-decoration:none }
  .star:enabled:hover { color:var(--orange) }
}
@container (max-width:1100px) {
  #main { --gutter:16px }
  td,th { padding-inline:5px }
  td:first-child,th:first-child { padding-left:14px }
  td:last-child,th:last-child { padding-right:14px }
  nav button { padding-inline:11px }
}
/* 窄窗口与页面放大时把每款游戏分行展示，报价与排序沿用同一组列定义。 */
@container (max-width:990px) {
  .compact-sort { display:flex }
  .sorts,#grid thead { display:none }
  #grid table,#rows { display:block }
  #grid tr {
    display:grid;
    grid-template-columns:repeat(4,minmax(0,1fr));
    padding:16px;
    gap:14px 8px;
    border-block:1px solid var(--line);
  }
  #grid tr+tr { border-top:0 }
  #grid td,#grid td:first-child,#grid td:nth-child(n+9) {
    width:auto;
    min-width:0;
    max-width:none;
    text-align:left;
    border:0;
    padding:0;
    white-space:normal;
    overflow-wrap:anywhere;
  }
  /* 操作按钮与名称同占首行，右侧预留队列、收藏、隐藏三枚按钮的宽度。 */
  #grid td:first-child { grid-area:1/1/2/-1;padding-right:126px }
  #grid td:nth-child(n+9) { grid-area:1/4;justify-self:end }
  #grid td:nth-last-child(3) { margin-right:84px }
  #grid td:nth-last-child(2) { margin-right:42px }
  #grid td.state { grid-column:3/5 }
  #grid td[data-label]::before { content:attr(data-label);display:block;font-size:12px;color:var(--secondary);margin-bottom:4px }
  #grid td.empty { grid-area:auto/1/auto/-1;text-align:center;padding:28px 0 }
  .price { padding:0;min-width:0;max-width:100%;min-height:32px;white-space:normal;text-align:left }
  .state small { max-width:none }
  .tools { gap:12px }
  #folders { max-width:145px }
}
/* 中等宽度留出独立的游戏名行，六项数值仍可逐列比较。 */
@container (680px <= width <= 990px) {
  #grid tr { grid-template-columns:repeat(6,minmax(0,1fr)) minmax(110px,1.5fr);gap:10px 8px }
  #grid td:nth-child(n+9) { grid-area:1/7 }
  #grid td[data-label] { line-height:32px }
  #grid td[data-label]::before { line-height:1.45 }
  #grid td.state { grid-column:7;align-self:center }
}
@container (max-width:780px) {
  .search { order:1;width:100% }
  #refresh { margin-left:auto }
  nav { width:100% }
  nav button { flex:auto;padding-inline:6px }
  .tools { margin:14px 0 }
  .pages { margin-inline:auto }
  .profit-tools,footer { padding:12px }
}
@container (max-width:580px) {
  #queueRows>li { padding:12px }
  .queue-row { grid-template-columns:18px minmax(0,1fr) auto;gap:6px }
  .queue-row .group { grid-area:2/2/3/4;justify-self:end }
  .queue-heading button { padding-inline:10px }
  #main { --gutter:12px;border-radius:20px }
  header { gap:10px }
  h2 { font-size:21px }
  .app-icon { width:42px;height:42px;border-radius:11px }
  .app-icon svg { width:27px;height:27px }
  .heading { flex:1;min-width:0 }
  .metrics { gap:2px 6px;font-size:12px }
  #sack { border:0;padding:0 }
  #refresh { font-size:0;gap:0;padding:0;width:40px }
  nav svg { display:none }
  nav button,b { font-size:12px }
  nav button { gap:4px;white-space:normal;flex-wrap:wrap }
  label { font-size:13px;gap:6px }
  .tools { gap:10px 6px }
  #folders { max-width:120px }
  .profit-tools { gap:8px }
  .filters,.compact-sort { width:100% }
  .profit-tools .caption { margin-right:auto }
  .filters button { padding:6px 10px }
  #grid tr { padding:14px 12px;gap:12px 6px }
  #grid td[data-label]::before { margin-bottom:2px }
  .progress { flex:1 }
  #parallel { font-size:12px }
  footer { gap:10px }
  footer button { padding-inline:10px }
  .pages { width:100%;justify-content:center }
}
@container (max-width:340px) {
  nav button { padding-inline:3px }
  .caption svg,.pick>svg:first-child { display:none }
  #folders { padding-left:10px;max-width:94px }
  .filters button { padding-inline:6px }
  #grid tr { grid-template-columns:repeat(2,minmax(0,1fr)) }
  #grid td:nth-child(n+9) { grid-area:1/2 }
  #grid td.state { grid-column:1/-1 }
  .progress { flex-basis:100% }
}
@media (max-width:600px) {
  :host { width:calc(100% - 12px) }
  #detail header,#detail section { padding-inline:16px }
  #badgeLink { margin-left:0 }
  #detail thead { display:none }
  #detail table,#detail tbody { display:block }
  #detail tr { display:grid;grid-template-columns:1fr 1fr;gap:10px;border-bottom:1px solid var(--line);padding:14px 16px }
  #detail td { border:none;padding:0;text-align:left;white-space:normal;overflow-wrap:anywhere;min-width:0 }
  #detail td:first-child { grid-column:1/-1;max-width:none }
  #detail td[data-label]::before { content:attr(data-label);display:block;font-size:12px;color:var(--secondary) }
}
@media (prefers-reduced-motion:no-preference) {
  .pick>svg:last-child { transition:transform .16s }
  button { transition:background-color .16s,color .16s,transform .16s }
  button:active:enabled { transform:scale(.97) }
  #ready::after { transition:transform .2s }
  progress::-webkit-progress-value { transition:width .2s }
}
@media (prefers-reduced-transparency:reduce), (prefers-contrast:more) {
  :host { --glass:var(--surface) }
  #detail::backdrop { backdrop-filter:none;background:#0009 }
}
@media (prefers-contrast:more) {
  :host { --secondary:var(--text);--line:currentColor }
}
@media (forced-colors:active) {
  button,select,input { border:1px solid ButtonText }
  button[aria-pressed=true] { outline:2px solid Highlight }
  #ready { appearance:auto;width:24px }
  #ready::after { display:none }
}
`
