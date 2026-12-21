/**
 * PDF 图文排版助手 — 内容脚本
 *
 * 原生打印增强（注入打印样式、懒加载预处理、逐图标注、手动模式）
 * Adblock 式元素屏蔽（点选即在页面隐藏，打印时自动排除）
 *
 * 通过 chrome.runtime.onMessage 接收来自 popup 的指令。
 */

(function () {
  'use strict';

  // 防止重复注入导致监听器与样式叠加
  if (window.__pdfLayoutReady) {
    return;
  }
  window.__pdfLayoutReady = true;

  const STYLE_ID = 'pdf-layout-injected';
  const MANUAL_STYLE_ID = 'pdf-layout-manual-style';
  const BODY_MANUAL_CLASS = 'pdf-lm-manual';

  // 元素选取与屏蔽（Adblock 式：选中即在页面上隐藏，原生打印时自动排除）
  const EXCLUDE_STYLE_ID = 'pdf-exclude-style';
  const EXCLUDE_HIDE_STYLE_ID = 'pdf-exclude-hide-style';
  const EXCLUDE_PICK_CLASS = 'pdf-exclude-picking';
  const EXCLUDED_MARK = 'pdf-excluded'; // 打在元素上的 data 属性标记
  const EXCLUDE_TOOLBAR_ID = 'pdf-exclude-toolbar';

  const DEFAULT_CONFIG = {
    strategy: 'smart',
    margin: 12,
    imageHeightRatio: 90,
    zoom: 100,
    forceLoadImages: true,
    hideSiteChrome: false
  };

  // 逐图标注 class 与打印规则
  const MARK_CLASSES = ['pdf-lm-avoid', 'pdf-lm-before', 'pdf-lm-fit', 'pdf-lm-hidden'];
  const MARK_LABELS = {
    avoid: '保持完整',
    before: '此图前分页',
    fit: '缩小适应',
    hidden: '隐藏此图',
    normal: '恢复默认'
  };

  // 被屏蔽的元素集合（元素引用）与用于恢复的 CSS 路径
  const excludedElements = new Set();
  const excludeHistory = []; // 按屏蔽顺序记录，用于「撤销上一步」

  /* ------------------------------------------------------------------ */
  /* 通用工具                                                             */
  /* ------------------------------------------------------------------ */

  function getStyle(id) {
    return document.getElementById(id);
  }

  function ensureStyle(id) {
    let style = getStyle(id);
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      (document.head || document.documentElement).appendChild(style);
    }
    return style;
  }

  function removeStyle(id) {
    const style = getStyle(id);
    if (style && style.parentNode) {
      style.parentNode.removeChild(style);
    }
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function loadConfig() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get({ config: DEFAULT_CONFIG }, (data) => {
          resolve(Object.assign({}, DEFAULT_CONFIG, data.config || {}));
        });
      } catch (err) {
        resolve(Object.assign({}, DEFAULT_CONFIG));
      }
    });
  }

  function getPageKey() {
    try {
      return window.location.href;
    } catch (err) {
      return '';
    }
  }

  function loadMarks() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get({ marksByUrl: {} }, (data) => {
          resolve((data.marksByUrl || {})[getPageKey()] || {});
        });
      } catch (err) {
        resolve({});
      }
    });
  }

  function saveMarks(marks) {
    try {
      chrome.storage.local.get({ marksByUrl: {} }, (data) => {
        const all = data.marksByUrl || {};
        all[getPageKey()] = marks;
        chrome.storage.local.set({ marksByUrl: all });
      });
    } catch (err) {
      /* storage 不可用时静默降级 */
    }
  }

  /** 为图片生成稳定 key：src + '#' + 同 src 序号 */
  function imageKey(img) {
    const src = img.currentSrc || img.src || img.getAttribute('data-src') || '';
    let sameSrcIndex = 0;
    const all = document.querySelectorAll('img');
    for (let i = 0; i < all.length; i += 1) {
      const other = all[i];
      const otherSrc = other.currentSrc || other.src || other.getAttribute('data-src') || '';
      if (other === img) {
        break;
      }
      if (otherSrc === src) {
        sameSrcIndex += 1;
      }
    }
    return `${src}#${sameSrcIndex}`;
  }

  /* ------------------------------------------------------------------ */
  /* 元素屏蔽（Adblock 式）                                               */
  /* ------------------------------------------------------------------ */

  /** 生成元素的稳定 CSS 路径（nth-of-type），用于跨刷新持久化 */
  function buildElementPath(el) {
    if (!el || el.nodeType !== 1) return '';
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node.tagName !== 'HTML') {
      const tag = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (!parent) break;
      const sameTagSiblings = Array.prototype.filter.call(
        parent.children,
        (child) => child.tagName === node.tagName
      );
      if (sameTagSiblings.length > 1) {
        parts.unshift(`${tag}:nth-of-type(${sameTagSiblings.indexOf(node) + 1})`);
      } else {
        parts.unshift(tag);
      }
      node = parent;
    }
    return parts.join(' > ');
  }

  function attributeName() {
    return `data-${EXCLUDED_MARK}`;
  }

  /** 真正隐藏被屏蔽元素的样式：屏幕与打印均生效，始终存在 */
  function applyExcludeHideStyle() {
    const style = ensureStyle(EXCLUDE_HIDE_STYLE_ID);
    style.textContent = `[${attributeName()}="1"] { display: none !important; }`;
  }

  function markExcluded(el, recordHistory) {
    if (!el || el.nodeType !== 1 || excludedElements.has(el)) return;
    el.setAttribute(attributeName(), '1');
    excludedElements.add(el);
    if (recordHistory) {
      excludeHistory.push(el);
    }
  }

  function unmarkExcluded(el) {
    if (!el) return;
    el.removeAttribute(attributeName());
    excludedElements.delete(el);
    const idx = excludeHistory.indexOf(el);
    if (idx !== -1) {
      excludeHistory.splice(idx, 1);
    }
  }

  function undoLastExclude() {
    if (!excludeHistory.length) return false;
    const el = excludeHistory[excludeHistory.length - 1];
    unmarkExcluded(el);
    saveExcludedPaths();
    return true;
  }

  /** 元素自身或其任一祖先被屏蔽，则视为屏蔽 */
  function isExcluded(el) {
    let node = el;
    while (node && node.nodeType === 1) {
      if (node.getAttribute(attributeName()) === '1') return true;
      node = node.parentElement;
    }
    return false;
  }

  function loadExcludedPaths() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get({ excludedByUrl: {} }, (data) => {
          resolve((data.excludedByUrl || {})[getPageKey()] || []);
        });
      } catch (err) {
        resolve([]);
      }
    });
  }

  function saveExcludedPaths() {
    const paths = [];
    excludedElements.forEach((el) => {
      const path = buildElementPath(el);
      if (path) paths.push(path);
    });
    try {
      chrome.storage.local.get({ excludedByUrl: {} }, (data) => {
        const all = data.excludedByUrl || {};
        all[getPageKey()] = paths;
        chrome.storage.local.set({ excludedByUrl: all });
      });
    } catch (err) {
      /* 存储不可用时静默降级 */
    }
    return paths;
  }

  function restoreExcludedFromPaths(paths) {
    excludedElements.forEach((el) => el.removeAttribute(attributeName()));
    excludedElements.clear();
    excludeHistory.length = 0;
    (paths || []).forEach((path) => {
      try {
        const el = document.querySelector(path);
        if (el) markExcluded(el, true);
      } catch (err) {
        /* 失效路径忽略 */
      }
    });
    applyExcludeHideStyle();
    return excludedElements.size;
  }

  function clearExcluded() {
    excludedElements.forEach((el) => el.removeAttribute(attributeName()));
    excludedElements.clear();
    excludeHistory.length = 0;
    saveExcludedPaths();
  }

  function getExcludedInfo() {
    const items = [];
    excludedElements.forEach((el) => {
      const path = buildElementPath(el);
      if (path) {
        items.push({
          path,
          tag: el.tagName.toLowerCase(),
          label: (el.textContent || '').trim().slice(0, 40) || path
        });
      }
    });
    return { count: items.length, items };
  }

  /* ------------------------------------------------------------------ */
  /* Track A：打印样式生成                                                */
  /* ------------------------------------------------------------------ */

  function buildPrintCss(config) {
    const margin = clamp(Number(config.margin) || 0, 0, 25);
    const ratio = clamp(Number(config.imageHeightRatio) || 90, 50, 100) / 100;
    const zoom = clamp(Number(config.zoom) || 100, 50, 125) / 100;
    const contentHeightMm = (297 - 2 * margin) * ratio;

    const base = [
      `@page { size: A4 portrait; margin: ${margin}mm !important; }`,
      `html, body { width: auto !important; height: auto !important; }
        -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }`,
      `img { max-width: 100% !important; height: auto !important;
        break-inside: avoid !important; page-break-inside: avoid !important; }`,
      `figure, picture, p:has(> img), a:has(> img), .pdf-img-wrap {
        break-inside: avoid !important; page-break-inside: avoid !important; }`,
      `img, figure, picture { max-height: ${contentHeightMm.toFixed(2)}mm !important;
        object-fit: contain !important; }`
    ];

    // 唯一策略：智能防截断
    const strategyCss = `
      img, figure, picture, p:has(> img), a:has(> img) {
        break-inside: avoid !important; page-break-inside: avoid !important;
      }
      img { max-height: ${contentHeightMm.toFixed(2)}mm !important; object-fit: contain !important; }`;

    // 逐图标注规则
    const markCss = `
      img.pdf-lm-avoid, figure.pdf-lm-avoid, picture.pdf-lm-avoid {
        break-inside: avoid !important; page-break-inside: avoid !important;
      }
      img.pdf-lm-before, figure.pdf-lm-before, picture.pdf-lm-before {
        break-before: page !important; page-break-before: always !important;
        break-inside: avoid !important; page-break-inside: avoid !important;
      }
      img.pdf-lm-fit, figure.pdf-lm-fit, picture.pdf-lm-fit {
        max-height: ${contentHeightMm.toFixed(2)}mm !important;
        width: auto !important; height: auto !important;
        object-fit: contain !important;
      }
      img.pdf-lm-hidden, figure.pdf-lm-hidden, picture.pdf-lm-hidden {
        display: none !important;
      }`;

    const hideCss = config.hideSiteChrome
      ? `header, nav, footer, aside, .sidebar, .navbar, .advertisement { display: none !important; }`
      : '';

    const zoomCss = zoom !== 1
      ? `html, body { zoom: ${zoom} !important; }`
      : '';

    return `@media print {\n${base.join('\n')}\n${strategyCss}\n${markCss}\n${hideCss}\n${zoomCss}\n}`;
  }

  function applyPrintStyles(config) {
    const style = ensureStyle(STYLE_ID);
    style.textContent = buildPrintCss(config);
  }

  /** 强制加载懒加载图片 */
  function forceLoadImages() {
    let total = 0;
    let loaded = 0;
    const imgs = document.querySelectorAll('img');
    imgs.forEach((img) => {
      total += 1;
      const candidates = [
        'data-src', 'data-original', 'data-lazy-src', 'data-echo', 'data-url', 'data-actualsrc'
      ];
      if (!img.src || img.src === window.location.href) {
        for (let i = 0; i < candidates.length; i += 1) {
          const value = img.getAttribute(candidates[i]);
          if (value) {
            img.src = value;
            break;
          }
        }
      }
      const srcset = img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset');
      if (srcset && !img.srcset) {
        img.srcset = srcset;
      }
      img.loading = 'eager';
      img.decoding = 'sync';
      if (img.complete && img.naturalWidth > 0) {
        loaded += 1;
      } else {
        img.addEventListener('load', () => { loaded += 1; }, { once: true });
        img.addEventListener('error', () => { loaded += 1; }, { once: true });
      }
    });
    return { imageCount: total, loadedCount: loaded };
  }

  /* ------------------------------------------------------------------ */
  /* 杂志画册：正文图片抽取                                               */
  /* ------------------------------------------------------------------ */

  const MAGAZINE_MIN_SIZE = 200;   // 小于该尺寸的图片视为图标/头像，排除
  const MAGAZINE_BATCH = 4;        // 每批推送的图片数（dataURL 较大，控制单条消息体积）
  const MAGAZINE_LOAD_TIMEOUT = 6000; // 单张图等待加载的超时（ms）

  function isMagazineCandidate(img) {
    if (!img || img.nodeType !== 1) return false;
    if (isExcluded(img)) return false;
    if (img.closest('nav, header, footer, aside, script, style, noscript')) return false;
    const rect = img.getBoundingClientRect();
    return rect.width >= MAGAZINE_MIN_SIZE && rect.height >= MAGAZINE_MIN_SIZE;
  }

  /** 等待图片加载完成（带超时兜底） */
  function waitImageReady(img) {
    return new Promise((resolve) => {
      if (img.complete && img.naturalWidth > 0) {
        resolve(true);
        return;
      }
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.removeEventListener('load', onLoad);
        img.removeEventListener('error', onError);
        resolve(ok);
      };
      const onLoad = () => finish(true);
      const onError = () => finish(false);
      const timer = setTimeout(() => finish(false), MAGAZINE_LOAD_TIMEOUT);
      img.addEventListener('load', onLoad, { once: true });
      img.addEventListener('error', onError, { once: true });
    });
  }

  /** 自动检测正文图库容器：候选图片共同祖先中，包含候选数≥3 且层级最深者 */
  function detectGalleryContainer(candidates) {
    if (candidates.length < 3) return null;
    const candidateSet = new Set(candidates);
    const counters = new Map();
    candidates.forEach((img) => {
      let node = img.parentElement;
      while (node && node !== document.body) {
        counters.set(node, (counters.get(node) || 0) + 1);
        node = node.parentElement;
      }
    });
    let best = null;
    let bestCount = 0;
    let bestDepth = -1;
    counters.forEach((count, node) => {
      if (count < 3) return;
      let depth = 0;
      let p = node;
      while (p && p !== document.body) { depth += 1; p = p.parentElement; }
      if (count > bestCount || (count === bestCount && depth > bestDepth)) {
        best = node; bestCount = count; bestDepth = depth;
      }
    });
    return best;
  }

  /** 经后台抓取图片转 dataURL，失败回退原 URL */
  async function fetchImageDataUrl(url) {
    // 已是 dataURL / blob 直接用
    if (/^data:/i.test(url) || /^blob:/i.test(url)) {
      return { dataUrl: url, ok: true };
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'FETCH_IMAGE',
        url,
        referrer: getPageKey()
      });
      if (resp && resp.ok && resp.dataUrl) {
        return { dataUrl: resp.dataUrl, ok: true };
      }
    } catch (err) {
      /* 回退原 URL */
    }
    return { dataUrl: url, ok: false };
  }

  /**
   * 抽取正文图片、转 dataURL，并分批增量推送到杂志页。
   * 通过 chrome.runtime.sendMessage 广播，扩展页面（杂志页）用 runtime.onMessage 接收。
   * 增量推送：每批只携带本批新增图片，避免重复传输大 dataURL。
   */
  async function extractImagesForMagazine() {
    // 先强制加载懒加载图片
    forceLoadImages();
    await new Promise((resolve) => setTimeout(resolve, 120));

    let candidates = Array.prototype.slice
      .call(document.querySelectorAll('img'))
      .filter(isMagazineCandidate);

    const container = detectGalleryContainer(candidates);
    if (container) {
      const inContainer = candidates.filter((img) => container.contains(img));
      if (inContainer.length >= 3) candidates = inContainer;
    }

    const total = candidates.length;
    const push = (payload) => {
      try {
        chrome.runtime.sendMessage(payload, () => {
          void chrome.runtime.lastError; // 杂志页可能已关闭
        });
      } catch (err) {
        /* 忽略 */
      }
    };

    if (total === 0) {
      push({ type: 'IMAGES_DONE', total: 0, loaded: 0 });
      return { ok: true, total: 0 };
    }

    let loaded = 0;
    let batch = [];
    const flushBatch = (processed) => {
      if (!batch.length) return;
      push({
        type: 'IMAGES_CHUNK',
        images: batch,
        processed,
        total
      });
      batch = [];
    };

    for (let i = 0; i < candidates.length; i += 1) {
      const img = candidates[i];
      const ready = await waitImageReady(img);
      const src = img.currentSrc || img.src;
      if (ready && src) {
        const w = img.naturalWidth || Math.round(img.getBoundingClientRect().width);
        const h = img.naturalHeight || Math.round(img.getBoundingClientRect().height);
        const fetched = await fetchImageDataUrl(src);
        batch.push({
          key: imageKey(img),
          dataUrl: fetched.dataUrl,
          src,
          fromDataUrl: fetched.ok,
          w,
          h,
          aspect: h > 0 ? w / h : 1
        });
        loaded += 1;
      }
      // 分批增量推送进度
      if ((i + 1) % MAGAZINE_BATCH === 0 || i === candidates.length - 1) {
        flushBatch(i + 1);
      }
    }

    push({ type: 'IMAGES_DONE', total, loaded });
    return { ok: true, total, loaded };
  }

  /** 把已保存的标注应用到图片元素 */
  function applyMarks(marks) {
    document.querySelectorAll('img, figure, picture').forEach((el) => {
      MARK_CLASSES.forEach((cls) => el.classList.remove(cls));
    });
    document.querySelectorAll('img').forEach((img) => {
      const mark = marks[imageKey(img)];
      if (mark && mark !== 'normal' && MARK_CLASSES.indexOf(`pdf-lm-${mark}`) !== -1) {
        img.classList.add(`pdf-lm-${mark}`);
        const figure = img.closest('figure, picture');
        if (figure) {
          figure.classList.add(`pdf-lm-${mark}`);
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Track A：手动标注模式                                                */
  /* ------------------------------------------------------------------ */

  function buildManualCss() {
    return `
      @media screen {
        body.${BODY_MANUAL_CLASS} img {
          outline: 2px dashed #2f6fed !important;
          outline-offset: 1px !important;
          cursor: pointer !important;
        }
        body.${BODY_MANUAL_CLASS} img:hover {
          outline-color: #e8590c !important;
          background-color: rgba(47, 111, 237, 0.08) !important;
        }
        #pdf-lm-toolbar {
          position: fixed; z-index: 2147483647;
          display: flex; flex-direction: column; gap: 4px;
          background: #fff; border: 1px solid #c9d1dc; border-radius: 6px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.18);
          padding: 6px; font: 12px/1.4 -apple-system, "Segoe UI", sans-serif;
          color: #222; max-width: 180px;
        }
        #pdf-lm-toolbar .pdf-lm-title {
          font-weight: 600; font-size: 11px; color: #666;
          border-bottom: 1px solid #eee; padding-bottom: 4px; margin-bottom: 2px;
        }
        #pdf-lm-toolbar button {
          appearance: none; border: 1px solid transparent; background: #f5f7fa;
          border-radius: 4px; padding: 5px 8px; text-align: left;
          cursor: pointer; font: inherit; color: #222;
        }
        #pdf-lm-toolbar button:hover { background: #e8f0fe; border-color: #2f6fed; }
        #pdf-lm-toolbar button.active { background: #2f6fed; color: #fff; }
      }
    `;
  }

  function removeToolbar() {
    const toolbar = document.getElementById('pdf-lm-toolbar');
    if (toolbar && toolbar.parentNode) {
      toolbar.parentNode.removeChild(toolbar);
    }
  }

  function closeToolbarOnOutsideClick(event) {
    const toolbar = document.getElementById('pdf-lm-toolbar');
    if (!toolbar) return;
    if (toolbar.contains(event.target)) return;
    if (event.target && event.target.tagName === 'IMG' && document.body.classList.contains(BODY_MANUAL_CLASS)) return;
    removeToolbar();
  }

  function showToolbar(img, marks) {
    removeToolbar();
    const rect = img.getBoundingClientRect();
    const toolbar = document.createElement('div');
    toolbar.id = 'pdf-lm-toolbar';

    const title = document.createElement('div');
    title.className = 'pdf-lm-title';
    title.textContent = '标注这张图片';
    toolbar.appendChild(title);

    const key = imageKey(img);
    const current = marks[key] || 'normal';

    Object.keys(MARK_LABELS).forEach((mark) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = MARK_LABELS[mark];
      btn.dataset.mark = mark;
      if (mark === current) {
        btn.classList.add('active');
      }
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        const latest = marks;
        if (mark === 'normal') {
          delete latest[key];
        } else {
          latest[key] = mark;
        }
        saveMarks(latest);
        applyMarks(latest);
        Array.prototype.forEach.call(toolbar.querySelectorAll('button'), (b) => {
          b.classList.toggle('active', b.dataset.mark === mark);
        });
      });
      toolbar.appendChild(btn);
    });

    document.body.appendChild(toolbar);
    const left = clamp(rect.left + window.scrollX, 8, window.scrollX + window.innerWidth - 190);
    const top = clamp(rect.bottom + window.scrollY + 6, 8, window.scrollY + window.innerHeight - 180);
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
  }

  function onManualImageClick(event) {
    if (!document.body.classList.contains(BODY_MANUAL_CLASS)) return;
    const img = event.target && event.target.closest ? event.target.closest('img') : null;
    if (!img) return;
    event.preventDefault();
    event.stopPropagation();
    loadMarks().then((marks) => showToolbar(img, marks));
  }

  function enterManualMode() {
    document.body.classList.add(BODY_MANUAL_CLASS);
    const style = ensureStyle(MANUAL_STYLE_ID);
    style.textContent = buildManualCss();
    document.addEventListener('click', onManualImageClick, true);
    document.addEventListener('click', closeToolbarOnOutsideClick, false);
  }

  function exitManualMode() {
    document.body.classList.remove(BODY_MANUAL_CLASS);
    removeToolbar();
    removeStyle(MANUAL_STYLE_ID);
    document.removeEventListener('click', onManualImageClick, true);
    document.removeEventListener('click', closeToolbarOnOutsideClick, false);
  }

  /* ------------------------------------------------------------------ */
  /* Track B：元素选取模式                                                */
  /* ------------------------------------------------------------------ */

  let hoveredExcludeEl = null;

  function buildExcludeCss() {
    return `
      @media screen {
        body.${EXCLUDE_PICK_CLASS} *:not([${attributeName()}="1"]) { cursor: crosshair !important; }
        .pdf-exclude-hover {
          outline: 2px dashed #e8590c !important; outline-offset: -2px !important;
          background-color: rgba(232, 89, 12, 0.08) !important;
        }
        #${EXCLUDE_TOOLBAR_ID} {
          position: fixed; top: 12px; left: 50%; transform: translateX(-50%);
          z-index: 2147483647; background: #1f2933; color: #fff;
          font: 13px/1.4 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
          padding: 9px 14px; border-radius: 6px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.25);
          display: flex; gap: 12px; align-items: center; white-space: nowrap;
        }
        #${EXCLUDE_TOOLBAR_ID} b { color: #ffd43b; }
        #${EXCLUDE_TOOLBAR_ID} .pdf-exclude-count { color: #ffd43b; }
        #${EXCLUDE_TOOLBAR_ID} button {
          appearance: none; border: 1px solid #495057; background: #343a40; color: #fff;
          border-radius: 4px; padding: 4px 10px; cursor: pointer; font: inherit;
        }
        #${EXCLUDE_TOOLBAR_ID} button:hover:not(:disabled) { background: #495057; }
        #${EXCLUDE_TOOLBAR_ID} button:disabled { opacity: 0.45; cursor: not-allowed; }
      }
    `;
  }

  function updateExcludeToolbar() {
    const countEl = document.getElementById(`${EXCLUDE_TOOLBAR_ID}-count`);
    if (countEl) {
      countEl.textContent = `已屏蔽 ${excludedElements.size} 个`;
    }
    const undoBtn = document.querySelector(`#${EXCLUDE_TOOLBAR_ID} button[data-exclude-act="undo"]`);
    if (undoBtn) {
      undoBtn.disabled = excludeHistory.length === 0;
    }
  }

  function createExcludeToolbar() {
    removeExcludeToolbar();
    const bar = document.createElement('div');
    bar.id = EXCLUDE_TOOLBAR_ID;
    bar.innerHTML = `
      <span>点击元素即屏蔽（元素会从页面消失），按 <b>Esc</b> 退出</span>
      <span class="pdf-exclude-count" id="${EXCLUDE_TOOLBAR_ID}-count">已屏蔽 0 个</span>
      <button type="button" data-exclude-act="undo">撤销上一步</button>
      <button type="button" data-exclude-act="clear">清空</button>
      <button type="button" data-exclude-act="done">完成</button>
    `;
    bar.addEventListener('click', (event) => {
      const act = event.target && event.target.getAttribute && event.target.getAttribute('data-exclude-act');
      if (act === 'undo') {
        undoLastExclude();
        updateExcludeToolbar();
      } else if (act === 'clear') {
        clearExcluded();
        updateExcludeToolbar();
      } else if (act === 'done') {
        exitExcludeMode();
      }
      event.stopPropagation();
    });
    document.body.appendChild(bar);
    updateExcludeToolbar();
  }

  function removeExcludeToolbar() {
    const bar = document.getElementById(EXCLUDE_TOOLBAR_ID);
    if (bar && bar.parentNode) {
      bar.parentNode.removeChild(bar);
    }
  }

  function onExcludeMouseMove(event) {
    if (!document.body.classList.contains(EXCLUDE_PICK_CLASS)) return;
    const el = event.target;
    if (!el || el.nodeType !== 1) return;
    if (el.id === EXCLUDE_TOOLBAR_ID || (el.closest && el.closest(`#${EXCLUDE_TOOLBAR_ID}`))) return;
    if (hoveredExcludeEl && hoveredExcludeEl !== el) {
      hoveredExcludeEl.classList.remove('pdf-exclude-hover');
    }
    if (el !== hoveredExcludeEl) {
      el.classList.add('pdf-exclude-hover');
      hoveredExcludeEl = el;
    }
  }

  function onExcludeClick(event) {
    if (!document.body.classList.contains(EXCLUDE_PICK_CLASS)) return;
    const el = event.target;
    if (!el || el.nodeType !== 1) return;
    if (el.id === EXCLUDE_TOOLBAR_ID || (el.closest && el.closest(`#${EXCLUDE_TOOLBAR_ID}`))) return;
    // 禁止屏蔽根元素，否则工具栏与整页都会消失、无法撤销
    if (el === document.documentElement || el === document.body) return;
    event.preventDefault();
    event.stopPropagation();
    // 已隐藏的元素无法被点到，这里处理的是「祖先恰好被标记」等边缘情况
    if (el.getAttribute(attributeName()) === '1') {
      unmarkExcluded(el);
    } else {
      markExcluded(el, true);
      applyExcludeHideStyle();
    }
    saveExcludedPaths();
    updateExcludeToolbar();
  }

  function onExcludeKeyDown(event) {
    if (event.key === 'Escape' && document.body.classList.contains(EXCLUDE_PICK_CLASS)) {
      exitExcludeMode();
    }
  }

  function enterExcludeMode() {
    applyExcludeHideStyle();
    if (document.body.classList.contains(EXCLUDE_PICK_CLASS)) return;
    document.body.classList.add(EXCLUDE_PICK_CLASS);
    const style = ensureStyle(EXCLUDE_STYLE_ID);
    style.textContent = buildExcludeCss();
    createExcludeToolbar();
    document.addEventListener('mousemove', onExcludeMouseMove, true);
    document.addEventListener('click', onExcludeClick, true);
    document.addEventListener('keydown', onExcludeKeyDown, true);
  }

  function exitExcludeMode() {
    document.body.classList.remove(EXCLUDE_PICK_CLASS);
    if (hoveredExcludeEl) {
      hoveredExcludeEl.classList.remove('pdf-exclude-hover');
      hoveredExcludeEl = null;
    }
    document.querySelectorAll('.pdf-exclude-hover').forEach((el) => el.classList.remove('pdf-exclude-hover'));
    removeExcludeToolbar();
    document.removeEventListener('mousemove', onExcludeMouseMove, true);
    document.removeEventListener('click', onExcludeClick, true);
    document.removeEventListener('keydown', onExcludeKeyDown, true);
  }

  /* ------------------------------------------------------------------ */
  /* 消息协议                                                             */
  /* ------------------------------------------------------------------ */

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') {
      return undefined;
    }

    switch (message.type) {
      case 'APPLY': {
        const config = Object.assign({}, DEFAULT_CONFIG, message.config || {});
        applyPrintStyles(config);
        const counts = config.forceLoadImages ? forceLoadImages() : { imageCount: document.querySelectorAll('img').length, loadedCount: 0 };
        loadMarks().then(applyMarks);
        sendResponse({ ok: true, imageCount: counts.imageCount, loadedCount: counts.loadedCount });
        return undefined;
      }

      case 'GET_STATE': {
        loadMarks().then((marks) => {
          sendResponse({
            ok: true,
            applied: Boolean(getStyle(STYLE_ID)),
            manual: document.body.classList.contains(BODY_MANUAL_CLASS),
            excludePicking: document.body.classList.contains(EXCLUDE_PICK_CLASS),
            excludedCount: excludedElements.size,
            marks,
            imageCount: document.querySelectorAll('img').length
          });
        });
        return true;
      }

      case 'ENTER_MANUAL':
        enterManualMode();
        sendResponse({ ok: true });
        return undefined;

      case 'EXIT_MANUAL':
        exitManualMode();
        sendResponse({ ok: true });
        return undefined;

      case 'PRINT':
        window.print();
        sendResponse({ ok: true });
        return undefined;

      case 'RESET':
        removeStyle(STYLE_ID);
        exitManualMode();
        exitExcludeMode();
        clearExcluded();
        document.querySelectorAll('img, figure, picture').forEach((el) => {
          MARK_CLASSES.forEach((cls) => el.classList.remove(cls));
        });
        chrome.storage.local.get({ marksByUrl: {} }, (data) => {
          const all = data.marksByUrl || {};
          delete all[getPageKey()];
          chrome.storage.local.set({ marksByUrl: all });
        });
        sendResponse({ ok: true });
        return undefined;

      case 'ENTER_EXCLUDE_PICK':
        enterExcludeMode();
        sendResponse({ ok: true, ...getExcludedInfo() });
        return undefined;

      case 'EXIT_EXCLUDE_PICK':
        exitExcludeMode();
        sendResponse({ ok: true, ...getExcludedInfo() });
        return undefined;

      case 'GET_EXCLUDED':
        sendResponse({ ok: true, ...getExcludedInfo() });
        return undefined;

      case 'CLEAR_EXCLUDED':
        clearExcluded();
        sendResponse({ ok: true, ...getExcludedInfo() });
        return undefined;

      case 'EXTRACT_IMAGES':
        extractImagesForMagazine().then((result) => {
          sendResponse(result);
        });
        return true;

      case 'PING':
        sendResponse({ ok: true, ready: true });
        return undefined;

      default:
        return undefined;
    }
  });

  // 启动时恢复本站已持久化的屏蔽元素
  loadExcludedPaths().then(restoreExcludedFromPaths);
})();
