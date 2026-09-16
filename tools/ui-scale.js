/* ============================================================
   Campaign Master — UI scale
   ============================================================

   A client-scope percentage (50-200, default 100) that scales the
   module's hand-rolled panels: fonts, icons and chrome together.

   Applied as CSS `zoom` on each panel root (the roots read
   `var(--cm-ui-scale)`, written to <body> here). `zoom` is used
   rather than `transform: scale()` because it participates in
   normal layout — these panels are ~2,100 hardcoded px values, and
   zoom scales them without the transform's origin/overflow quirks.

   ── The coordinate rule ──────────────────────────────────────
   With `zoom: Z` on an element, its own left/top/width/height are
   multiplied by Z when rendered. Pointer events (clientX/clientY),
   getBoundingClientRect() and window.innerWidth are all real
   viewport pixels. So:

       element space = viewport space / Z

   Every pointer delta, anchor rect and viewport bound must be
   divided by Z before it is written to a panel's style. That single
   conversion lives in toPanelSpace() and is the reason this module
   exists — see makeDraggable/makeResizable in tools/utils.js.
   ============================================================ */

import { MODULE_ID } from "./const.js";

const SETTING = "uiScale";

/** Panel roots that carry `zoom` — kept in sync with the CSS. */
const PANEL_SELECTORS = [
  "#cm-campaign-overview",
  "#cm-map-manager",
  "#cm-exploration-manager",
];

/**
 * The active scale multiplier (1 = 100%). Falls back to 1 before the
 * setting is registered, so callers can use it unconditionally.
 * @returns {number}
 */
export function getUiScale() {
  let pct = 100;
  try { pct = Number(game.settings.get(MODULE_ID, SETTING)) || 100; }
  catch { pct = 100; }
  return Math.min(2, Math.max(0.5, pct / 100));
}

/**
 * Convert a viewport-pixel measurement into a scaled panel's own
 * coordinate space. Use for pointer deltas, anchor rects and any
 * value about to be written to a scaled element's style.
 * @param {number} viewportPx
 * @returns {number}
 */
export function toPanelSpace(viewportPx) {
  return viewportPx / getUiScale();
}

/**
 * The viewport as seen from inside a scaled panel — i.e. the largest
 * left/top a panel may use and stay on screen.
 * @returns {{width: number, height: number}}
 */
export function panelViewport() {
  const z = getUiScale();
  return { width: window.innerWidth / z, height: window.innerHeight / z };
}

/**
 * An element's bounding box expressed in panel space.
 *
 * getBoundingClientRect() always reports real viewport pixels, but every
 * module popup is itself scaled — so an anchor rect must be converted
 * before its numbers are written to a popup's left/top. Use this anywhere
 * a body-mounted popup, menu or tooltip is positioned against an anchor.
 *
 * @param {Element|null} el
 * @param {object} [fallback] returned (unconverted) when el is missing
 * @returns {{left:number,right:number,top:number,bottom:number,width:number,height:number}}
 */
export function anchorRect(el, fallback = null) {
  if (!el?.getBoundingClientRect) {
    return fallback ?? { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  }
  const z = getUiScale();
  const r = el.getBoundingClientRect();
  return {
    left:   r.left   / z,
    right:  r.right  / z,
    top:    r.top    / z,
    bottom: r.bottom / z,
    width:  r.width  / z,
    height: r.height / z,
  };
}

/** Push `--cm-ui-scale` onto <body> so the panel roots pick it up. */
export function applyUiScale() {
  document.body?.style.setProperty("--cm-ui-scale", String(getUiScale()));
  clampPanelsIntoView();
  Hooks.callAll("cm:uiScaleChanged", getUiScale());
}

/**
 * Keep open panels reachable after a scale change.
 *
 * A panel stored at left:1000 renders at 1000*Z, so scaling up can
 * push it off-screen. Clamp each open panel's element-space position
 * back inside the scaled viewport, leaving a small margin so the
 * drag handle is always grabbable.
 */
export function clampPanelsIntoView() {
  const { width: vw, height: vh } = panelViewport();
  const MARGIN = 40;

  for (const sel of PANEL_SELECTORS) {
    const el = document.querySelector(sel);
    if (!el || el.style.display === "none") continue;

    const z    = getUiScale();
    const rect = el.getBoundingClientRect();
    const w    = rect.width  / z;
    const h    = rect.height / z;
    if (!w || !h) continue;

    const left = parseFloat(el.style.left);
    const top  = parseFloat(el.style.top);
    if (Number.isNaN(left) || Number.isNaN(top)) continue;

    const maxLeft = Math.max(0, vw - Math.min(w, vw - MARGIN));
    const maxTop  = Math.max(0, vh - Math.min(h, vh - MARGIN));
    const nextL   = Math.min(Math.max(0, left), maxLeft);
    const nextT   = Math.min(Math.max(0, top),  maxTop);

    if (nextL !== left) el.style.left = `${nextL}px`;
    if (nextT !== top)  el.style.top  = `${nextT}px`;
  }
}

// Re-clamp on a real browser/window resize, not just a UI-Scale setting
// change — shrinking the browser window otherwise leaves these panels at
// their stale pre-resize position with no trigger to fix it.
let _resizeDebounce = null;
window.addEventListener("resize", () => {
  clearTimeout(_resizeDebounce);
  _resizeDebounce = setTimeout(clampPanelsIntoView, 200);
});
