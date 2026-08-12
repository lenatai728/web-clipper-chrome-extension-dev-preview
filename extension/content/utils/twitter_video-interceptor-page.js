/**
 * Hoard — Video Interceptor (Page World / MAIN)
 * Intercepts fetch, XHR, and scans existing video elements.
 */

(function () {
    'use strict';

    if (window.__hoardInterceptorActive) return;
    window.__hoardInterceptorActive = true;

    /* ─── Dispatch helper ─── */
    function dispatch(videos) {
        if (!videos.length) return;
        window.dispatchEvent(new CustomEvent('hoard:videos-found', {
            detail: { videos },
        }));
    }

    /* ─── URL extractor from thumbnail ─── */
    // Twitter poster URLs contain the media ID:
    // https://pbs.twimg.com/amplify_video_thumb/MEDIA_ID/img/xxx.jpg
    // https://pbs.twimg.com/ext_tw_video_thumb/MEDIA_ID/pu/img/xxx.jpg
    // https://pbs.twimg.com/tweet_video_thumb/HASH.png
    function extractMediaIdFromThumb(url) {
        if (!url) return null;
        const m = url.match(/(?:amplify_video_thumb|ext_tw_video_thumb)\/(\d+)/);
        return m ? m[1] : null;
    }

    /* ─── JSON walker ─── */
    function extractVideos(obj, results, depth = 0) {
        if (!obj || typeof obj !== 'object' || depth > 30) return;

        if (obj.video_info?.variants && Array.isArray(obj.video_info.variants)) {
            const best = getBestMp4(obj.video_info.variants);
            if (best) {
                const thumbnail = obj.media_url_https || obj.media_url || '';
                const mediaId = obj.id_str || obj.media_id_string
                    || extractMediaIdFromThumb(thumbnail) || '';

                results.push({
                    mediaId,
                    url: best.url,
                    thumbnailUrl: thumbnail,
                    allVariants: obj.video_info.variants,
                });
            }
        }

        if (Array.isArray(obj)) {
            for (const item of obj) extractVideos(item, results, depth + 1);
        } else {
            for (const key of Object.keys(obj)) {
                const val = obj[key];
                if (val && typeof val === 'object') {
                    extractVideos(val, results, depth + 1);
                }
            }
        }
    }

    function getBestMp4(variants) {
        const mp4s = variants.filter(
            (v) => v.content_type === 'video/mp4' && v.url && v.bitrate != null
        );
        if (mp4s.length > 0) {
            return mp4s.reduce((a, b) => (b.bitrate > a.bitrate ? b : a));
        }
        return variants.find((v) => v.url?.includes('.mp4')) || null;
    }

    function tryParseAndExtract(text) {
        try {
            const data = JSON.parse(text);
            const results = [];
            extractVideos(data, results);
            if (results.length) dispatch(results);
        } catch (_) { }
    }

    /* ─── 1. Intercept fetch ─── */
    const _fetch = window.fetch;
    window.fetch = async function (...args) {
        const response = await _fetch.apply(this, args);
        try {
            const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
            // Cast wide net — intercept all GraphQL and timeline calls
            if (url.includes('/graphql/') || url.includes('twitter.com/i/api')) {
                const clone = response.clone();
                clone.text().then(tryParseAndExtract).catch(() => { });
            }
        } catch (_) { }
        return response;
    };

    /* ─── 2. Intercept XHR ─── */
    const _XHROpen = XMLHttpRequest.prototype.open;
    const _XHRSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__hoardUrl = url || '';
        return _XHROpen.apply(this, [method, url, ...rest]);
    };

    XMLHttpRequest.prototype.send = function (...args) {
        const url = this.__hoardUrl || '';
        if (url.includes('/graphql/') || url.includes('twitter.com/i/api')) {
            this.addEventListener('load', function () {
                try {
                    tryParseAndExtract(this.responseText);
                } catch (_) { }
            });
        }
        return _XHRSend.apply(this, args);
    };

    /* ─── 3. Scan existing <video> elements ─── */
    // Twitter may have already rendered videos before our script ran
    function scanExistingVideos() {
        const videos = document.querySelectorAll('video');
        const results = [];

        videos.forEach((v) => {
            const poster = v.poster || '';
            if (!poster) return;

            const mediaId = extractMediaIdFromThumb(poster);
            // We can't get the mp4 URL from the DOM directly,
            // but we store the thumbnail so the cache can be populated
            // when the API response comes in later
            if (mediaId) {
                // Fire a placeholder so content script knows to watch for this
                results.push({
                    mediaId,
                    url: '', // will be filled by API intercept
                    thumbnailUrl: poster,
                    allVariants: [],
                });
            }
        });

        if (results.length) {
            dispatch(results);
        }
    }

    /* ─── 4. Watch for new <video> elements via MutationObserver ─── */
    // When Twitter adds a video to the DOM, immediately try to get its URL
    // from the React fiber (internal state)
    function getVideoUrlFromFiber(videoEl) {
        try {
            // Walk React fiber to find the video src
            const fiberKey = Object.keys(videoEl).find(
                (k) => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
            );
            if (!fiberKey) return null;

            let fiber = videoEl[fiberKey];
            let depth = 0;
            while (fiber && depth < 40) {
                const props = fiber.memoizedProps || fiber.pendingProps;
                if (props?.src && typeof props.src === 'string' && props.src.includes('video.twimg.com')) {
                    return props.src;
                }
                // Also check children props
                if (props?.children) {
                    const children = Array.isArray(props.children) ? props.children : [props.children];
                    for (const child of children) {
                        if (child?.props?.src?.includes('video.twimg.com')) {
                            return child.props.src;
                        }
                    }
                }
                fiber = fiber.return;
                depth++;
            }
        } catch (_) { }
        return null;
    }

    function handleVideoElement(videoEl) {
        const poster = videoEl.poster || '';
        if (!poster) return;

        const mediaId = extractMediaIdFromThumb(poster);
        if (!mediaId) return;

        // Try React fiber first
        const fiberUrl = getVideoUrlFromFiber(videoEl);
        if (fiberUrl && !fiberUrl.startsWith('blob:')) {
            dispatch([{
                mediaId,
                url: fiberUrl,
                thumbnailUrl: poster,
                allVariants: [],
            }]);
            return;
        }

        // Poll for currentSrc — it may not be set immediately
        let attempts = 0;
        const interval = setInterval(() => {
            attempts++;
            const src = videoEl.currentSrc || videoEl.src || '';

            if (src && !src.startsWith('blob:') && src.includes('video.twimg.com')) {
                clearInterval(interval);
                dispatch([{
                    mediaId,
                    url: src,
                    thumbnailUrl: poster,
                    allVariants: [],
                }]);
                return;
            }

            // Try fiber again — React may have updated
            const fUrl = getVideoUrlFromFiber(videoEl);
            if (fUrl && !fUrl.startsWith('blob:')) {
                clearInterval(interval);
                dispatch([{
                    mediaId,
                    url: fUrl,
                    thumbnailUrl: poster,
                    allVariants: [],
                }]);
                return;
            }

            if (attempts >= 20) clearInterval(interval); // give up after 2s
        }, 100);
    }

    const videoObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.tagName === 'VIDEO') {
                    handleVideoElement(node);
                }
                node.querySelectorAll?.('video').forEach(handleVideoElement);
            }
        }
    });

    // Start observing once DOM is available
    function startObserving() {
        videoObserver.observe(document.body || document.documentElement, {
            childList: true,
            subtree: true,
        });
        scanExistingVideos();
    }

    if (document.body) {
        startObserving();
    } else {
        document.addEventListener('DOMContentLoaded', startObserving);
    }

    console.log('[Hoard] Video interceptor v2 active');
})();