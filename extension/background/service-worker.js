/**
 * Hoard — Service Worker (Background)
 * 
 * Handles clip saving, badge updates, context menu, and dashboard opening.
 */

importScripts('../lib/storage.js');

/* ───────────── Context Menu ───────────── */

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'hoard-open-dashboard',
    title: 'Open Hoard Dashboard',
    contexts: ['action'],
  });

  // Set initial badge
  updateBadge();
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'hoard-open-dashboard') {
    openDashboard();
  }
});

/* ───────────── Message Handling ───────────── */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Must return true for async responses
  handleMessage(message, sender, sendResponse);
  return true;
});

async function handleMessage(message, sender, sendResponse) {
  try {
    switch (message.type) {
      case 'SAVE_CLIP': {
        const clip = await StorageService.saveClip(message.data);
        await updateBadge();
        sendResponse({ success: true, clip });
        break;
      }

      case 'CHECK_CLIPPED': {
        const existing = await StorageService.findByUrl(message.url);
        sendResponse({ exists: !!existing, clip: existing });
        break;
      }

      case 'OPEN_DASHBOARD': {
        await openDashboard(message.search || '');
        sendResponse({ success: true });
        break;
      }

      case 'GET_STATS': {
        const stats = await StorageService.getStats();
        sendResponse(stats);
        break;
      }

      case 'GET_RECENT_CLIPS': {
        const clips = await StorageService.getAllClips();
        sendResponse({ clips: clips.slice(0, message.limit || 5) });
        break;
      }

      default:
        sendResponse({ error: 'Unknown message type' });
    }
  } catch (err) {
    console.error('[Hoard] Service worker error:', err);
    sendResponse({ error: err.message });
  }
}

/* ───────────── Dashboard ───────────── */

async function openDashboard(search = '') {
  const dashboardUrl = chrome.runtime.getURL('dashboard/index.html');
  const queryUrl = search ? `${dashboardUrl}?search=${encodeURIComponent(search)}` : dashboardUrl;

  // Check if dashboard tab already exists
  const tabs = await chrome.tabs.query({ url: `${dashboardUrl}*` });

  if (tabs.length > 0) {
    // Focus existing tab
    await chrome.tabs.update(tabs[0].id, { active: true, url: queryUrl });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    // Open new tab
    await chrome.tabs.create({ url: queryUrl });
  }
}

/* ───────────── Badge ───────────── */

async function updateBadge() {
  try {
    const stats = await StorageService.getStats();
    const count = stats.totalClips;

    if (count > 0) {
      chrome.action.setBadgeText({ text: count > 99 ? '99+' : String(count) });
      chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
    } else {
      chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    // Storage might not be ready yet
  }
}

// Update badge when storage changes
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[StorageService.KEYS.CLIPS]) {
    updateBadge();
  }
});