/**
 * Hoard — X/Twitter Platform Parser
 * 
 * Extracts structured data from X/Twitter's DOM.
 * Uses data-testid attributes as primary selectors (most stable across updates).
 */

const TwitterParser = {
  /* ───────────── Selectors ───────────── */

  SELECTORS: {
    TWEET: 'article[data-testid="tweet"]',
    USER_NAME: '[data-testid="User-Name"]',
    TWEET_TEXT: '[data-testid="tweetText"]',
    TWEET_PHOTO: '[data-testid="tweetPhoto"]',
    CARD: '[data-testid="card.wrapper"]',
    ACTION_BAR: '[role="group"]',
    QUOTED_TWEET: '[aria-labelledby]', // Quoted tweets have this pattern
    VIDEO: 'video',
    GIF: '[data-testid="tweetGif"]', // GIFs on Twitter
  },

  /* ───────────── Quoted Tweet Container Finder ───────────── */

  /**
   * Find the quoted tweet container element, if any.
   * Returns the element so it can be excluded from main media parsing.
   */
  _findQuotedContainer(tweetEl) {
    // Primary: Twitter's explicit quoteTweet testid
    const explicit = tweetEl.querySelector('[data-testid="quoteTweet"]');
    if (explicit) return explicit;

    // Secondary: a div[role="link"] that contains a tweetText
    // (quoted tweets are rendered as clickable link blocks)
    const roleLinks = tweetEl.querySelectorAll('div[role="link"]');
    for (const el of roleLinks) {
      if (el.querySelector('[data-testid="tweetText"]') ||
        el.querySelector('[data-testid="tweetPhoto"]') ||
        el.querySelector('time')) {
        return el;
      }
    }

    return null;
  },

  /* ───────────── Main Parse ───────────── */

  /**
   * Parse a tweet article element into structured data.
   * @param {HTMLElement} tweetElement - The <article> element
   * @returns {Object|null} Parsed tweet data
   */
  parseTweet(tweetElement) {
    if (!tweetElement) return null;

    try {

      const quotedContainer = this._findQuotedContainer(tweetElement);

      const author = this.parseAuthor(tweetElement);
      const content = this.parseContent(tweetElement, quotedContainer);
      const metrics = this.parseMetrics(tweetElement);
      const meta = this.parseMeta(tweetElement);
      const quotedPost = this.parseQuotedTweet(tweetElement, quotedContainer);

      return {
        platform: 'twitter',
        url: meta.url,
        author,
        content,
        metrics,
        timestamp: meta.timestamp,
        tweetId: meta.tweetId,
        quotedPost,
        thread: null, // Thread detection handled at content.js level
      };
    } catch (err) {
      console.error('[Hoard] Error parsing tweet:', err);
      return null;
    }
  },

  /* ───────────── Author ───────────── */

  parseAuthor(tweetEl) {
    const userNameEl = tweetEl.querySelector(this.SELECTORS.USER_NAME);
    if (!userNameEl) return { name: 'Unknown', handle: '@unknown', avatarUrl: '' };

    // Display name: first link text in the user-name group
    const nameLinks = userNameEl.querySelectorAll('a');
    const name = nameLinks[0]?.textContent?.trim() || 'Unknown';

    // Handle: the span that starts with @
    const allSpans = userNameEl.querySelectorAll('span');
    let handle = '@unknown';
    for (const span of allSpans) {
      const text = span.textContent?.trim();
      if (text && text.startsWith('@')) {
        handle = text;
        break;
      }
    }

    // Avatar: img inside the tweet element with alt containing profile or photo
    const avatarImg = tweetEl.querySelector('div[data-testid="Tweet-User-Avatar"] img');
    // const avatarUrl = avatarImg?.src || '';

    // Use the avatar URL exactly as Twitter provides it — do NOT append format params
    // Profile images use _normal, _bigger, _400x400 suffixes, not ?name= params
    let avatarUrl = avatarImg?.src || '';

    // Upgrade avatar from _normal (48px) to _400x400 for better quality
    if (avatarUrl && avatarUrl.includes('_normal.')) {
      avatarUrl = avatarUrl.replace('_normal.', '_400x400.');
    }

    return { name, handle, avatarUrl };
  },

  /* ───────────── Content ───────────── */

  parseContent(tweetEl, quotedContainer = null) {
    // Text content
    const textEl = tweetEl.querySelector(this.SELECTORS.TWEET_TEXT);
    const text = textEl?.textContent?.trim() || '';
    const html = textEl?.innerHTML || '';

    // Media
    const media = this.parseMedia(tweetEl, quotedContainer);

    return { text, html, media };
  },

  /* ───────────── Media ───────────── */

  parseMedia(tweetEl, quotedContainer = null) {

    const media = [];
    const meta = this.parseMeta(tweetEl);

    // Collect all avatar image src values to use as a blocklist
    const avatarSrcs = new Set();
    tweetEl.querySelectorAll([
      'div[data-testid="Tweet-User-Avatar"] img',
      'div[data-testid="tweet-user-avatar"] img',
      'a[role="link"] img[src*="profile_images"]',
      'img[src*="_normal."]',
      'img[src*="_400x400."]',
      'img[src*="_bigger."]',
      'img[src*="profile_images"]',
    ].join(',')).forEach((img) => {
      if (img.src) avatarSrcs.add(img.src.replace(/\?.*$/, '')); // store without query params
    });

    const isAvatarImg = (img) => {
      if (!img?.src) return true;

      const src = img.src;
      const srcBase = src.replace(/\?.*$/, '');

      // Blocklist match
      if (avatarSrcs.has(srcBase)) return true;

      // URL pattern checks
      if (src.includes('profile_images')) return true;
      if (src.includes('_normal.')) return true;
      if (src.includes('_400x400.')) return true;
      if (src.includes('_bigger.')) return true;
      if (src.includes('_mini.')) return true;

      // Must be a pbs.twimg.com/media/ URL to be tweet media
      // Reposted author avatars are never under /media/
      if (
        !src.includes('pbs.twimg.com/media/') &&
        !src.includes('pbs.twimg.com/amplify_video_thumb') &&
        !src.includes('pbs.twimg.com/ext_tw_video_thumb') &&
        !src.includes('pbs.twimg.com/tweet_video_thumb')
      ) { return true; } // not a known media URL pattern → treat as non-media

      // Check DOM ancestry — if the img is inside an avatar wrapper, skip it
      const avatarWrapper = img.closest([
        'div[data-testid="Tweet-User-Avatar"]',
        'div[data-testid="tweet-user-avatar"]',
        'div[data-testid="UserAvatar-Container"]',
        'a[data-testid="UserAvatar-Container"]',
      ].join(','));
      if (avatarWrapper) return true;

      return false;

    }

    /**
    * Check if an element is inside the quoted tweet container.
    */
    const isInQuoted = (el) => {
      if (!quotedContainer) return false;
      return quotedContainer.contains(el);
    };


    // --- Images ---
    const photoEls = tweetEl.querySelectorAll(this.SELECTORS.TWEET_PHOTO);
    photoEls.forEach((photoEl) => {

      if (isInQuoted(photoEl)) return;

      // Skip photo containers that are inside a quoted tweet
      // (quoted tweets are parsed separately)
      if (photoEl.closest('[data-testid="quoteTweet"]')) return;

      const img = photoEl.querySelector('img');
      if (!img?.src) return;
      if (isAvatarImg(img)) return;

      let url = img.src;
      if (url.includes('pbs.twimg.com/media/') && !url.includes('name=large')) {
        url = url.replace(/\?.*$/, '') + '?format=jpg&name=large';
      }
      media.push({ type: 'image', url, alt: img.alt || '' });
    });

    // --- Videos ---
    const videoEls = tweetEl.querySelectorAll(this.SELECTORS.VIDEO);
    videoEls.forEach((videoEl) => {

      if (isInQuoted(videoEl)) return;

      const closestArticle = videoEl.closest('article');
      if (closestArticle !== tweetEl) return;

      const poster = videoEl.poster || '';

      // Primary: look up by thumbnail in interceptor cache
      let cachedVideo = null;
      if (window.TwitterVideoInterceptor) {
        cachedVideo = window.TwitterVideoInterceptor.getByThumbnail(poster);
      }

      if (cachedVideo?.url) {
        console.log('[Hoard] Using cached video URL:', cachedVideo.url);
        media.push({
          type: 'video',
          url: cachedVideo.url,
          thumbnailUrl: cachedVideo.thumbnailUrl || poster,
          tweetUrl: meta?.url || '',
        });
        return;
      }

      // Fallback: DOM sources (unlikely to work for HLS but worth trying)
      let src = '';
      const sources = Array.from(videoEl.querySelectorAll('source'));
      const mp4 = sources.find((s) =>
        s.type === 'video/mp4' || s.src?.includes('.mp4')
      );
      src = mp4?.src || sources[0]?.src || videoEl.currentSrc || videoEl.src || '';
      if (src.startsWith('blob:')) src = '';

      console.warn('[Hoard] Video not in cache, poster:', poster);

      media.push({
        type: 'video',
        url: src,           // likely empty — will show thumbnail+link fallback
        thumbnailUrl: poster,
        tweetUrl: meta?.url || '',
      });
    });

    // --- GIFs ---
    const gifEls = tweetEl.querySelectorAll(this.SELECTORS.GIF);
    gifEls.forEach((gifEl) => {

      if (isInQuoted(gifEl)) return;

      const video = gifEl.querySelector('video');
      if (!video) return;

      // GIFs are plain mp4 loops — not HLS, so currentSrc works
      let src = video.currentSrc || video.src || '';
      if (!src || src.startsWith('blob:')) {
        const source =
          gifEl.querySelector('source[type="video/mp4"]') ||
          gifEl.querySelector('source');
        src = source?.src || '';
      }
      if (src.startsWith('blob:')) src = '';

      if (src) {
        media.push({
          type: 'gif',
          url: src,
          thumbnailUrl: video.poster || '',
        });
      }
    });

    return media;
  },

  /* ───────────── Metrics ───────────── */

  parseMetrics(tweetEl) {
    const metrics = { likes: 0, retweets: 0, replies: 0, views: 0, bookmarks: 0 };

    // The action bar contains buttons with aria-label describing counts
    const actionBar = tweetEl.querySelector(this.SELECTORS.ACTION_BAR);
    if (!actionBar) return metrics;

    const buttons = actionBar.querySelectorAll('button');
    buttons.forEach((btn) => {
      const label = (btn.getAttribute('aria-label') || '').toLowerCase();
      const count = this.parseCountFromLabel(label);

      if (label.includes('repl') || label.includes('comment')) {
        metrics.replies = count;
      } else if (label.includes('repost') || label.includes('retweet')) {
        metrics.retweets = count;
      } else if (label.includes('like')) {
        metrics.likes = count;
      } else if (label.includes('bookmark')) {
        metrics.bookmarks = count;
      } else if (label.includes('view')) {
        metrics.views = count;
      }
    });

    // Views are sometimes in a separate link
    if (metrics.views === 0) {
      const viewLink = tweetEl.querySelector('a[href*="/analytics"]');
      if (viewLink) {
        metrics.views = this.parseCountFromText(viewLink.textContent);
      }
    }

    return metrics;
  },

  /**
   * Parse a count from an aria-label like "42 Likes" or "1,234 replies"
   */
  parseCountFromLabel(label) {
    const match = label.match(/([\d,\.]+[KkMm]?)/);
    if (!match) return 0;
    return this.parseCountFromText(match[1]);
  },

  /**
   * Parse display counts like "1.2K", "42", "1,234", "2M"
   */
  parseCountFromText(text) {
    if (!text) return 0;
    text = text.trim().replace(/,/g, '');

    const multipliers = { k: 1000, m: 1000000, b: 1000000000 };
    const match = text.match(/([\d.]+)\s*([KkMmBb])?/);
    if (!match) return 0;

    const num = parseFloat(match[1]);
    const suffix = (match[2] || '').toLowerCase();
    return Math.round(num * (multipliers[suffix] || 1));
  },

  /* ───────────── Metadata ───────────── */

  parseMeta(tweetEl) {
    let url = '';
    let tweetId = '';
    let timestamp = '';

    // Find the timestamp link — it links to /username/status/id
    const timeEl = tweetEl.querySelector('time');
    if (timeEl) {
      timestamp = timeEl.getAttribute('datetime') || '';
      const linkEl = timeEl.closest('a');
      if (linkEl?.href) {
        url = linkEl.href;
        // Extract tweet ID from URL
        const idMatch = url.match(/\/status\/(\d+)/);
        if (idMatch) tweetId = idMatch[1];
      }
    }

    // Fallback: find any status link
    if (!url) {
      const statusLinks = tweetEl.querySelectorAll('a[href*="/status/"]');
      for (const link of statusLinks) {
        if (link.href.match(/\/status\/\d+$/)) {
          url = link.href;
          const idMatch = url.match(/\/status\/(\d+)/);
          if (idMatch) tweetId = idMatch[1];
          break;
        }
      }
    }

    return { url, tweetId, timestamp };
  },

  /* ───────────── Quoted Tweet ───────────── */

  parseQuotedTweet(tweetEl, quotedContainer = null) {
    // Quoted tweets are nested inside the main tweet article
    // They typically have a specific container with role or data-testid

    const container = quotedContainer || this._findQuotedContainer(tweetEl);
    if (!container) return null;

    try {
      // Text
      const textEl = container.querySelector('[data-testid="tweetText"]');
      const text = textEl?.textContent?.trim() || '';
      const html = textEl?.innerHTML || '';

      // Author of quoted tweet
      const spans = quotedContainer.querySelectorAll('span');
      let qtAuthorName = '';
      let qtHandle = '';
      for (const span of spans) {
        const t = span.textContent?.trim();
        if (t?.startsWith('@')) qtHandle = t;
        else if (t && !qtAuthorName && !t.startsWith('·') && !t.includes('/') && t.length > 1) {
          qtAuthorName = t;
        }
      }

      // Media in quoted tweet
      const media = this._parseQuotedMedia(quotedContainer);

      // URL + timestamp
      const timeEl = quotedContainer.querySelector('time');
      const linkEl = timeEl?.closest('a');
      const url = linkEl?.href || '';
      const timestamp = timeEl?.getAttribute('datetime') || '';

      return {
        platform: 'twitter',
        url,
        author: { name: qtAuthorName, handle: qtHandle, avatarUrl: '' },
        content: { text, html, media },
        metrics: { likes: 0, retweets: 0, replies: 0, views: 0 },
        timestamp,
      };
    } catch (err) {
      console.error('[Hoard] Error parsing quoted tweet:', err);
      return null;
    }
  },

  /**
 * Extract media specifically from inside the quoted tweet container.
 */
  _parseQuotedMedia(quotedContainer) {
    const media = [];

    // Images
    const photoEls = quotedContainer.querySelectorAll(this.SELECTORS.TWEET_PHOTO);
    photoEls.forEach((photoEl) => {
      const img = photoEl.querySelector('img');
      if (!img?.src) return;
      if (img.src.includes('profile_images')) return;

      let url = img.src;
      if (url.includes('pbs.twimg.com/media/') && !url.includes('name=large')) {
        url = url.replace(/\?.*$/, '') + '?format=jpg&name=large';
      }
      media.push({ type: 'image', url, alt: img.alt || '' });
    });

    // Videos
    const videoEls = quotedContainer.querySelectorAll('video');
    videoEls.forEach((videoEl) => {
      const poster = videoEl.poster || '';
      if (poster.includes('profile_images')) return;

      let cachedVideo = null;
      if (window.TwitterVideoInterceptor) {
        cachedVideo = window.TwitterVideoInterceptor.getByThumbnail(poster);
      }

      if (cachedVideo?.url) {
        media.push({
          type: 'video',
          url: cachedVideo.url,
          thumbnailUrl: cachedVideo.thumbnailUrl || poster,
          tweetUrl: '',
        });
        return;
      }

      let src = '';
      const sources = Array.from(videoEl.querySelectorAll('source'));
      const mp4 = sources.find((s) => s.type === 'video/mp4' || s.src?.includes('.mp4'));
      src = mp4?.src || sources[0]?.src || videoEl.currentSrc || videoEl.src || '';
      if (src.startsWith('blob:')) src = '';

      if (poster || src) {
        media.push({ type: 'video', url: src, thumbnailUrl: poster, tweetUrl: '' });
      }
    });

    // GIFs
    const gifEls = quotedContainer.querySelectorAll(this.SELECTORS.GIF);
    gifEls.forEach((gifEl) => {
      const video = gifEl.querySelector('video');
      if (!video) return;
      let src = video.currentSrc || video.src || '';
      if (!src || src.startsWith('blob:')) {
        const source = gifEl.querySelector('source[type="video/mp4"]') || gifEl.querySelector('source');
        src = source?.src || '';
      }
      if (src.startsWith('blob:')) src = '';
      if (src) {
        media.push({ type: 'gif', url: src, thumbnailUrl: video.poster || '' });
      }
    });

    return media;
  },

  /* ───────────── Utility ───────────── */

  /**
   * Check if a tweet element has already been processed (has a Hoard button).
   */
  hasClipButton(tweetEl) {
    return tweetEl.querySelector('.hoard-clip-btn') !== null;
  },
};

// Export for content.js
if (typeof window !== 'undefined') {
  window.TwitterParser = TwitterParser;
}
