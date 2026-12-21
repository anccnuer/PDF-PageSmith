/**
 * 杂志画册页 — 全自动多图排版
 * 从源标签页抽取正文图片（已转 dataURL），分批显示进度，按横竖比例匹配杂志版式，导出 A4 PDF。
 */

(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const sourceTabId = Number(params.get('tab'));
  const margin = clamp(Number(params.get('m')) || 12, 0, 25);

  const els = {
    sourceInfo: document.getElementById('sourceInfo'),
    statusText: document.getElementById('statusText'),
    exportBtn: document.getElementById('exportBtn'),
    progressWrap: document.getElementById('progressWrap'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText'),
    emptyState: document.getElementById('emptyState'),
    spreads: document.getElementById('spreads')
  };

  // 版式库：count 为该版面容纳的图片数
  const LAYOUTS = {
    cover:    { count: 1, cls: 'layout-cover' },
    duo:      { count: 2, cls: 'layout-duo' },
    stack:    { count: 2, cls: 'layout-stack' },
    feature:  { count: 3, cls: 'layout-feature' },
    triptych: { count: 3, cls: 'layout-triptych' },
    quad:     { count: 4, cls: 'layout-quad' },
    mosaic:   { count: 4, cls: 'layout-mosaic' }
  };

  let allImages = [];

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  function setProgress(percent, text) {
    els.progressFill.style.width = `${clamp(percent, 0, 100)}%`;
    els.progressText.textContent = `${Math.round(clamp(percent, 0, 100))}%`;
    if (text) els.statusText.textContent = text;
  }

  function classify(aspect) {
    if (aspect > 1.2) return 'landscape';
    if (aspect < 0.85) return 'portrait';
    return 'square';
  }

  /** 根据 batch 横竖构成选版式 */
  function chooseLayout(batch, last) {
    const types = batch.map((im) => classify(im.aspect));
    const n = types.length;
    const landscapes = types.filter((t) => t === 'landscape').length;
    const portraits = types.filter((t) => t === 'portrait').length;

    let layout;
    if (n === 1) {
      layout = 'cover';
    } else if (n === 2) {
      if (landscapes >= 1) layout = 'duo';
      else if (portraits === 2) layout = 'stack';
      else layout = 'duo';
    } else if (n === 3) {
      if (portraits >= 1 && landscapes >= 1) layout = 'feature';
      else if (landscapes >= 2) layout = 'triptych';
      else layout = 'feature';
    } else {
      if (portraits >= 1 && landscapes >= 1) layout = 'mosaic';
      else layout = 'quad';
    }

    // 避免连续同版式：换一个图片数相同/相近的替代
    if (layout === last) {
      const alternatives = {
        cover: ['duo', 'stack'],
        duo: ['stack', 'cover'],
        stack: ['duo', 'cover'],
        feature: ['triptych', 'quad'],
        triptych: ['feature', 'quad'],
        quad: ['mosaic', 'feature'],
        mosaic: ['quad', 'feature']
      };
      const alts = alternatives[layout] || [];
      const usable = alts.find((k) => {
        const c = LAYOUTS[k].count;
        return c <= n && (n - c < 3); // 不要让落单太多
      });
      if (usable) layout = usable;
    }
    return layout;
  }

  /** 全自动分组：图片 → 版面序列 */
  function planSpreads(images) {
    const spreads = [];
    let i = 0;
    let last = '';
    while (i < images.length) {
      const batch = images.slice(i, i + 4);
      const layout = chooseLayout(batch, last);
      const count = Math.min(LAYOUTS[layout].count, images.length - i);
      // 若替代后 count 变化导致剩余处理更优，接受当前
      spreads.push({ layout, images: images.slice(i, i + count) });
      i += count;
      last = layout;
    }
    return spreads;
  }

  function renderSpreads(images) {
    els.spreads.innerHTML = '';
    const spreads = planSpreads(images);

    // 第一阶段渲染完成，进入图片加载阶段
    let loadedCount = 0;
    const total = images.length;
    els.statusText.textContent = '正在加载图片…';
    setProgress(100, '正在加载图片…');

    const onImageSettled = () => {
      loadedCount += 1;
      setProgress(100, `正在加载图片 ${loadedCount}/${total}`);
      if (loadedCount >= total) {
        setProgress(100, `已排版 ${spreads.length} 页`);
        els.exportBtn.disabled = false;
        els.statusText.textContent = `已生成 ${spreads.length} 页 · 可导出 PDF`;
      }
    };

    spreads.forEach((spread, index) => {
      const page = document.createElement('div');
      page.className = `spread ${LAYOUTS[spread.layout].cls}`;
      page.setAttribute('data-page', `第 ${index + 1} 页`);

      spread.images.forEach((img) => {
        const node = document.createElement('img');
        node.src = img.dataUrl || img.src;
        node.alt = '';
        node.addEventListener('load', onImageSettled, { once: true });
        node.addEventListener('error', () => {
          // 加载失败：显示占位，仍计入进度
          const placeholder = document.createElement('div');
          placeholder.className = 'img-failed';
          placeholder.textContent = '图片加载失败';
          if (node.parentNode) node.parentNode.replaceChild(placeholder, node);
          onImageSettled();
        }, { once: true });
        page.appendChild(node);
      });

      els.spreads.appendChild(page);
    });

    // 兜底：若图片事件未全部触发（缓存/异常），延时解锁导出
    setTimeout(() => {
      if (els.exportBtn.disabled) {
        els.exportBtn.disabled = false;
        els.statusText.textContent = `已生成 ${spreads.length} 页 · 可导出 PDF`;
      }
    }, 4000);
  }

  function finish() {
    if (!allImages.length) {
      els.emptyState.textContent = '未检测到正文图片，可先在源页面用「屏蔽页面元素」剔除干扰图后重试';
      els.emptyState.classList.remove('hidden');
      els.progressWrap.classList.add('hidden');
      els.statusText.textContent = '无图片';
      return;
    }
    els.emptyState.classList.add('hidden');
    renderSpreads(allImages);
  }

  // 接收源页进度推送
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message.type !== 'string') return undefined;

    if (message.type === 'IMAGES_CHUNK') {
      // 增量累加（content 每批只推送新增图片，避免重复传输大 dataURL）
      const chunk = message.images || [];
      allImages = allImages.concat(chunk);
      const processed = message.processed || 0;
      const total = message.total || 0;
      const percent = total > 0 ? (processed / total) * 90 : 0;
      setProgress(percent, `正在同步正文照片 ${processed}/${total}`);
      return undefined;
    }

    if (message.type === 'IMAGES_DONE') {
      setProgress(95, '正在排版…');
      finish();
      return undefined;
    }

    return undefined;
  });

  // 设置 @page 边距与版面高度（CSS 变量）
  function applyGeometry() {
    const contentHeightMm = Math.max(80, 297 - 2 * margin - 4);
    document.documentElement.style.setProperty('--page-margin', `${margin}mm`);
    document.documentElement.style.setProperty('--spread-h', `${contentHeightMm}mm`);
  }

  async function start() {
    applyGeometry();
    els.sourceInfo.textContent = `边距 ${margin}mm · 全自动排版`;

    if (!Number.isFinite(sourceTabId)) {
      els.statusText.textContent = '源页面无效';
      els.emptyState.textContent = '无法获取源页面，请从 popup 重新打开';
      els.progressWrap.classList.add('hidden');
      return;
    }

    setProgress(5, '正在连接源页面…');

    try {
      // 请求源页抽取；进度通过 IMAGES_CHUNK 广播到本页
      const resp = await new Promise((resolve) => {
        chrome.tabs.sendMessage(sourceTabId, {
          type: 'EXTRACT_IMAGES'
        }, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: '无响应' });
          }
        });
      });

      if (!resp || !resp.ok) {
        els.statusText.textContent = '连接源页面失败';
        els.emptyState.textContent = `无法读取源页面：${(resp && resp.error) || '请刷新源页面后重试'}`;
        els.progressWrap.classList.add('hidden');
      }
    } catch (err) {
      els.statusText.textContent = '连接源页面失败';
      els.emptyState.textContent = String(err && err.message || err);
      els.progressWrap.classList.add('hidden');
    }
  }

  function bindActions() {
    els.exportBtn.addEventListener('click', () => {
      window.print();
    });
  }

  function init() {
    bindActions();
    start();
  }

  init();
})();
