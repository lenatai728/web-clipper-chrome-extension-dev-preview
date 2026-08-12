/**
 * Hoard — Video Cache (Isolated World)
 */

const TwitterVideoInterceptor = {
    // mediaId (from thumbnail URL) → best mp4 URL
    _cache: new Map(),

    init() {
        if (this._initialized) return;
        this._initialized = true;

        window.addEventListener('hoard:videos-found', (e) => {
            const { videos } = e.detail || {};
            if (!Array.isArray(videos)) return;

            videos.forEach((video) => {
                // Always store by mediaId extracted from thumbnail URL
                const mediaId = this._extractMediaId(video.thumbnailUrl) || video.mediaId;
                if (!mediaId) return;

                // Only overwrite if we have a better (non-empty) URL
                const existing = this._cache.get(mediaId);
                if (!existing || (!existing.url && video.url)) {
                    this._cache.set(mediaId, {
                        url: video.url || '',
                        thumbnailUrl: video.thumbnailUrl || '',
                        allVariants: video.allVariants || [],
                    });
                    if (video.url) {
                        console.log(`[Hoard] Cached video mediaId=${mediaId}:`, video.url);
                    }
                }
            });
        });

        console.log('[Hoard] Video cache listener ready');
    },

    _extractMediaId(thumbnailUrl) {
        if (!thumbnailUrl) return null;
        const m = thumbnailUrl.match(
            /(?:amplify_video_thumb|ext_tw_video_thumb)\/(\d+)/
        );
        return m ? m[1] : null;
    },

    /**
     * Primary lookup — by video poster/thumbnail URL.
     * Extracts mediaId from the thumbnail URL and looks up cache.
     */
    getByThumbnail(thumbnailUrl) {
        const mediaId = this._extractMediaId(thumbnailUrl);
        if (!mediaId) return null;
        const cached = this._cache.get(mediaId);
        return cached?.url ? cached : null;
    },

    debug() {
        console.table(Object.fromEntries(
            Array.from(this._cache.entries()).map(([k, v]) => [k, v.url])
        ));
    },
};

if (typeof window !== 'undefined') {
    window.TwitterVideoInterceptor = TwitterVideoInterceptor;
}