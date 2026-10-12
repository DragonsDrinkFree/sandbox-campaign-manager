/* ============================================================
   Campaign Master — Layer Visibility
   One place for the map layer toggles for the GM and for Players,
   plus the "Layers" dropdown menu used by the map-corner button and
   the Overland Map Manager / Exploration Manager headers. The menu
   shows the current scene type's layers:
     Overland    — Fog / Terrain / Region / Tags / Tag: Routes / Tiles
     Exploration — Zones / Locations / Tags (painted fields), stored as
                   per-scene flags in exploration-painter.js

   Settings (registered in sandbox-campaign-manager.js):
     GM column      — client:  fogVisible, terrainVisible, regionVisible, tagVisible
     Players column — world:   fogVisiblePlayers, terrainVisiblePlayers,
                               regionVisiblePlayers, tagVisiblePlayers
     Column locks   — client:  layerLockGM, layerLockPlayers
   A locked column's checkboxes are disabled in the menu (UI guard only).

   Tags   — per-hex tag effect symbols (MM.tagSymbolGfx).
   Routes — painted path links of "Create Path" movement tags
            (MM.tagRouteGfx). Settings: routeVisible / routeVisiblePlayers.
   Tiles  — draw Foundry tiles above our fog instead of under it
            (MM.tileMirrorGfx, renderTileMirror in map-manager.js; redrawn
            with every fog render). Settings: tileVisible / tileVisiblePlayers.
   ============================================================ */

import { MODULE_ID, MM, getSceneSettings, renderFogOverlay, renderTerrainOverlay, renderRegionOverlay } from "./map-manager.js";
import { escHtml, liftAbove } from "./utils.js";
import { anchorRect, toPanelSpace } from "./ui-scale.js";
import { explorationLayerVisible, setExplorationLayerVisible } from "./exploration-painter.js";

export const LAYERS             = ["fog", "terrain", "region", "tags", "routes", "tiles"];
export const EXPLORATION_LAYERS = ["zones", "locations", "fieldTags"];
export const COLUMNS            = ["gm", "players"];

/** Layers for the current scene type (exploration scenes have their own set). */
export function activeLayers() {
  return getSceneSettings().sceneType === "exploration" ? EXPLORATION_LAYERS : LAYERS;
}

/** Menu label key per layer (CM.Layers.<key>). */
const _LABEL = {
  fog: "Fog", terrain: "Terrain", region: "Region", tags: "Tags", routes: "Routes", tiles: "Tiles",
  zones: "Zones", locations: "Locations", fieldTags: "Tags",
};

const _KEYS = {
  gm:      { fog: "fogVisible",        terrain: "terrainVisible",        region: "regionVisible",        tags: "tagVisible",        routes: "routeVisible",        tiles: "tileVisible" },
  players: { fog: "fogVisiblePlayers", terrain: "terrainVisiblePlayers", region: "regionVisiblePlayers", tags: "tagVisiblePlayers", routes: "routeVisiblePlayers", tiles: "tileVisiblePlayers" },
};
const _LOCK_KEYS = { gm: "layerLockGM", players: "layerLockPlayers" };

/** Setting keys this module owns (used to refresh on updateSetting). */
export const LAYER_SETTING_KEYS = new Set([
  ...Object.values(_KEYS.gm), ...Object.values(_KEYS.players), ...Object.values(_LOCK_KEYS),
].map(k => `${MODULE_ID}.${k}`));

const _L = (k) => game.i18n.localize(`CM.Layers.${k}`);

// ── State ─────────────────────────────────────────────────────────────────────

export function getLayerVisible(column, layer) {
  if (EXPLORATION_LAYERS.includes(layer)) return explorationLayerVisible(column, layer);
  return !!game.settings.get(MODULE_ID, _KEYS[column][layer]);
}

/** Persist a layer toggle and apply it. GM-column changes apply immediately
 *  on this client; Players changes reach players via updateSetting (overland,
 *  world settings) or updateScene (exploration, scene flags). */
export async function setLayerVisible(column, layer, value) {
  if (EXPLORATION_LAYERS.includes(layer)) {
    await setExplorationLayerVisible(column, layer, value);
    _refreshMenu();
    return;
  }
  await game.settings.set(MODULE_ID, _KEYS[column][layer], !!value);
  if (column === "gm") applyLayerVisibility();
}

export function isColumnLocked(column) {
  return !!game.settings.get(MODULE_ID, _LOCK_KEYS[column]);
}

export async function setColumnLocked(column, locked) {
  await game.settings.set(MODULE_ID, _LOCK_KEYS[column], !!locked);
}

function _isOverlandScene() {
  const ss = getSceneSettings();
  return ss.enabled === true && ss.sceneType === "overland";
}

/** Effective visibility of a layer for the current user (GM → own column, player → Players). */
export function effectiveLayerVisible(layer) {
  return getLayerVisible(game.user?.isGM ? "gm" : "players", layer);
}

/**
 * Apply the current user's layer visibility to the overland overlays:
 * terrain / region PIXI layers, and fog (re-rendered — for players the fog
 * filter also hides terrain/region on fogged hexes, so those re-render too).
 */
export function applyLayerVisibility() {
  const overland = _isOverlandScene();
  MM.terrainVisible = getLayerVisible("gm", "terrain");
  MM.regionVisible  = getLayerVisible("gm", "region");
  MM.fogVisible     = getLayerVisible("gm", "fog");
  if (MM.terrainGfx) MM.terrainGfx.visible = overland && effectiveLayerVisible("terrain");
  if (MM.regionGfx)  MM.regionGfx.visible  = overland && effectiveLayerVisible("region");
  if (MM.tagSymbolGfx) MM.tagSymbolGfx.visible = overland && effectiveLayerVisible("tags");
  if (MM.tagRouteGfx)  MM.tagRouteGfx.visible  = overland && effectiveLayerVisible("routes");
  renderFogOverlay();
  if (!game.user?.isGM) { renderTerrainOverlay(); renderRegionOverlay(); }
  _refreshMenu();
}

// ── Menu ──────────────────────────────────────────────────────────────────────

const MENU_ID = "cm-layers-menu";
let _menuAnchor = null;

function _menuHtml() {
  const rows = activeLayers().map(layer => `
    <div class="cm-layers-label">${escHtml(_L(_LABEL[layer] ?? layer))}${
      layer === "tiles" ? ` <i class="fa-solid fa-circle-info cm-layers-note" title="${escHtml(_L("TilesInfo"))}"></i>` : ""}</div>
    ${COLUMNS.map(col => `
      <label class="cm-layers-cell">
        <input type="checkbox" data-col="${col}" data-layer="${layer}"
          ${getLayerVisible(col, layer) ? "checked" : ""} ${isColumnLocked(col) ? "disabled" : ""}>
      </label>`).join("")}`).join("");

  const locks = COLUMNS.map(col => {
    const locked = isColumnLocked(col);
    return `<button type="button" class="cm-layers-lock${locked ? " is-locked" : ""}" data-col="${col}"
      title="${escHtml(_L(locked ? "Unlock" : "Lock"))}">
      <i class="fa-solid ${locked ? "fa-lock" : "fa-lock-open"}"></i></button>`;
  }).join("");

  return `
    <div class="cm-layers-title"><i class="fa-solid fa-layer-group"></i> ${escHtml(_L("Title"))}</div>
    <div class="cm-layers-grid">
      <div></div>
      <div class="cm-layers-colhead">${escHtml(_L("GM"))}</div>
      <div class="cm-layers-colhead">${escHtml(_L("Players"))}</div>
      ${rows}
      <div></div>
      ${locks}
    </div>`;
}

function _refreshMenu() {
  const menu = document.getElementById(MENU_ID);
  if (menu) menu.innerHTML = _menuHtml();
}

function _onOutside(e) {
  const menu = document.getElementById(MENU_ID);
  if (!menu) return;
  if (menu.contains(e.target) || _menuAnchor?.contains(e.target)) return;
  closeLayersMenu();
}

function _onKey(e) {
  if (e.key === "Escape") closeLayersMenu();
}

/** Open the Layers dropdown below `anchorEl` (toggles closed if already open for it). */
export function openLayersMenu(anchorEl) {
  const already = document.getElementById(MENU_ID) && _menuAnchor === anchorEl;
  closeLayersMenu();
  if (already) return;

  const menu = document.createElement("div");
  menu.id = MENU_ID;
  menu.innerHTML = _menuHtml();
  const r = anchorRect(anchorEl);
  menu.style.left = `${r.left}px`;
  menu.style.top  = `${r.bottom + 4}px`;
  liftAbove(menu, 10);
  document.body.appendChild(menu);
  _menuAnchor = anchorEl;

  // Keep it on-screen (panel space): flip above the anchor when it would run
  // off the bottom (bottom-corner button), and right-align it to the anchor
  // when it would run off the right edge (right-corner button).
  const m  = anchorRect(menu);
  const vw = toPanelSpace(window.innerWidth);
  const vh = toPanelSpace(window.innerHeight);
  if (r.bottom + 4 + m.height > vh - 4) menu.style.top  = `${Math.max(4, r.top - m.height - 4)}px`;
  if (r.left + m.width > vw - 4)        menu.style.left = `${Math.max(4, r.right - m.width)}px`;

  // Keep canvas / panel handlers from reacting to clicks inside the menu.
  menu.addEventListener("pointerdown", (e) => e.stopPropagation());
  menu.addEventListener("change", (e) => {
    const cb = e.target.closest("input[data-col]");
    if (!cb || isColumnLocked(cb.dataset.col)) return;
    setLayerVisible(cb.dataset.col, cb.dataset.layer, cb.checked);
  });
  menu.addEventListener("click", (e) => {
    const lock = e.target.closest(".cm-layers-lock");
    if (!lock) return;
    setColumnLocked(lock.dataset.col, !isColumnLocked(lock.dataset.col)).then(_refreshMenu);
  });

  setTimeout(() => {
    if (!menu.isConnected) return;
    document.addEventListener("mousedown", _onOutside, true);
    document.addEventListener("keydown", _onKey, true);
  }, 0);
}

/** Close the menu. With `onlyForAnchor`, only if it was opened from that element. */
export function closeLayersMenu(onlyForAnchor = null) {
  if (onlyForAnchor && _menuAnchor !== onlyForAnchor) return;
  document.getElementById(MENU_ID)?.remove();
  document.removeEventListener("mousedown", _onOutside, true);
  document.removeEventListener("keydown", _onKey, true);
  _menuAnchor = null;
}

/** Close the menu if the element it was opened from has left the DOM (e.g. its panel closed). */
export function closeLayersMenuIfDetached() {
  if (_menuAnchor && !_menuAnchor.isConnected) closeLayersMenu();
}

/** Re-render an open menu (e.g. after a setting changed elsewhere). */
export function refreshLayersMenu() {
  _refreshMenu();
}
