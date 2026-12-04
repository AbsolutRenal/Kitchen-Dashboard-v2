// Service worker of the webview-bar extension.
const API = 'http://127.0.0.1:5000/api/favourites';

// Save requests come from bar.js. The fetch runs here, not in the page, so the
// site's CSP / CORS rules do not apply.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'kd-save') return false;
  fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(msg.fav),
  })
    .then(async (r) => {
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'HTTP ' + r.status);
      sendResponse({ ok: true, duplicate: !!body.duplicate });
    })
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true; // keep the channel open for the async response
});

// window.open() / target=_blank that slipped through: load the URL in the
// original tab and close the new one, so the kiosk always has a single tab.
chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
  try {
    await chrome.tabs.update(sourceTabId, { url, active: true });
    await chrome.tabs.remove(tabId);
  } catch (_) { /* tab already gone */ }
});
