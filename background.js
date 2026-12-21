/**
 * Background service worker
 * 抓取跨域图片并转换为 dataURL，供杂志页使用，避免防盗链/跨域导致图片加载失败。
 */

const FETCH_TIMEOUT_MS = 15000;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('FileReader 读取失败'));
    reader.readAsDataURL(blob);
  });
}

async function fetchImageAsDataUrl(url, referrer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const init = {
      signal: controller.signal,
      credentials: 'include',
      cache: 'force-cache'
    };
    if (referrer && /^https?:\/\//i.test(referrer)) {
      init.referrer = referrer;
      init.referrerPolicy = 'no-referrer-when-downgrade';
    }
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const mimeType = response.headers.get('content-type') || 'image/png';
    if (!mimeType.startsWith('image/')) {
      throw new Error(`非图片响应: ${mimeType}`);
    }
    const blob = await response.blob();
    const dataUrl = await blobToDataUrl(blob);
    return { ok: true, dataUrl };
  } catch (err) {
    const reason = err && err.name === 'AbortError'
      ? '请求超时'
      : (err && err.message) || String(err);
    return { ok: false, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'FETCH_IMAGE') {
    return undefined;
  }
  const url = message.url;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    sendResponse({ ok: false, error: '无效的图片地址' });
    return undefined;
  }
  fetchImageAsDataUrl(url, message.referrer).then(sendResponse);
  return true; // 异步响应
});
