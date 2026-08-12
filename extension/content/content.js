/**
 * Hoard — Content Script
 * 
 * Injected into X/Twitter pages. Observes the DOM for tweets 
 * and injects "Clip" buttons into each tweet's action bar.
 */

document.addEventListener('DOMContentLoaded', () => {
  // Init the cache listener (listens for CustomEvents from page world)
  if (window.TwitterVideoInterceptor) {
    window.TwitterVideoInterceptor.init();
  }
});

// Also init immediately in case DOMContentLoaded already fired
if (window.TwitterVideoInterceptor) {
  window.TwitterVideoInterceptor.init();
}

(function () {
  'use strict';

  /* ───────────── Config ───────────── */

  const DEBOUNCE_MS = 300;
  const TOAST_DURATION_MS = 3500;
  const BUTTON_SELECTOR = '.hoard-clip-btn';

  /* ───────────── SVG Icons ───────────── */

  const ICONS = {
    clip: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26z"/></svg>`,
    check: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`,
    saved: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26z"/></svg>`,
  };

  /* ───────────── Toast System ───────────── */

  let toastTimeout = null;

  function showToast(message, type = 'success') {
    // Remove existing toast
    const existing = document.querySelector('.hoard-toast');
    if (existing) existing.remove();
    if (toastTimeout) clearTimeout(toastTimeout);

    const toast = document.createElement('div');
    toast.className = `hoard-toast hoard-toast--${type}`;
    toast.innerHTML = `
      <div class="hoard-toast__content">
        <span class="hoard-toast__icon">${type === 'success' ? ICONS.check : '⚠️'}</span>
        <span class="hoard-toast__text">${message}</span>
        <button class="hoard-toast__action" data-action="open-dashboard">Open Dashboard →</button>
      </div>
    `;

    document.body.appendChild(toast);

    // Trigger animation
    requestAnimationFrame(() => {
      toast.classList.add('hoard-toast--visible');
    });

    // Open dashboard on click
    toast.querySelector('[data-action="open-dashboard"]').addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
    });

    // Auto-dismiss
    toastTimeout = setTimeout(() => {
      toast.classList.remove('hoard-toast--visible');
      setTimeout(() => toast.remove(), 300);
    }, TOAST_DURATION_MS);
  }

  /* ───────────── Button Injection ───────────── */

  function createClipButton() {
    const wrapper = document.createElement('div');
    wrapper.className = 'hoard-clip-btn';
    wrapper.setAttribute('role', 'button');
    wrapper.setAttribute('tabindex', '0');
    wrapper.setAttribute('aria-label', 'Clip with Hoard');
    wrapper.title = 'Clip with Hoard';

    wrapper.innerHTML = `
      <div class="hoard-clip-btn__inner">
        <div class="hoard-clip-btn__icon">${ICONS.clip}</div>
        <span class="hoard-clip-btn__label">Clip</span>
      </div>
    `;

    return wrapper;
  }

  async function handleClip(tweetElement, button) {
    // Prevent double-clip
    if (button.classList.contains('hoard-clip-btn--loading') ||
      button.classList.contains('hoard-clip-btn--saved')) {
      return;
    }

    // Parse tweet data
    const tweetData = TwitterParser.parseTweet(tweetElement);
    if (!tweetData) {
      showToast('Could not parse this post', 'error');
      return;
    }

    // Check if already clipped
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CHECK_CLIPPED',
        url: tweetData.url,
      });

      if (response?.exists) {
        markAsSaved(button);
        showToast('Already in your Hoard! ✨', 'success');
        return;
      }
    } catch (err) {
      // Service worker might not respond — continue anyway
    }

    // Show loading state
    button.classList.add('hoard-clip-btn--loading');

    try {
      // Send to service worker for saving
      const response = await chrome.runtime.sendMessage({
        type: 'SAVE_CLIP',
        data: tweetData,
      });

      if (response?.success) {
        markAsSaved(button);
        showToast('Clipped to your Hoard! ✨', 'success');
      } else {
        throw new Error(response?.error || 'Unknown error');
      }
    } catch (err) {
      console.error('[Hoard] Clip error:', err);
      button.classList.remove('hoard-clip-btn--loading');
      showToast('Failed to clip. Try again.', 'error');
    }
  }

  function markAsSaved(button) {
    button.classList.remove('hoard-clip-btn--loading');
    button.classList.add('hoard-clip-btn--saved');
    button.querySelector('.hoard-clip-btn__icon').innerHTML = ICONS.saved;
    button.querySelector('.hoard-clip-btn__label').textContent = 'Saved';
  }

  /* ───────────── Process Tweets ───────────── */

  function processTweet(tweetEl) {
    // Skip if already has button
    if (TwitterParser.hasClipButton(tweetEl)) return;

    // Find action bar (the row with reply, retweet, like, share buttons)
    const actionBar = tweetEl.querySelector('[role="group"]');
    if (!actionBar) return;

    const clipButton = createClipButton();

    // Click handler
    clipButton.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleClip(tweetEl, clipButton);
    });

    // Keyboard handler
    clipButton.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        handleClip(tweetEl, clipButton);
      }
    });

    // Check if this tweet was already clipped (async — updates button after check)
    checkIfClipped(tweetEl, clipButton);

    // Insert before the last child of action bar (usually the share button)
    actionBar.appendChild(clipButton);
  }

  async function checkIfClipped(tweetEl, button) {
    const meta = TwitterParser.parseMeta(tweetEl);
    if (!meta.url) return;

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CHECK_CLIPPED',
        url: meta.url,
      });

      if (response?.exists) {
        markAsSaved(button);
      }
    } catch (err) {
      // Service worker not ready yet — ignore
    }
  }

  function processAllTweets() {
    const tweets = document.querySelectorAll(TwitterParser.SELECTORS.TWEET);
    tweets.forEach(processTweet);
  }

  /* ───────────── MutationObserver ───────────── */

  let debounceTimer = null;

  function debouncedProcessAll() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(processAllTweets, DEBOUNCE_MS);
  }

  const observer = new MutationObserver((mutations) => {
    let shouldProcess = false;

    for (const mutation of mutations) {
      if (mutation.addedNodes.length > 0) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            // Check if the added node is or contains a tweet
            if (
              node.matches?.(TwitterParser.SELECTORS.TWEET) ||
              node.querySelector?.(TwitterParser.SELECTORS.TWEET)
            ) {
              shouldProcess = true;
              break;
            }
          }
        }
      }
      if (shouldProcess) break;
    }

    if (shouldProcess) {
      debouncedProcessAll();
    }
  });

  /* ───────────── Init ───────────── */

  function init() {
    // Process existing tweets
    processAllTweets();

    // Watch for new tweets (infinite scroll, navigation)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    // Also process on URL changes (Twitter is a SPA)
    let lastUrl = location.href;
    const urlObserver = new MutationObserver(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        // Small delay for DOM to update after navigation
        setTimeout(processAllTweets, 500);
      }
    });
    urlObserver.observe(document.querySelector('head > title') || document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    console.log('[Hoard] Content script initialized on', location.hostname);
  }

  // Start when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
