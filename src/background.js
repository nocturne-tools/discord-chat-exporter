/* Nocturne Discord Chat Exporter: service worker.
   - On Discord tabs the toolbar button opens the panel on the page (no popup there).
   - Fetches pictures and files for the ZIP when Discord's CDN doesn't let the page read them.
   - Holds the print version for a moment so the PDF tab can pick it up. */
'use strict';

/* The store this copy was installed from, so "Rate it" opens the right review page.
   After publishing, put the real listing URLs here if the defaults do not open the right page. */
const STORES = {
  chrome: (id) => `https://chromewebstore.google.com/detail/${id}/reviews`,
  edge: (id) => `https://microsoftedge.microsoft.com/addons/detail/${id}`,
  firefox: (id) => `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(id)}/reviews/`,
};
async function reviewUrl() {
  const id = chrome.runtime.id, ua = navigator.userAgent;
  let upd = '';
  try { upd = (await chrome.management.getSelf()).updateUrl || ''; } catch {}
  if (/Firefox\//.test(ua) || /mozilla/i.test(upd)) return STORES.firefox(id);
  if (/microsoft/i.test(upd) || (!upd && /Edg\//.test(ua))) return STORES.edge(id);
  return STORES.chrome(id); // Chrome, Brave, Opera and Vivaldi install from the Chrome Web Store
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.type === 'nx:hello' && sender.tab?.id != null) {
    chrome.action.setPopup({ tabId: sender.tab.id, popup: '' });
    return;
  }
  if (msg?.type === 'nx:fetch') { fetchFile(msg.url, msg.max).then(send, (e) => send({ ok: false, error: String(e?.message || e) })); return true; }
  if (msg?.type === 'nx:part') {
    const f = parts.get(msg.id);
    if (!f) { send({ ok: false }); return; }
    const from = msg.part * PART;
    send({ ok: true, b64: b64(f.buf.subarray(from, from + PART)) });
    if (from + PART >= f.buf.length) parts.delete(msg.id);
    return;
  }
  if (msg?.type === 'nx:print') {
    const id = Math.random().toString(36).slice(2);
    prints.set(id, { html: msg.html, title: msg.title });
    setTimeout(() => prints.delete(id), 10 * 60000);
    chrome.tabs.create({ url: chrome.runtime.getURL(`print/print.html#${id}`), index: sender.tab ? sender.tab.index + 1 : undefined }).then(() => send({ ok: true }));
    return true;
  }
  if (msg?.type === 'nx:print-get') { send(prints.get(msg.id) || null); return; }
  if (msg?.type === 'nx:rate') { reviewUrl().then((url) => chrome.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined })).then(() => send({ ok: true }), () => send({ ok: false })); return true; }
});

chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.sendMessage(tab.id, { type: 'nx:toggle' }).catch(async () => {
    await chrome.action.setPopup({ tabId: tab.id, popup: 'popup/popup.html' });
    chrome.action.openPopup?.().catch(() => {});
  });
});

const prints = new Map();

async function fetchFile(url, max) {
  if (!/^https:\/\/([a-z0-9-]+\.)*(discordapp\.(com|net)|Discord\.com)\//i.test(url)) return { ok: false, error: 'Not a Discord file.' };
  const r = await fetch(url, { credentials: 'omit' });
  if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
  const len = +r.headers.get('content-length') || 0;
  if (max && len > max) return { ok: false, skip: true };
  const buf = new Uint8Array(await r.arrayBuffer());
  if (max && buf.length > max) return { ok: false, skip: true };
  const out = { ok: true, type: r.headers.get('content-type') || '', size: buf.length, b64: b64(buf.subarray(0, PART)) };
  // a message can carry about 64 MB, so big files are handed over in parts
  if (buf.length > PART) {
    out.id = Math.random().toString(36).slice(2);
    parts.set(out.id, { buf });
    setTimeout(() => parts.delete(out.id), 5 * 60000);
  }
  return out;
}
const PART = 16 * 1048576;
const parts = new Map();
function b64(buf) {
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
