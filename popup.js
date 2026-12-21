/**
 * PDF 图文排版助手 — Popup 控制面板
 * 负责配置 UI、读写 chrome.storage、与内容脚本通信。
 */

(function () {
  'use strict';

  const DEFAULT_CONFIG = {
    strategy: 'smart',
    margin: 12,
    imageHeightRatio: 90,
    zoom: 100,
    forceLoadImages: true,
    hideSiteChrome: false
  };

  const STORAGE_KEY = 'config';

  const els = {
    marginRange: document.getElementById('marginRange'),
    marginValue: document.getElementById('marginValue'),
    heightRatioRange: document.getElementById('heightRatioRange'),
    heightRatioValue: document.getElementById('heightRatioValue'),
    zoomRange: document.getElementById('zoomRange'),
    zoomValue: document.getElementById('zoomValue'),
    forceLoadCheck: document.getElementById('forceLoadCheck'),
    hideChromeCheck: document.getElementById('hideChromeCheck'),
    statusBar: document.getElementById('statusBar'),
    applyBtn: document.getElementById('applyBtn'),
    blockElementsBtn: document.getElementById('blockElementsBtn'),
    manualBtn: document.getElementById('manualBtn'),
    printBtn: document.getElementById('printBtn'),
    resetBtn: document.getElementById('resetBtn'),
    magazineBtn: document.getElementById('magazineBtn')
  };

  let config = Object.assign({}, DEFAULT_CONFIG);
  let manualMode = false;
  let excludePicking = false;
  let excludedCount = 0;

  function setStatus(text, isError) {
    els.statusBar.textContent = text;
    els.statusBar.classList.toggle('error', Boolean(isError));
  }

  function loadConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get({ [STORAGE_KEY]: DEFAULT_CONFIG }, (data) => {
        config = Object.assign({}, DEFAULT_CONFIG, data[STORAGE_KEY] || {});
        resolve(config);
      });
    });
  }

  function saveConfig() {
    chrome.storage.local.set({ [STORAGE_KEY]: config });
  }

  function renderConfig() {
    els.marginRange.value = config.margin;
    els.marginValue.textContent = `${config.margin} mm`;
    els.heightRatioRange.value = config.imageHeightRatio;
    els.heightRatioValue.textContent = `${config.imageHeightRatio}%`;
    els.zoomRange.value = config.zoom;
    els.zoomValue.textContent = `${config.zoom}%`;
    els.forceLoadCheck.checked = Boolean(config.forceLoadImages);
    els.hideChromeCheck.checked = Boolean(config.hideSiteChrome);
  }

  function bindConfigEvents() {
    els.marginRange.addEventListener('input', () => {
      config.margin = Number(els.marginRange.value);
      els.marginValue.textContent = `${config.margin} mm`;
      saveConfig();
    });
    els.heightRatioRange.addEventListener('input', () => {
      config.imageHeightRatio = Number(els.heightRatioRange.value);
      els.heightRatioValue.textContent = `${config.imageHeightRatio}%`;
      saveConfig();
    });
    els.zoomRange.addEventListener('input', () => {
      config.zoom = Number(els.zoomRange.value);
      els.zoomValue.textContent = `${config.zoom}%`;
      saveConfig();
    });
    els.forceLoadCheck.addEventListener('change', () => {
      config.forceLoadImages = els.forceLoadCheck.checked;
      saveConfig();
    });
    els.hideChromeCheck.addEventListener('change', () => {
      config.hideSiteChrome = els.hideChromeCheck.checked;
      saveConfig();
    });
  }

  function getActiveTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        resolve(tabs && tabs[0]);
      });
    });
  }

  function isRestrictedTab(tab) {
    if (!tab || !tab.url) return true;
    return /^(chrome|chrome-extension|edge|about|moz-extension):/i.test(tab.url);
  }

  function sendToTab(tabId, message) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: '无响应' });
          }
        });
      } catch (err) {
        resolve({ ok: false, error: String(err && err.message || err) });
      }
    });
  }

  async function ensureContentScript(tabId) {
    let resp = await sendToTab(tabId, { type: 'PING' });
    if (resp && resp.ok) {
      return { ok: true };
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      resp = await sendToTab(tabId, { type: 'PING' });
      if (resp && resp.ok) {
        return { ok: true };
      }
      return { ok: false, error: '内容脚本注入失败' };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  }

  async function applyToPage() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持注入，请在普通网页中使用', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    const resp = await sendToTab(tab.id, { type: 'APPLY', config });
    if (resp && resp.ok) {
      setStatus(`已应用 · 检测到 ${resp.imageCount} 张图片，已加载 ${resp.loadedCount} 张`);
    } else {
      setStatus(`应用失败：${(resp && resp.error) || '未知错误'}`, true);
    }
  }

  async function toggleManual() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持标注', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    const type = manualMode ? 'EXIT_MANUAL' : 'ENTER_MANUAL';
    const resp = await sendToTab(tab.id, { type });
    if (resp && resp.ok) {
      manualMode = !manualMode;
      els.manualBtn.textContent = manualMode ? '退出手动调整' : '手动调整';
      setStatus(manualMode
        ? '手动调整已开启：点击页面图片进行标注'
        : '已退出手动调整，标注已保留');
    } else {
      setStatus(`操作失败：${(resp && resp.error) || '未知错误'}`, true);
    }
  }

  function renderBlockBtn() {
    els.blockElementsBtn.textContent = excludePicking
      ? '完成屏蔽选取'
      : (excludedCount > 0 ? `屏蔽元素（${excludedCount}）` : '屏蔽页面元素');
    els.blockElementsBtn.classList.toggle('active', excludePicking);
  }

  async function toggleBlockElements() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持屏蔽元素', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    const type = excludePicking ? 'EXIT_EXCLUDE_PICK' : 'ENTER_EXCLUDE_PICK';
    const resp = await sendToTab(tab.id, { type });
    if (resp && resp.ok) {
      excludePicking = !excludePicking;
      excludedCount = Number(resp.count) || 0;
      renderBlockBtn();
      if (excludePicking) {
        setStatus('选取模式已开启：切到网页点选要屏蔽的元素');
      } else {
        setStatus(`已退出选取 · 当前屏蔽 ${excludedCount} 个元素，导出时自动排除`);
      }
    } else {
      setStatus(`操作失败：${(resp && resp.error) || '未知错误'}`, true);
    }
  }

  async function printPage() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持导出', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    const resp = await sendToTab(tab.id, { type: 'PRINT' });
    if (resp && resp.ok) {
      setStatus('已调起打印，请选择「另存为 PDF」');
    } else {
      setStatus(`调起打印失败：${(resp && resp.error) || '未知错误'}`, true);
    }
  }

  async function openMagazine() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持杂志排版，请在普通网页中使用', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    try {
      const url = chrome.runtime.getURL(
        `magazine.html?tab=${tab.id}&m=${config.margin}`
      );
      await chrome.tabs.create({ url });
      setStatus('已打开杂志画册，正在同步正文照片');
    } catch (err) {
      setStatus(`打开杂志画册失败：${String(err && err.message || err)}`, true);
    }
  }

  async function resetPage() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) {
      setStatus('当前页面不支持重置', true);
      return;
    }
    const ready = await ensureContentScript(tab.id);
    if (!ready.ok) {
      setStatus(`注入失败：${ready.error}`, true);
      return;
    }
    const resp = await sendToTab(tab.id, { type: 'RESET' });
    if (resp && resp.ok) {
      manualMode = false;
      els.manualBtn.textContent = '手动调整';
      setStatus('已重置页面排版与标注');
    } else {
      setStatus(`重置失败：${(resp && resp.error) || '未知错误'}`, true);
    }
  }

  async function syncState() {
    const tab = await getActiveTab();
    if (isRestrictedTab(tab)) return;
    const resp = await sendToTab(tab.id, { type: 'GET_STATE' });
    if (resp && resp.ok) {
      manualMode = Boolean(resp.manual);
      els.manualBtn.textContent = manualMode ? '退出手动调整' : '手动调整';
      excludePicking = Boolean(resp.excludePicking);
      excludedCount = Number(resp.excludedCount) || 0;
      renderBlockBtn();
      if (resp.applied) {
        setStatus(`已应用 · 检测到 ${resp.imageCount} 张图片`);
      }
    }
  }

  function bindActions() {
    els.applyBtn.addEventListener('click', applyToPage);
    els.blockElementsBtn.addEventListener('click', toggleBlockElements);
    els.manualBtn.addEventListener('click', toggleManual);
    els.printBtn.addEventListener('click', printPage);
    els.resetBtn.addEventListener('click', resetPage);
    els.magazineBtn.addEventListener('click', openMagazine);
  }

  async function init() {
    await loadConfig();
    renderConfig();
    bindConfigEvents();
    bindActions();
    await syncState();
  }

  init();
})();
