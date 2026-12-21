# PDF PageSmith

> **PDF 图文排版助手** — 让浏览器打印/导出 PDF 时，图片完整落在每一页。

[![License](https://img.shields.io/badge/license-MIT-2f6fed.svg)](LICENSE)
[![Manifest](https://img.shields.io/badge/manifest-v3-0ca678.svg)](manifest.json)
[![Dependencies](https://img.shields.io/badge/dependencies-0-1f2933.svg)](#-development)
[![Build Step](https://img.shields.io/badge/build%20step-none-7b8794.svg)](#-development)
[![Platform](https://img.shields.io/badge/platform-Chromium%20%7C%20Edge-e8590c.svg)](#-quick-start)

```text
+---------------------------------------------------------------+
|  P D F   P a g e S m i t h                         v1.2.0     |
|  web page  --->  print CSS / magazine spreads  --->  A4 PDF   |
+---------------------------------------------------------------+
```

一个零依赖、零构建的 Manifest V3 浏览器扩展。它在网页原生打印流程上做两件事：

1. **打印增强** — 注入打印样式，防止图片跨页被腰斩，支持逐图手动标注与类似 Adblock 的元素屏蔽。
2. **杂志画册** — 把网页正文图片抽成 `data:` URL，按横竖比例自动分组、匹配 7 种杂志版式，一键导出 A4 PDF。

---

## 目录

- [特性](#-特性)
- [Quick Start](#-quick-start)
- [使用指南](#-使用指南)
- [工作原理](#-工作原理)
- [版式引擎](#-版式引擎)
- [打印管线](#-打印管线)
- [项目结构](#-项目结构)
- [Development](#-development)
- [设计取舍](#-设计取舍)
- [Roadmap](#-roadmap)
- [已知限制](#-已知限制)
- [Contributing](#-contributing)
- [License](#-license)

---

## ✦ 特性

### Track A · 原生打印增强

- **智能防截断** — 通过 `break-inside: avoid` + `max-height` + `object-fit: contain` 三件套，让 `img` / `figure` / `picture` / `p:has(> img)` / `a:has(> img)` 不再被分页线腰斩。
- **强制加载懒加载图片** — 扫描 `data-src`、`data-original`、`data-lazy-src`、`data-echo`、`data-url`、`data-actualsrc` 与 `data-srcset`，统一置为 `loading="eager"`、`decoding="sync"`。
- **逐图手动标注** — 点击页面图片弹出浮动工具条，四档策略：`保持完整` / `此图前分页` / `缩小适应` / `隐藏此图`。标注按 URL 持久化，跨刷新保留。
- **元素屏蔽（Adblock 式）** — 进入选取模式后点谁谁消失，支持撤销上一步、清空、`Esc` 退出；被屏蔽元素在杂志抽取时也会被连带排除。
- **全局参数调节** — 页边距、图片高度占比、整体缩放，实时写回 `chrome.storage.local`。

### Track B · 杂志画册

- **全自动抽取** — 只保留尺寸 ≥ `200px` 的正文图片，自动跳过 `nav / header / footer / aside` 等框架区域。
- **自动识别图库容器** — 若候选图片有共同祖先且包含 ≥ 3 张图，则取层级最深者作为图库容器，过滤掉零散配图。
- **增量传输** — 每 4 张一批通过 `IMAGES_CHUNK` 广播，`chrome.runtime` 只传新增图片，避免大 `data:` URL 重复序列化。
- **跨域兜底** — 内容脚本请求后台 Service Worker 抓取图片并转 `data:` URL（带 `referrer`、`credentials: 'include'`、15s 超时）；失败则回退原始 URL。
- **7 种版式自动编排** — 单图封面、双图并排/堆叠、三图主副/三联、四图四宫格/马赛克，并按横竖比例选择、避免连续同版式。
- **A4 直出** — 杂志页本身就是打印稿：`@page { size: A4 portrait; margin: var(--page-margin) }`，工具栏点「导出 PDF」即调起 `window.print()`。

---

## 🚀 Quick Start

没有 `npm install`，没有打包，没有 `dist/`。

```bash
git clone https://github.com/anccnuer/PDF-PageSmith.git
```

1. 打开 `chrome://extensions/`（或 `edge://extensions/`）。
2. 右上角打开 **开发者模式**。
3. 点 **加载已解压的扩展程序**，选择仓库根目录。
4. 工具栏出现 `PDF` 图标 → 打开任意含图文章 → 点击图标。

> **TL;DR** — clone、load unpacked、开点。

Chrome / Edge 等 Chromium 内核浏览器（Manifest V3 支持）均可运行。

---

## 🧭 使用指南

### 典型工作流

```text
 ┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
 │ 打开文章页面  │ ──▶ │ 应用到页面   │ ──▶ │  导出 PDF     │ ──▶ │ 另存为 PDF   │
 └──────────────┘     └──────────────┘     └──────────────┘     └──────────────┘
        │                                                                  ▲
        │  可选：屏蔽页面元素 / 手动调整                                    │
        │                                                                  │
        └────────────▶ 杂志画册 · 全自动排版 ──▶ 新标签页编排 ──▶ 导出 PDF ──┘
```

### Popup 控件速查

| 控件 | 范围 / 默认值 | 说明 |
| --- | --- | --- |
| 页边距 | `0–25 mm`，默认 `12` | 同时驱动 `@page` 边距与杂志页 `--page-margin` |
| 图片高度占比 | `50–100%`，默认 `90` | 计算 `max-height = (297 − 2 × margin) × ratio` |
| 整体缩放 | `50–125%`，默认 `100` | 通过 `zoom` 属性作用于 `html, body` |
| 强制加载懒加载图片 | 默认开 | 见上文懒加载属性列表 |
| 隐藏站点导航/页脚 | 默认关 | 打印时隐藏 `header, nav, footer, aside, .sidebar, .navbar, .advertisement` |

### 动作按钮

| 按钮 | 消息类型 | 行为 |
| --- | --- | --- |
| 应用到页面 | `APPLY` | 注入打印 CSS，可选强制加载图片，重新应用已存标注 |
| 屏蔽页面元素 | `ENTER_EXCLUDE_PICK` / `EXIT_EXCLUDE_PICK` | 进入/退出点选模式，页面顶部出现工具栏 |
| 手动调整 | `ENTER_MANUAL` / `EXIT_MANUAL` | 进入/退出逐图标注模式 |
| 导出 PDF | `PRINT` | 在源页面调用 `window.print()` |
| 重置 | `RESET` | 移除注入样式，退出两种模式，清空屏蔽与标注 |
| ✎ 杂志画册 · 全自动排版 | — | 新开标签页 `magazine.html?tab=<id>&m=<margin>`，由杂志页反向请求源页 `EXTRACT_IMAGES` |

### 手动标注档位

| 标记 | 打印行为 | 选择器 |
| --- | --- | --- |
| `保持完整` | 禁止内部断页 | `break-inside: avoid` |
| `此图前分页` | 强制从新页开始 | `break-before: page` |
| `缩小适应` | 限高 + 等比 contain | `max-height: <contentHeight>mm; width: auto; height: auto` |
| `隐藏此图` | 打印时隐藏 | `display: none` |
| `恢复默认` | 清空标记 | — |

标注落到 `img` 及其最近的 `figure / picture` 上；图片身份键为 `currentSrc || src || data-src` 加同源序号：`<src>#<index>`。

### 屏蔽元素模式

- 鼠标悬停元素以橙色虚线描边，点击即打标 `data-pdf-excluded="1"` 并立即隐藏。
- 遮蔽规则写成原生 `[data-pdf-excluded="1"] { display: none !important }`，屏幕和打印同时生效。
- 持久化存储的是 `nth-of-type` 风格的稳定 CSS 路径，页面重开后自动恢复。
- 禁止屏蔽 `<html>` 与 `<body>`，防止工具栏一起消失、无法撤销。

### 杂志画册

1. 在源页点「杂志画册 · 全自动排版」。
2. 新标签页顶栏显示 `边距 12mm · 全自动排版`，进度条实时反映同步 `processed/total`。
3. 同步完成后按分组渲染若干 A4 版面，底部角标标注页码。
4. 点「导出 PDF」→ 浏览器打印对话框 → 选择「另存为 PDF」。

> 图片加载事件未全部触发时，有 **4 秒兜底** 解锁导出按钮。

---

## 🏗 工作原理

### 组件总览

```text
                       ╔═══════════════════════════════════════╗
                       ║            popup.html / popup.js      ║
                       ║  config ── chrome.storage.local       ║
                       ╚───────────────┬───────────────────────╤╝
                                       │ tabs.sendMessage      │ tabs.create
                                       ▼                       ▼
     ┌────────────────────────────────────────┐     ┌────────────────────────────────┐
     │  content.js (按需注入, 每页单例)        │     │  magazine.html / magazine.js   │
     │  - APPLY / PRINT / RESET               │     │  - runtime.onMessage 收分片     │
     │  - ENTER_MANUAL / EXIT_MANUAL          │◀────│  - tabs.sendMessage(EXTRACT)   │
     │  - ENTER_EXCLUDE_PICK / EXIT_EXCLUDE   │     │  - 版式编排 + window.print()   │
     │  - EXTRACT_IMAGES                      │────▶│  IMAGES_CHUNK / IMAGES_DONE    │
     └───────────────┬────────────────────────┘     └────────────────────────────────┘
                     │ runtime.sendMessage
                     ▼
     ┌────────────────────────────────────────┐
     │  background.js (Service Worker)        │
     │  - FETCH_IMAGE → fetch → FileReader    │
     │  - → data: URL (跨域 / 防盗链兜底)     │
     └────────────────────────────────────────┘
```

- **无声明式内容脚本**：`manifest.json` 里没有 `content_scripts`，由 popup 通过 `ensureContentScript()` 先 `PING`，不通再用 `chrome.scripting.executeScript` 动态注入 `content.js`。
- **单例防护**：`content.js` 顶部用 `window.__pdfLayoutReady` 短路重复注入，避免监听器和 `<style>` 叠加。
- **广播式回传**：杂志页与内容脚本不在同一上下文，抽取结果通过 `chrome.runtime.sendMessage` 广播、杂志页用 `runtime.onMessage` 接收。

### 消息协议

| 方向 | 类型 | 载荷 | 说明 |
| --- | --- | --- | --- |
| popup → content | `PING` | — | 探测脚本是否就绪 |
| popup → content | `APPLY` | `{ config }` | 注入打印样式并计数图片 |
| popup → content | `GET_STATE` | — | 同步应用/标注/屏蔽状态 |
| popup → content | `ENTER_MANUAL` / `EXIT_MANUAL` | — | 切换逐图标注模式 |
| popup → content | `ENTER_EXCLUDE_PICK` / `EXIT_EXCLUDE_PICK` | — | 切换元素点选模式 |
| popup → content | `PRINT` | — | 调起打印 |
| popup → content | `RESET` | — | 清空当前页全部注入状态 |
| magazine → content | `EXTRACT_IMAGES` | — | 抽取正文图片并分批广播 |
| content → magazine | `IMAGES_CHUNK` | `{ images[], processed, total }` | 增量分片（每批 4 张） |
| content → magazine | `IMAGES_DONE` | `{ total, loaded }` | 结束信号，触发排版 |
| content → background | `FETCH_IMAGE` | `{ url, referrer }` | 让后台代抓图片 |

### 图片对象模型

```ts
interface MagazineImage {
  key: string;          // "<src>#<sameSrcIndex>"，稳定身份
  dataUrl: string;      // 后台转出的 data: URL；失败时为原始 URL
  src: string;          // currentSrc || src
  fromDataUrl: boolean; // 是否成功经后台转换
  w: number;            // naturalWidth（回退布局宽度）
  h: number;            // naturalHeight（回退布局高度）
  aspect: number;       // w / h，供版式引擎分类
}
```

### 精选阈值

```js
const MAGAZINE_MIN_SIZE   = 200;   // 小于 200px 的图片视为图标/头像，排除
const MAGAZINE_BATCH      = 4;     // 每批推送的图片数
const MAGAZINE_LOAD_TIMEOUT = 6000; // 单张图等待加载超时 (ms)
const FETCH_TIMEOUT_MS    = 15000; // 后台抓图超时 (ms)
```

### 存储 Schema（`chrome.storage.local`）

| Key | 形态 | 说明 |
| --- | --- | --- |
| `config` | `{ strategy, margin, imageHeightRatio, zoom, forceLoadImages, hideSiteChrome }` | 全局配置，popup 与内容脚本共用 |
| `marksByUrl` | `{ [pageUrl]: { [imageKey]: "avoid" \| "before" \| "fit" \| "hidden" } }` | 按页面持久化的逐图标注 |
| `excludedByUrl` | `{ [pageUrl]: string[] }` | 按页面持久化的屏蔽元素 CSS 路径 |

---

## 🎨 版式引擎

### 图片分类

以宽高比 `aspect = w / h` 三分：

| 类别 | 条件 |
| --- | --- |
| `landscape` | `aspect > 1.2` |
| `portrait` | `aspect < 0.85` |
| `square` | 其余 |

### 版式库

| 版式 | 图片数 | Grid 模板 | 特殊跨格 |
| --- | :---: | --- | --- |
| `cover` | 1 | `1fr / 1fr` | — |
| `duo` | 2 | `1fr 1fr / 1fr` | — |
| `stack` | 2 | `1fr / 1fr 1fr` | — |
| `feature` | 3 | `2fr 1fr / 1fr 1fr` | 首图 `grid-row: 1 / 3` |
| `triptych` | 3 | `repeat(3, 1fr) / 1fr` | — |
| `quad` | 4 | `1fr 1fr / 1fr 1fr` | — |
| `mosaic` | 4 | `repeat(3, 1fr) / 2fr 1fr` | 首图 `grid-column: 1 / 4` |

- 图片区域统一 `object-fit: contain`，背景 `#fafbfc`，不裁切。
- 单页为 `210 / 297` 的 A4 比例；屏幕态最大宽度 `794px`，打印态高度取 `--spread-h`（`max(80, 297 − 2 × margin − 4) mm`）。

### 选版逻辑（`chooseLayout`）

```text
n = 1                      → cover
n = 2  landscapes ≥ 1      → duo
       portraits = 2       → stack
       其它                → duo
n = 3  portraits ≥ 1 且 landscapes ≥ 1 → feature
       landscapes ≥ 2     → triptych
       其它                → feature
n = 4  portraits ≥ 1 且 landscapes ≥ 1 → mosaic
       其它                → quad
```

随后做一次**去重抖动**：若本次版式与上一页相同，从替代表中挑一个「图片数 ≤ 当前批大小」且「落单少于 3 张」的版式。分组以 4 张为窗口切片，逐页推进。

---

## 🖨 打印管线

### 原生打印 CSS（`buildPrintCss`）

```css
@page { size: A4 portrait; margin: <margin>mm !important; }

img { max-width: 100%; height: auto;
      break-inside: avoid; page-break-inside: avoid; }

figure, picture, p:has(> img), a:has(> img), .pdf-img-wrap {
      break-inside: avoid; page-break-inside: avoid; }

img, figure, picture {
      max-height: <(297 - 2*margin) * ratio>mm;
      object-fit: contain; }
```

叠加规则依次为：**防截断策略** → **逐图标注** → **隐藏站点框架**（可选）→ **整体缩放**（可选）。

### 杂志页打印

- 打印时隐藏 `.toolbar`、`.progress-wrap`、`.empty` 与页码角标 `.spread::after`。
- `.spread` 屏幕态按 `aspect-ratio: 210 / 297` 显示；打印态切换为固定 `height: var(--spread-h)` 并 `break-after: page`，保证「一页一个版面」。
- `print-color-adjust: exact` 保留背景与色彩。

---

## 📁 项目结构

```text
PDF-PageSmith/
├── manifest.json      # MV3 清单：权限、Service Worker、Popup
├── background.js      # Service Worker：FETCH_IMAGE 跨域抓图转 data: URL
├── content.js         # 内容脚本：打印 CSS、标注、屏蔽、正文图片抽取
├── popup.html         # 控制面板结构
├── popup.css          # 控制面板样式
├── popup.js           # 控制面板逻辑：配置读写、消息路由、状态同步
├── magazine.html      # 杂志画册页结构
├── magazine.css       # 杂志版式与 A4 打印规则
├── magazine.js        # 杂志画册：收图、分组、选版、渲染、导出
├── Plan.md            # 设计草案：图注与文字层（尚未实施）
└── LICENSE            # MIT
```

**9 个源文件 · 约 65 KB · 0 依赖 · 0 构建产物。**

### 权限清单

| 权限 | 用途 |
| --- | --- |
| `activeTab` | 仅访问用户当前操作的标签页 |
| `scripting` | 动态注入 `content.js` |
| `storage` | 保存配置、标注与屏蔽路径 |
| `tabs` | 查询活动标签、打开杂志页并向源页发消息 |
| `<all_urls>`（host） | 让 Service Worker 可跨域抓取图片 |

---

## 🔧 Development

### 改动后重新加载

`chrome://extensions/` → 扩展卡片上点刷新图标。内容脚本需刷新源页面后重新「应用到页面」。

### 语法检查

项目没有测试框架，只有 Node 自带的 parse check：

```bash
node --check background.js
node --check content.js
node --check magazine.js
node --check popup.js
```

### 手动回归清单

- [ ] 含 `alt`/`title`、`figure`、纯父容器文字、无文字四类图片的测试页，分类与分组正常。
- [ ] 7 种版式逐一切换，`:first-child` 跨格版式（`feature` / `mosaic`）首图位置正确。
- [ ] 逐图标注四档在打印预览中生效；刷新后标注仍在。
- [ ] 屏蔽元素后立刻消失，刷新自动恢复，`Esc` 能退出选取模式。
- [ ] 跨域/防盗链图片经 `FETCH_IMAGE` 正常显示；断网或超时时回退原 URL 且 4 秒后仍可导出。
- [ ] 杂志导出 PDF 为 A4 纵向，一页一版面，图片不裁切。

---

## 🧠 设计取舍

- **零依赖** — 不引框架、不引构建器。所有逻辑是一个 IIFE + 原生 DOM API，方便直接 `load unpacked` 调试。
- **按需注入** — 不用 `content_scripts` 全站注入，避免污染所有标签页；代价是首次点击多一次 `executeScript`。
- **打印优先** — 不生成 PDF 文件、不依赖 PDF 库，一切交给浏览器原生打印引擎与 `@page`，天然保留文本清晰度与字体。
- **网络流量换体积** — 杂志页依赖 `data:` URL 规避跨域与防盗链；用分批 + 增量推送控制单条消息大小。
- **能持久化就持久化** — 配置、标注、屏蔽全部落 `chrome.storage.local`，按 `location.href` 精确到页面。
- **两套打印路径** — 原生打印只注入 CSS、不改 DOM 结构；杂志模式则完全重排到独立扩展页，互不干扰。

---

## 🗺 Roadmap

- [ ] **图注与文字层** — 三处优先级采集图注（`alt/title` → `figcaption` → 父容器/相邻文字），以 `figure + figcaption` 渲染，并提供「显示图注」开关。方案详见 [`Plan.md`](Plan.md)。当前**尚未实施**。
- [ ] 杂志页复用逐图标注（目前标注仅作用于原生打印）。
- [ ] 图注编辑入口与启发式噪声过滤增强。

---

## ⚠️ 已知限制

- **`@page` / `:has()` 依赖** — 需要较新的 Chromium 版本。
- **`zoom` 打印行为** — 打印对话框若使用非默认缩放，结果会与扩展内缩放叠加。
- **懒加载启发式** — 仅覆盖常见 `data-*` 属性，站点自定义懒加载方案可能漏网。
- **图库容器识别** — 基于共同祖先与深度的启发式，极端 DOM 结构可能误判。
- **屏蔽路径** — 以 `nth-of-type` 生成，页面结构大幅变动后旧路径可能失效。
- **跨域抓图** — 需目标站允许携带 Cookie/Referrer 的请求；失败时降级为原始 URL，可能仍受防盗链影响。
- **仅支持 Chromium** — 使用了 `chrome.scripting`、`chrome.storage.local` 等 Chromium 扩展 API。

---

## 🤝 Contributing

1. Fork & clone。
2. 新建分支：`git checkout -b feat/your-idea`。
3. 保持零依赖与零构建；改完跑一遍 `node --check`。
4. 在 `chrome://extensions/` 重载扩展，按上方回归清单自测。
5. 提交 PR，描述动机、变更点与验证方式。

Issue / PR 请尽量附上：复现页面 URL（或最小 HTML）、浏览器版本、控制台报错。

---

## 📜 License

[MIT](LICENSE) © 2026 [anccnuer](https://github.com/anccnuer)

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction...
```

---

<p align="center">
  <sub>Built with vanilla HTML / CSS / JS. No bundler was harmed in the making of this extension.</sub>
</p>
