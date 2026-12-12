// AARTHA MV3 service worker. The toolbar icon opens the complete workspace in a tab.
chrome.action.onClicked.addListener(async () => {
  try {
    await chrome.tabs.create({
      url: chrome.runtime.getURL("index.html"),
      active: true,
    });
  } catch (error) {
    console.error("AARTHA could not open its workspace tab:", error);
  }
});

importScripts("drive.js");
const drive = createDrive({
  async token(interactive, expired) {
    if (!chrome.runtime.getManifest().oauth2)
      throw Error("Chrome OAuth client has not been registered.");
    if (expired)
      await chrome.identity.removeCachedAuthToken({ token: expired });
    const { token } = await chrome.identity.getAuthToken({ interactive });
    if (!token) throw Error("Connect your Google account.");
    return token;
  },
  clear: () => chrome.identity.clearAllCachedAuthTokens(),
});
chrome.runtime.onMessage.addListener((message, sender, send) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("index.html") ||
    !message?.drive
  )
    return;
  drive(message.drive).then(
    (value) => send({ value }),
    (e) => send({ error: e.message }),
  );
  return true;
});
