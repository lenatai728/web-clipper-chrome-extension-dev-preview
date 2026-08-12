/**
 * Hoard — Dashboard Script
 * 
 * Handles masonry grid rendering, search, filtering, collections,
 * clip detail modal, notes, and data import/export.
 */

(function () {
  'use strict';

  /* ───────────── State ───────────── */

  let allClips = [];
  let allCollections = [];
  let currentFilter = 'all';
  let currentSort = 'newest';
  let currentSearch = '';
  let currentView = 'masonry';
  let activeClipId = null;

  /* ───────────── DOM References ───────────── */

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const els = {
    grid: $('#clips-grid'),
    emptyState: $('#empty-state'),
    emptyTitle: $('#empty-title'),
    emptyDesc: $('#empty-desc'),
    searchInput: $('#search-input'),
    topbarTitle: $('#topbar-title'),
    sortSelect: $('#sort-select'),
    sidebar: $('#sidebar'),
    modalOverlay: $('#modal-overlay'),
    modalContent: $('#modal-content'),
    collectionDialog: $('#collection-dialog'),
    collectionNameInput: $('#collection-name-input'),
    collectionsList: $('#collections-list'),
    importFileInput: $('#import-file-input'),
  };

  /* ───────────── Init ───────────── */

  document.addEventListener('DOMContentLoaded', async () => {
    // Check URL params for search
    const params = new URLSearchParams(window.location.search);
    if (params.has('search')) {
      currentSearch = params.get('search');
      els.searchInput.value = currentSearch;
    }

    await loadData();
    renderGrid();
    updateCounts();
    bindEvents();
  });

  /* ───────────── Data Loading ───────────── */

  async function loadData() {
    allClips = await StorageService.getAllClips();
    allCollections = await StorageService.getCollections();
  }

  /* ───────────── Filtering & Sorting ───────────── */

  function getFilteredClips() {
    let clips = [...allClips];

    // Search filter
    if (currentSearch.trim()) {
      const terms = currentSearch.toLowerCase().trim().split(/\s+/);
      clips = clips.filter((clip) => {
        const blob = [
          clip.content?.text || '',
          clip.author?.name || '',
          clip.author?.handle || '',
          clip.notes || '',
          ...(clip.tags || []),
        ].join(' ').toLowerCase();
        return terms.every((t) => blob.includes(t));
      });
    }

    // Category filter
    if (currentFilter === 'favorites') {
      clips = clips.filter((c) => c.isFavorite);
    } else if (currentFilter.startsWith('platform:')) {
      const platform = currentFilter.replace('platform:', '');
      clips = clips.filter((c) => c.platform === platform);
    } else if (currentFilter.startsWith('collection:')) {
      const colId = currentFilter.replace('collection:', '');
      clips = clips.filter((c) => c.collections?.includes(colId));
    }

    // Sort
    clips.sort((a, b) => {
      switch (currentSort) {
        case 'oldest':
          return new Date(a.clippedAt) - new Date(b.clippedAt);
        case 'engagement':
          const engA = (a.metrics?.likes || 0) + (a.metrics?.retweets || 0);
          const engB = (b.metrics?.likes || 0) + (b.metrics?.retweets || 0);
          return engB - engA;
        case 'newest':
        default:
          return new Date(b.clippedAt) - new Date(a.clippedAt);
      }
    });

    return clips;
  }

  /* ───────────── Grid Rendering ───────────── */

  function renderGrid() {
    const clips = getFilteredClips();

    if (clips.length === 0) {
      els.grid.style.display = 'none';
      els.emptyState.style.display = 'flex';

      if (currentSearch) {
        els.emptyTitle.textContent = 'No results found';
        els.emptyDesc.textContent = `No clips match "${currentSearch}". Try a different search term.`;
      } else if (currentFilter === 'favorites') {
        els.emptyTitle.textContent = 'No favorites yet';
        els.emptyDesc.textContent = 'Star clips to add them to your favorites.';
      } else if (currentFilter.startsWith('collection:')) {
        els.emptyTitle.textContent = 'Empty collection';
        els.emptyDesc.textContent = 'Add clips to this collection from the clip detail view.';
      } else {
        els.emptyTitle.textContent = 'No clips yet';
        els.emptyDesc.textContent = 'Visit X/Twitter and click the ⭐ Clip button on any post to start building your knowledge vault.';
      }
      return;
    }

    els.grid.style.display = '';
    els.emptyState.style.display = 'none';

    // Set view class
    els.grid.className = currentView === 'list' ? 'masonry masonry--list' : 'masonry';

    els.grid.innerHTML = clips.map((clip, i) => renderClipCard(clip, i)).join('');

    // Bind card events
    els.grid.querySelectorAll('.clip-card').forEach((card) => {
      const clipId = card.dataset.id;

      card.addEventListener('click', (e) => {
        // Don't open modal if clicking action buttons
        if (e.target.closest('.clip-card__action-btn')) return;
        openClipModal(clipId);
      });

      // Favorite button
      const favBtn = card.querySelector('.clip-card__action-btn--fav');
      if (favBtn) {
        favBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await toggleFavorite(clipId);
        });
      }

      // Delete button
      // const delBtn = card.querySelector('.clip-card__action-btn--delete');
      // if (delBtn) {
      //   delBtn.addEventListener('click', async (e) => {
      //     e.stopPropagation();
      //     if (confirm('Delete this clip?')) {
      //       await deleteClip(clipId);
      //     }
      //   });
      // }
      const delBtn = card.querySelector('.clip-card__action-btn--delete');
      if (delBtn) {
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await deleteClip(clipId);
        });
      }
    });
  }

  function renderMediaItem(m, isModal = false) {
    if (!m || !m.type) return '';

    // ── Image ──
    if (m.type === 'image') {
      return `
      <div class="clip-card__media-item">
        <img
          src="${esc(m.url)}"
          alt="${esc(m.alt || '')}"
          loading="lazy"
          onerror="this.closest('.clip-card__media-item').style.display='none'"
        >
      </div>`;
    }

    // ── GIF (stored as looping mp4) ──
    if (m.type === 'gif' && m.url) {
      return `
      <div class="clip-card__media-item clip-card__media-item--video">
        <video
          src="${esc(m.url)}"
          autoplay loop muted playsinline
          poster="${esc(m.thumbnailUrl || '')}"
          style="${isModal ? 'width:100%;border-radius:var(--radius-md)' : 'max-height:200px;object-fit:cover;width:100%'}"
          onerror="this.closest('.clip-card__media-item').style.display='none'"
        ></video>
        <span class="clip-card__video-badge clip-card__video-badge--gif">GIF</span>
      </div>`;
    }

    // ── Video ──
    if (m.type === 'video') {
      const hasPlayableUrl =
        m.url &&
        !m.url.startsWith('blob:') &&
        !m.url.includes('.m3u8');

      if (hasPlayableUrl) {
        // We have a real mp4 — render a native video player
        return `
        <div class="clip-card__media-item clip-card__media-item--video">
          <video
            src="${esc(m.url)}"
            controls
            playsinline
            preload="metadata"
            poster="${esc(m.thumbnailUrl || '')}"
            style="${isModal ? 'width:100%;border-radius:var(--radius-md)' : 'max-height:280px;width:100%;object-fit:contain;background:#000'}"
            onerror="this.replaceWith(document.createTextNode(''))"
          ></video>
        </div>`;
      }

      // No playable URL — show thumbnail + link to original
      const thumb = m.thumbnailUrl || '';
      const link = m.tweetUrl || '';

      return `
      <div class="clip-card__media-item clip-card__media-item--video" style="position:relative;background:#000;min-height:120px;">
        ${thumb
          ? `<img src="${esc(thumb)}" alt="Video thumbnail" loading="lazy" style="width:100%;opacity:0.7;">`
          : `<div style="width:100%;height:160px;background:#111;"></div>`
        }
        <div class="clip-card__video-overlay">
          <svg viewBox="0 0 48 48" width="${isModal ? 56 : 44}" height="${isModal ? 56 : 44}">
            <circle cx="24" cy="24" r="24" fill="rgba(0,0,0,0.6)"/>
            <polygon points="19,13 38,24 19,35" fill="white"/>
          </svg>
          ${link
          ? `<a
                href="${esc(link)}"
                target="_blank"
                rel="noopener"
                class="clip-card__video-link"
              >Watch on 𝕏</a>`
          : `<span style="color:#aaa;font-size:12px;">Video unavailable</span>`
        }
        </div>
      </div>`;
    }

    return '';
  }

  function renderQuotedMediaItem(m, isModal = false) {
    if (!m?.type) return '';

    const height = isModal ? '200px' : '140px';

    if (m.type === 'image') {
      return `
      <div class="clip-card__quote-media-item">
        <img
          src="${esc(m.url)}"
          alt="${esc(m.alt || '')}"
          loading="lazy"
          onerror="this.closest('.clip-card__quote-media-item').style.display='none'"
        >
      </div>`;
    }

    if (m.type === 'gif' && m.url) {
      return `
      <div class="clip-card__quote-media-item">
        <video
          src="${esc(m.url)}"
          autoplay loop muted playsinline
          poster="${esc(m.thumbnailUrl || '')}"
          style="width:100%;height:${height};object-fit:cover;"
          onerror="this.closest('.clip-card__quote-media-item').style.display='none'"
        ></video>
        <span class="clip-card__video-badge clip-card__video-badge--gif">GIF</span>
      </div>`;
    }

    if (m.type === 'video') {
      const hasPlayableUrl = m.url && !m.url.startsWith('blob:') && !m.url.includes('.m3u8');

      if (hasPlayableUrl) {
        return `
        <div class="clip-card__quote-media-item">
          <video
            src="${esc(m.url)}"
            controls
            playsinline
            preload="metadata"
            poster="${esc(m.thumbnailUrl || '')}"
            style="width:100%;height:${height};object-fit:cover;"
            onerror="this.closest('.clip-card__quote-media-item').style.display='none'"
          ></video>
        </div>`;
      }

      // Fallback: thumbnail + play overlay
      const thumb = m.thumbnailUrl || '';
      const link = m.tweetUrl || '';
      return `
      <div class="clip-card__quote-media-item" style="position:relative;background:#000;">
        ${thumb
          ? `<img src="${esc(thumb)}" alt="" style="width:100%;height:${height};object-fit:cover;opacity:0.7;">`
          : `<div style="width:100%;height:${height};background:#111;"></div>`
        }
        <div class="clip-card__video-overlay">
          <svg viewBox="0 0 48 48" width="36" height="36">
            <circle cx="24" cy="24" r="24" fill="rgba(0,0,0,0.6)"/>
            <polygon points="19,13 38,24 19,35" fill="white"/>
          </svg>
          ${link
          ? `<a href="${esc(link)}" target="_blank" rel="noopener" class="clip-card__video-link">Watch on 𝕏</a>`
          : ''
        }
        </div>
      </div>`;
    }

    return '';
  }

  function renderClipCard(clip, index) {
    const text = clip.content?.text || '';
    const author = clip.author || {};
    const metrics = clip.metrics || {};
    const media = clip.content?.media || [];
    const collections = (clip.collections || [])
      .map((cId) => allCollections.find((c) => c.id === cId))
      .filter(Boolean);

    // Staggered animation delay
    const delay = Math.min(index * 0.04, 0.6);

    // Avatar
    const avatarHtml = author.avatarUrl
      ? `<img class="clip-card__avatar" src="${esc(author.avatarUrl)}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : `<div class="clip-card__avatar-placeholder">${(author.name || '?')[0].toUpperCase()}</div>`;

    // Media grid
    let mediaHtml = '';
    if (media.length > 0) {
      const count = Math.min(media.length, 4);
      const gridClass = `clip-card__media-grid--${count}`;
      const mediaItems = media
        .slice(0, 4)
        .map((m) => renderMediaItem(m, false))
        .join('');

      mediaHtml = `
    <div class="clip-card__media">
      <div class="clip-card__media-grid ${gridClass}">${mediaItems}</div>
    </div>`;
    }

    // Quoted tweet
    let quoteHtml = '';
    if (clip.quotedPost) {
      const qt = clip.quotedPost;
      const qtMedia = qt.content?.media || [];

      // Render quoted media (max 2 items, smaller)
      const qtMediaHtml = qtMedia.length > 0
        ? `<div class="clip-card__quote-media">
        ${qtMedia.slice(0, 2).map((m) => renderQuotedMediaItem(m)).join('')}
      </div>`
        : '';

      quoteHtml = `
        <div class="clip-card__quote">
          <div class="clip-card__quote-author">
            ${esc(qt.author?.name || '')}
            <span>${esc(qt.author?.handle || '')}</span>
          </div>
          ${qt.content?.text
          ? `<div class="clip-card__quote-text">${esc(truncate(qt.content.text, 120))}</div>`
          : ''}
          ${qtMediaHtml}
        </div>`;
    }

    // Metrics
    const metricsHtml = (metrics.replies || metrics.retweets || metrics.likes || metrics.views)
      ? `<div class="clip-card__metrics">
          ${metrics.replies ? `<span class="clip-card__metric">💬 ${formatCount(metrics.replies)}</span>` : ''}
          ${metrics.retweets ? `<span class="clip-card__metric">🔁 ${formatCount(metrics.retweets)}</span>` : ''}
          ${metrics.likes ? `<span class="clip-card__metric">❤️ ${formatCount(metrics.likes)}</span>` : ''}
          ${metrics.views ? `<span class="clip-card__metric">👁 ${formatCount(metrics.views)}</span>` : ''}
        </div>`
      : '';

    // Tags
    const tagsHtml = collections.length > 0
      ? `<div class="clip-card__tags">${collections.map((c) =>
        `<span class="clip-card__tag" style="background:${c.color}20;color:${c.color}">${esc(c.name)}</span>`
      ).join('')}</div>`
      : '';

    // Notes
    const notesHtml = clip.notes
      ? `<div class="clip-card__notes"><div class="clip-card__notes-text">${esc(clip.notes)}</div></div>`
      : '';

    // Favorite
    const isFav = clip.isFavorite;
    const favClass = isFav ? 'clip-card__action-btn--fav-active' : '';

    return `
      <div class="clip-card" data-id="${esc(clip.id)}" style="animation-delay: ${delay}s">
        <div class="clip-card__header">
          ${avatarHtml}
          <div class="clip-card__author-info">
            <div class="clip-card__author-name">${esc(author.name || 'Unknown')}</div>
            <div class="clip-card__author-handle">${esc(author.handle || '')}</div>
          </div>
          <span class="clip-card__platform">𝕏</span>
        </div>
        ${text ? `<div class="clip-card__body"><div class="clip-card__text">${linkify(esc(text))}</div></div>` : ''}
        ${mediaHtml}
        ${quoteHtml}
        ${tagsHtml}
        ${notesHtml}
        ${metricsHtml}
        <div class="clip-card__footer">
          <span class="clip-card__time">${formatTimeAgo(clip.clippedAt)}</span>
          <div class="clip-card__actions">
            <button class="clip-card__action-btn clip-card__action-btn--fav ${favClass}" title="${isFav ? 'Unfavorite' : 'Favorite'}">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8">
                <path d="M10 2l2.45 5.09L18 7.97l-4 3.89.95 5.54L10 14.77 5.05 17.4 6 11.86 2 7.97l5.55-.88z"/>
              </svg>
            </button>
            <button class="clip-card__action-btn clip-card__action-btn--delete" title="Delete">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M4 6h12M8 6V4h4v2M6 6v10a2 2 0 002 2h4a2 2 0 002-2V6"/>
              </svg>
            </button>
          </div>
        </div>
      </div>`;
  }

  /* ───────────── Clip Detail Modal ───────────── */

  function openClipModal(clipId) {
    const clip = allClips.find((c) => c.id === clipId);
    if (!clip) return;

    activeClipId = clipId;
    const author = clip.author || {};
    const media = clip.content?.media || [];

    // Avatar
    const avatarHtml = author.avatarUrl
      ? `<img class="modal__avatar" src="${esc(author.avatarUrl)}" alt="">`
      : `<div class="modal__avatar" style="background:var(--gradient-primary);display:flex;align-items:center;justify-content:center;color:white;font-size:18px;font-weight:700;">${(author.name || '?')[0]}</div>`;

    // Media
    const mediaHtml = media.length > 0
      ? `<div class="modal__media" style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px;">
      ${media.map((m) => renderMediaItem(m, true)).join('')}
    </div>`
      : '';

    // Collections chips
    const collectionsHtml = allCollections.length > 0
      ? `<div class="modal__collections">
          <div class="modal__collections-label">Collections</div>
          <div class="modal__collection-chips">
            ${allCollections.map((col) => {
        const isActive = clip.collections?.includes(col.id);
        return `<button class="modal__collection-chip ${isActive ? 'modal__collection-chip--active' : ''}" data-collection-id="${col.id}">
                <span class="modal__collection-dot" style="background:${col.color}"></span>
                ${esc(col.name)}
              </button>`;
      }).join('')}
          </div>
        </div>`
      : '';

    // Quoted tweet
    let quoteHtml = '';
    if (clip.quotedPost) {
      const qt = clip.quotedPost;

      const qtMedia = qt.content?.media || [];
      const qtMediaHtml = qtMedia.length > 0
        ? `<div class="clip-card__quote-media clip-card__quote-media--modal">
        ${qtMedia.map((m) => renderQuotedMediaItem(m, true)).join('')}
      </div>`
        : '';

      quoteHtml = `
        <div class="clip-card__quote" style="margin:0 0 16px;">
          <div class="clip-card__quote-author">
            ${esc(qt.author?.name || '')}
            <span>${esc(qt.author?.handle || '')}</span>
          </div>
          ${qt.content?.text
          ? `<div class="clip-card__quote-text">${esc(qt.content.text)}</div>`
          : ''}
          ${qtMediaHtml}
        </div>`;
    }

    // Metrics
    const m = clip.metrics || {};
    const metricsHtml = `<div class="clip-card__metrics" style="padding-left:0;">
      ${m.replies ? `<span class="clip-card__metric">💬 ${formatCount(m.replies)}</span>` : ''}
      ${m.retweets ? `<span class="clip-card__metric">🔁 ${formatCount(m.retweets)}</span>` : ''}
      ${m.likes ? `<span class="clip-card__metric">❤️ ${formatCount(m.likes)}</span>` : ''}
      ${m.views ? `<span class="clip-card__metric">👁 ${formatCount(m.views)}</span>` : ''}
    </div>`;

    els.modalContent.innerHTML = `
      <div class="modal__author">
        ${avatarHtml}
        <div>
          <div class="modal__author-name">${esc(author.name || 'Unknown')}</div>
          <div class="modal__author-handle">${esc(author.handle || '')}</div>
        </div>
      </div>
      <div class="modal__text">${linkify(esc(clip.content?.text || ''))}</div>
      ${mediaHtml}
      ${quoteHtml}
      ${metricsHtml}
      <div class="modal__notes">
        <div class="modal__notes-label">Your Notes</div>
        <textarea class="modal__notes-textarea" id="modal-notes" placeholder="Add your thoughts, context, or ideas…">${esc(clip.notes || '')}</textarea>
      </div>
      ${collectionsHtml}
      <div class="modal__actions">
        ${clip.url ? `<a class="modal__action" href="${esc(clip.url)}" target="_blank" rel="noopener">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
            <path d="M12 9v4a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1h4M9 2h5v5M6 10l8-8"/>
          </svg>
          Open Original
        </a>` : ''}
        <button class="modal__action modal__action--delete" id="modal-delete">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
            <path d="M3 5h10M6 5V3h4v2M5 5v7a1.5 1.5 0 001.5 1.5h3A1.5 1.5 0 0011 12V5"/>
          </svg>
          Delete
        </button>
      </div>
    `;

    // Show modal
    els.modalOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    // Bind modal events
    bindModalEvents(clipId);

  }

  function closeModal() {
    els.modalOverlay.style.display = 'none';
    document.body.style.overflow = '';
    activeClipId = null;
  }

  function bindModalEvents(clipId) {
    // Save notes on blur
    const notesEl = $('#modal-notes');
    if (notesEl) {
      notesEl.addEventListener('blur', async () => {
        const notes = notesEl.value.trim();
        await StorageService.updateClip(clipId, { notes });
        const idx = allClips.findIndex((c) => c.id === clipId);
        if (idx !== -1) allClips[idx].notes = notes;
        renderGrid();
      });
    }

    // Collection chips
    $$('.modal__collection-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        const colId = chip.dataset.collectionId;
        const clip = allClips.find((c) => c.id === clipId);
        if (!clip) return;

        const isActive = chip.classList.contains('modal__collection-chip--active');

        if (isActive) {
          await StorageService.removeClipFromCollection(clipId, colId);
          chip.classList.remove('modal__collection-chip--active');
          const idx = allClips.findIndex((c) => c.id === clipId);
          if (idx !== -1) {
            allClips[idx].collections = allClips[idx].collections.filter((c) => c !== colId);
          }
        } else {
          await StorageService.addClipToCollection(clipId, colId);
          chip.classList.add('modal__collection-chip--active');
          const idx = allClips.findIndex((c) => c.id === clipId);
          if (idx !== -1) {
            allClips[idx].collections = [...(allClips[idx].collections || []), colId];
          }
        }
        renderGrid();
      });
    });

    // Delete button in modal
    const delBtn = $('#modal-delete');
    if (delBtn) {
      delBtn.addEventListener('click', async () => {
        // if (confirm('Delete this clip permanently?')) {
        //   await deleteClip(clipId);
        //   closeModal();
        // }
        await deleteClip(clipId);
        closeModal();
      });
    }
  }

  /* ───────────── Actions ───────────── */

  async function toggleFavorite(clipId) {
    await StorageService.toggleFavorite(clipId);
    const idx = allClips.findIndex((c) => c.id === clipId);
    if (idx !== -1) allClips[idx].isFavorite = !allClips[idx].isFavorite;
    renderGrid();
    updateCounts();
  }

  async function deleteClip(clipId) {
    await StorageService.deleteClip(clipId);
    allClips = allClips.filter((c) => c.id !== clipId);
    renderGrid();
    updateCounts();
  }

  /* ───────────── Collections ───────────── */

  function renderCollections() {
    els.collectionsList.innerHTML = allCollections.map((col) => `
      <button class="nav-item ${currentFilter === 'collection:' + col.id ? 'nav-item--active' : ''}" data-filter="collection:${col.id}">
        <span class="nav-item__color" style="background:${col.color}"></span>
        <span class="nav-item__text">${esc(col.name)}</span>
        <span class="nav-item__count">${allClips.filter((c) => c.collections?.includes(col.id)).length}</span>
        <button class="nav-item__delete" data-delete-collection="${col.id}" title="Delete collection">×</button>
      </button>
    `).join('');

    // Bind collection nav
    els.collectionsList.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('.nav-item__delete')) return;
        setFilter(item.dataset.filter);
      });
    });

    // Bind delete collection
    els.collectionsList.querySelectorAll('.nav-item__delete').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const colId = btn.dataset.deleteCollection;
        if (confirm("Delete this collection? Clips won't be deleted.")) {
          await StorageService.deleteCollection(colId);
          allCollections = allCollections.filter((c) => c.id !== colId);
          if (currentFilter === `collection:${colId}`) setFilter('all');
          renderCollections();
          renderGrid();
        }
      });
    });
  }

  function openCollectionDialog() {
    els.collectionDialog.style.display = 'flex';
    els.collectionNameInput.value = '';
    els.collectionNameInput.focus();

    // Reset color selection
    $$('.dialog__color').forEach((c, i) => {
      c.classList.toggle('dialog__color--active', i === 0);
    });
  }

  function closeCollectionDialog() {
    els.collectionDialog.style.display = 'none';
  }

  async function createCollection() {
    const name = els.collectionNameInput.value.trim();
    if (!name) return;

    const activeColor = $('.dialog__color--active');
    const color = activeColor?.dataset.color || '#6366f1';

    const collection = await StorageService.createCollection(name, color);
    allCollections.push(collection);
    renderCollections();
    updateCounts();
    closeCollectionDialog();
  }

  /* ───────────── Sidebar Navigation ───────────── */

  function setFilter(filter) {
    currentFilter = filter;

    // Update active nav
    $$('.nav-item').forEach((item) => {
      item.classList.toggle('nav-item--active', item.dataset.filter === filter);
    });

    // Update topbar title
    const titles = {
      all: 'All Clips',
      favorites: 'Favorites',
      'platform:twitter': 'X / Twitter',
    };
    if (filter.startsWith('collection:')) {
      const colId = filter.replace('collection:', '');
      const col = allCollections.find((c) => c.id === colId);
      els.topbarTitle.textContent = col ? col.name : 'Collection';
    } else {
      els.topbarTitle.textContent = titles[filter] || 'All Clips';
    }

    renderGrid();
  }

  /* ───────────── Counts ───────────── */

  function updateCounts() {
    $('#count-all').textContent = allClips.length;
    $('#count-favorites').textContent = allClips.filter((c) => c.isFavorite).length;
    $('#count-twitter').textContent = allClips.filter((c) => c.platform === 'twitter').length;
    renderCollections();
  }

  /* ───────────── Event Binding ───────────── */

  function bindEvents() {
    // Search
    let searchTimeout;
    els.searchInput.addEventListener('input', () => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        currentSearch = els.searchInput.value;
        renderGrid();
      }, 250);
    });

    // Keyboard shortcut: Cmd/Ctrl + K for search
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        els.searchInput.focus();
      }
      if (e.key === 'Escape') {
        if (els.modalOverlay.style.display !== 'none') {
          closeModal();
        } else if (els.collectionDialog.style.display !== 'none') {
          closeCollectionDialog();
        }
      }
    });

    // Sort
    els.sortSelect.addEventListener('change', () => {
      currentSort = els.sortSelect.value;
      renderGrid();
    });

    // Navigation buttons
    $$('.sidebar__nav > .nav-item').forEach((item) => {
      item.addEventListener('click', () => setFilter(item.dataset.filter));
    });

    // View toggle
    $('#view-masonry').addEventListener('click', () => setView('masonry'));
    $('#view-list').addEventListener('click', () => setView('list'));

    // Sidebar toggle (mobile)
    $('#btn-sidebar-toggle').addEventListener('click', () => {
      els.sidebar.classList.toggle('sidebar--open');
    });

    // Modal close
    $('#btn-modal-close').addEventListener('click', closeModal);
    els.modalOverlay.addEventListener('click', (e) => {
      if (e.target === els.modalOverlay) closeModal();
    });

    // New Collection
    $('#btn-new-collection').addEventListener('click', openCollectionDialog);
    $('#btn-cancel-collection').addEventListener('click', closeCollectionDialog);
    $('#btn-create-collection').addEventListener('click', createCollection);
    els.collectionNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') createCollection();
    });
    els.collectionDialog.addEventListener('click', (e) => {
      if (e.target === els.collectionDialog) closeCollectionDialog();
    });

    // Color picker in dialog
    $$('.dialog__color').forEach((btn) => {
      btn.addEventListener('click', () => {
        $$('.dialog__color').forEach((c) => c.classList.remove('dialog__color--active'));
        btn.classList.add('dialog__color--active');
      });
    });

    // Export
    $('#btn-export-dash').addEventListener('click', exportData);

    // Import
    $('#btn-import').addEventListener('click', () => els.importFileInput.click());
    els.importFileInput.addEventListener('change', importData);

    // Listen for storage changes (e.g., new clip from content script)
    chrome.storage.onChanged.addListener(async (changes, area) => {
      if (area === 'local' && changes[StorageService.KEYS.CLIPS]) {
        await loadData();
        renderGrid();
        updateCounts();
      }
    });
  }

  function setView(view) {
    currentView = view;
    $$('.topbar__view-btn').forEach((btn) => {
      btn.classList.toggle('topbar__view-btn--active', btn.dataset.view === view);
    });
    renderGrid();
  }

  /* ───────────── Export / Import ───────────── */

  async function exportData() {
    try {
      const data = await StorageService.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hoard-export-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Export failed: ' + err.message);
    }
  }

  async function importData(e) {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await StorageService.importData(data, true);
      alert(`Imported ${result.importedClips} clips and ${result.importedCollections} collections.`);
      await loadData();
      renderGrid();
      updateCounts();
    } catch (err) {
      alert('Import failed: ' + err.message);
    }

    // Reset file input
    e.target.value = '';
  }

  /* ───────────── Utilities ───────────── */

  function esc(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function truncate(str, max) {
    if (!str || str.length <= max) return str;
    return str.substring(0, max) + '…';
  }

  function linkify(text) {
    // Convert URLs to clickable links
    return text.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener" onclick="event.stopPropagation()">$1</a>'
    );
  }

  function formatCount(num) {
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return String(num);
  }

  function formatTimeAgo(dateStr) {
    if (!dateStr) return '';
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    if (days < 30) return `${Math.floor(days / 7)}w ago`;
    return new Date(dateStr).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: days > 365 ? 'numeric' : undefined,
    });
  }
})();
