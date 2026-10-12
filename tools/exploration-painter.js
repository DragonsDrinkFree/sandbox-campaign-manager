/* ============================================================
   Campaign Master — Exploration Painter
   Freeform cell-based paint system for Zones and Locations.

   Architecture:
   • Three PIXI.Graphics layers: zones, locations and tags.
   • Paint state stored as level-aware cell maps in scene flags:
       explorationZoneCells     { [levelKey]: { "cx,cy": "zoneId" } }
       explorationLocationCells { [levelKey]: { "cx,cy": "locId"  } }
       explorationTagCells      { [levelKey]: { "cx,cy": ["tagId", …] } }
     where levelKey is canvas.level?.id or "__base__" for scenes without levels.
     Legacy flat format { "cx,cy": "zoneId" } is auto-migrated to __base__ on load.
   • Local in-memory state (EP.localZoneCells / EP.localLocationCells) mirrors only
     the CURRENT level's cells; saved to server on mouseUp (debounced).
   • Flow-around: cells can only belong to one zone (or one location)
     at a time; overwrite flag bypasses this restriction.
   • Tags stack: a cell holds any number of tags, so tag fields may
     overlap each other freely (overwrite does not apply).
   • Zones, locations and tags are independent layers and may overlap.
   ============================================================ */

import { MODULE_ID, getTagTypes } from "./map-manager.js";

// ── Constants ─────────────────────────────────────────────────────────────────

const CELL           = 16;         // paint cell size in canvas pixels
const FILL_ALPHA     = 0.08;       // very faint interior tint behind the outline
const OUTLINE_WIDTH  = 2;          // canvas px — perimeter stroke thickness
const OUTLINE_ALPHA  = 0.9;        // perimeter stroke opacity
const SAVE_DELAY     = 400;        // ms debounce before flushing to server
const MIN_STROKE     = CELL * 0.4; // min canvas pixels before adding brush point
const MAX_FLOOD_CELLS = 25000;     // safety cap for paint-bucket flood fill

/** Level key used when canvas.level is null (scenes without levels configured). */
const LEVEL_BASE = "__base__";

// ── Painter State ──────────────────────────────────────────────────────────────

export const EP = {
  // PIXI objects
  zonesGfx:     null,   // PIXI.Graphics — zone fills
  locationsGfx: null,   // PIXI.Graphics — location fills
  tagsGfx:      null,   // PIXI.Graphics — tag fields (may overlap)
  cursorGfx:    null,   // PIXI.Graphics — brush preview / shape ghost

  // Visibility
  zonesVisible:     true,
  locationsVisible: true,
  tagsVisible:      true,

  // Current level (canvas.level?.id or LEVEL_BASE for scenes without levels)
  currentLevel: LEVEL_BASE,

  // Tool state
  active:     false,
  layerType:  "zone",       // "zone" | "location" | "tag"
  activeId:   null,         // which zone, location or tag is being painted
  tool:       "brush",      // "brush" | "rect" | "circ-center" | "circ-corner"
  brushShape: "round",      // "round" | "square"
  brushSize:  40,           // brush diameter in canvas pixels
  snapToGrid: false,
  overwrite:  false,
  erasing:    false,

  // Paint session
  isPainting:  false,
  startPt:     null,        // anchor for rect/circle tools
  lastBrushPt: null,        // last committed brush point

  // Local cell maps for the CURRENT level only (instant; flushed to server on save)
  localZoneCells:     {},   // { "cx,cy": zoneId }
  localLocationCells: {},   // { "cx,cy": locId  }
  localTagCells:      {},   // { "cx,cy": [tagId, …] }

  // Save state
  _saveTimer: null,
  _saving:    false,
  _dirty:     false,   // true while there are unsaved paint changes
  // Last-sent serialized flag strings — lets _flushSave skip flags that
  // haven't changed (painting zones shouldn't rebroadcast the locations map).
  _lastSentZone: null,
  _lastSentLoc:  null,
  _lastSentTag:  null,

  // Stored DOM handlers + the view element they were bound to, for cleanup
  _paintHandlers: null,   // { onDown, onMove, onUp, onLeave }
  _paintView:     null,   // canvas.app.view at bind time
};

// ── Internal flag readers ──────────────────────────────────────────────────────
// (Avoid importing from exploration-manager.js to prevent circular deps)

function _getZones()     { return canvas.scene?.getFlag(MODULE_ID, "zones")     ?? {}; }
function _getLocations() { return canvas.scene?.getFlag(MODULE_ID, "rooms")     ?? {}; }

/**
 * Read a cell-map flag (explorationZoneCells / explorationLocationCells).
 * Cell maps are serialized as JSON strings so Foundry's diff engine replaces
 * them atomically (primitives are never merged).  Legacy object-format flags
 * are accepted and will be re-serialized as strings on the next save.
 */
function _readFlagMap(flagKey) {
  const val = canvas.scene?.getFlag(MODULE_ID, flagKey);
  if (!val) return {};
  if (typeof val === "string") {
    try { return JSON.parse(val); } catch { return {}; }
  }
  return val; // legacy object — accepted as-is, re-saved as string on next flush
}

// ── Level-aware cell map helpers ───────────────────────────────────────────────

/** The level key to use for the currently displayed canvas level. */
function _currentLevelKey() {
  return canvas.level?.id ?? LEVEL_BASE;
}

/**
 * True if `map` is the old flat format { "cx,cy": "entityId" }.
 * In the new format values are plain objects (sub-maps per level).
 * An empty map is treated as new format (returns false).
 */
function _isLegacyFlat(map) {
  const first = Object.values(map)[0];
  return typeof first === "string";
}

/**
 * Extract the flat cell map for `levelKey` from a full (possibly legacy) flag value.
 * Legacy flat maps are transparently treated as __base__ data.
 */
function _extractLevelCells(fullMap, levelKey) {
  if (!fullMap || Object.keys(fullMap).length === 0) return {};
  if (_isLegacyFlat(fullMap)) {
    // Old format: whole map belongs to the base level.
    return levelKey === LEVEL_BASE ? foundry.utils.deepClone(fullMap) : {};
  }
  return foundry.utils.deepClone(fullMap[levelKey] ?? {});
}

/**
 * Return a new full level-aware map with `levelCells` stored under `levelKey`.
 * Handles auto-migration of legacy flat maps.
 */
function _buildLevelMap(existingFlag, levelKey, levelCells) {
  let base;
  if (!existingFlag || Object.keys(existingFlag).length === 0) {
    base = {};
  } else if (_isLegacyFlat(existingFlag)) {
    // Migrate old flat data to the base level.
    base = { [LEVEL_BASE]: existingFlag };
  } else {
    base = foundry.utils.deepClone(existingFlag);
  }
  // Omit the level key entirely when there are no cells — avoids storing empty
  // objects that V13's _diffObject prunes, which would silently drop the update.
  if (Object.keys(levelCells).length > 0) {
    base[levelKey] = levelCells;
  } else {
    delete base[levelKey];
  }
  return base;
}

// ── PIXI Layer Init / Teardown ─────────────────────────────────────────────────

export function initExplorationPainter() {
  const layer = canvas.interface ?? canvas.stage;

  if (!EP.zonesGfx) {
    EP.zonesGfx = new PIXI.Graphics();
    layer.addChild(EP.zonesGfx);
  }
  if (!EP.locationsGfx) {
    EP.locationsGfx = new PIXI.Graphics();
    layer.addChild(EP.locationsGfx);
  }
  if (!EP.tagsGfx) {
    EP.tagsGfx = new PIXI.Graphics();
    layer.addChild(EP.tagsGfx);
  }
  if (!EP.cursorGfx) {
    EP.cursorGfx = new PIXI.Graphics();
    EP.cursorGfx.visible = false;
    layer.addChild(EP.cursorGfx);
  }

  // Determine which level we're on and load only that level's cells.
  EP.currentLevel = _currentLevelKey();
  EP.localZoneCells     = _extractLevelCells(_readFlagMap("explorationZoneCells"),     EP.currentLevel);
  EP.localLocationCells = _extractLevelCells(_readFlagMap("explorationLocationCells"), EP.currentLevel);
  EP.localTagCells      = _extractLevelCells(_readFlagMap("explorationTagCells"),      EP.currentLevel);
  // New scene/level context — force the next flush to send every flag fresh.
  EP._lastSentZone = null;
  EP._lastSentLoc  = null;
  EP._lastSentTag  = null;

  refreshPaintVisibility();
}

export function destroyExplorationPainter() {
  deactivatePainting();
  clearTimeout(EP._saveTimer);   // cancel any pending save to prevent stale overwrites
  EP._saveTimer = null;
  for (const key of ["zonesGfx", "locationsGfx", "tagsGfx", "cursorGfx"]) {
    if (EP[key]) { try { EP[key].destroy(); } catch(e) {} EP[key] = null; }
  }
}

// ── Rendering ─────────────────────────────────────────────────────────────────

export function renderExplorationPaint() {
  _renderLayer(EP.zonesGfx,     EP.localZoneCells,     _getZones());
  _renderLayer(EP.locationsGfx, EP.localLocationCells, _getLocations());
  _renderLayer(EP.tagsGfx,      EP.localTagCells,      getTagTypes());
}

function _renderLayer(gfx, cells, entityMap) {
  if (!gfx || gfx.destroyed) return;
  gfx.clear();

  // Group cell keys by entity id so each entity gets one merged fill + outline
  // pass. Tag cells hold an array of ids — each tag is drawn as its own field.
  const byId = {};
  for (const [key, val] of Object.entries(cells)) {
    for (const id of (Array.isArray(val) ? val : [val])) (byId[id] ??= []).push(key);
  }

  const half = CELL / 2;

  for (const [id, keys] of Object.entries(byId)) {
    const entity = entityMap[id];
    if (!entity) continue;
    const color   = _hexColor(entity.color);
    const cellSet = new Set(keys);

    // 1) Faint interior fill — PIXI merges adjacent rects into one polygon,
    //    so disconnected sub-regions tint correctly without explicit grouping.
    gfx.beginFill(color, FILL_ALPHA);
    gfx.lineStyle(0);
    for (const key of keys) {
      const [cx, cy] = _parseKey(key);
      // Expand by 0.5px each side to close seams between adjacent cells.
      gfx.drawRect(cx - half - 0.5, cy - half - 0.5, CELL + 1, CELL + 1);
    }
    gfx.endFill();

    // 2) Outline — emit each boundary edge (one whose neighbor is not in the
    //    same entity's cell set) as a line segment. Endpoints coincide exactly
    //    at junctions, so the perimeter reads as continuous; this also handles
    //    disconnected islands and interior "donut" holes for free.
    gfx.lineStyle(OUTLINE_WIDTH, color, OUTLINE_ALPHA, 0.5);
    for (const key of keys) {
      const [cx, cy] = _parseKey(key);
      if (!cellSet.has(_cellKey(cx, cy - CELL))) {
        gfx.moveTo(cx - half, cy - half); gfx.lineTo(cx + half, cy - half);
      }
      if (!cellSet.has(_cellKey(cx + CELL, cy))) {
        gfx.moveTo(cx + half, cy - half); gfx.lineTo(cx + half, cy + half);
      }
      if (!cellSet.has(_cellKey(cx, cy + CELL))) {
        gfx.moveTo(cx - half, cy + half); gfx.lineTo(cx + half, cy + half);
      }
      if (!cellSet.has(_cellKey(cx - CELL, cy))) {
        gfx.moveTo(cx - half, cy - half); gfx.lineTo(cx - half, cy + half);
      }
    }
    gfx.lineStyle(0);
  }
}

// ── Activate / Deactivate ─────────────────────────────────────────────────────

export function activatePainting() {
  if (EP.active) return;
  const view = canvas.app?.view;
  if (!view) return;
  EP.active = true;
  if (EP.cursorGfx) EP.cursorGfx.visible = true;

  // Foundry's rubber-band drag-select is initiated by a DOM-level pointerdown listener
  // on canvas.app.view.  A capture-phase listener on document fires BEFORE it, so
  // stopImmediatePropagation() here prevents the selection box from ever starting.
  // (PIXI stage listeners run inside Foundry's own pipeline and cannot pre-empt it.)
  const onDown = (e) => {
    if (e.button !== 0) return;
    // Only intercept clicks directly on the canvas, not on the panel / HUD / sidebar
    if (e.target !== canvas.app?.view) return;
    e.stopImmediatePropagation();
    // Selection stays suppressed for as long as the panel is open, but with no brush
    // selected there is nothing to paint.
    if (!_hasActiveBrush()) return;
    _onPointerDown(e);
  };

  const onMove  = (e) => _onPointerMove(e);
  const onUp    = (e) => _onPointerUp(e);
  const onLeave = () => { if (EP.cursorGfx) EP.cursorGfx.clear(); };

  document.addEventListener("pointerdown", onDown, { capture: true });
  view.addEventListener("pointermove",  onMove);
  view.addEventListener("pointerleave", onLeave);
  // Listen on window so a stroke released outside the canvas still ends cleanly
  window.addEventListener("pointerup",  onUp);

  EP._paintHandlers = { onDown, onMove, onUp, onLeave };
  EP._paintView     = view;
}

export function deactivatePainting() {
  if (!EP.active) return;
  EP.active     = false;
  EP.isPainting = false;

  const h = EP._paintHandlers;
  if (h) {
    const view = EP._paintView ?? canvas.app?.view;
    // The capture flag must match the one used at registration or removal is a no-op
    document.removeEventListener("pointerdown", h.onDown, { capture: true });
    view?.removeEventListener("pointermove",  h.onMove);
    view?.removeEventListener("pointerleave", h.onLeave);
    window.removeEventListener("pointerup",   h.onUp);
  }
  EP._paintHandlers = null;
  EP._paintView     = null;

  if (EP.cursorGfx && !EP.cursorGfx.destroyed) { EP.cursorGfx.clear(); EP.cursorGfx.visible = false; }
}

/** True when a stroke would actually write something (erasing needs no target id). */
function _hasActiveBrush() {
  return EP.erasing || !!EP.activeId;
}

// ── Pointer handlers ──────────────────────────────────────────────────────────

function _onPointerDown(e) {
  if (!EP.active) return;

  const pt      = _canvasPt(e);
  const snapped = EP.snapToGrid ? _snapToGrid(pt) : pt;

  EP.isPainting  = true;
  EP.startPt     = snapped;
  EP.lastBrushPt = snapped;

  if (EP.tool === "brush") {
    _applyBrush(snapped);
  } else if (EP.tool === "bucket") {
    _applyFloodFill(snapped);
    EP.isPainting = false;
    if (EP.cursorGfx) EP.cursorGfx.clear();
    _scheduleSave();
  }
}

function _onPointerMove(e) {
  if (!EP.active) return;
  if (!_hasActiveBrush()) {
    // Nothing to paint — don't show a brush ghost that can't do anything
    if (EP.cursorGfx) EP.cursorGfx.clear();
    return;
  }
  const pt      = _canvasPt(e);
  const snapped = EP.snapToGrid ? _snapToGrid(pt) : pt;

  if (!EP.isPainting) {
    _drawCursorPreview(snapped);
    return;
  }

  if (EP.tool === "brush") {
    if (EP.lastBrushPt) {
      const dx = snapped.x - EP.lastBrushPt.x;
      const dy = snapped.y - EP.lastBrushPt.y;
      if (dx * dx + dy * dy >= MIN_STROKE * MIN_STROKE) {
        _applyBrush(snapped);
        EP.lastBrushPt = snapped;
      }
    }
    _drawCursorPreview(snapped);
  } else {
    _drawShapeGhost(EP.startPt, snapped);
  }
}

function _onPointerUp(e) {
  if (!EP.isPainting) return;
  EP.isPainting = false;

  if (EP.tool !== "brush") {
    const pt      = _canvasPt(e);
    const snapped = EP.snapToGrid ? _snapToGrid(pt) : pt;
    _applyShape(EP.startPt, snapped);
  }

  EP.startPt = null;
  if (EP.cursorGfx) EP.cursorGfx.clear();
  _scheduleSave();
}

// ── Paint application ─────────────────────────────────────────────────────────

function _applyBrush(center) {
  const r     = EP.brushSize / 2;
  const cells = EP.brushShape === "round"
    ? _cellsInCircle(center.x, center.y, r)
    : _cellsInRect(center.x - r, center.y - r, center.x + r, center.y + r);
  _writeCells(cells);
  renderExplorationPaint();
}

function _applyShape(start, end) {
  if (!start || !end) return;
  let cells;
  switch (EP.tool) {
    case "rect":
      cells = _cellsInRect(
        Math.min(start.x, end.x), Math.min(start.y, end.y),
        Math.max(start.x, end.x), Math.max(start.y, end.y)
      );
      break;
    case "circ-center": {
      const r = Math.hypot(end.x - start.x, end.y - start.y);
      cells = _cellsInCircle(start.x, start.y, r);
      break;
    }
    case "circ-corner": {
      const cx = (start.x + end.x) / 2;
      const cy = (start.y + end.y) / 2;
      const r  = Math.hypot(end.x - cx, end.y - cy);
      cells = _cellsInCircle(cx, cy, r);
      break;
    }
    default: return;
  }
  _writeCells(cells);
  renderExplorationPaint();
}

// ── Paint Bucket (flood fill, bounded by Foundry walls) ───────────────────────

/** Collect all wall segments from the canvas as plain {x1,y1,x2,y2} objects. */
function _wallSegments() {
  if (!canvas.walls?.placeables) return [];
  return canvas.walls.placeables.flatMap(w => {
    const c = w.document?.c ?? [];
    if (c.length < 4) return [];
    return [{ x1: c[0], y1: c[1], x2: c[2], y2: c[3] }];
  });
}

/**
 * Return true if segment A properly crosses segment B.
 * t is the parameter along A; we require it in (0.05, 0.95) so a wall that
 * merely grazes a cell centre endpoint doesn't falsely block.
 * u is the parameter along B and must be fully within [0, 1].
 */
function _segmentsIntersect(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) {
  const d1x = ax2 - ax1, d1y = ay2 - ay1;
  const d2x = bx2 - bx1, d2y = by2 - by1;
  const cross = d1x * d2y - d1y * d2x;
  if (Math.abs(cross) < 1e-8) return false; // parallel / collinear
  const dx = bx1 - ax1, dy = by1 - ay1;
  const t = (dx * d2y - dy * d2x) / cross;
  const u = (dx * d1y - dy * d1x) / cross;
  return t > 0.05 && t < 0.95 && u >= 0 && u <= 1;
}

/**
 * Return true if any wall segment crosses the straight line between the centres
 * of two adjacent 16-px cells at (cx1,cy1) and (cx2,cy2).
 *
 * We test centre→centre (not the shared edge) so that a vertical wall blocks
 * horizontal neighbours (both segments are perpendicular to each other) and
 * a horizontal wall blocks vertical neighbours.  Testing against the shared
 * edge fails because the wall and the edge are parallel in those cases.
 */
function _wallBlocksEdge(cx1, cy1, cx2, cy2, walls) {
  for (const w of walls) {
    if (_segmentsIntersect(cx1, cy1, cx2, cy2, w.x1, w.y1, w.x2, w.y2)) return true;
  }
  return false;
}

/**
 * BFS flood-fill from the canvas point `pt`, expanding to all 4-connected
 * neighbour cells that are not separated from the current cell by a Foundry
 * wall.  Stops at MAX_FLOOD_CELLS as a safety cap for open areas.
 */
function _applyFloodFill(pt) {
  if (!EP.erasing && !EP.activeId) return;

  const startCx  = _cellSnap(pt.x);
  const startCy  = _cellSnap(pt.y);
  const walls    = _wallSegments();
  const visited  = new Set();
  const toFill   = [];
  const queue    = [[startCx, startCy]];
  visited.add(_cellKey(startCx, startCy));

  while (queue.length > 0 && toFill.length < MAX_FLOOD_CELLS) {
    const [cx, cy] = queue.shift();
    toFill.push(_cellKey(cx, cy));

    for (const [nx, ny] of [
      [cx + CELL, cy], [cx - CELL, cy],
      [cx, cy + CELL], [cx, cy - CELL],
    ]) {
      const nKey = _cellKey(nx, ny);
      if (visited.has(nKey)) continue;
      if (_wallBlocksEdge(cx, cy, nx, ny, walls)) continue;
      visited.add(nKey);
      queue.push([nx, ny]);
    }
  }

  _writeCells(toFill);
  renderExplorationPaint();
}

/** Write cells to the active layer's local map, respecting flow-around rules. */
function _writeCells(cells) {
  if (EP.layerType === "tag") { _writeTagCells(cells); return; }
  const localMap = EP.layerType === "zone" ? EP.localZoneCells : EP.localLocationCells;

  if (EP.erasing) {
    for (const key of cells) {
      if (localMap[key]) delete localMap[key];
    }
    return;
  }

  if (!EP.activeId) return;

  for (const key of cells) {
    const existing = localMap[key];
    // Skip cells already owned by a DIFFERENT entity when overwrite is off
    if (existing && existing !== EP.activeId && !EP.overwrite) continue;
    localMap[key] = EP.activeId;
  }
}

/**
 * Tag layer: tags stack instead of flowing around each other. Painting adds
 * the active tag to each cell; erasing removes only the active tag when one
 * is selected, otherwise every tag in the cell.
 */
function _writeTagCells(cells) {
  const localMap = EP.localTagCells;
  if (EP.erasing) {
    for (const key of cells) {
      const ids = localMap[key];
      if (!ids) continue;
      const kept = EP.activeId ? ids.filter(id => id !== EP.activeId) : [];
      if (kept.length) localMap[key] = kept; else delete localMap[key];
    }
    return;
  }
  if (!EP.activeId) return;
  for (const key of cells) {
    const ids = localMap[key];
    if (!ids) localMap[key] = [EP.activeId];
    else if (!ids.includes(EP.activeId)) localMap[key] = [...ids, EP.activeId];
  }
}

// ── Cell geometry ─────────────────────────────────────────────────────────────

/** Snap a world coordinate to the nearest CELL grid point. */
function _cellSnap(v) { return Math.round(v / CELL) * CELL; }

function _cellKey(cx, cy) { return `${cx},${cy}`; }

function _parseKey(key) { return key.split(",").map(Number); }

/** All cell centres inside an axis-aligned rectangle. */
function _cellsInRect(x1, y1, x2, y2) {
  const keys  = [];
  const startX = _cellSnap(x1), startY = _cellSnap(y1);
  const endX   = _cellSnap(x2), endY   = _cellSnap(y2);
  for (let cx = startX; cx <= endX; cx += CELL)
    for (let cy = startY; cy <= endY; cy += CELL)
      keys.push(_cellKey(cx, cy));
  return keys;
}

/** All cell centres inside a circle. */
function _cellsInCircle(ox, oy, r) {
  const keys   = [];
  const r2     = r * r;
  const startX = _cellSnap(ox - r), startY = _cellSnap(oy - r);
  const endX   = _cellSnap(ox + r), endY   = _cellSnap(oy + r);
  for (let cx = startX; cx <= endX; cx += CELL)
    for (let cy = startY; cy <= endY; cy += CELL) {
      const dx = cx - ox, dy = cy - oy;
      if (dx * dx + dy * dy <= r2) keys.push(_cellKey(cx, cy));
    }
  return keys;
}

// ── Grid snapping ─────────────────────────────────────────────────────────────

function _snapToGrid(pt) {
  const size = canvas.grid?.size ?? 100;
  return { x: Math.round(pt.x / size) * size, y: Math.round(pt.y / size) * size };
}

// ── Canvas coordinate conversion ──────────────────────────────────────────────

/** Converts a DOM pointer event's clientX/clientY into Foundry world-space coordinates. */
function _canvasPt(e) {
  const view = canvas.app.view;
  const rect = view.getBoundingClientRect();
  // Map from CSS pixels → canvas buffer pixels → world coords via stage inverse-transform
  const cx = (e.clientX - rect.left) / rect.width  * view.width;
  const cy = (e.clientY - rect.top)  / rect.height * view.height;
  return canvas.app.stage.toLocal({ x: cx, y: cy });
}

// ── Cursor / ghost rendering ───────────────────────────────────────────────────

function _drawCursorPreview(pt) {
  const gfx = EP.cursorGfx;
  if (!gfx) return;
  gfx.clear();

  if (EP.tool !== "brush") {
    // Crosshair for shape tools
    gfx.lineStyle(1.5, 0xffffff, 0.5);
    gfx.moveTo(pt.x - 10, pt.y); gfx.lineTo(pt.x + 10, pt.y);
    gfx.moveTo(pt.x, pt.y - 10); gfx.lineTo(pt.x, pt.y + 10);
    return;
  }

  const r = EP.brushSize / 2;
  gfx.lineStyle(1.5, 0xffffff, 0.55);
  gfx.beginFill(0xffffff, 0.08);
  if (EP.brushShape === "round") {
    gfx.drawCircle(pt.x, pt.y, r);
  } else {
    gfx.drawRect(pt.x - r, pt.y - r, EP.brushSize, EP.brushSize);
  }
  gfx.endFill();
}

function _drawShapeGhost(start, end) {
  const gfx = EP.cursorGfx;
  if (!gfx || !start || !end) return;
  gfx.clear();
  gfx.lineStyle(1.5, 0xffffff, 0.55);
  gfx.beginFill(0xffffff, 0.07);

  switch (EP.tool) {
    case "rect":
      gfx.drawRect(
        Math.min(start.x, end.x), Math.min(start.y, end.y),
        Math.abs(end.x - start.x), Math.abs(end.y - start.y)
      );
      break;
    case "circ-center": {
      const r = Math.hypot(end.x - start.x, end.y - start.y);
      gfx.drawCircle(start.x, start.y, r);
      break;
    }
    case "circ-corner": {
      const cx = (start.x + end.x) / 2;
      const cy = (start.y + end.y) / 2;
      const r  = Math.hypot(end.x - cx, end.y - cy);
      gfx.drawCircle(cx, cy, r);
      break;
    }
  }
  gfx.endFill();
}

// ── Save ──────────────────────────────────────────────────────────────────────

function _setDirty(dirty) {
  if (EP._dirty === dirty) return;
  EP._dirty = dirty;
  Hooks.callAll("cmEPDirtyChanged", dirty);
}

function _scheduleSave() {
  _setDirty(true);
  clearTimeout(EP._saveTimer);
  EP._saveTimer = setTimeout(_flushSave, SAVE_DELAY);
}

async function _flushSave() {
  if (!canvas.scene) return;
  EP._saving = true;
  _setDirty(true);
  try {
    const rawZone  = _readFlagMap("explorationZoneCells");
    const rawLoc   = _readFlagMap("explorationLocationCells");
    const rawTag   = _readFlagMap("explorationTagCells");
    const fullZone = _buildLevelMap(rawZone, EP.currentLevel, foundry.utils.deepClone(EP.localZoneCells));
    const fullLoc  = _buildLevelMap(rawLoc,  EP.currentLevel, foundry.utils.deepClone(EP.localLocationCells));
    const fullTag  = _buildLevelMap(rawTag,  EP.currentLevel, foundry.utils.deepClone(EP.localTagCells));

    // Serialize as JSON strings so Foundry's diff engine replaces flag values
    // atomically rather than deep-merging them.  String primitives are never
    // merged or pruned — erased cells are guaranteed to disappear from the server.
    // Only include flags whose serialized form actually changed since the last
    // send — painting zones must not rebroadcast the whole locations map.
    const zoneStr = JSON.stringify(fullZone);
    const locStr  = JSON.stringify(fullLoc);
    const tagStr  = JSON.stringify(fullTag);
    const update  = {};
    if (zoneStr !== EP._lastSentZone) update[`flags.${MODULE_ID}.explorationZoneCells`]     = zoneStr;
    if (locStr  !== EP._lastSentLoc)  update[`flags.${MODULE_ID}.explorationLocationCells`] = locStr;
    if (tagStr  !== EP._lastSentTag)  update[`flags.${MODULE_ID}.explorationTagCells`]      = tagStr;

    if (Object.keys(update).length) {
      await canvas.scene.update(update);
      EP._lastSentZone = zoneStr;
      EP._lastSentLoc  = locStr;
      EP._lastSentTag  = tagStr;
    }

    _setDirty(false);
  } finally {
    EP._saving = false;
  }
}

// ── Reload from flags (called after external scene update) ────────────────────

export function reloadExplorationPaintFromFlags() {
  if (EP.isPainting || EP._saving || EP._dirty) return; // don't stomp live paint, pending save, or unsaved changes
  clearTimeout(EP._saveTimer);
  EP._saveTimer = null;
  EP.localZoneCells     = _extractLevelCells(_readFlagMap("explorationZoneCells"),     EP.currentLevel);
  EP.localLocationCells = _extractLevelCells(_readFlagMap("explorationLocationCells"), EP.currentLevel);
  EP.localTagCells      = _extractLevelCells(_readFlagMap("explorationTagCells"),      EP.currentLevel);
  // External update replaced the flags — invalidate the skip-cache so the next
  // flush re-sends rather than comparing against a stale snapshot.
  EP._lastSentZone = null;
  EP._lastSentLoc  = null;
  EP._lastSentTag  = null;
  _setDirty(false);
  renderExplorationPaint();
}

// ── Public helpers for reading current-level cells ────────────────────────────

/**
 * Return the flat cell map for `flagKey` (e.g. "explorationLocationCells")
 * filtered to the currently active canvas level.  Other modules should use
 * this instead of reading the flag directly to stay level-aware.
 */
export function getCurrentLevelCells(flagKey) {
  return _extractLevelCells(_readFlagMap(flagKey), EP.currentLevel);
}

/**
 * Resolve the zone, location and tag IDs painted at a world-space point on the
 * currently active level.  Returns `{ zoneId, roomId, tagIds }` with zoneId /
 * roomId null and tagIds empty when no paint cell is present.
 */
export function getEntityAtPoint(x, y) {
  const cx = _cellSnap(x);
  const cy = _cellSnap(y);
  const key = _cellKey(cx, cy);
  const zoneMap = getCurrentLevelCells("explorationZoneCells");
  const roomMap = getCurrentLevelCells("explorationLocationCells");
  const tagMap  = getCurrentLevelCells("explorationTagCells");
  const tagIds  = Array.isArray(tagMap[key]) ? tagMap[key] : [];
  return { zoneId: zoneMap[key] ?? null, roomId: roomMap[key] ?? null, tagIds };
}


/**
 * Returns a `(x, y) => tagIds[]` lookup over the current level's painted tag
 * cells. The flag is parsed once per call to this factory, so path sampling
 * (movement costs) can query many points cheaply.
 */
export function makeTagCellLookup() {
  const tagMap = getCurrentLevelCells("explorationTagCells");
  return (x, y) => {
    const ids = tagMap[_cellKey(_cellSnap(x), _cellSnap(y))];
    return Array.isArray(ids) ? ids : [];
  };
}

/** Paint cell size in canvas pixels (for callers sampling paths against cells). */
export const PAINT_CELL_SIZE = CELL;

/**
 * Unique tag ids whose painted field overlaps any cell of `locationId` on the
 * currently active level (tag mechanics apply to a location this way).
 */
export function getTagIdsOverlappingLocation(locationId) {
  if (!locationId) return [];
  const locMap = getCurrentLevelCells("explorationLocationCells");
  const tagMap = getCurrentLevelCells("explorationTagCells");
  const out    = new Set();
  for (const [key, ids] of Object.entries(tagMap)) {
    if (locMap[key] !== locationId || !Array.isArray(ids)) continue;
    for (const id of ids) out.add(id);
  }
  return [...out];
}

// ── Visibility ────────────────────────────────────────────────────────────────

// ── Layer visibility (Layers menu — see layer-visibility.js) ──────────────────
// Per-scene flags, GM and Players columns. Layer ids match the Layers menu.
// The Players column used to be a single "visible to players" flag
// (explorationPaintVisibleToPlayers); it's the fallback for unset layers.

export const EXPLORATION_LAYER_FLAGS = {
  gm:      { zones: "explorationGmZonesVisible",      locations: "explorationGmLocationsVisible",      fieldTags: "explorationGmTagsVisible" },
  players: { zones: "explorationPlayersZonesVisible", locations: "explorationPlayersLocationsVisible", fieldTags: "explorationPlayersTagsVisible" },
};
const LEGACY_PLAYERS_FLAG = "explorationPaintVisibleToPlayers";

/** Every scene flag key that affects exploration layer visibility (for updateScene). */
export const EXPLORATION_LAYER_FLAG_KEYS = [
  ...Object.values(EXPLORATION_LAYER_FLAGS.gm),
  ...Object.values(EXPLORATION_LAYER_FLAGS.players),
  LEGACY_PLAYERS_FLAG,
];

export function explorationLayerVisible(column, layer) {
  const v = canvas.scene?.getFlag(MODULE_ID, EXPLORATION_LAYER_FLAGS[column]?.[layer]);
  if (v !== undefined && v !== null) return !!v;
  return column === "gm" ? true : !!(canvas.scene?.getFlag(MODULE_ID, LEGACY_PLAYERS_FLAG) ?? false);
}

export async function setExplorationLayerVisible(column, layer, value) {
  const key = EXPLORATION_LAYER_FLAGS[column]?.[layer];
  if (!key || !canvas.scene) return;
  await canvas.scene.setFlag(MODULE_ID, key, !!value);
  if (column === "gm") restoreGmVisibility();
  refreshPaintVisibility();
}

/**
 * Apply the correct PIXI visibility for the current user: GMs use the GM
 * column (EP.*Visible, restored from the scene flags), players the Players column.
 */
export function refreshPaintVisibility() {
  if (!EP.zonesGfx || !EP.locationsGfx) return;
  if (game.user.isGM) {
    EP.zonesGfx.visible     = EP.zonesVisible;
    EP.locationsGfx.visible = EP.locationsVisible;
    if (EP.tagsGfx) EP.tagsGfx.visible = EP.tagsVisible;
  } else {
    EP.zonesGfx.visible     = explorationLayerVisible("players", "zones");
    EP.locationsGfx.visible = explorationLayerVisible("players", "locations");
    if (EP.tagsGfx) EP.tagsGfx.visible = explorationLayerVisible("players", "fieldTags");
  }
}

export function setTagsVisible(v) {
  EP.tagsVisible = v;
  if (game.user.isGM && EP.tagsGfx) EP.tagsGfx.visible = v;
}

export function setZonesVisible(v) {
  EP.zonesVisible = v;
  if (game.user.isGM && EP.zonesGfx) EP.zonesGfx.visible = v;
}

export function setLocationsVisible(v) {
  EP.locationsVisible = v;
  if (game.user.isGM && EP.locationsGfx) EP.locationsGfx.visible = v;
}

/** Restore GM overlay visibility from scene flags (called on canvasReady). */
export function restoreGmVisibility() {
  if (!game.user.isGM) return;
  EP.zonesVisible     = explorationLayerVisible("gm", "zones");
  EP.locationsVisible = explorationLayerVisible("gm", "locations");
  EP.tagsVisible      = explorationLayerVisible("gm", "fieldTags");
  if (EP.zonesGfx)     EP.zonesGfx.visible     = EP.zonesVisible;
  if (EP.locationsGfx) EP.locationsGfx.visible = EP.locationsVisible;
  if (EP.tagsGfx)      EP.tagsGfx.visible      = EP.tagsVisible;
}

// ── Clear ─────────────────────────────────────────────────────────────────────

export async function clearEntityCells(layerType, id) {
  if (layerType === "tag") {
    const localMap = EP.localTagCells;
    for (const [k, ids] of Object.entries(localMap)) {
      if (!ids.includes(id)) continue;
      const kept = ids.filter(x => x !== id);
      if (kept.length) localMap[k] = kept; else delete localMap[k];
    }
  } else {
    const localMap = layerType === "zone" ? EP.localZoneCells : EP.localLocationCells;
    const toDelete = Object.keys(localMap).filter(k => localMap[k] === id);
    for (const k of toDelete) delete localMap[k];
  }
  clearTimeout(EP._saveTimer);
  EP._saveTimer = null;
  await _flushSave();
  renderExplorationPaint();
}

export async function clearLayerCells(layerTypes) {
  const types = Array.isArray(layerTypes) ? layerTypes : [layerTypes];
  if (types.includes("zone"))     EP.localZoneCells     = {};
  if (types.includes("location")) EP.localLocationCells = {};
  if (types.includes("tag"))      EP.localTagCells      = {};
  clearTimeout(EP._saveTimer);
  EP._saveTimer = null;
  await _flushSave();
  renderExplorationPaint();
}

// ── Utility ───────────────────────────────────────────────────────────────────

function _hexColor(str) {
  return parseInt((str ?? "#888888").replace("#", ""), 16);
}
