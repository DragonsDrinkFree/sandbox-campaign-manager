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

// ── Window stacking ───────────────────────────────────────────────────────────

/**
 * Raise a hand-rolled panel above the current highest real Foundry window
 * (`.app`/`.application` — this codebase's established selector for a real
 * Application root, see tools/map-manager-ui.js) plus any extraSelectors
 * (e.g. sibling module panels). No-ops if el is already on top, so repeated
 * clicks on an already-frontmost panel don't ratchet z-index upward forever.
 */
export function bringToFront(el, extraSelectors = []) {
  if (!el) return;
  const selector = [".app", ".application", ...extraSelectors].join(", ");
  let max = 0;
  document.querySelectorAll(selector).forEach(other => {
    if (other === el) return;
    const z = parseInt(getComputedStyle(other).zIndex, 10);
    if (!isNaN(z) && z > max) max = z;
  });
  const current = parseInt(getComputedStyle(el).zIndex, 10) || 0;
  if (current <= max) el.style.zIndex = String(max + 1);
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

/**
 * Parse a page range string like "41-43, 53" into a sorted, deduped array.
 * Accepts: "41", "41,56", "41-43", "41-43, 53, 60-62"
 */
export function parsePdfPages(str) {
  if (!str?.trim()) return [];
  const pages = new Set();
  for (const part of str.split(",")) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes("-")) {
      const [a, b] = p.split("-").map(s => parseInt(s.trim()));
      if (!isNaN(a) && !isNaN(b) && b >= a) {
        for (let i = a; i <= b; i++) pages.add(i);
      }
    } else {
      const n = parseInt(p);
      if (!isNaN(n) && n > 0) pages.add(n);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

// ── Info popup ───────────────────────────────────────────────────────────────

let _infoPopAnchor = null;

export function showInfoPopup(anchorEl, htmlContent) {
  const alreadyOpen = _infoPopAnchor === anchorEl;
  closeInfoPopup();
  if (alreadyOpen) return;

  const pop = document.createElement("div");
  pop.className = "cm-info-popup";
  pop.innerHTML = htmlContent;
  document.body.appendChild(pop);
  _infoPopAnchor = anchorEl;

  const rect   = anchorEl.getBoundingClientRect();
  const W      = 280;
  const margin = 12;
  const left   = Math.min(Math.max(8, rect.left), window.innerWidth - W - 8);
  pop.style.cssText = `left:${left}px;top:0;width:${W}px;visibility:hidden`;

  const belowSpace = window.innerHeight - rect.bottom - margin;
  const aboveSpace = rect.top - margin;
  const popH       = pop.offsetHeight;
  let top;
  if (popH + 6 <= belowSpace)       top = rect.bottom + 6;
  else if (popH + 6 <= aboveSpace)  top = rect.top - popH - 6;
  else if (belowSpace >= aboveSpace) {
    top = rect.bottom + 6;
    pop.style.maxHeight = `${belowSpace - 6}px`;
  } else {
    pop.style.maxHeight = `${aboveSpace - 6}px`;
    top = margin;
  }
  pop.style.top = `${Math.max(margin, top)}px`;
  pop.style.visibility = "";

  setTimeout(() => document.addEventListener("mousedown", _onInfoOutside, { capture: true }), 0);
}

function _onInfoOutside(e) {
  const pop = document.querySelector(".cm-info-popup");
  if (!pop || pop.contains(e.target) || e.target === _infoPopAnchor) {
    if (pop) document.addEventListener("mousedown", _onInfoOutside, { once: true, capture: true });
    return;
  }
  closeInfoPopup();
}

export function closeInfoPopup() {
  document.querySelector(".cm-info-popup")?.remove();
  document.removeEventListener("mousedown", _onInfoOutside, { capture: true });
  _infoPopAnchor = null;
}

/**
 * Build the URL for displaying a PDF at a given page.
 * Uses the PDF file directly (browser native viewer) rather than the PDF.js
 * viewer, because Foundry V14 forces viewer.html to Content-Type: text/plain
 * which prevents script execution and shows raw HTML source in the iframe.
 * pdfOffset: added to the logical page number to get the physical PDF page.
 */
export function pdfViewerUrl(pdfSrc, logicalPage, pdfOffset = 0) {
  const physPage = Math.max(1, logicalPage + pdfOffset);
  const absFile = pdfSrc.startsWith("http") ? pdfSrc : `${location.origin}/${pdfSrc.replace(/^\//, "")}`;
  // ?page=N makes each page URL unique so the browser does a full iframe reload
  // (hash-only changes are treated as same-document navigation and ignored by
  // the native PDF viewer). #page=N tells the PDF viewer which page to open.
  // express.static ignores query strings when serving static files.
  return `${absFile}?page=${physPage}#page=${physPage}`;
}
