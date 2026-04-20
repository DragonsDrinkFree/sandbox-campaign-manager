/* ============================================================
   Campaign Master — Shared Utilities
   Common helpers used across multiple tool panels.
   ============================================================ */

// ── HTML escaping ────────────────────────────────────────────────────────────

export function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escAttr(str) {
  return String(str ?? "").replace(/"/g, "&quot;");
}

// ── Unique ID ────────────────────────────────────────────────────────────────

export function uid() {
  return foundry.utils.randomID(8);
}

// ── Safe UUID resolution ─────────────────────────────────────────────────────

/**
 * Attempt to resolve a document by ID or UUID without throwing.
 * Tries game.journal.get() first (fast, world-only), then fromUuidSync().
 * Returns null on any failure.
 */
export function safeFromUuid(id) {
  if (!id) return null;
  try {
    return game.journal?.get(id) ?? fromUuidSync?.(id) ?? null;
  } catch {
    return null;
  }
}

// ── Draggable / Resizable panels ─────────────────────────────────────────────

/**
 * Make a panel draggable by a handle element.
 * @param {HTMLElement} panel   - The panel to move
 * @param {HTMLElement} handle  - The drag handle (e.g. header bar)
 * @param {object}      [opts]
 * @param {Function}    [opts.onEnd]    - Called after drag ends (receives {left, top})
 * @param {number}      [opts.defaultX] - Fallback left if panel.style.left is unset (default 100)
 * @param {number}      [opts.defaultY] - Fallback top  if panel.style.top  is unset (default 80)
 */
export function makeDraggable(panel, handle, opts = {}) {
  const defaultX = opts.defaultX ?? 100;
  const defaultY = opts.defaultY ?? 80;
  let startX, startY, startLeft, startTop;
  handle.addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) return;
    e.preventDefault();
    startX    = e.clientX;
    startY    = e.clientY;
    startLeft = parseInt(panel.style.left) || defaultX;
    startTop  = parseInt(panel.style.top)  || defaultY;
    const onMove = (e) => {
      panel.style.left = `${startLeft + e.clientX - startX}px`;
      panel.style.top  = `${startTop  + e.clientY - startY}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      opts.onEnd?.({
        left: parseInt(panel.style.left),
        top:  parseInt(panel.style.top),
      });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}

/**
 * Make a panel resizable by a handle element (bottom-right grip).
 * @param {HTMLElement} panel   - The panel to resize
 * @param {HTMLElement} handle  - The resize grip element
 * @param {object}      [opts]
 * @param {Function}    [opts.onEnd]  - Called after resize ends (receives {width, height})
 * @param {number}      [opts.minW]   - Minimum width  (default 420)
 * @param {number}      [opts.minH]   - Minimum height (default 300)
 */
export function makeResizable(panel, handle, opts = {}) {
  const minW = opts.minW ?? 420;
  const minH = opts.minH ?? 300;
  let startX, startY, startW, startH;
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    startX = e.clientX;
    startY = e.clientY;
    startW = panel.offsetWidth;
    startH = panel.offsetHeight;
    const onMove = (e) => {
      panel.style.width  = `${Math.max(minW, startW + e.clientX - startX)}px`;
      panel.style.height = `${Math.max(minH, startH + e.clientY - startY)}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      opts.onEnd?.({
        width:  panel.offsetWidth,
        height: panel.offsetHeight,
      });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}

// ── Enter-to-save for textareas ──────────────────────────────────────────────

/**
 * Attach Enter-to-save behavior to a textarea.
 * Enter triggers onSave; Shift+Enter inserts a newline as normal.
 * @param {HTMLTextAreaElement} textarea
 * @param {Function} onSave - Called when Enter is pressed (no Shift)
 */
export function enterToSave(textarea, onSave) {
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSave();
    }
  });
}
