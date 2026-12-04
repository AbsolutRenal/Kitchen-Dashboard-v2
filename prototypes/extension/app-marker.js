// Runs on the dashboard itself: just tells the page the extension is loaded.
document.documentElement.dataset.kdExtension = chrome.runtime.getManifest().version;
