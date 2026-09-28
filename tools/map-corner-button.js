/* ============================================================
   Campaign Master — Map Corner Button (proof of concept)
   A fixed-size HTML button that hangs just outside the top-left
   corner of the map image (canvas.dimensions.sceneRect — the map
   area inside the scene padding), tracking it as the canvas pans
   and zooms. GM only, on Campaign Manager–enabled scenes.

   Anchoring: the position is recomputed every frame on the canvas's
   own PIXI ticker (low priority, so after pan animations have moved
   the stage), straight from the stage's current pivot / scale /
   position — not from `canvasPan` (which fires in bursts) or from
   `worldTransform` (only refreshed at render time, a frame stale).
   The DOM is only touched when the rounded position changes, and it
   moves via `transform` so no layout is triggered. Even so an HTML
   element visibly trails the WebGL canvas during a pan / zoom, so the
   button hides while the map moves and fades back in once it settles.

   Currently only opens a "Hello World" dialog.
   ============================================================ */

import { getSceneSettings } from "./map-manager.js";
import { toPanelSpace } from "./ui-scale.js";

const BTN_ID = "cm-map-corner-btn";
const GAP       = 8;     // screen px between the button and the map corner
const SETTLE_MS = 180;   // map must be still this long before the button reappears

let _tickerFn    = null;
let _lastKey     = null;
let _settleTimer = null;

function _btn() {
  return document.getElementById(BTN_ID);
}

/** Create the button (if applicable for this user/scene) and start tracking. */
export function initMapCornerButton() {
  destroyMapCornerButton();
  if (!game.user?.isGM || !canvas?.ready || !getSceneSettings().enabled) return;

  const btn = document.createElement("button");
  btn.id    = BTN_ID;
  btn.type  = "button";
  btn.title = "Map corner button (test)";
  btn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> BTN`;
  // Keep clicks off the canvas (no drag-select / token deselect underneath).
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    foundry.applications.api.DialogV2.prompt({
      window:  { title: "Hello World" },
      content: "<p>Hello World</p>",
      rejectClose: false,
    });
  });
  document.body.appendChild(btn);

  _lastKey  = null;
  _tickerFn = () => positionMapCornerButton();
  canvas.app?.ticker?.add(_tickerFn, null, PIXI.UPDATE_PRIORITY?.LOW ?? -25);
  positionMapCornerButton();
}

/**
 * Place the button's bottom-right GAP px up-left of the map's top-left corner.
 * World → screen from the stage's live transform components:
 *   screen = (world − pivot) × scale + position
 * then into the button's own zoomed space (ui-scale). Hidden while the corner
 * is off-screen.
 */
export function positionMapCornerButton() {
  const btn   = _btn();
  const rect  = canvas?.dimensions?.sceneRect;
  const stage = canvas?.stage;
  if (!btn || !rect || !stage) return;

  const sx = (rect.x - stage.pivot.x) * stage.scale.x + stage.position.x;
  const sy = (rect.y - stage.pivot.y) * stage.scale.y + stage.position.y;

  const onScreen = sx >= 0 && sy >= 0 && sx <= window.innerWidth && sy <= window.innerHeight;
  const x = Math.round(toPanelSpace(sx - GAP));
  const y = Math.round(toPanelSpace(sy - GAP));
  const key = onScreen ? `${x},${y}` : "hidden";
  if (key === _lastKey) return;   // unchanged — skip the DOM write
  const moved = _lastKey !== null;  // null = first placement / forced reposition
  _lastKey = key;

  btn.style.display = onScreen ? "" : "none";
  if (onScreen) btn.style.transform = `translate(${x}px, ${y}px) translate(-100%, -100%)`;

  // An HTML element can't stay perfectly in step with the WebGL canvas while
  // it pans / zooms, so hide it during movement and fade it back in once the
  // map has been still for SETTLE_MS.
  if (moved) {
    btn.classList.add("cm-map-corner-btn--moving");
    clearTimeout(_settleTimer);
    _settleTimer = setTimeout(() => _btn()?.classList.remove("cm-map-corner-btn--moving"), SETTLE_MS);
  }
}

/** Force a reposition (window resize / UI-scale change) on the next check. */
export function schedulePositionMapCornerButton() {
  _lastKey = null;
  positionMapCornerButton();
}

export function destroyMapCornerButton() {
  if (_tickerFn) {
    try { canvas.app?.ticker?.remove(_tickerFn); } catch { /* ticker gone with the canvas */ }
    _tickerFn = null;
  }
  clearTimeout(_settleTimer);
  _settleTimer = null;
  _lastKey = null;
  _btn()?.remove();
}
