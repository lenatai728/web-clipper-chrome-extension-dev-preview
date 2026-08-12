/**
 * Hoard — Popup Script
*/

document.addEventListener('DOMContentLoaded', async () => {
  /* ───────────── Load Stats ───────────── */
  try {
    const stats = await StorageService.getStats();

    document.getElementById('stat-total').textContent = stats.totalClips;
    document.getElementById('stat-collections').textContent = stats.totalCollections;

    // Format storage usage
    const usedMB = (stats.bytesUsed / 1024 / 1024).toFixed(1);
    document.getElementById('stat-storage').textContent = `${usedMB}MB`;
  } catch (err) {
    console.error('[Hoard] Error loading stats:', err);
  }

  /* ───────────── Load Recent Clips ───────────── */
  try {
    const clips = await StorageService.getAllClips();
    const recent = clips.slice(0, 5);
    const container = document.getElementById('recent-clips');

    if (recent.length > 0) {
      container.innerHTML = recent.map((clip) => renderClipItem(clip)).join('');

      // Add click handlers
      container.querySelectorAll('.popup-clip').forEach((el) => {
        el.addEventListener('click', () => {
          const url = el.dataset.url;
          if (url) {
            chrome.tabs.create({ url });
          }
        });
      });
    }
    // If no clips, default empty state from HTML stays
  } catch (err) {
    console.error('[Hoard] Error loading recent clips:', err);
  }

  /* ───────────── Dashboard Button ───────────── */
  document.getElementById('btn-dashboard').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
    window.close();
  });

  /* ───────────── Export Button ───────────── */
  document.getElementById('btn-export').addEventListener('click', async (e) => {
    e.preventDefault();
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
      console.error('[Hoard] Export error:', err);
    }
  });
});

/* ───────────── Render Helpers ───────────── */

function renderClipItem(clip) {
  const text = clip.content?.text || 'No text content';
  const truncatedText = text.length > 80 ? text.substring(0, 80) + '…' : text;
  const authorName = clip.author?.name || 'Unknown';
  const handle = clip.author?.handle || '';
  const avatarUrl = clip.author?.avatarUrl || '';
  const timeAgo = getTimeAgo(clip.clippedAt);

  const avatarHtml = avatarUrl
    ? `<img class="popup-clip__avatar" src="${escapeHtml(avatarUrl)}" alt="" loading="lazy">`
    : `<div class="popup-clip__avatar" style="display:flex;align-items:center;justify-content:center;font-size:14px;color:var(--text-tertiary);">?</div>`;

  return `
    <div class="popup-clip" data-url="${escapeHtml(clip.url || '#')}" tabindex="0">
      ${avatarHtml}
      <div class="popup-clip__body">
        <div class="popup-clip__author">
          ${escapeHtml(authorName)}
          <span class="popup-clip__handle">${escapeHtml(handle)}</span>
        </div>
        <div class="popup-clip__text">${escapeHtml(truncatedText)}</div>
        <div class="popup-clip__meta">
          <span class="popup-clip__platform">𝕏 Twitter</span>
          · ${timeAgo}
        </div>
      </div>
    </div>
  `;
}

function getTimeAgo(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
