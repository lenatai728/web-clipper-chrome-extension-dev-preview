/**
 * Hoard — Storage Service
 * 
 * Abstraction layer over chrome.storage.local.
 * Designed so the underlying storage can be swapped to Supabase/cloud
 * in a future premium tier without changing the consumer API.
 */

class StorageService {
  static KEYS = {
    CLIPS: 'hoard_clips',
    COLLECTIONS: 'hoard_collections',
    SETTINGS: 'hoard_settings',
    SCHEMA_VERSION: 'hoard_schema_version',
  };

  static CURRENT_SCHEMA_VERSION = 1;

  /* ───────────── ID Generation ───────────── */

  static generateId() {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }

  /* ───────────── Low-Level Storage ───────────── */

  static async _get(key) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        resolve(result[key] ?? null);
      });
    });
  }

  static async _set(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, resolve);
    });
  }

  static async _remove(key) {
    return new Promise((resolve) => {
      chrome.storage.local.remove([key], resolve);
    });
  }

  /* ───────────── Clips ───────────── */

  /**
   * Save a new clip. Auto-generates ID and timestamp.
   * @param {Object} clipData - Clip data (without id/clippedAt)
   * @returns {Object} The saved clip with id and clippedAt
   */
  static async saveClip(clipData) {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};

    const clip = {
      id: this.generateId(),
      clippedAt: new Date().toISOString(),
      notes: '',
      collections: [],
      tags: [],
      isFavorite: false,
      ...clipData,
    };

    clips[clip.id] = clip;
    await this._set(this.KEYS.CLIPS, clips);

    return clip;
  }

  /**
   * Get a single clip by ID.
   */
  static async getClip(id) {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    return clips[id] || null;
  }

  /**
   * Get all clips, sorted by clippedAt descending (newest first).
   * @returns {Array} Array of clip objects
   */
  static async getAllClips() {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    return Object.values(clips).sort(
      (a, b) => new Date(b.clippedAt) - new Date(a.clippedAt)
    );
  }

  /**
   * Update a clip (partial update).
   * @param {string} id - Clip ID
   * @param {Object} updates - Fields to update
   * @returns {Object|null} Updated clip or null if not found
   */
  static async updateClip(id, updates) {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    if (!clips[id]) return null;

    clips[id] = { ...clips[id], ...updates, id }; // Prevent ID overwrite
    await this._set(this.KEYS.CLIPS, clips);

    return clips[id];
  }

  /**
   * Delete a clip by ID.
   * @returns {boolean} True if deleted, false if not found
   */
  static async deleteClip(id) {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    if (!clips[id]) return false;

    delete clips[id];
    await this._set(this.KEYS.CLIPS, clips);

    return true;
  }

  /**
   * Delete multiple clips by IDs.
   * @param {string[]} ids - Array of clip IDs
   * @returns {number} Number of clips deleted
   */
  static async deleteClips(ids) {
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    let count = 0;

    for (const id of ids) {
      if (clips[id]) {
        delete clips[id];
        count++;
      }
    }

    await this._set(this.KEYS.CLIPS, clips);
    return count;
  }

  /**
   * Search clips by query string. Searches across text, author name/handle, notes, and tags.
   * @param {string} query - Search query
   * @returns {Array} Matching clips sorted by relevance
   */
  static async searchClips(query) {
    if (!query || !query.trim()) return this.getAllClips();

    const allClips = await this.getAllClips();
    const lowerQuery = query.toLowerCase().trim();
    const terms = lowerQuery.split(/\s+/);

    return allClips
      .map((clip) => {
        // Build searchable text blob
        const searchText = [
          clip.content?.text || '',
          clip.author?.name || '',
          clip.author?.handle || '',
          clip.notes || '',
          ...(clip.tags || []),
          ...(clip.collections || []),
        ]
          .join(' ')
          .toLowerCase();

        // Score: how many terms match
        const score = terms.filter((term) => searchText.includes(term)).length;
        return { clip, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || new Date(b.clip.clippedAt) - new Date(a.clip.clippedAt))
      .map(({ clip }) => clip);
  }

  /**
   * Toggle favorite status on a clip.
   */
  static async toggleFavorite(id) {
    const clip = await this.getClip(id);
    if (!clip) return null;
    return this.updateClip(id, { isFavorite: !clip.isFavorite });
  }

  /* ───────────── Collections ───────────── */

  /**
   * Get all collections.
   * @returns {Array} Array of collection objects
   */
  static async getCollections() {
    return (await this._get(this.KEYS.COLLECTIONS)) || [];
  }

  /**
   * Create a new collection.
   * @param {string} name - Collection name
   * @param {string} [color] - Optional color hex
   * @returns {Object} The new collection
   */
  static async createCollection(name, color = '#6366f1') {
    const collections = await this.getCollections();

    const collection = {
      id: this.generateId(),
      name,
      color,
      createdAt: new Date().toISOString(),
    };

    collections.push(collection);
    await this._set(this.KEYS.COLLECTIONS, collections);

    return collection;
  }

  /**
   * Delete a collection and remove it from all clips.
   */
  static async deleteCollection(collectionId) {
    // Remove collection
    let collections = await this.getCollections();
    collections = collections.filter((c) => c.id !== collectionId);
    await this._set(this.KEYS.COLLECTIONS, collections);

    // Remove from clips
    const clips = (await this._get(this.KEYS.CLIPS)) || {};
    for (const id in clips) {
      if (clips[id].collections?.includes(collectionId)) {
        clips[id].collections = clips[id].collections.filter((c) => c !== collectionId);
      }
    }
    await this._set(this.KEYS.CLIPS, clips);
  }

  /**
   * Rename a collection.
   */
  static async renameCollection(collectionId, newName) {
    const collections = await this.getCollections();
    const collection = collections.find((c) => c.id === collectionId);
    if (!collection) return null;

    collection.name = newName;
    await this._set(this.KEYS.COLLECTIONS, collections);
    return collection;
  }

  /**
   * Add a clip to a collection.
   */
  static async addClipToCollection(clipId, collectionId) {
    const clip = await this.getClip(clipId);
    if (!clip) return null;

    const collections = clip.collections || [];
    if (!collections.includes(collectionId)) {
      collections.push(collectionId);
      return this.updateClip(clipId, { collections });
    }
    return clip;
  }

  /**
   * Remove a clip from a collection.
   */
  static async removeClipFromCollection(clipId, collectionId) {
    const clip = await this.getClip(clipId);
    if (!clip) return null;

    const collections = (clip.collections || []).filter((c) => c !== collectionId);
    return this.updateClip(clipId, { collections });
  }

  /* ───────────── Stats ───────────── */

  /**
   * Get storage statistics.
   */
  static async getStats() {
    const clips = await this.getAllClips();
    const collections = await this.getCollections();

    const platformCounts = {};
    clips.forEach((clip) => {
      platformCounts[clip.platform] = (platformCounts[clip.platform] || 0) + 1;
    });

    // Estimate storage usage
    const bytesUsed = await new Promise((resolve) => {
      chrome.storage.local.getBytesInUse(null, resolve);
    });

    return {
      totalClips: clips.length,
      totalCollections: collections.length,
      platformCounts,
      favorites: clips.filter((c) => c.isFavorite).length,
      bytesUsed,
      bytesTotal: chrome.storage.local.QUOTA_BYTES || 10485760, // 10MB default
    };
  }

  /* ───────────── Export / Import ───────────── */

  /**
   * Export all data as JSON.
   * @returns {Object} Full data export
   */
  static async exportData() {
    const clips = await this.getAllClips();
    const collections = await this.getCollections();

    return {
      version: this.CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      app: 'Hoard',
      clips,
      collections,
    };
  }

  /**
   * Import data from JSON export.
   * @param {Object} data - Exported data object
   * @param {boolean} [merge=true] - If true, merges with existing data. If false, replaces.
   * @returns {Object} Import summary
   */
  static async importData(data, merge = true) {
    if (!data || !data.clips) {
      throw new Error('Invalid import data');
    }

    let importedClips = 0;
    let importedCollections = 0;

    if (merge) {
      // Merge clips
      const existingClips = (await this._get(this.KEYS.CLIPS)) || {};
      for (const clip of data.clips) {
        if (!existingClips[clip.id]) {
          existingClips[clip.id] = clip;
          importedClips++;
        }
      }
      await this._set(this.KEYS.CLIPS, existingClips);

      // Merge collections
      const existingCollections = await this.getCollections();
      const existingIds = new Set(existingCollections.map((c) => c.id));
      for (const collection of data.collections || []) {
        if (!existingIds.has(collection.id)) {
          existingCollections.push(collection);
          importedCollections++;
        }
      }
      await this._set(this.KEYS.COLLECTIONS, existingCollections);
    } else {
      // Replace all
      const clipsMap = {};
      for (const clip of data.clips) {
        clipsMap[clip.id] = clip;
        importedClips++;
      }
      await this._set(this.KEYS.CLIPS, clipsMap);
      await this._set(this.KEYS.COLLECTIONS, data.collections || []);
      importedCollections = (data.collections || []).length;
    }

    return { importedClips, importedCollections };
  }

  /**
   * Check if a URL has already been clipped.
   * @param {string} url - URL to check
   * @returns {Object|null} Existing clip or null
   */
  static async findByUrl(url) {
    const clips = await this.getAllClips();
    return clips.find((clip) => clip.url === url) || null;
  }
}

// Export for use in other scripts
if (typeof window !== 'undefined') {
  window.StorageService = StorageService;
}
