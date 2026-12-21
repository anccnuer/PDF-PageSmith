# 引入图注与文字层 — 实施方案

## Context（背景与目标）

当前杂志画册是"纯图片画册"：图注文字无任何数据源（`content.js:529-537` 的图片对象 6 个字段均为图片信息），杂志页 `renderSpreads` 显式 `node.alt=''`（`magazine.js:140`）且图片直接作为 grid 子项，完全无文字。用户现在要求引入图注与文字层，让输出更像真杂志。

用户已确认：
- **图注来源**：三处全采，按优先级 `img.alt/title` → `figcaption/figure 文本` → `父容器/相邻文字`；
- **显示方式**：每图下方一行图注（figure = 图片 + 图注）；
- **开关**：杂志页加「显示图注」开关，默认开，不提供编辑。

目标：源页抽取时按优先级采集每张图注文字，随图片对象推送到杂志页；杂志页用 figure 包裹渲染，图片下方显示图注；工具栏可一键开关图注显示（含打印）。

## 现状关键事实（探查结论）

- 图片对象结构（`content.js:529-537`）：`{key, dataUrl, src, fromDataUrl, w, h, aspect}`，**零文字字段**；消息走 `IMAGES_CHUNK` 增量广播，新增字段对链路无害（结构化克隆、文案极小）。
- `renderSpreads`（`magazine.js:112-163`）：`<img>` 直接 append 为 `.spread` 的 grid item，无 figure 包裹；`node.alt=''`；load/error 计数解锁导出；4 秒兜底。
- 版式库 7 种（`magazine.css:109-117`）靠 grid 模板 + `> :first-child` 跨行列；只要 grid 直接子项数量/顺序不变（`<img>` 换成 `<figure>`），版式定义基本不用动。
- 图片样式 `.spread img { width:100%; height:100%; object-fit:contain }`（`magazine.css:103-106`、打印 L148）；加图注须拆为图片区 + 文字区。
- 元素屏蔽 `isExcluded` 已被候选过滤使用（`content.js:394`），被屏蔽图连图注一起排除，无冲突；逐图标注对杂志页不生效，本次不打通。

## 实施方案

### 1. 抽取侧：采集图注（`content.js`）

新增 `extractCaption(img)`，按优先级返回清洗后的文字（空则返回 ''）：

1. `img.alt.trim()` / `img.title.trim()`（取先非空者）；
2. `img.closest('figure')` 内 `figcaption` 的 `textContent`，无 figcaption 则取 figure 内除图片外的文本；
3. 父容器 `img.parentElement.textContent` / 相邻兄弟 `previousElementSibling`/`nextElementSibling` 的文本。

统一清洗：折叠空白、去除多余标点、截断到合理长度（如 80 字），过滤纯数字/纯符号/与图片无关的超短噪声。

在 `extractImagesForMagazine` 的 `batch.push`（`content.js:529-537`）中新增 `caption: extractCaption(img)` 字段。

### 2. 传输侧：无需改动协议

`IMAGES_CHUNK` / `IMAGES_DONE` 与增量累加（`magazine.js:184`）保持原样，`caption` 随图片对象自然携带。文本相对 dataURL 体积可忽略。

### 3. 渲染侧：figure 包裹（`magazine.js`）

改造 `renderSpreads` 的核心循环（`magazine.js:137-151`）：

- 每个图片格子创建一个 `<figure class="mag-figure">`，作为 `.spread` 的 grid 直接子项（保持数量/顺序不变，`:first-child` 跨行列规则继续生效）；
- figure 内：`<img>`（`src = dataUrl || src`，`alt = caption || ''`）+ `<figcaption class="mag-caption">`（内容为 `img.caption`）；
- 无图注时仍创建 figure，但 figcaption 留空/隐藏，避免版式错位；
- load/error 计数逻辑保留；失败占位 `.img-failed` 改为放进 figure 内部（替换 `<img>`），与图注共存，不再整格替换 figure；
- 4 秒兜底解锁导出保持不变。

### 4. 开关：`显示图注`（`magazine.html` + `magazine.js` + `magazine.css`）

- `magazine.html` 工具栏 `.toolbar-actions`（L18-21）加一个开关控件 `<label class="toggle"><input type="checkbox" id="captionToggle" checked> 显示图注</label>`；
- `magazine.js`：`els` 加 `captionToggle`；`bindActions` 绑定 change → 切换 `document.body.classList.toggle('hide-captions', !checked)`；渲染时图注始终生成，显隐由 CSS 控制（避免开关切换时重建版面）；
- `magazine.css`：`.hide-captions .mag-caption { display:none !important }`，且隐藏后图片区自动占满（靠 figure 的 flex 布局自然回填）。

### 5. CSS：图片区 + 文字区（`magazine.css`）

- 替换 `.spread img`（L103-106）为：
  - `.spread .mag-figure { display:flex; flex-direction:column; height:100%; min-height:0; margin:0; }`
  - `.spread .mag-figure img { flex:1 1 auto; min-height:0; width:100%; object-fit:contain; }`
  - `.spread .mag-caption { flex:0 0 auto; font-size:10px; line-height:1.4; color:#52606d; padding:1mm 0 0; overflow:hidden; text-overflow:ellipsis; }`
- 7 种版式网格（L109-117）保持不变（直接子项仍是 figure 且数量/顺序一致，`:first-child` 跨行列照常）。
- `@media print`（L125-150）：同步加入 figure/figcaption 打印规则，确认 `.mag-caption` 打印可见（print-color-adjust 已 exact）、颜色保留；页码隐藏（L146）保持；失败占位 `.img-failed`（L149 隐藏）适配到 figure 内部。
- 屏幕态 `.spread` 已有 `overflow:hidden`（L93）、打印态已 `overflow:hidden`（L140），figure 内 `min-height:0` 防止溢出。

## 需修改的文件

- `content.js`：新增 `extractCaption()`；`extractImagesForMagazine` 的 `batch.push` 增加 `caption` 字段。
- `magazine.js`：`els` 加开关引用；`renderSpreads` 用 figure/figcaption 包裹；失败占位适配；开关事件绑定。
- `magazine.css`：新增 figure/figcaption 样式、图片区/文字区高度分配、隐藏开关规则、打印段同步。
- `magazine.html`：工具栏加「显示图注」开关。

不需要改动：`manifest.json`、`background.js`、`popup.*`（开关放杂志页，不经 URL 参数）。

## 验证方式

1. `chrome://extensions` 重新加载扩展；
2. 本地测试页（含 alt/title 图、figure+figcaption 图、仅父容器文字图、无文字图各一张）：
   - 打开杂志画册，确认每张图下方图注按优先级正确取到文字；
   - 无文字图不出现空白大块，版式不错位；
   - 切换「显示图注」开关，屏幕与打印预览均正确显隐；
   - 7 种版式下图注不挤占图片导致溢出，`:first-child` 跨行列版式仍正确；
   - 导出 PDF 确认图注可见、文字清晰、图片未被裁切。
3. `node --check` 校验 JS 语法；Edge headless 加载扩展确认无 manifest 错误。

## 风险与限制

- 图注来源启发式可能取到无关文字（尤其父容器/相邻文字），已用截断与噪声过滤缓解，但无法保证语义准确；用户已选择不编辑，故无人工修正入口。
- 图注占用图片区高度，长图注在矮格子（如 triptych 横排）里可能挤压图片；靠 `text-overflow:ellipsis` 单行截断控制。
- 部分站点 `alt` 为装饰性文本（如 "image123"），会作为图注显示；可在 `extractCaption` 加简单启发式过滤。
- 打印时若浏览器缩放非默认，图注字号可能变化；属打印对话框耦合，扩展无法控制。

## 本次执行范围（用户要求）

用户明确要求：**先不执行代码改动，只写入 `Plan.md`**。

- 本次唯一动作：把本完整方案写入 `c:\Users\Administrator\Desktop\插件\Plan.md`。
- 上面「实施方案」「需修改的文件」中的所有代码改动**本次一律不执行**，仅作为文档内容保留在 `Plan.md` 中，待用户后续明确指示再实施。
- 不修改任何现有源码文件（content.js / magazine.js / magazine.css / magazine.html / manifest.json / background.js / popup.* 均保持原样）。
