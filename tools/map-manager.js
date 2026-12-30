/* ============================================================
   Campaign Master — Map Manager
   Data model, PIXI layers, paint engine, region border algorithm
   ============================================================ */

import { MODULE_ID } from "./const.js";
import { toPanelSpace } from "./ui-scale.js";
import { escHtml, escAttr } from "./utils.js";

// Re-exported so existing `import { MODULE_ID } from "./map-manager.js"`
// callers keep working; the constant itself now lives in const.js to keep
// the leaf scale/theme utilities free of an import cycle.
export { MODULE_ID };

// ── Shared state ──────────────────────────────────────────────────────────────

export const MM = {
  terrainGfx:    null,   // PIXI.Graphics — terrain hex fills
  regionGfx:     null,   // PIXI.Graphics — region border outlines
  tagGfx:        null,   // PIXI.Graphics — highlight of the selected tag's hexes
  tagRouteGfx:   null,   // PIXI.Graphics — route lines (painted links of "Create Path" movement tags)
  tagSymbolGfx:  null,   // PIXI.Container — per-hex tag effect icons
  hexConfigGfx:  null,   // PIXI.Container — hex config cog symbols
  fogGfx:        null,   // PIXI.Container — fog of war overlay
  tileMirrorGfx: null,   // PIXI.Container — copies of Foundry tiles drawn above the fog (Layers → Tiles)
  cursorGfx:     null,   // PIXI.Graphics — brush preview

  terrainVisible: true,
  regionVisible:  true,
  fogVisible:     true,

  painting:    false,
  isDragging:  false,
  brushSize:   1,

  hardBorders:        false,
  hardTerrainBorders: false,

  activeTerrainId:  null,
  activeRegionId:   null,
  activeTagId:      null,    // tag being painted; also the only tag drawn on the map
  activeFogStatusId: null,   // fog status id being painted; null = not painting status

  erasing:        false,
  eraseTerrain:   true,
  eraseRegion:    true,
  eraseTags:      true,    // erases only the selected tag when one is selected, else all tags
  eraseHexConfig: true,

  configureMode: false,   // "Configure Hex" mode — clicks open hex config dialog

  _isPainting:       false,
  _pendingTerrain:   null,
  _pendingRegion:    null,
  _pendingTags:      null,
  _pendingPaths:     null,   // tagPaths buffer for the current stroke (path tags)
  _pendingHexConfig: null,
  _sentTerrain:      null,
  _sentRegion:       null,
  _sentTags:         null,
  _sentPaths:        null,
  _stroke:           null,   // { lastKey, moved, startOffsets } — path tracking for one stroke
  _sentHexConfig:    null,
  _paintHandlers:    null,
};

// ── Flag helpers ──────────────────────────────────────────────────────────────

export function getSceneFlag(key, fallback = null) {
  return canvas.scene?.getFlag(MODULE_ID, key) ?? fallback;
}

// V14 renamed objectsEqual → equals (the old name logs a deprecation warning); V13 only has objectsEqual.
const _deepEquals = (a, b) => (foundry.utils.equals ?? foundry.utils.objectsEqual)(a, b);

export async function setSceneFlag(key, value, prevValue = undefined) {
  if (!canvas.scene) return;
  // For plain objects Foundry's mergeObject (used by scene.update) recurses,
  // so a flat-key update MERGES rather than replaces — deleted keys survive.
  // We build an explicit diff with -=key deletions to force correct removal.
  // prevValue is passed by callers who track their own "last sent" snapshot,
  // avoiding stale flag reads during rapid painting.  For non-painting saves
  // (type edits, etc.) prevValue is omitted and we fall back to the flag.
  //
  // NOTE: the emitted dotted keys (flags.<mod>.<key>.<k> = obj) also MERGE one
  // level deeper server-side. Safe today — no caller deletes a subkey *inside*
  // a value object (arrays are replaced wholesale by mergeObject) — but
  // deleting e.g. a single property off a hex record would need its own
  // nested -=subkey handling.
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const existing = prevValue !== undefined
      ? prevValue
      : canvas.scene.getFlag(MODULE_ID, key);
    if (existing !== null && existing !== undefined
        && typeof existing === "object" && !Array.isArray(existing)) {
      const update = {};
      for (const [k, v] of Object.entries(value)) {
        // Reference check is the fast path (callers keep unchanged keys
        // reference-stable); the deep compare is a safety net so a caller that
        // clones equal values doesn't blow the diff up to the whole map.
        if (existing[k] !== v && !_deepEquals(existing[k], v)) {
          update[`flags.${MODULE_ID}.${key}.${k}`] = v;
        }
      }
      for (const k of Object.keys(existing)) {
        if (!(k in value)) update[`flags.${MODULE_ID}.${key}.-=${k}`] = null;
      }
      if (!Object.keys(update).length) return;
      return canvas.scene.update(update);
    }
  }
  return canvas.scene.setFlag(MODULE_ID, key, value);
}

export function getTerrainTypes()  { return getSceneFlag("terrainTypes",   {}); }
export function getRegions()       { return getSceneFlag("regions",        {}); }
export function getTerrainCells()  { return getSceneFlag("terrainCells",   {}); }
export function getRegionCells()   { return getSceneFlag("regionCells",    {}); }
export function getHexConfigs()    { return getSceneFlag("hexConfigs",     {}); }
// Tag definitions { [id]: { id, name, color, data } } — shared by overland and
// exploration scenes. Overland paint lives in tagCells { "i,j": [tagId, …] };
// this painted layer IS the hex-level tag set (the Configure Hex dialog edits it).
export function getTagTypes()      { return getSceneFlag("tagTypes",       {}); }
export function getTagCells()      { return getSceneFlag("tagCells",       {}); }
// Path links painted for "Create Path" movement tags (roads / rivers):
// { [tagId]: ["i,j|i,j", …] } — undirected links between adjacent hexes, in the
// order the brush moved, so separate roads that merely touch stay separate.
export function getTagPaths()      { return getSceneFlag("tagPaths",       {}); }

/** Canonical undirected link key between two hex keys. */
export function pathEdgeKey(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }

/** True when the tag has a Movement Override effect with "Create Path". */
export function isPathTag(tag) {
  return (tag?.data?.effects ?? []).some(e => e.type === "movement" && e.createPath);
}

/**
 * Valid links of a path tag: recorded links whose two hexes still carry the
 * tag in `cells` (erasing a hex's tag silently drops its links).
 */
export function pathTagEdges(tagId, cells = getTagCells(), paths = getTagPaths()) {
  const has = (k) => Array.isArray(cells[k]) && cells[k].includes(tagId);
  return (paths[tagId] ?? []).filter(e => { const [a, b] = e.split("|"); return has(a) && has(b); });
}

/**
 * Shortest chain of hex keys from `startKey` to `destKey` along a path tag's
 * links (BFS), or null when they aren't connected by that path.
 */
export function pathTagRoute(tagId, startKey, destKey, cells = getTagCells(), paths = getTagPaths()) {
  if (startKey === destKey) return [startKey];
  const adj = new Map();
  for (const e of pathTagEdges(tagId, cells, paths)) {
    const [a, b] = e.split("|");
    (adj.get(a) ?? adj.set(a, []).get(a)).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)).push(a);
  }
  if (!adj.has(startKey) || !adj.has(destKey)) return null;
  const prev = new Map([[startKey, null]]);
  const queue = [startKey];
  while (queue.length) {
    const k = queue.shift();
    if (k === destKey) break;
    for (const n of adj.get(k) ?? []) {
      if (prev.has(n)) continue;
      prev.set(n, k);
      queue.push(n);
    }
  }
  if (!prev.has(destKey)) return null;
  const route = [];
  for (let k = destKey; k !== null; k = prev.get(k)) route.unshift(k);
  return route;
}

/** Drop links whose hexes no longer carry the tag, and links of deleted / non-path tags. */
function _prunePaths(paths, cells, types = getTagTypes()) {
  const out = {};
  let changed = false;
  for (const [tagId, edges] of Object.entries(paths ?? {})) {
    if (!isPathTag(types[tagId])) { changed = true; continue; }
    const kept = pathTagEdges(tagId, cells, paths);
    if (kept.length !== edges.length) changed = true;
    if (kept.length) out[tagId] = kept.length === edges.length ? edges : kept;
    else if (edges.length) changed = true;
  }
  return changed ? out : paths;
}

/**
 * Unique grid offsets crossed by the straight line (x0,y0)→(x1,y1), in order.
 * Samples every 40% of a cell so no hex is skipped. Index 0 is the start hex.
 */
export function hexPathBetween(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (canvas.grid.size * 0.4)));
  const seen = new Set(), result = [];
  for (let st = 0; st <= steps; st++) {
    const t = st / steps;
    const offset = canvas.grid.getOffset({ x: x0 + dx * t, y: y0 + dy * t });
    const key = `${offset.i},${offset.j}`;
    if (!seen.has(key)) { seen.add(key); result.push(offset); }
  }
  return result;
}
export function getSceneSettings() { return getSceneFlag("sceneSettings",  {}); }
export function cellKey(i, j)      { return `${i},${j}`; }

// movementType is derived from sceneSettings rather than stored in mapConfig,
// so all existing callers of getMapConfig().movementType continue to work.
export function getMapConfig() {
  const cfg = getSceneFlag("mapConfig", {}) ?? {};
  const ss  = getSceneSettings();
  const movementType = (ss.enabled && ss.sceneType === "overland" && ss.movementLimits === "tracked")
    ? "overland" : "untracked";
  return { ...cfg, movementType };
}

// ── Legacy per-scene migration (superseded by migrations.js v1) ──────────────
// Kept as a safety net for scenes not yet visited before schema v1 ran.
// Once schemaVersion >= 1 this is a no-op.

export async function migrateIfNeeded() {
  if (!canvas.scene) return;
  if ((game.settings.get(MODULE_ID, "schemaVersion") ?? 0) >= 1) return;
  const old = canvas.scene.getFlag(MODULE_ID, "paintedCells");
  if (!old) return;
  const hasTerrain = canvas.scene.getFlag(MODULE_ID, "terrainCells");
  if (!hasTerrain) {
    await canvas.scene.setFlag(MODULE_ID, "terrainCells", old);
  }
  await canvas.scene.update({ [`flags.${MODULE_ID}.-=paintedCells`]: null });
  console.log("SCM | Migrated paintedCells → terrainCells (per-scene fallback)");
}

// ── BFS brush footprint ───────────────────────────────────────────────────────

/**
 * Returns the tier (list index) of a status id within statusOptions.
 * Unset/null status is treated as the default status's index.
 * Unknown ids return -1 so any defined status can overwrite them.
 */
function _getStatusTier(statusId, statusOptions) {
  if (statusId == null) {
    const defIdx = statusOptions.findIndex(s => s.default);
    return defIdx >= 0 ? defIdx : 0;
  }
  return statusOptions.findIndex(s => s.id === statusId);
}

/** Returns all hex offsets within `range` steps of the center (inclusive). */
function _getHexesInRange(centerI, centerJ, range) {
  if (range <= 0) return [{ i: centerI, j: centerJ }];
  const visited = new Set();
  const result  = [];
  let frontier  = [{ i: centerI, j: centerJ }];
  visited.add(cellKey(centerI, centerJ));
  result.push({ i: centerI, j: centerJ });
  for (let ring = 1; ring <= range; ring++) {
    const next = [];
    for (const cell of frontier) {
      for (const n of canvas.grid.getAdjacentOffsets(cell)) {
        const k = cellKey(n.i, n.j);
        if (!visited.has(k)) {
          visited.add(k);
          result.push({ i: n.i, j: n.j });
          next.push({ i: n.i, j: n.j });
        }
      }
    }
    frontier = next;
  }
  return result;
}

/**
 * Terrain-aware BFS: returns all hex offsets reachable within `range` steps
 * where propagation through a hex is blocked if that hex's terrain obstruction
 * tier exceeds `tokenObstruction`. Blocked hexes ARE included (they are
 * revealed) but vision does not propagate beyond them.
 */
function _getHexesInRangeTerrain(centerI, centerJ, range, tokenObstruction) {
  if (range <= 0) return [{ i: centerI, j: centerJ }];
  const terrainCells = getTerrainCells();
  const terrainTypes = getTerrainTypes();

  const _obstructionOf = (i, j) => {
    const tid = terrainCells[cellKey(i, j)];
    if (!tid) return 0;
    return Math.max(0, parseInt(terrainTypes[tid]?.data?.obstructionTier ?? 0) || 0);
  };

  const visited  = new Set();
  const result   = [];
  // Each frontier entry tracks whether this path was already blocked
  let frontier   = [{ i: centerI, j: centerJ, blocked: false }];
  visited.add(cellKey(centerI, centerJ));
  result.push({ i: centerI, j: centerJ });

  for (let ring = 1; ring <= range; ring++) {
    const next = [];
    for (const cell of frontier) {
      if (cell.blocked) continue; // don't expand past a blocking hex
      for (const n of canvas.grid.getAdjacentOffsets(cell)) {
        const k = cellKey(n.i, n.j);
        if (!visited.has(k)) {
          visited.add(k);
          result.push({ i: n.i, j: n.j });
          const nObstruction = _obstructionOf(n.i, n.j);
          const isBlocked    = nObstruction > tokenObstruction;
          next.push({ i: n.i, j: n.j, blocked: isBlocked });
        }
      }
    }
    frontier = next;
  }
  return result;
}

export function getBrushOffsets(centerI, centerJ) {
  if (MM.brushSize <= 1) return [{ i: centerI, j: centerJ }];
  const visited = new Set();
  const result  = [];
  let frontier  = [{ i: centerI, j: centerJ }];
  visited.add(cellKey(centerI, centerJ));
  result.push({ i: centerI, j: centerJ });

  for (let ring = 1; ring < MM.brushSize; ring++) {
    const next = [];
    for (const cell of frontier) {
      for (const n of canvas.grid.getAdjacentOffsets(cell)) {
        const k = cellKey(n.i, n.j);
        if (!visited.has(k)) {
          visited.add(k);
          result.push({ i: n.i, j: n.j });
          next.push({ i: n.i, j: n.j });
        }
      }
    }
    frontier = next;
  }
  return result;
}

// ── PIXI layer init / teardown ────────────────────────────────────────────────

export function initMapGfx() {
  const layer = canvas.interface ?? canvas.stage;

  // Fog sits at the bottom so terrain/region always render on top of it.
  // This ensures GMs always see terrain/region regardless of fog opacity.
  if (!MM.fogGfx) {
    MM.fogGfx = new PIXI.Container();
    layer.addChildAt(MM.fogGfx, 0);
  }
  // Directly above the fog, below terrain / region / tags (Layers → Tiles).
  if (!MM.tileMirrorGfx) {
    MM.tileMirrorGfx = new PIXI.Container();
    layer.addChildAt(MM.tileMirrorGfx, layer.getChildIndex(MM.fogGfx) + 1);
  }
  if (!MM.terrainGfx) {
    MM.terrainGfx = new PIXI.Graphics();
    layer.addChild(MM.terrainGfx);
  }
  if (!MM.regionGfx) {
    MM.regionGfx = new PIXI.Graphics();
    layer.addChild(MM.regionGfx);
  }
  if (!MM.tagRouteGfx) {
    MM.tagRouteGfx = new PIXI.Graphics();
    layer.addChild(MM.tagRouteGfx);
  }
  if (!MM.tagGfx) {
    MM.tagGfx = new PIXI.Graphics();
    layer.addChild(MM.tagGfx);
  }
  if (!MM.tagSymbolGfx) {
    MM.tagSymbolGfx = new PIXI.Container();
    layer.addChild(MM.tagSymbolGfx);
  }
  if (!MM.hexConfigGfx) {
    MM.hexConfigGfx = new PIXI.Container();
    layer.addChild(MM.hexConfigGfx);
  }
  if (!MM.cursorGfx) {
    MM.cursorGfx = new PIXI.Graphics();
    layer.addChild(MM.cursorGfx);
  }
}

export function destroyMapGfx() {
  // Foundry's canvas teardown may already have destroyed these as children of
  // canvas.interface. Wrap each call so the null-assignment always runs even
  // if destroy() throws on a zombie object.
  if (MM.terrainGfx)   { try { MM.terrainGfx.destroy();   } catch(e) {} MM.terrainGfx   = null; }
  if (MM.regionGfx)    { try { MM.regionGfx.destroy();    } catch(e) {} MM.regionGfx    = null; }
  if (MM.tagGfx)       { try { MM.tagGfx.destroy();       } catch(e) {} MM.tagGfx       = null; }
  if (MM.tagRouteGfx)  { try { MM.tagRouteGfx.destroy();  } catch(e) {} MM.tagRouteGfx  = null; }
  if (MM.tagSymbolGfx) { try { MM.tagSymbolGfx.destroy({ children: true }); } catch(e) {} MM.tagSymbolGfx = null; }
  _clearTagIconTextures();
  if (MM.hexConfigGfx) { try { MM.hexConfigGfx.destroy(); } catch(e) {} MM.hexConfigGfx = null; }
  if (MM.fogGfx)       { try { MM.fogGfx.destroy();       } catch(e) {} MM.fogGfx       = null; }
  if (MM.tileMirrorGfx) { _clearTileMirror(); try { MM.tileMirrorGfx.destroy(); } catch(e) {} MM.tileMirrorGfx = null; }
  if (MM.cursorGfx)    { try { MM.cursorGfx.destroy();    } catch(e) {} MM.cursorGfx    = null; }
}

// ── Fog visibility filter ─────────────────────────────────────────────────────

/** Players column Fog toggle (world setting; see tools/layer-visibility.js). */
function _playerFogVisible() {
  try { return game.settings.get(MODULE_ID, "fogVisiblePlayers") !== false; } catch { return true; }
}
//
// Returns null (no restriction) for GM or when fog is disabled.
// For players, returns a function (key) => boolean — true means the hex is
// visible (fog cleared), false means it is still fogged (should not render).

function _buildFogFilter() {
  const cfg = getMapConfig();
  if (!cfg.fogEnabled) return null;
  if (game.user?.isGM) return null;
  // GM switched Player Fog off (Layers menu) — players see the whole map.
  if (!_playerFogVisible()) return null;

  const partyId        = _activePartyId();
  const statusOptions  = getMapStatusOptions();
  const defaultStatus  = statusOptions.find(s => s.default) ?? statusOptions[0];
  const defaultHasFog  = resolveFogState(defaultStatus?.fogStateId).opacity > 0;
  const fogByStatus    = Object.fromEntries(
    statusOptions.map(s => [s.id, resolveFogState(s.fogStateId).opacity > 0])
  );
  const hexConfigs     = getHexConfigs();

  return (key) => {
    const data     = hexConfigs[key];
    const statusId = getHexStatusForParty(data, partyId);
    const hasFog   = statusId !== undefined ? (fogByStatus[statusId] ?? defaultHasFog) : defaultHasFog;
    return !hasFog; // true = visible
  };
}

/** False when fog hides this cell from the current user (always true for a GM). */
export function isCellRevealed(i, j) {
  const fogFilter = _buildFogFilter();
  return !fogFilter || fogFilter(cellKey(i, j));
}

// ── Terrain overlay ───────────────────────────────────────────────────────────
//
// cellsOverride → pending snapshot during drag (or null = use flags)

export function renderTerrainOverlay(cellsOverride = null) {
  if (!canvas.scene || !MM.terrainGfx || MM.terrainGfx.destroyed) return;
  const cells     = cellsOverride ?? getTerrainCells();
  const types     = getTerrainTypes();
  const gridShape = canvas.grid.getShape();
  const fogFilter = _buildFogFilter(); // null for GM; function for players
  MM.terrainGfx.clear();

  for (const [key, typeId] of Object.entries(cells)) {
    if (fogFilter && !fogFilter(key)) continue; // hide fogged hexes for players
    const type = types[typeId];
    if (!type) continue;
    const [i, j] = key.split(",").map(Number);
    _drawFilledCell(MM.terrainGfx, i, j, parseInt(type.color.replace("#", ""), 16), gridShape, 0.4);
  }
}

function _drawFilledCell(gfx, i, j, color, shape, alpha = 0.4) {
  const center = canvas.grid.getCenterPoint({ i, j });
  gfx.beginFill(color, alpha);
  gfx.lineStyle(1, color, 0.7);
  if (shape?.length > 0) {
    gfx.moveTo(center.x + shape[0].x, center.y + shape[0].y);
    for (let k = 1; k < shape.length; k++) gfx.lineTo(center.x + shape[k].x, center.y + shape[k].y);
    gfx.closePath();
  } else {
    gfx.drawCircle(center.x, center.y, canvas.grid.size / 2);
  }
  gfx.endFill();
}

// ── Region border overlay ─────────────────────────────────────────────────────
//
//   BFS → connected components → inset boundary edges drawn inside each region.
//   Adjacent regions each draw their border slightly inside their own territory
//   so the lines don't overlap.
//
// cellsOverride → pending/optimistic snapshot, or null = use flags

export function renderRegionOverlay(cellsOverride = null) {
  if (!canvas.scene || !MM.regionGfx || MM.regionGfx.destroyed) return;
  const cells      = cellsOverride ?? getRegionCells();
  const regions    = getRegions();
  const fogFilter  = _buildFogFilter(); // null for GM; function for players
  const lineWidth  = getMapConfig().regionLineWidth ?? REGION_LINE_WIDTH_DEFAULT;
  MM.regionGfx.clear();

  const byRegion = {};
  for (const [key, regionId] of Object.entries(cells)) {
    if (!regions[regionId]) continue;
    if (fogFilter && !fogFilter(key)) continue; // hide fogged hexes for players
    if (!byRegion[regionId]) byRegion[regionId] = [];
    byRegion[regionId].push(key);
  }

  const gridShape = canvas.grid.getShape();

  for (const [regionId, keys] of Object.entries(byRegion)) {
    const region  = regions[regionId];
    const color   = parseInt(region.color.replace("#", ""), 16);
    const cellSet = new Set(keys);

    // BFS → connected components
    const visited    = new Set();
    const components = [];
    for (const startKey of keys) {
      if (visited.has(startKey)) continue;
      const component = [];
      const queue     = [startKey];
      visited.add(startKey);
      while (queue.length) {
        const k = queue.shift();
        component.push(k);
        const [ci, cj] = k.split(",").map(Number);
        for (const n of canvas.grid.getAdjacentOffsets({ i: ci, j: cj })) {
          const nk = cellKey(n.i, n.j);
          if (cellSet.has(nk) && !visited.has(nk)) {
            visited.add(nk);
            queue.push(nk);
          }
        }
      }
      components.push(component);
    }

    for (const component of components) {
      const compSet = new Set(component);
      const edges   = _getBoundaryEdges(compSet, gridShape);
      _drawInsetEdges(MM.regionGfx, edges, color, lineWidth);
    }
  }
}

function _getBoundaryEdges(compSet, shape) {
  const edges = [];
  const N = shape.length;

  for (const key of compSet) {
    const [i, j] = key.split(",").map(Number);
    const center    = canvas.grid.getCenterPoint({ i, j });
    const neighbors = canvas.grid.getAdjacentOffsets({ i, j });

    for (let k = 0; k < N; k++) {
      const v1  = { x: center.x + shape[k].x,       y: center.y + shape[k].y };
      const v2  = { x: center.x + shape[(k+1)%N].x, y: center.y + shape[(k+1)%N].y };
      const mid = { x: (v1.x + v2.x) / 2,           y: (v1.y + v2.y) / 2 };

      let closestKey = null, minDist = Infinity;
      for (const n of neighbors) {
        const nc = canvas.grid.getCenterPoint(n);
        const d  = Math.hypot(nc.x - mid.x, nc.y - mid.y);
        if (d < minDist) { minDist = d; closestKey = cellKey(n.i, n.j); }
      }

      if (!closestKey || !compSet.has(closestKey)) {
        const dx = center.x - mid.x, dy = center.y - mid.y;
        const len = Math.hypot(dx, dy) || 1;
        edges.push({ v1, v2, inward: { x: dx / len, y: dy / len } });
      }
    }
  }
  return edges;
}

// Fallback only — the real value is per-scene, see mapConfig.regionLineWidth
// (configured in the Map Config dialog's Basic tab) and renderRegionOverlay().
const REGION_LINE_WIDTH_DEFAULT = 12;

function _drawInsetEdges(gfx, edges, color, lineWidth = REGION_LINE_WIDTH_DEFAULT) {
  const inset = lineWidth / 2;
  gfx.lineStyle(lineWidth, color, 0.9);
  for (const { v1, v2, inward } of edges) {
    gfx.moveTo(v1.x + inward.x * inset, v1.y + inward.y * inset);
    gfx.lineTo(v2.x + inward.x * inset, v2.y + inward.y * inset);
  }
}

// ── Tag overlay ───────────────────────────────────────────────────────────────
//
// Several tags can share a hex, so tags are not drawn wholesale: only the tag
// currently selected in the Map Manager is highlighted (GM painting aid). With
// no tag selected the layer is empty. cellsOverride → pending snapshot or null.

export function renderTagOverlay(cellsOverride = null) {
  if (!canvas.scene) return;
  const cells = cellsOverride ?? getTagCells();
  // Effect symbols + route lines track the same painted-tag data.
  _renderTagSymbols(cells);
  _renderTagRoutes(cells, cellsOverride ? (MM._pendingPaths ?? MM._sentPaths) : null);

  if (!MM.tagGfx || MM.tagGfx.destroyed) return;
  MM.tagGfx.clear();
  const tag = MM.activeTagId ? getTagTypes()[MM.activeTagId] : null;
  if (!tag) return;
  const color     = parseInt((tag.color ?? "#cc88ff").replace("#", ""), 16);
  const gridShape = canvas.grid.getShape();
  for (const [key, ids] of Object.entries(cells)) {
    if (!Array.isArray(ids) || !ids.includes(MM.activeTagId)) continue;
    const [i, j] = key.split(",").map(Number);
    _drawFilledCell(MM.tagGfx, i, j, color, gridShape, 0.3);
  }
}

// ── Tag effect symbols ────────────────────────────────────────────────────────
//
// One small icon per (painted tag, effect type) on each hex, in the tag's
// colour, around the inside edge of the hex starting at 1 o'clock and going
// clockwise. Only hex-level (painted) tags draw — tags inherited from Map /
// Terrain / Region configs would cover huge areas. Visibility: Layers → Tags.

const TAG_ICON_ORDER = ["source", "movement", "encounter"];
const TAG_ICON_CLASS = {               // same icons as the tag effect editor
  source:    "fa-book-open",
  movement:  "fa-shoe-prints",
  encounter: "fa-dice-d20",
};
const TAG_ICON_MAX_SLOTS = 11;         // 1 o'clock … 11 o'clock

const _tagIconTextures = new Map();    // "type|color|px" → PIXI.Texture
let   _faGlyphs  = null;               // { family, weight, glyph: { type: char } } once resolved
let   _faLoading = false;

function _clearTagIconTextures() {
  for (const tex of _tagIconTextures.values()) { try { tex.destroy(true); } catch (e) {} }
  _tagIconTextures.clear();
}

/**
 * Canvas text can only draw Font Awesome glyphs with the exact font face the
 * page's CSS uses, loaded. Rather than guessing the family name / codepoints
 * (they differ between Foundry versions and Free/Pro), ask the browser: render
 * a hidden <i class="fa-solid …"> per icon and read its computed font family,
 * weight and ::before glyph, then load that face and redraw.
 * Returns true once ready; until then symbols are skipped (never drawn as boxes).
 */
function _faGlyphsReady() {
  if (_faGlyphs) return true;
  if (_faLoading) return false;
  _faLoading = true;

  const probe = document.createElement("i");
  probe.style.cssText = "position:absolute;left:-9999px;top:-9999px;visibility:hidden;";
  document.body.appendChild(probe);
  let family = null, weight = "900";
  const glyph = {};
  try {
    for (const [type, cls] of Object.entries(TAG_ICON_CLASS)) {
      probe.className = `fa-solid ${cls}`;
      const cs     = getComputedStyle(probe);
      const before = getComputedStyle(probe, "::before").content ?? "";
      family ??= cs.fontFamily;
      weight   = cs.fontWeight || weight;
      // content is a quoted string \u2014 and newer Font Awesome adds CSS alt text,
      // e.g. `"<glyph>" / ""` \u2014 so keep only the first quoted string's contents.
      const m = /^\s*(["'])((?:\\.|(?!\1).)*)\1/.exec(before);
      glyph[type] = m ? m[2] : "";
    }
  } finally {
    probe.remove();
  }

  if (!family || Object.values(glyph).some(g => !g || g === "none")) {
    console.warn("SCM | Tag symbols: could not resolve Font Awesome glyphs; symbols disabled.");
    return false;   // _faLoading stays true — don't retry every render
  }

  const sample = Object.values(glyph).join("");
  Promise.resolve(document.fonts?.load?.(`${weight} 16px ${family}`, sample))
    .catch(() => {})
    .then(() => {
      _faGlyphs = { family, weight, glyph };
      _clearTagIconTextures();
      renderTagOverlay();
    });
  return false;
}

function _tagIconTexture(type, color, px) {
  const key = `${type}|${color}|${px}`;
  let tex = _tagIconTextures.get(key);
  if (tex && !tex.destroyed) return tex;
  const text = new PIXI.Text(_faGlyphs.glyph[type], {
    // Computed CSS family is already a comma-separated, quoted font list.
    fontFamily:      _faGlyphs.family,
    fontWeight:      String(_faGlyphs.weight),
    fontSize:        px,
    fill:            color,
    stroke:          "#111111",
    strokeThickness: Math.max(2, Math.round(px / 6)),
  });
  tex = canvas.app.renderer.generateTexture(text);
  text.destroy();
  _tagIconTextures.set(key, tex);
  return tex;
}

function _renderTagSymbols(cells) {
  const gfx = MM.tagSymbolGfx;
  if (!gfx || gfx.destroyed) return;
  for (const child of gfx.removeChildren()) child.destroy();
  if (!_faGlyphsReady()) return;   // re-renders itself once the icon font is loaded

  const types     = getTagTypes();
  const fogFilter = _buildFogFilter();
  const size      = Math.min(canvas.grid.sizeX ?? canvas.grid.size, canvas.grid.sizeY ?? canvas.grid.size);
  const iconPx    = Math.max(7, Math.round(canvas.grid.size * 0.12));
  // Hug the edge: the icon's outer edge (half its size, plus stroke) sits just
  // inside the hex's inner radius, whatever the icon size.
  const ringR     = Math.max(iconPx, size / 2 - iconPx * 0.7);

  for (const [key, ids] of Object.entries(cells)) {
    if (!Array.isArray(ids) || !ids.length) continue;
    if (fogFilter && !fogFilter(key)) continue;
    const icons = [];
    for (const id of ids) {
      const tag = types[id];
      if (!tag) continue;
      const effectTypes = new Set((tag.data?.effects ?? []).map(e => e.type));
      for (const t of TAG_ICON_ORDER) if (effectTypes.has(t)) icons.push({ type: t, color: tag.color ?? "#cc88ff" });
    }
    if (!icons.length) continue;
    const [i, j]  = key.split(",").map(Number);
    const center  = canvas.grid.getCenterPoint({ i, j });
    icons.slice(0, TAG_ICON_MAX_SLOTS).forEach((ic, slot) => {
      const angle  = (-60 + slot * 30) * Math.PI / 180;   // 1 o'clock, clockwise
      const sprite = new PIXI.Sprite(_tagIconTexture(ic.type, ic.color, iconPx));
      sprite.anchor.set(0.5);
      sprite.position.set(center.x + Math.cos(angle) * ringR, center.y + Math.sin(angle) * ringR);
      gfx.addChild(sprite);
    });
  }
}

// ── Tag route lines ───────────────────────────────────────────────────────────
//
// Tags with a Movement Override "Create Path" (roads, rivers) draw tag-coloured
// lines along the links recorded while painting (a → b → c), so separate roads
// that merely share a border stay unconnected. Routes sharing a link are offset
// side by side; a path hex with no links gets a dot. Visibility: Layers → Routes.

function _renderTagRoutes(cells, pathsOverride = null) {
  const gfx = MM.tagRouteGfx;
  if (!gfx || gfx.destroyed) return;
  gfx.clear();

  const types    = getTagTypes();
  const routeIds = Object.values(types).filter(isPathTag).map(t => t.id);
  if (!routeIds.length) return;

  const paths     = pathsOverride ?? getTagPaths();
  const fogFilter = _buildFogFilter();
  const width     = Math.max(2, canvas.grid.size * 0.06);
  const visible   = (k) => !fogFilter || fogFilter(k);

  const edges    = new Map();   // link key → { a, b, tags: [] }
  const isolated = [];          // [{ key, tagId }]
  for (const tagId of routeIds) {
    const linked = new Set();
    for (const e of pathTagEdges(tagId, cells, paths)) {
      const [a, b] = e.split("|");
      linked.add(a); linked.add(b);
      if (!visible(a) || !visible(b)) continue;
      if (!edges.has(e)) edges.set(e, { a, b, tags: [] });
      edges.get(e).tags.push(tagId);
    }
    for (const [key, ids] of Object.entries(cells)) {
      if (Array.isArray(ids) && ids.includes(tagId) && !linked.has(key) && visible(key)) isolated.push({ key, tagId });
    }
  }

  const _color  = (id) => parseInt((types[id]?.color ?? "#cc88ff").replace("#", ""), 16);
  const _center = (key) => { const [i, j] = key.split(",").map(Number); return canvas.grid.getCenterPoint({ i, j }); };

  for (const { a, b, tags } of edges.values()) {
    const p1 = _center(a), p2 = _center(b);
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;   // unit perpendicular
    tags.forEach((tagId, idx) => {
      const off = (idx - (tags.length - 1) / 2) * width * 1.3;
      gfx.lineStyle({ width, color: _color(tagId), alpha: 0.85, cap: PIXI.LINE_CAP?.ROUND ?? "round" });
      gfx.moveTo(p1.x + nx * off, p1.y + ny * off);
      gfx.lineTo(p2.x + nx * off, p2.y + ny * off);
    });
  }
  gfx.lineStyle(0);
  for (const { key, tagId } of isolated) {
    const c = _center(key);
    gfx.beginFill(_color(tagId), 0.85);
    gfx.drawCircle(c.x, c.y, width * 1.2);
    gfx.endFill();
  }
}

/**
 * Encounter entries contributed by the "encounter" effects of `tagIds` —
 * always secondary (or sub-table), labelled "Tag: <name>". Reads tag
 * definitions directly (no import of tag-effects.js, which imports this file).
 */
export function getTagEncounters(tagIds, types = getTagTypes()) {
  const out  = [];
  const seen = new Set();
  for (const id of new Set(tagIds ?? [])) {
    const tag = types[id];
    for (const effect of (Array.isArray(tag?.data?.effects) ? tag.data.effects : [])) {
      if (effect.type !== "encounter" || !effect.encounter || seen.has(effect.id)) continue;
      seen.add(effect.id);
      const { override, ...enc } = effect.encounter;
      out.push({ ...enc, primary: false, inheritedFrom: `Tag: ${tag.name}` });
    }
  }
  return out;
}

/** Tag definitions for the given ids, in order, skipping unknown ids. */
export function resolveTags(ids) {
  const types = getTagTypes();
  return (Array.isArray(ids) ? ids : []).map(id => types[id]).filter(Boolean);
}

/** Painted (hex-level) tag ids on a hex. */
export function getHexTagIds(i, j) {
  const ids = getTagCells()[cellKey(i, j)];
  return Array.isArray(ids) ? ids : [];
}

/**
 * Replace a hex's painted tag set and persist it. Keeps the paint buffers in
 * sync so an in-progress or later stroke doesn't resurrect the old set.
 */
export async function setHexTagIds(i, j, ids) {
  const key   = cellKey(i, j);
  const clean = [...new Set((ids ?? []).filter(Boolean))];
  const cells = { ...(MM._sentTags ?? getTagCells()) };
  if (clean.length) cells[key] = clean; else delete cells[key];
  if (MM._sentTags !== null) MM._sentTags = cells;
  if (MM._pendingTags !== null) {
    if (clean.length) MM._pendingTags[key] = clean; else delete MM._pendingTags[key];
  }
  await setSceneFlag("tagCells", cells, getTagCells());
  // A tag removed from this hex drops its path links there.
  const paths  = getTagPaths();
  const pruned = _prunePaths(paths, cells);
  if (pruned !== paths) await setSceneFlag("tagPaths", pruned, paths);
  renderTagOverlay();
}

// ── Hex config cog overlay ────────────────────────────────────────────────────
// Cog markers removed — hex config data is preserved, just no longer visualised.

export function renderHexConfigOverlay(configsOverride = null) {
  if (!canvas.scene || !MM.hexConfigGfx || MM.hexConfigGfx.destroyed) return;
  MM.hexConfigGfx.removeChildren();
}

// ── Config hierarchy resolver ─────────────────────────────────────────────────

export function getResolvedConfig(i, j) {
  const key       = cellKey(i, j);
  const mapCfg    = getMapConfig() ?? {};
  const terrainId = getTerrainCells()[key];
  const terrain   = terrainId ? (getTerrainTypes()[terrainId] ?? null) : null;
  const terrainCfg = terrain?.data ?? {};
  const regionId  = getRegionCells()[key];
  const region    = regionId ? (getRegions()[regionId] ?? null) : null;
  const regionCfg = region?.data ?? {};
  const hexCfg    = getHexConfigs()[key] ?? {};

  // Tags: collect tag ids from all levels with source labels. Map/Terrain/Region
  // configs reference tag definitions by id; the hex level is the painted layer.
  const tagTypes = getTagTypes();
  const _tagsFrom = (ids, from) => (Array.isArray(ids) ? ids : [])
    .filter(id => tagTypes[id])
    .map(id => ({ tag: tagTypes[id].name, id, color: tagTypes[id].color, from }));
  const tagsWithSource = [
    ..._tagsFrom(mapCfg.tags,           "Map"),
    ..._tagsFrom(terrainCfg.tags,       "Terrain"),
    ..._tagsFrom(regionCfg.tags,        "Region"),
    ..._tagsFrom(getTagCells()[key],    "Hex"),
  ];

  // Migration helper: old type/frequency fields → new primary/eventType/tableType shape
  const _migrateEncEntry = (enc) => {
    if ("primary" in enc && "eventType" in enc) return enc;
    const isPrimary  = enc.type === "primary";
    const isSubtable = enc.type === "subtable" || enc.type === "subTable";
    return {
      primary:   isPrimary,
      tableType: "single",
      eventType: isSubtable ? "subtable" : (enc.frequency ?? "daily"),
      uuid:      enc.uuid      ?? "",
      die:       enc.die       ?? "",
      threshold: enc.threshold ?? "",
      checkHour: enc.checkHour ?? 6,
      keyword:   enc.keyword   ?? "",
      ...(enc.override !== undefined ? { override: enc.override } : {}),
    };
  };

  // Migration helper: old encounter:{} → encounters:[{...}], then migrate each entry
  const _getEncs = (cfg) => {
    if (Array.isArray(cfg.encounters)) return cfg.encounters.map(_migrateEncEntry);
    const e = cfg.encounter;
    if (e && (e.uuid || e.die || e.threshold)) return [_migrateEncEntry({ type: "primary", ...e })];
    return [];
  };

  const levels = [
    { cfg: mapCfg,     from: "Map",     isMap: true  },
    { cfg: terrainCfg, from: "Terrain", isMap: false },
    { cfg: regionCfg,  from: "Region",  isMap: false },
    { cfg: hexCfg,     from: "Hex",     isMap: false },
  ];

  let primary = null;
  const subtables   = [];
  const secondaries = [];

  for (const { cfg, from, isMap } of levels) {
    for (const enc of _getEncs(cfg)) {
      const isSubtable = enc.eventType === "subtable";
      const isPrimary  = enc.primary === true;

      if (isPrimary && !isSubtable) {
        const active = isMap
          ? !!(enc.uuid || enc.die)
          : enc.override === true && !!(enc.uuid || enc.die);
        if (active) primary = { ...enc, inheritedFrom: from };
      } else if (isSubtable) {
        if (enc.uuid && enc.keyword) subtables.push({ ...enc, inheritedFrom: from });
      } else {
        // secondary (non-primary, non-subtable)
        if (enc.uuid || enc.die) secondaries.push({ ...enc, inheritedFrom: from });
      }
    }
  }

  // Tag Encounter Table effects — secondary / sub-table only, from every tag
  // reaching this hex (Map / Terrain / Region / painted).
  for (const enc of getTagEncounters(tagsWithSource.map(t => t.id), tagTypes)) {
    if (enc.eventType === "subtable") { if (enc.uuid && enc.keyword) subtables.push(enc); }
    else if (enc.uuid || enc.uuids?.length || enc.die || enc.name) secondaries.push(enc);
  }

  return {
    hexName:       hexCfg.name || null,
    // tags: unique names (kept as strings for existing consumers / the API);
    // tagIds: unique definition ids, for mechanics keyed off tag definitions.
    tags:          [...new Set(tagsWithSource.map(t => t.tag))],
    tagIds:        [...new Set(tagsWithSource.map(t => t.id))],
    tagsWithSource,
    primary,
    subtables,
    secondaries,
  };
}

// ── Cursor preview ────────────────────────────────────────────────────────────

export function renderCursorPreview(worldX, worldY) {
  if (!MM.cursorGfx) return;
  MM.cursorGfx.clear();

  const offset  = canvas.grid.getOffset({ x: worldX, y: worldY });
  const offsets = getBrushOffsets(offset.i, offset.j);
  const shape   = canvas.grid.getShape();

  const terrainType = !MM.erasing && MM.activeTerrainId
    ? getTerrainTypes()[MM.activeTerrainId] : null;
  const region = !MM.erasing && MM.activeRegionId
    ? getRegions()[MM.activeRegionId] : null;
  const fogStatusActive = !MM.erasing && !!MM.activeFogStatusId;
  const tag = !MM.erasing && MM.activeTagId
    ? getTagTypes()[MM.activeTagId] : null;

  // Pre-fetch cell data once for erase-hit detection
  const terrainCells = MM.erasing ? (MM._pendingTerrain ?? getTerrainCells()) : null;
  const regionCells  = MM.erasing ? (MM._pendingRegion  ?? getRegionCells())  : null;
  const tagCells     = MM.erasing ? (MM._pendingTags    ?? getTagCells())     : null;

  for (const { i, j } of offsets) {
    const center = canvas.grid.getCenterPoint({ i, j });
    const key    = `${i},${j}`;

    if (MM.erasing && MM.eraseTerrain) {
      _drawCursorCell(MM.cursorGfx, center, shape, 0xe07070, 0xff4444, 0.2, 1);
    } else if (terrainType) {
      const c = parseInt(terrainType.color.replace("#", ""), 16);
      _drawCursorCell(MM.cursorGfx, center, shape, c, c, 0.35, 1);
    }

    if (MM.erasing && MM.eraseRegion) {
      _drawCursorCell(MM.cursorGfx, center, shape, 0x000000, 0xff4444, 0, 2);
    } else if (region) {
      const c = parseInt(region.color.replace("#", ""), 16);
      _drawCursorCell(MM.cursorGfx, center, shape, c, c, 0.1, 2);
    }

    if (fogStatusActive) {
      _drawCursorCell(MM.cursorGfx, center, shape, 0x88aaff, 0x88aaff, 0.3, 1);
    }

    if (tag) {
      const c = parseInt((tag.color ?? "#cc88ff").replace("#", ""), 16);
      _drawCursorCell(MM.cursorGfx, center, shape, c, c, 0.25, 2);
    }

    // White overlay on cells that will actually be erased (have data to remove)
    if (MM.erasing) {
      const hasTerrain = MM.eraseTerrain && terrainCells && key in terrainCells;
      const hasRegion  = MM.eraseRegion  && regionCells  && key in regionCells;
      const cellTags   = tagCells?.[key];
      const hasTags    = MM.eraseTags && Array.isArray(cellTags)
        && (MM.activeTagId ? cellTags.includes(MM.activeTagId) : cellTags.length > 0);
      if (hasTerrain || hasRegion || hasTags) {
        _drawCursorCell(MM.cursorGfx, center, shape, 0xffffff, 0x000000, 0.3, 0);
      }
    }
  }
}

function _drawCursorCell(gfx, center, shape, fillColor, lineColor, fillAlpha, lineWidth) {
  gfx.beginFill(fillColor, fillAlpha);
  gfx.lineStyle(lineWidth, lineColor, 0.9);
  if (shape?.length > 0) {
    gfx.moveTo(center.x + shape[0].x, center.y + shape[0].y);
    for (let k = 1; k < shape.length; k++) gfx.lineTo(center.x + shape[k].x, center.y + shape[k].y);
    gfx.closePath();
  } else {
    gfx.drawCircle(center.x, center.y, canvas.grid.size / 2);
  }
  gfx.endFill();
}

export function clearCursorPreview() {
  MM.cursorGfx?.clear();
}

// ── Cell hover tooltip (inspect mode) ────────────────────────────────────────

let _tooltipEl = null;

function _ensureTooltip() {
  if (!_tooltipEl || !document.body.contains(_tooltipEl)) {
    _tooltipEl = document.createElement("div");
    _tooltipEl.id = "cm-cell-tooltip";
    document.body.appendChild(_tooltipEl);
  }
  return _tooltipEl;
}

function _hideHoverTooltip() {
  if (_tooltipEl) _tooltipEl.style.display = "none";
}

function _updateHoverTooltip(worldX, worldY, screenX, screenY) {
  const offset  = canvas.grid.getOffset({ x: worldX, y: worldY });
  const terrain = getTerrainAtOffset(offset.i, offset.j);
  const region  = getRegionAtOffset(offset.i, offset.j);
  const tags    = resolveTags(getHexTagIds(offset.i, offset.j));
  if (!terrain && !region && !tags.length) { _hideHoverTooltip(); return; }

  const tip = _ensureTooltip();
  let html = "";
  if (terrain) html += `<div class="cm-tip-row"><span class="cm-tip-swatch" style="background:${escAttr(terrain.color)}"></span>${escHtml(terrain.name)}</div>`;
  if (region)  html += `<div class="cm-tip-row"><span class="cm-tip-swatch" style="background:${escAttr(region.color)}"></span>${escHtml(region.name)}</div>`;
  if (tags.length) {
    html += `<div class="cm-tip-row cm-tip-tags"><i class="fa-solid fa-tag"></i>${tags.map(t =>
      `<span class="cm-tip-tag"><span class="cm-tip-swatch" style="background:${escAttr(t.color)}"></span>${escHtml(t.name)}</span>`
    ).join("")}</div>`;
  }
  tip.innerHTML      = html;
  // screenX/Y are viewport pixels; the tooltip carries `zoom`, so convert
  // into its own space (see tools/ui-scale.js).
  tip.style.left     = `${toPanelSpace(screenX + 14)}px`;
  tip.style.top      = `${toPanelSpace(screenY + 14)}px`;
  tip.style.display  = "block";
}

export function destroyHoverTooltip() {
  if (_tooltipEl) { _tooltipEl.remove(); _tooltipEl = null; }
}

function _renderInspectCursor(worldX, worldY) {
  if (!MM.cursorGfx) return;
  MM.cursorGfx.clear();
  const offset = canvas.grid.getOffset({ x: worldX, y: worldY });
  const center = canvas.grid.getCenterPoint({ i: offset.i, j: offset.j });
  const shape  = canvas.grid.getShape();
  MM.cursorGfx.lineStyle(1, 0xffffff, 0.3);
  MM.cursorGfx.beginFill(0xffffff, 0.04);
  if (shape?.length > 0) {
    MM.cursorGfx.moveTo(center.x + shape[0].x, center.y + shape[0].y);
    for (let k = 1; k < shape.length; k++) MM.cursorGfx.lineTo(center.x + shape[k].x, center.y + shape[k].y);
    MM.cursorGfx.closePath();
  } else {
    MM.cursorGfx.drawCircle(center.x, center.y, canvas.grid.size / 2);
  }
  MM.cursorGfx.endFill();
}

function _hasActiveBrush() {
  return MM.erasing || !!MM.activeTerrainId || !!MM.activeRegionId || !!MM.activeTagId || !!MM.activeFogStatusId;
}

// ── Paint engine ──────────────────────────────────────────────────────────────

let _paintDebounce = null;

// Converts a DOM clientX/clientY into Foundry world-space coordinates.
function _clientToWorld(clientX, clientY) {
  const view = canvas.app.view;
  const rect  = view.getBoundingClientRect();
  // Map from CSS pixels → canvas buffer pixels → world coords via stage inverse-transform
  const cx = (clientX - rect.left) / rect.width  * view.width;
  const cy = (clientY - rect.top)  / rect.height * view.height;
  return canvas.stage.toLocal({ x: cx, y: cy });
}

export function startPainting() {
  if (MM.painting) return;
  MM.painting = true;

  // Foundry's rubber-band drag-select is initiated by a DOM-level pointerdown listener
  // on canvas.app.view.  A capture-phase listener on the same element that calls
  // stopPropagation() fires BEFORE Foundry's handler, preventing the drag from starting.
  const onDown = (e) => {
    if (e.button !== 0) return;
    // Only intercept clicks directly on the canvas, not on MM panel UI elements
    if (e.target !== canvas.app.view) return;

    const pos = _clientToWorld(e.clientX, e.clientY);

    // If the click lands on a token, let Foundry handle it so tokens can still be dragged.
    const hitToken = canvas.tokens?.placeables?.find(t => t.bounds?.contains(pos.x, pos.y));
    if (hitToken) return;

    // stopImmediatePropagation prevents other listeners on document (including Foundry's
    // rubber-band drag-select) from firing. Must be at document level to fire first.
    e.stopImmediatePropagation();
    if (MM.configureMode) {
      const off = canvas.grid.getOffset({ x: pos.x, y: pos.y });
      Hooks.call("cm:openHexConfig", off.i, off.j);
      return;
    }
    if (!_hasActiveBrush()) return;
    MM.isDragging = true;
    _initPendingCells();
    // Path tracking for "Create Path" tags: the brush centre's hex sequence.
    const startOff = canvas.grid.getOffset({ x: pos.x, y: pos.y });
    MM._stroke = {
      lastKey:      cellKey(startOff.i, startOff.j),
      moved:        false,
      startOffsets: getBrushOffsets(startOff.i, startOff.j),
    };
    _applyBrush(pos);
  };

  const onMove = (e) => {
    const pos = _clientToWorld(e.clientX, e.clientY);
    if (MM.configureMode) {
      _hideHoverTooltip();
      _renderInspectCursor(pos.x, pos.y);
      return;
    }
    if (_hasActiveBrush()) {
      _hideHoverTooltip();
      renderCursorPreview(pos.x, pos.y);
      if (MM.isDragging) _applyBrush(pos);
    } else {
      clearCursorPreview();
      _renderInspectCursor(pos.x, pos.y);
      _updateHoverTooltip(pos.x, pos.y, e.clientX, e.clientY);
    }
  };

  const onUp = async () => {
    if (!MM.isDragging) return;
    MM.isDragging = false;
    _finishPathStroke();
    MM._stroke = null;
    await flushPaint();
    clearCursorPreview();
  };

  const view = canvas.app.view;
  const onLeave = () => { _hideHoverTooltip(); clearCursorPreview(); };
  // Register pointerdown at document level (capture phase) so it fires BEFORE Foundry's
  // canvas-level listeners. stopImmediatePropagation() in the handler then prevents
  // Foundry's rubber-band drag-select from ever starting.
  document.addEventListener("pointerdown", onDown, { capture: true });
  view.addEventListener("pointermove", onMove);
  view.addEventListener("pointerleave", onLeave);
  // Listen on window so pointerup outside the canvas still ends the stroke
  window.addEventListener("pointerup", onUp);
  MM._paintHandlers = { onDown, onMove, onUp, onLeave };
}

export function stopPainting() {
  if (!MM.painting) return;
  MM.painting   = false;
  MM.isDragging = false;
  clearCursorPreview();
  _hideHoverTooltip();

  const h = MM._paintHandlers;
  if (h) {
    const view = canvas.app?.view;
    document.removeEventListener("pointerdown", h.onDown, { capture: true });
    view?.removeEventListener("pointermove", h.onMove);
    view?.removeEventListener("pointerleave", h.onLeave);
    window.removeEventListener("pointerup",  h.onUp);
    MM._paintHandlers = null;
  }

  MM._stroke = null;
  if (MM._pendingTerrain !== null || MM._pendingRegion !== null || MM._pendingTags !== null || MM._pendingHexConfig !== null) {
    clearTimeout(_paintDebounce);
    const terrain   = MM._pendingTerrain;
    const region    = MM._pendingRegion;
    const tags      = MM._pendingTags;
    const hexConfig = MM._pendingHexConfig;
    const paths     = MM._pendingPaths !== null ? _prunePaths(MM._pendingPaths, tags ?? MM._sentTags ?? getTagCells()) : null;
    MM._pendingTerrain   = null;
    MM._pendingRegion    = null;
    MM._pendingTags      = null;
    MM._pendingPaths     = null;
    MM._pendingHexConfig = null;
    const prevTerrain   = MM._sentTerrain;
    const prevRegion    = MM._sentRegion;
    const prevTags      = MM._sentTags;
    const prevPaths     = MM._sentPaths;
    const prevHexConfig = MM._sentHexConfig;
    const saves = [];
    if (terrain   !== null) saves.push(setSceneFlag("terrainCells", terrain,   prevTerrain   ?? getTerrainCells()));
    if (region    !== null) saves.push(setSceneFlag("regionCells",  region,    prevRegion    ?? getRegionCells()));
    if (tags      !== null) saves.push(setSceneFlag("tagCells",     tags,      prevTags      ?? getTagCells()));
    if (paths     !== null) saves.push(setSceneFlag("tagPaths",     paths,     prevPaths     ?? getTagPaths()));
    if (hexConfig !== null) saves.push(setSceneFlag("hexConfigs",   hexConfig, prevHexConfig ?? getHexConfigs()));
    Promise.all(saves).finally(() => { MM._isPainting = false; });
  } else {
    MM._isPainting = false;
  }
  MM._sentTerrain   = null;
  MM._sentRegion    = null;
  MM._sentTags      = null;
  MM._sentPaths     = null;
  MM._sentHexConfig = null;
}

function _initPendingCells() {
  // Shallow copies: _applyBrush only ever replaces/deletes top-level keys
  // (hexConfig values and tag arrays are replaced immutably), so untouched
  // entries keep their references — setSceneFlag's reference diff then emits
  // only the painted cells instead of the whole map on every 200ms flush.
  if (MM._pendingTerrain   === null) MM._pendingTerrain   = { ...(MM._sentTerrain   ?? getTerrainCells()) };
  if (MM._pendingRegion    === null) MM._pendingRegion    = { ...(MM._sentRegion    ?? getRegionCells()) };
  if (MM._pendingTags      === null) MM._pendingTags      = { ...(MM._sentTags      ?? getTagCells()) };
  if (MM._pendingPaths     === null) MM._pendingPaths     = { ...(MM._sentPaths     ?? getTagPaths()) };
  if (MM._pendingHexConfig === null) MM._pendingHexConfig = { ...(MM._sentHexConfig ?? getHexConfigs()) };
}

/** The selected tag, if it's a "Create Path" tag. */
function _activePathTagId() {
  return MM.activeTagId && isPathTag(getTagTypes()[MM.activeTagId]) ? MM.activeTagId : null;
}

/** Hex keys from `fromKey` to `toKey` along the straight line between their centres. */
function _hexChain(fromKey, toKey) {
  const [ai, aj] = fromKey.split(",").map(Number);
  const [bi, bj] = toKey.split(",").map(Number);
  const a = canvas.grid.getCenterPoint({ i: ai, j: aj });
  const b = canvas.grid.getCenterPoint({ i: bi, j: bj });
  return hexPathBetween(a.x, a.y, b.x, b.y).map(o => cellKey(o.i, o.j));
}

function _areAdjacent(aKey, bKey) {
  const [i, j] = aKey.split(",").map(Number);
  return canvas.grid.getAdjacentOffsets({ i, j }).some(n => cellKey(n.i, n.j) === bKey);
}

/** Add / remove a path link in the pending buffer (arrays replaced immutably). */
function _setPathLink(tagId, aKey, bKey, on) {
  const ek   = pathEdgeKey(aKey, bKey);
  const list = MM._pendingPaths[tagId] ?? [];
  const has  = list.includes(ek);
  if (on === has) return false;
  const next = on ? [...list, ek] : list.filter(e => e !== ek);
  if (next.length) MM._pendingPaths[tagId] = next; else delete MM._pendingPaths[tagId];
  return true;
}

function _addTagToCell(key, tagId) {
  const existing = MM._pendingTags[key];
  if (Array.isArray(existing) && existing.includes(tagId)) return false;
  MM._pendingTags[key] = [...(Array.isArray(existing) ? existing : []), tagId];
  return true;
}

/**
 * Follow the brush centre for a "Create Path" tag: each step a → b links the
 * two hexes (painting) or cuts that link (erasing). Skipped hexes in a fast
 * drag are filled in along the straight line between centres.
 */
function _trackPath(centerKey) {
  const tagId = _activePathTagId();
  const st    = MM._stroke;
  if (!tagId || !st) return false;
  if (st.lastKey === centerKey) return false;
  let changed = false;
  const chain = _hexChain(st.lastKey, centerKey);
  for (let n = 1; n < chain.length; n++) {
    const a = chain[n - 1], b = chain[n];
    if (!_areAdjacent(a, b)) continue;
    if (MM.erasing) {
      if (MM.eraseTags && _setPathLink(tagId, a, b, false)) changed = true;
    } else {
      if (_addTagToCell(a, tagId)) changed = true;
      if (_addTagToCell(b, tagId)) changed = true;
      if (_setPathLink(tagId, a, b, true)) changed = true;
    }
  }
  st.lastKey = centerKey;
  st.moved   = true;
  return changed;
}

/**
 * End of a stroke. Erasing a "Create Path" tag with a click (no drag) removes
 * the tag from the clicked hexes — a drag only cuts links (see _trackPath).
 */
function _finishPathStroke() {
  const tagId = _activePathTagId();
  const st    = MM._stroke;
  if (!tagId || !st || !MM.erasing || !MM.eraseTags || st.moved || MM._pendingTags === null) return;
  let changed = false;
  for (const { i, j } of st.startOffsets) {
    const key  = cellKey(i, j);
    const ids  = MM._pendingTags[key];
    if (!Array.isArray(ids) || !ids.includes(tagId)) continue;
    const kept = ids.filter(id => id !== tagId);
    if (kept.length) MM._pendingTags[key] = kept; else delete MM._pendingTags[key];
    changed = true;
  }
  if (changed) {
    MM._isPainting = true;
    renderTagOverlay(MM._pendingTags);
  }
}

function _applyBrush(pos) {
  const center  = canvas.grid.getOffset({ x: pos.x, y: pos.y });
  const offsets = getBrushOffsets(center.i, center.j);
  _initPendingCells();

  // A "Create Path" tag being erased is cut by dragging, removed by clicking
  // (_finishPathStroke) — so the per-cell tag erase below skips it.
  const pathEraseTag = MM.erasing && MM.eraseTags ? _activePathTagId() : null;
  let changed = _trackPath(cellKey(center.i, center.j));

  for (const { i, j } of offsets) {
    const key = cellKey(i, j);

    if (MM.erasing) {
      if (MM.eraseTerrain   && key in MM._pendingTerrain)   { delete MM._pendingTerrain[key];   changed = true; }
      if (MM.eraseRegion    && key in MM._pendingRegion)    { delete MM._pendingRegion[key];    changed = true; }
      if (MM.eraseHexConfig && key in MM._pendingHexConfig) { delete MM._pendingHexConfig[key]; changed = true; }
      if (MM.eraseTags && !pathEraseTag && Array.isArray(MM._pendingTags[key])) {
        // With a tag selected only that tag is erased; otherwise every tag goes.
        const kept = MM.activeTagId ? MM._pendingTags[key].filter(id => id !== MM.activeTagId) : [];
        if (kept.length !== MM._pendingTags[key].length) {
          if (kept.length) MM._pendingTags[key] = kept; else delete MM._pendingTags[key];
          changed = true;
        }
      }
    } else {
      if (MM.activeTerrainId) {
        const blocked = MM.hardTerrainBorders
          && MM._pendingTerrain[key] !== undefined
          && MM._pendingTerrain[key] !== MM.activeTerrainId;
        if (!blocked && MM._pendingTerrain[key] !== MM.activeTerrainId) {
          MM._pendingTerrain[key] = MM.activeTerrainId;
          changed = true;
        }
      }
      if (MM.activeRegionId) {
        const blocked = MM.hardBorders
          && MM._pendingRegion[key] !== undefined
          && MM._pendingRegion[key] !== MM.activeRegionId;
        if (!blocked && MM._pendingRegion[key] !== MM.activeRegionId) {
          MM._pendingRegion[key] = MM.activeRegionId;
          changed = true;
        }
      }
      if (MM.activeTagId) {
        // Tags stack — painting adds the tag alongside any already on the hex.
        const existing = MM._pendingTags[key];
        if (!Array.isArray(existing) || !existing.includes(MM.activeTagId)) {
          MM._pendingTags[key] = [...(Array.isArray(existing) ? existing : []), MM.activeTagId];
          changed = true;
        }
      }
      if (MM.activeFogStatusId) {
        const partyId = _activePartyId();
        const existing = MM._pendingHexConfig[key];
        const currentStatus = existing?.partyStatus?.[partyId] ?? null;
        if (currentStatus !== MM.activeFogStatusId) {
          const partyStatus = { ...(existing?.partyStatus ?? {}), [partyId]: MM.activeFogStatusId };
          MM._pendingHexConfig[key] = { ...(existing ?? {}), partyStatus };
          changed = true;
        }
      }
    }
  }

  if (!changed) return;

  MM._isPainting = true;
  renderTerrainOverlay(MM._pendingTerrain);
  renderRegionOverlay(MM._pendingRegion);
  renderTagOverlay(MM._pendingTags);
  if (MM.activeFogStatusId) renderFogOverlay(MM._pendingHexConfig);

  clearTimeout(_paintDebounce);
  _paintDebounce = setTimeout(flushPaint, 200);
}

export async function flushPaint() {
  clearTimeout(_paintDebounce);
  if (MM._pendingTerrain === null && MM._pendingRegion === null && MM._pendingTags === null && MM._pendingHexConfig === null) {
    MM._isPainting = false;
    return;
  }

  const terrain   = MM._pendingTerrain;
  const region    = MM._pendingRegion;
  const tags      = MM._pendingTags;
  const hexConfig = MM._pendingHexConfig;
  // Links whose hexes lost the tag (any erase) are dropped before saving.
  const paths     = MM._pendingPaths !== null ? _prunePaths(MM._pendingPaths, tags ?? MM._sentTags ?? getTagCells()) : null;
  MM._pendingTerrain   = null;
  MM._pendingRegion    = null;
  MM._pendingTags      = null;
  MM._pendingPaths     = null;
  MM._pendingHexConfig = null;

  const prevTerrain   = MM._sentTerrain;
  const prevRegion    = MM._sentRegion;
  const prevTags      = MM._sentTags;
  const prevPaths     = MM._sentPaths;
  const prevHexConfig = MM._sentHexConfig;
  if (terrain   !== null) MM._sentTerrain   = terrain;
  if (region    !== null) MM._sentRegion    = region;
  if (tags      !== null) MM._sentTags      = tags;
  if (paths     !== null) MM._sentPaths     = paths;
  if (hexConfig !== null) MM._sentHexConfig = hexConfig;

  if (terrain   !== null) renderTerrainOverlay(terrain);
  if (region    !== null) renderRegionOverlay(region);
  if (tags      !== null) renderTagOverlay(tags);
  if (hexConfig !== null) renderHexConfigOverlay(hexConfig);

  await Promise.all([
    terrain   !== null ? setSceneFlag("terrainCells", terrain,   prevTerrain   ?? getTerrainCells()) : Promise.resolve(),
    region    !== null ? setSceneFlag("regionCells",  region,    prevRegion    ?? getRegionCells())  : Promise.resolve(),
    tags      !== null ? setSceneFlag("tagCells",     tags,      prevTags      ?? getTagCells())     : Promise.resolve(),
    paths     !== null ? setSceneFlag("tagPaths",     paths,     prevPaths     ?? getTagPaths())     : Promise.resolve(),
    hexConfig !== null ? setSceneFlag("hexConfigs",   hexConfig, prevHexConfig ?? getHexConfigs())   : Promise.resolve(),
  ]);
  MM._isPainting = false;
}

// ── Fog of War overlay ────────────────────────────────────────────────────────

/** Returns the GM fog opacity as a 0–1 value (reads from mapConfig). */
export function getFogGmOpacity() {
  const cfg = getMapConfig();
  return Math.max(0, Math.min(100, cfg.fogGmOpacity ?? 50)) / 100;
}

/** Small, cached diagonal-stripe texture used by Fog States with
 *  `striped: true`. Generated once and reused/tinted per group — never
 *  rebuilt per render. Degrades to null (caller skips striping) if texture
 *  generation ever throws, so a PIXI-version mismatch can't take down the
 *  rest of the fog render. */
let _stripeTexture       = null;
let _stripeTextureFailed = false;

function _getStripeTexture() {
  if (_stripeTexture && !_stripeTexture.destroyed) return _stripeTexture;
  if (_stripeTextureFailed) return null;
  try {
    const size    = 24;
    const period  = size / 2;                  // x−y period; `size` must be a whole multiple of it
    const strokeW = period / (2 * Math.SQRT2);  // equal-width opaque/gap diagonal bands
    const g = new PIXI.Graphics();
    g.lineStyle(strokeW, 0xffffff, 1);
    // Diagonal (top-left → bottom-right) stripes along the line x−y = c. A
    // 45° line is a level set of (x−y), so this pattern is periodic in
    // (x−y) with period `period`; since `size` is a whole multiple of that
    // period, a size×size tile repeats seamlessly in both x and y with no
    // visible seam when a TilingSprite wraps it.
    for (let c = -size; c <= size; c += period) {
      g.moveTo(c - size * 2, -size * 2);
      g.lineTo(c + size * 2,  size * 2);
    }
    _stripeTexture = canvas.app.renderer.generateTexture(g, {
      region: new PIXI.Rectangle(0, 0, size, size),
    });
    g.destroy();
    return _stripeTexture;
  } catch (e) {
    console.warn("SCM | Fog striping texture generation failed; rendering solid fog instead.", e);
    _stripeTextureFailed = true;
    return null;
  }
}

export function renderFogOverlay(hexConfigsOverride = null) {
  _renderFog(hexConfigsOverride);
  // Tiles-above-fog copies depend on whether fog is showing — keep them in step.
  renderTileMirror();
}

function _renderFog(hexConfigsOverride = null) {
  if (!canvas.scene || !MM.fogGfx || MM.fogGfx.destroyed) return;
  MM.fogGfx.removeChildren();
  MM.fogGfx.alpha = 1;

  const cfg = getMapConfig();
  if (!cfg.fogEnabled) return;

  const isGM = game.user?.isGM ?? false;
  if (isGM && !MM.fogVisible) return;
  if (!isGM && !_playerFogVisible()) return;   // Layers menu → Players → Fog
  // GM Opacity only ever dims the GM's own view; each Fog State's own
  // opacity (below) still determines the relative difference between hexes
  // for both the GM and players.
  const gmMultiplier = isGM ? getFogGmOpacity() : 1;
  if (gmMultiplier <= 0) return;
  MM.fogGfx.alpha = gmMultiplier;

  const partyId       = _activePartyId();
  const statusOptions = getMapStatusOptions();
  const defaultStatus = statusOptions.find(s => s.default) ?? statusOptions[0];
  const defaultState  = resolveFogState(defaultStatus?.fogStateId);
  // If the default status's state is a total no-op (no fog, no color), only
  // painted hexes can possibly need anything — avoids full-scene enumeration
  // on large maps, same optimization the old boolean model relied on.
  const defaultIsNoop = defaultState.opacity <= 0 && !defaultState.color?.enabled;

  const stateByStatus = {};
  for (const s of statusOptions) stateByStatus[s.id] = resolveFogState(s.fogStateId);

  const hexConfigs = hexConfigsOverride ?? getHexConfigs();
  const shape      = canvas.grid.getShape();
  const { x, y, width, height } = canvas.dimensions.sceneRect;

  // ── Group every relevant hex key by its resolved Fog State ────────────────
  // (not a fogged/unfogged split — a state with opacity 0 but color.enabled
  // still needs its color layer drawn, so "relevant" means "does anything".)
  const groups = new Map(); // fogStateId -> { state, keys: [] }
  const addKey = (key, state) => {
    if (!state || (state.opacity <= 0 && !state.color?.enabled)) return;
    let g = groups.get(state.id);
    if (!g) { g = { state, keys: [] }; groups.set(state.id, g); }
    g.keys.push(key);
  };

  if (!defaultIsNoop) {
    // Avoids BLEND_MODES.ERASE which leaves partial-transparency artefacts in PIXI v8.
    const tl  = canvas.grid.getOffset({ x, y });
    const br  = canvas.grid.getOffset({ x: x + width, y: y + height });
    const pad = 2;
    for (let i = tl.i - pad; i <= br.i + pad; i++) {
      for (let j = tl.j - pad; j <= br.j + pad; j++) {
        const center = canvas.grid.getCenterPoint({ i, j });
        if (center.x < x || center.x > x + width || center.y < y || center.y > y + height) continue;
        const key      = cellKey(i, j);
        const data     = hexConfigs[key];
        const statusId = data !== undefined ? getHexStatusForParty(data, partyId) : undefined;
        addKey(key, statusId !== undefined ? (stateByStatus[statusId] ?? defaultState) : defaultState);
      }
    }
  } else {
    for (const [key, data] of Object.entries(hexConfigs)) {
      const statusId = getHexStatusForParty(data, partyId);
      addKey(key, statusId !== undefined ? (stateByStatus[statusId] ?? defaultState) : defaultState);
    }
  }

  if (groups.size === 0) return;

  const overlayType  = cfg.fogOverlayType ?? "color";
  const overlayColor = parseInt((cfg.fogOverlayColor ?? "#000000").replace("#", ""), 16);
  const overlayImage = cfg.fogOverlayImage ?? "";

  const buildMask = (keys) => {
    const maskGfx = new PIXI.Graphics();
    maskGfx.lineStyle(0);
    maskGfx.beginFill(0xffffff, 1);
    for (const key of keys) _fogHexPath(maskGfx, ...key.split(",").map(Number), shape);
    maskGfx.endFill();
    return maskGfx;
  };

  // ── Pass 1: Fog Overlay, then Striping — per group, at the group's own opacity ──
  for (const { state, keys } of groups.values()) {
    if (state.opacity > 0) {
      const alpha = state.opacity / 100;
      if (overlayType === "image" && overlayImage) {
        const maskGfx = buildMask(keys);
        const tex     = PIXI.Texture.from(overlayImage);
        const sprite  = new PIXI.Sprite(tex);
        sprite.x = x; sprite.y = y;
        sprite.width  = width;
        sprite.height = height;
        sprite.mask   = maskGfx;
        sprite.alpha  = alpha;
        MM.fogGfx.addChild(maskGfx, sprite);
      } else {
        const gfx = new PIXI.Graphics();
        gfx.lineStyle(0);
        gfx.beginFill(overlayColor, 1);
        for (const key of keys) _fogHexPath(gfx, ...key.split(",").map(Number), shape);
        gfx.endFill();
        gfx.alpha = alpha;
        MM.fogGfx.addChild(gfx);
      }

      if (state.striped) {
        try {
          const tex = _getStripeTexture();
          if (tex) {
            const maskGfx = buildMask(keys);
            const stripe  = new PIXI.TilingSprite(tex, width, height);
            stripe.x     = x; stripe.y = y;
            stripe.tint  = overlayColor;
            stripe.mask  = maskGfx;
            stripe.alpha = alpha;
            MM.fogGfx.addChild(maskGfx, stripe);
          }
        } catch (e) {
          console.warn("SCM | Fog striping render failed; showing solid fog for this state.", e);
        }
      }
    }
  }

  // ── Pass 2: Color overlay — independent of fog opacity above ──────────────
  for (const { state, keys } of groups.values()) {
    if (!state.color?.enabled) continue;
    const gfx = new PIXI.Graphics();
    gfx.lineStyle(0);
    gfx.beginFill(parseInt((state.color.hex ?? "#000000").replace("#", ""), 16), 1);
    for (const key of keys) _fogHexPath(gfx, ...key.split(",").map(Number), shape);
    gfx.endFill();
    gfx.alpha = (state.color.opacity ?? 0) / 100;
    MM.fogGfx.addChild(gfx);
  }
}

// ── Tiles above fog (Layers → Tiles) ──────────────────────────────────────────
//
// Foundry tiles render in canvas.primary, which sits below canvas.interface
// where our fog is drawn — so the fog hides every tile until its hex is
// cleared. With the current user's Tiles layer on, draw copies of the tiles
// directly above the fog. Each copy shares the tile's own texture (video tiles
// keep playing) and copies its mesh transform; canvas.primary and
// canvas.interface share the stage's coordinate space. Tiles Foundry marks as
// hidden are skipped for players and drawn at Foundry's faded alpha for the GM.

function _tilesLayerOn() {
  try {
    return !!game.settings.get(MODULE_ID, game.user?.isGM ? "tileVisible" : "tileVisiblePlayers");
  } catch (e) { return false; }
}

function _clearTileMirror() {
  const gfx = MM.tileMirrorGfx;
  if (!gfx || gfx.destroyed) return;
  // The textures belong to the tiles — never destroy them with the copies.
  for (const child of gfx.removeChildren()) {
    try { child.destroy({ children: true, texture: false, baseTexture: false }); } catch (e) {}
  }
}

export function renderTileMirror() {
  const gfx = MM.tileMirrorGfx;
  if (!gfx || gfx.destroyed) return;
  _clearTileMirror();
  if (!canvas.scene || !canvas.tiles) return;

  const ss = getSceneSettings();
  if (!(ss.enabled && ss.sceneType === "overland")) return;
  if (!getMapConfig().fogEnabled) return;      // no fog → tiles already visible
  if (!_tilesLayerOn()) return;
  const isGM = !!game.user?.isGM;
  if (isGM ? !MM.fogVisible : !_playerFogVisible()) return;

  for (const tile of canvas.tiles.placeables ?? []) {
    const mesh = tile.mesh;
    const tex  = mesh?.texture;
    if (!mesh || mesh.destroyed || !tex || tex === PIXI.Texture.EMPTY) continue;
    if (tile.document.hidden && !isGM) continue;       // respect Foundry's hidden state
    if (tile.isVisible === false || mesh.visible === false) continue;

    const sprite = new PIXI.Sprite(tex);
    sprite.anchor.copyFrom(mesh.anchor);
    sprite.position.copyFrom(mesh.position);
    sprite.scale.copyFrom(mesh.scale);
    sprite.rotation  = mesh.rotation;
    sprite.alpha     = mesh.alpha;                     // includes the GM's hidden-tile fade
    sprite.tint      = mesh.tint ?? 0xffffff;
    sprite.blendMode = mesh.blendMode ?? PIXI.BLEND_MODES.NORMAL;
    gfx.addChild(sprite);
  }
}

let _tileMirrorRaf = false;
/** Rebuild the tile copies at most once per animation frame (tile drags refresh every frame). */
export function scheduleTileMirror() {
  if (_tileMirrorRaf) return;
  _tileMirrorRaf = true;
  requestAnimationFrame(() => { _tileMirrorRaf = false; renderTileMirror(); });
}

/** Draws a hex path (no fill/line setup) into an active PIXI.Graphics context. */
function _fogHexPath(gfx, i, j, shape) {
  const center = canvas.grid.getCenterPoint({ i, j });
  if (shape?.length > 0) {
    gfx.moveTo(center.x + shape[0].x, center.y + shape[0].y);
    for (let k = 1; k < shape.length; k++) gfx.lineTo(center.x + shape[k].x, center.y + shape[k].y);
    gfx.closePath();
  } else {
    gfx.drawCircle(center.x, center.y, canvas.grid.size / 2);
  }
}

// ── Full re-render ────────────────────────────────────────────────────────────

export function renderAllOverlays() {
  renderTerrainOverlay();
  renderRegionOverlay();
  renderTagOverlay();
}

// ── Auto Vision ───────────────────────────────────────────────────────────────

/**
 * Called when the active party token moves. If the map is configured for
 * Auto: Basic vision, reveals all fogged hexes within the configured vision
 * distance around the new hex position for the given party.
 *
 * Only hexes that are currently fogged for this party are updated — already-
 * revealed hexes are never downgraded.
 */
export async function applyAutoVision(partyId, centerI, centerJ) {
  const mapCfg = getMapConfig();
  if (!mapCfg.fogEnabled) return;
  const visionMode = mapCfg.visionMode ?? "manual";
  if (visionMode !== "auto-basic" && visionMode !== "auto-terrain") return;

  const visionStatusId   = mapCfg.visionStatusId;
  const enteredEnabled   = !!mapCfg.visionEnteredEnabled;
  const enteredStatusId  = mapCfg.visionEnteredStatusId;

  // Nothing to do if neither mode has a target status configured
  if (!visionStatusId && !(enteredEnabled && enteredStatusId)) return;

  const statusOptions = getMapStatusOptions();
  // Shallow copy — _tryUpgrade creates a fresh object per changed key, so
  // untouched hexes keep live-flag references and setSceneFlag's diff only
  // emits the upgraded hexes (deepClone here made every hex look changed).
  const configs     = { ...getHexConfigs() };
  let changed       = false;
  const changedKeys = new Set();

  // Helper: try to upgrade a hex to targetStatusId; mutates configs in-place.
  const _tryUpgrade = (i, j, targetStatusId) => {
    if (!targetStatusId) return;
    const targetTier = _getStatusTier(targetStatusId, statusOptions);
    if (targetTier < 0) return; // unknown status — skip
    const key      = cellKey(i, j);
    const existing = configs[key] ?? {};
    const curTier  = _getStatusTier(getHexStatusForParty(existing, partyId), statusOptions);
    if (targetTier <= curTier) return; // already at equal or higher tier — don't downgrade
    const partyStatus = { ...(existing.partyStatus ?? {}), [partyId]: targetStatusId };
    configs[key] = { ...existing, partyStatus };
    changedKeys.add(key);
    changed = true;
  };

  // ── Vision range: apply visionStatusId to all hexes within distance ──
  if (visionStatusId) {
    if (visionMode === "auto-terrain") {
      // Vision distance and obstruction tier come from the token's current hex terrain
      const centerTerrainId = getTerrainCells()[cellKey(centerI, centerJ)];
      const centerTerrain   = centerTerrainId ? (getTerrainTypes()[centerTerrainId] ?? null) : null;
      const visionDistance  = Math.max(0, parseInt(centerTerrain?.data?.visionDistance ?? 1) || 0);
      const tokenObstruction = Math.max(0, parseInt(centerTerrain?.data?.obstructionTier ?? 0) || 0);
      for (const { i, j } of _getHexesInRangeTerrain(centerI, centerJ, visionDistance, tokenObstruction)) {
        _tryUpgrade(i, j, visionStatusId);
      }
    } else {
      const visionDistance = Math.max(0, parseInt(mapCfg.visionDistance ?? 1) || 0);
      for (const { i, j } of _getHexesInRange(centerI, centerJ, visionDistance)) {
        _tryUpgrade(i, j, visionStatusId);
      }
    }
  }

  // ── Entered cell: apply enteredStatusId to the exact hex stepped on ──
  // Runs after the range pass so a higher-tier enteredStatus can further
  // upgrade the center hex that was just written by the range pass.
  if (enteredEnabled && enteredStatusId) {
    _tryUpgrade(centerI, centerJ, enteredStatusId);
  }

  if (!changed) return;
  await setSceneFlag("hexConfigs", configs);

  // Keep the MM paint buffers in sync so any in-progress or future paint stroke
  // starts from the post-vision state, not a stale pre-vision snapshot.
  MM._sentHexConfig = configs;
  if (MM._pendingHexConfig !== null) {
    for (const key of changedKeys) {
      MM._pendingHexConfig[key] = configs[key];
    }
  }

  renderFogOverlay();
  renderTerrainOverlay();
  renderRegionOverlay();
}

// ── Public API helpers ────────────────────────────────────────────────────────

export function getTerrainAtOffset(i, j) {
  const typeId = getTerrainCells()[cellKey(i, j)];
  return typeId ? (getTerrainTypes()[typeId] ?? null) : null;
}

export function getTerrainAtPoint(x, y) {
  const offset = canvas.grid.getOffset({ x, y });
  const typeId = getTerrainCells()[cellKey(offset.i, offset.j)];
  return typeId ? (getTerrainTypes()[typeId] ?? null) : null;
}

export function getRegionAtOffset(i, j) {
  const regionId = getRegionCells()[cellKey(i, j)];
  return regionId ? (getRegions()[regionId] ?? null) : null;
}

export function getRegionAtPoint(x, y) {
  const offset   = canvas.grid.getOffset({ x, y });
  const regionId = getRegionCells()[cellKey(offset.i, offset.j)];
  return regionId ? (getRegions()[regionId] ?? null) : null;
}

// ── Hex data model ────────────────────────────────────────────────────────────
//
// Per-hex data lives in hexConfigs[cellKey(i,j)] alongside the existing
// encounter/tag config.  These fields are managed outside the paint dialog:
//   hexNumber      — campaign reference string (e.g. "0412")
//   name           — hex name; editable in Configure dialog AND auto-populated by Location Viewer
//                    journal lookup ("Unknown" when hexNumber set but no matching page found)
//   partyStatus    — { [partyId]: string } — per-party fog status id
//                    (legacy: "status" field on older records is still honoured as a fallback)
//   journalPageUuid— UUID of a linked JournalEntryPage
//   notes          — [{ worldTime, partyId, partyName, text }]

/** Returns the active party id directly from settings (avoids circular import with party-manager). */
function _activePartyId() {
  return game.settings.get(MODULE_ID, "activePartyId") ?? "";
}

/**
 * Returns the fog status id for a hex relative to a specific party.
 * Reads `hexData.partyStatus[partyId]` first; falls back to the legacy
 * `hexData.status` field so old data keeps working.
 */
export function getHexStatusForParty(hexData, partyId) {
  if (!hexData) return undefined;
  if (partyId && hexData.partyStatus) {
    const ps = hexData.partyStatus[partyId];
    if (ps !== undefined) return ps;
  }
  return hexData.status; // legacy fallback
}

export const DEFAULT_STATUS_OPTIONS = [
  { id: "hidden",     label: "Hidden",     default: true, fogStateId: "hidden"   },
  { id: "discovered", label: "Discovered",                fogStateId: "revealed" },
  { id: "visited",    label: "Visited",                   fogStateId: "revealed" },
  { id: "explored",   label: "Explored",                  fogStateId: "revealed" },
];

/** Returns the configured status options for this map, falling back to defaults. */
export function getMapStatusOptions() {
  const cfg = getSceneFlag("mapConfig", {}) ?? {};
  return cfg.statusOptions ?? DEFAULT_STATUS_OPTIONS;
}

// ── Fog States ────────────────────────────────────────────────────────────────
// Reusable fog-appearance presets a Location Status can pick via its "Fog"
// dropdown. Replaces the old per-status boolean fog checkbox: opacity is
// graduated (0-100%), and a secondary color overlay can apply independently
// of fog opacity (e.g. a fully-revealed hex can still carry a color tint).

export const DEFAULT_FOG_STATES = [
  { id: "hidden",   label: "Hidden",   opacity: 100, striped: false,
    color: { enabled: false, hex: "#000000", opacity: 50 } },
  { id: "fifty",    label: "50%",      opacity: 50,  striped: false,
    color: { enabled: false, hex: "#000000", opacity: 50 } },
  { id: "revealed", label: "Revealed", opacity: 0,   striped: false,
    color: { enabled: false, hex: "#000000", opacity: 50 } },
];

/** Returns the configured fog states for this map, falling back to defaults. */
export function getFogStates() {
  const cfg = getSceneFlag("mapConfig", {}) ?? {};
  return cfg.fogStates ?? DEFAULT_FOG_STATES;
}

/** Resolves a fogStateId to its fog-state object, falling back to the first
 *  configured state (or a fully-revealed no-op) if the id is missing/stale. */
export function resolveFogState(fogStateId) {
  const states = getFogStates();
  return states.find(s => s.id === fogStateId)
      ?? states[0]
      ?? { id: "revealed", label: "Revealed", opacity: 0, striped: false, color: { enabled: false, hex: "#000000", opacity: 50 } };
}

/** Returns the id of the default status, or the first option's id if none is marked. */
export function getDefaultStatusId() {
  const opts = getMapStatusOptions();
  return opts.find(o => o.default)?.id ?? opts[0]?.id ?? null;
}

/** Returns all stored data for a hex cell (may be empty object). */
export function getHexData(i, j) {
  return getHexConfigs()[cellKey(i, j)] ?? {};
}

/**
 * Merges data into a hex cell's stored record and persists it.
 * Pass null as data to delete the cell's record entirely.
 */
export async function setHexData(i, j, data) {
  const key = cellKey(i, j);
  // Shallow top-level copy with a new object for only the touched key:
  // untouched keys keep their live-flag references, so setSceneFlag's diff
  // emits exactly one dotted key instead of re-sending every hex. (A full
  // deepClone here made every hex a fresh reference, defeating the diff.)
  const configs = { ...getHexConfigs() };
  if (data === null) {
    delete configs[key];
  } else {
    configs[key] = { ...(configs[key] ?? {}), ...data };
  }
  await setSceneFlag("hexConfigs", configs);
}

/**
 * Appends a note to a hex cell and persists it.
 * @param {number} i
 * @param {number} j
 * @param {string} text        - Note body
 * @param {string|null} partyId   - Active party id at time of note
 * @param {string|null} partyName - Active party name at time of note
 * @param {string[]}    [tags]    - Optional tags
 * @returns {Array} The updated notes array
 */
export async function addHexNote(i, j, text, partyId = null, partyName = null, tags = []) {
  const key = cellKey(i, j);
  // Same single-key immutable update pattern as setHexData — never mutate the
  // live flag object, and never clone untouched hexes (keeps the diff minimal).
  const configs  = { ...getHexConfigs() };
  const existing = configs[key] ?? {};
  const notes    = [
    ...(Array.isArray(existing.notes) ? existing.notes : []),
    { id: foundry.utils.randomID(8), worldTime: game.time.worldTime, partyId, partyName, text, tags },
  ];
  configs[key] = { ...existing, notes };
  await setSceneFlag("hexConfigs", configs);
  return notes;
}
