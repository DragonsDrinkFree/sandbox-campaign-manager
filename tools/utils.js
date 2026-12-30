/* ============================================================
   Campaign Master — Shared Utilities
   Common helpers used across multiple tool panels.
   ============================================================ */

import { getUiScale, toPanelSpace } from "./ui-scale.js";
import { MODULE_ID } from "./const.js";

// ── Collapsible panel sections ───────────────────────────────────────────────

/**
 * Wire collapsible sections inside `root`. Each header carries
 * `data-collapse-target="<bodyId>"`; clicking it toggles `cm-collapsed` on the
 * header and on the element with that id. Collapsed state is remembered per
 * user (client setting "collapsedPanelSections"), keyed by body id, so body
 * ids must be unique across panels.
 */
export function bindCollapsibleSections(root) {
  const _read = () => {
    try { return game.settings.get(MODULE_ID, "collapsedPanelSections") ?? {}; } catch { return {}; }
  };
  const state = _read();
  for (const header of root.querySelectorAll("[data-collapse-target]")) {
    const id   = header.dataset.collapseTarget;
    const body = root.querySelector(`#${CSS.escape(id)}`);
    if (!body) continue;
    const apply = (collapsed) => {
      body.classList.toggle("cm-collapsed", collapsed);
      header.classList.toggle("cm-collapsed", collapsed);
      header.setAttribute("aria-expanded", String(!collapsed));
    };
    apply(!!state[id]);
    const toggle = () => {
      const collapsed = !body.classList.contains("cm-collapsed");
      apply(collapsed);
      const next = { ..._read() };
      if (collapsed) next[id] = true; else delete next[id];
      game.settings.set(MODULE_ID, "collapsedPanelSections", next).catch(() => {});
    };
    header.addEventListener("click", toggle);
    header.addEventListener("keydown", (e) => {
      // Buttons inside the header already turn Enter/Space into a click.
      if (e.target !== header) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
    });
  }
}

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

// ── Imported data ────────────────────────────────────────────────────────────

const _IMPORT_COLOR_KEYS  = new Set(["color", "hex", "fogOverlayColor"]);
const _IMPORT_NUMBER_KEYS = new Set([
  "opacity", "fogGmOpacity", "visionDistance", "obstructionTier", "movementCost", "pdfOffset",
]);

/**
 * Clean parsed JSON from an import file before it is stored. Export files get
 * shared between GMs, so they are untrusted: colors must be hex, numeric
 * fields must be numbers, and object keys (used as ids in markup) can't hold
 * HTML characters. Anything invalid is dropped so the caller's default
 * applies. Free text (names, labels) is kept as is — escape it on render.
 */
export function sanitizeImportedData(value) {
  if (Array.isArray(value)) return value.map(sanitizeImportedData);
  if (!value || typeof value !== "object") return value;
  const result = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__" || /[<>"'`&]/.test(k)) continue;
    const isScalar = v !== null && v !== "" && typeof v !== "object";
    if (isScalar && _IMPORT_COLOR_KEYS.has(k)) {
      if (/^#[0-9a-f]{3,8}$/i.test(v)) result[k] = v;
    } else if (isScalar && _IMPORT_NUMBER_KEYS.has(k)) {
      if (Number.isFinite(Number(v))) result[k] = Number(v);
    } else {
      result[k] = sanitizeImportedData(v);
    }
  }
  return result;
}

// ── Unique ID ────────────────────────────────────────────────────────────────

export function uid() {
  return foundry.utils.randomID(8);
}

// ── Safe UUID resolution ─────────────────────────────────────────────────────

/**
 * Attempt to resolve a document by ID or UUID without throwing.
 * Tries game.journal.get() first (fast, world-only), then fromUuidSync().
 * Compendium journals / pages resolve from the loaded-journal cache below
 * (call loadJournalDoc first); an unloaded compendium ref returns null rather
 * than a bare index entry. Returns null on any failure.
 */
export function safeFromUuid(id) {
  if (!id) return null;
  try {
    if (isCompendiumRef(id)) return _cachedCompendiumDoc(id);
    return game.journal?.get(id) ?? fromUuidSync?.(id) ?? null;
  } catch {
    return null;
  }
}

// ── Compendium journals ──────────────────────────────────────────────────────
// Compendium documents aren't available synchronously until fetched. Journals
// used by the hex journal / journal sources are loaded once (loadJournalDoc)
// and held here — a strong reference, so the pack's own cache eviction can't
// drop them — letting the many synchronous lookups (safeFromUuid) keep working.

const _compendiumJournals = new Map();   // journal UUID → JournalEntry

export function isCompendiumRef(ref) {
  return typeof ref === "string" && ref.startsWith("Compendium.");
}

/** Split a compendium journal / page UUID → { journalUuid, pageId|null }, or null. */
function _splitCompendiumUuid(uuid) {
  const parts = uuid.split(".");
  const idx   = parts.indexOf("JournalEntry");
  if (idx < 0 || !parts[idx + 1]) return null;
  return {
    journalUuid: parts.slice(0, idx + 2).join("."),
    pageId:      parts[idx + 2] === "JournalEntryPage" ? (parts[idx + 3] ?? null) : null,
  };
}

function _cachedCompendiumDoc(uuid) {
  const split = _splitCompendiumUuid(uuid);
  if (!split) {
    const doc = fromUuidSync?.(uuid);
    return doc instanceof foundry.abstract.Document ? doc : null;
  }
  let journal = _compendiumJournals.get(split.journalUuid);
  if (!journal) {
    // The pack may already hold it loaded (e.g. opened elsewhere) — adopt it.
    const doc = fromUuidSync?.(split.journalUuid);
    if (doc instanceof foundry.abstract.Document) { journal = doc; _compendiumJournals.set(split.journalUuid, doc); }
  }
  if (!journal) return null;
  return split.pageId ? (journal.pages?.get(split.pageId) ?? null) : journal;
}

/**
 * Resolve a journal / page ref (world id or UUID, or compendium UUID),
 * loading compendium journals on demand. Always prefer this in async code.
 */
export async function loadJournalDoc(ref) {
  if (!ref) return null;
  if (!isCompendiumRef(ref)) return safeFromUuid(ref);
  const cached = _cachedCompendiumDoc(ref);
  if (cached) return cached;
  const split = _splitCompendiumUuid(ref);
  try {
    if (split) {
      const journal = await fromUuid(split.journalUuid);
      if (journal) _compendiumJournals.set(split.journalUuid, journal);
      return split.pageId ? (journal?.pages?.get(split.pageId) ?? null) : journal;
    }
    return await fromUuid(ref);
  } catch (e) {
    console.warn("SCM | Could not load compendium journal", ref, e);
    return null;
  }
}

/** Display name for a journal ref — works for not-yet-loaded compendium journals (index entry). */
export function journalRefName(ref) {
  if (!ref) return null;
  const doc = safeFromUuid(ref);
  if (doc?.name) return doc.name;
  try { return fromUuidSync?.(ref)?.name ?? null; } catch { return null; }
}

/** True when the ref points into a locked compendium (no new pages can be created). */
export function isRefLocked(ref) {
  if (!isCompendiumRef(ref)) return false;
  const parts = ref.split(".");
  return !!game.packs?.get(`${parts[1]}.${parts[2]}`)?.locked;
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

/** Every hand-rolled top-level panel root — the shared sibling list bringToFront()
 *  and liftAbove() scan so each panel knows about all the others, not just itself. */
export const PANEL_SELECTORS = [
  "#cm-campaign-overview", "#cm-map-manager", "#cm-exploration-manager", ".cm-enc-popup",
];

/**
 * Unconditionally place el above the current highest real Foundry window, sibling
 * panel (see PANEL_SELECTORS), or extraSelectors match. Unlike bringToFront(), this
 * always writes a new z-index rather than no-op'ing when el is already on top — for
 * a freshly-created child dialog/popover that must land above its true live parent
 * (whatever that parent's current z-index actually is) rather than a guessed
 * constant. Because it recomputes the real max each call, chained lifts (dialog ->
 * sub-picker) stack correctly without needing a distinct magic number per level.
 */
export function liftAbove(el, offset = 10, extraSelectors = []) {
  if (!el) return;
  const selector = [".app", ".application", ...PANEL_SELECTORS, ...extraSelectors].join(", ");
  let max = 0;
  document.querySelectorAll(selector).forEach(other => {
    if (other === el) return;
    const z = parseInt(getComputedStyle(other).zIndex, 10);
    if (!isNaN(z) && z > max) max = z;
  });
  el.style.zIndex = String(max + offset);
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
      // Pointer deltas are viewport pixels; the panel's left/top live in its
      // own (zoomed) space, so convert before applying — otherwise the panel
      // drifts away from the cursor at any scale other than 100%.
      panel.style.left = `${startLeft + toPanelSpace(e.clientX - startX)}px`;
      panel.style.top  = `${startTop  + toPanelSpace(e.clientY - startY)}px`;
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
  // offsetWidth/offsetHeight are unreliable under `zoom`; getBoundingClientRect
  // always reports real viewport pixels, so measure with it and convert into
  // the panel's own space — the same space style.width/height are written in.
  const sizeOf = () => {
    const z = getUiScale();
    const r = panel.getBoundingClientRect();
    return { width: r.width / z, height: r.height / z };
  };
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    startX = e.clientX;
    startY = e.clientY;
    ({ width: startW, height: startH } = sizeOf());
    const onMove = (e) => {
      panel.style.width  = `${Math.max(minW, startW + toPanelSpace(e.clientX - startX))}px`;
      panel.style.height = `${Math.max(minH, startH + toPanelSpace(e.clientY - startY))}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      opts.onEnd?.(sizeOf());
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

  // The popup carries `zoom`, so work entirely in its own coordinate space:
  // convert the anchor rect and the viewport bounds once, then the layout
  // maths below is unchanged.
  const z      = getUiScale();
  const r      = anchorEl.getBoundingClientRect();
  const rect   = { left: r.left / z, top: r.top / z, bottom: r.bottom / z };
  const vw     = window.innerWidth  / z;
  const vh     = window.innerHeight / z;
  const W      = 280;
  const margin = 12;
  const left   = Math.min(Math.max(8, rect.left), vw - W - 8);
  pop.style.cssText = `left:${left}px;top:0;width:${W}px;visibility:hidden`;

  const belowSpace = vh - rect.bottom - margin;
  const aboveSpace = rect.top - margin;
  const popH       = pop.getBoundingClientRect().height / z;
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

/** Absolute URL of a PDF file path (as stored in config). */
/**
 * A PDF page offset as an integer. Offsets saved by older configs / the v7
 * migration can be strings ("2"), which `+` would concatenate (246 + "2" →
 * "2462") instead of adding — always run stored offsets through this.
 */
export function pdfOffsetNumber(offset) {
  return parseInt(offset, 10) || 0;
}

export function pdfFileUrl(pdfSrc) {
  return pdfSrc.startsWith("http") ? pdfSrc : `${location.origin}/${pdfSrc.replace(/^\//, "")}`;
}

/**
 * Build the URL for displaying a PDF at a given page in the browser's native viewer.
 * Only used for the "open full PDF" pop-out and as the fallback when pdf.js can't be
 * loaded (in-panel pages are drawn by pdf-render.js). The PDF.js viewer.html is not
 * used because Foundry V14 serves it as Content-Type: text/plain.
 * pdfOffset: added to the logical page number to get the physical PDF page.
 */
export function pdfViewerUrl(pdfSrc, logicalPage, pdfOffset = 0) {
  // Coerce both: a stored offset can be the string "2", and 246 + "2" is "2462".
  const physPage = Math.max(1, (parseInt(logicalPage, 10) || 1) + pdfOffsetNumber(pdfOffset));
  const absFile = pdfFileUrl(pdfSrc);
  // ?page=N makes each page URL unique so the browser does a full iframe reload
  // (hash-only changes are treated as same-document navigation and ignored by
  // the native PDF viewer). #page=N tells the PDF viewer which page to open.
  // express.static ignores query strings when serving static files.
  return `${absFile}?page=${physPage}#page=${physPage}`;
}
