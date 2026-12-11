// AARTHA MV3 service worker. The toolbar icon opens the complete workspace in a tab.
chrome.action.onClicked.addListener(async () => {
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL('index.html'), active: true });
  } catch (error) {
    console.error('AARTHA could not open its workspace tab:', error);
  }
});
