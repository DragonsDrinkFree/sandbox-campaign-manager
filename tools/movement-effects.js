/* ============================================================
   Campaign Master — Movement Effects
   Shared cost logic for the "movement" tag effect (tag-effects.js)
   on both map types.

   Effect options:
     { label, mode: "cost" | "modifier", cost, modifier,
       createPath,             // overland only — route follows painted path links
       actions: [actionKey…] } // exploration only ([] = all actions)

   Base cost the effect acts on:
     Overland     — the entered hex's terrain movementCost (1 if unpainted)
     Exploration  — 1 per unit of distance (so cost 2 ≡ modifier "*2")

   Overland effects are optional routes (Road / River): the mover is
   prompted to choose. Exploration effects are enforced zones (Ice /
   Grease) applied to the part of the path inside the tag's field; where
   several meet, the GM chooses which one governs the overlap.
   ============================================================ */

import {
  getTagTypes, getTerrainAtOffset, getResolvedConfig, hexPathBetween, pathTagRoute,
} from "./map-manager.js";

// Re-exported for existing callers (the movement hooks in the main module).
export { hexPathBetween };
import { makeTagCellLookup, PAINT_CELL_SIZE } from "./exploration-painter.js";
import { escHtml } from "./utils.js";

// ── Formula ───────────────────────────────────────────────────────────────────

const _MOD_RE = /^\s*([+\-*/x×])\s*(\d+(?:\.\d+)?)\s*$/i;

/** "+4" / "-1" / "*2" / "x2" / "/2" → { op, n } (op normalised to + - * /), or null. */
export function parseMovementModifier(str) {
  const m = _MOD_RE.exec(String(str ?? ""));
  if (!m) return null;
  const op = (m[1] === "x" || m[1] === "X" || m[1] === "×") ? "*" : m[1];
  return { op, n: Number(m[2]) };
}

/** Apply a movement effect to a base cost. Invalid modifiers leave the cost unchanged. */
export function applyMovementEffect(base, effect) {
  let out = base;
  if (effect?.mode === "cost") {
    const c = Number(effect.cost);
    out = Number.isFinite(c) ? c : base;
  } else {
    const mod = parseMovementModifier(effect?.modifier);
    if (mod) {
      if      (mod.op === "+") out = base + mod.n;
      else if (mod.op === "-") out = base - mod.n;
      else if (mod.op === "*") out = base * mod.n;
      else if (mod.op === "/") out = mod.n ? base / mod.n : base;
    }
  }
  return Math.max(0, out);
}

/** Short human form: "cost 1" or "{cost}×2". */
export function describeMovementEffect(effect) {
  if (effect?.mode === "cost") return `cost ${Number(effect.cost) || 0}`;
  const mod = parseMovementModifier(effect?.modifier);
  if (!mod) return "no change";
  const sym = { "+": "+", "-": "−", "*": "×", "/": "÷" }[mod.op];
  return `{cost}${sym}${mod.n}`;
}

/** Round for display / budget maths (avoids 0.1+0.2 artefacts). */
export function roundCost(n) {
  return Math.round(n * 100) / 100;
}

// ── Effect lookup ─────────────────────────────────────────────────────────────

/** [{ tag, effect }] movement effects on the given tag ids (unique by effect id). */
export function movementEffectsForTags(tagIds, types = getTagTypes()) {
  const out  = [];
  const seen = new Set();
  for (const id of tagIds ?? []) {
    const tag = types[id];
    for (const effect of (Array.isArray(tag?.data?.effects) ? tag.data.effects : [])) {
      if (effect.type !== "movement" || seen.has(effect.id)) continue;
      seen.add(effect.id);
      out.push({ tag, effect });
    }
  }
  return out;
}

// ── Movement actions (Foundry's movement types) ───────────────────────────────

/**
 * Selectable movement actions from CONFIG.Token.movement.actions — the system /
 * modules may add or remove entries, so this is always read at runtime.
 */
export function getMovementActionChoices() {
  const actions = CONFIG.Token?.movement?.actions ?? {};
  return Object.entries(actions)
    .map(([key, a]) => ({
      key,
      label:    a?.label ? game.i18n.localize(a.label) : key,
      teleport: !!a?.teleport,
      order:    Number(a?.order ?? 0),
    }))
    .sort((a, b) => a.order - b.order);
}

export function defaultMovementAction() {
  return CONFIG.Token?.movement?.defaultAction ?? "walk";
}

/** The movement action used by this token update. */
export function getMoveAction(tokenDoc, changes = {}, options = {}) {
  const waypoints = options?.movement?.[tokenDoc.id]?.waypoints;
  const last = Array.isArray(waypoints) ? waypoints.at(-1) : null;
  return last?.action ?? changes?.movementAction ?? tokenDoc?.movementAction ?? defaultMovementAction();
}

function _affectsAction(effect, action) {
  const list = Array.isArray(effect.actions) ? effect.actions : [];
  return !list.length || list.includes(action);
}

// ── Overland ──────────────────────────────────────────────────────────────────

/** Terrain cost to enter a hex (1 when unpainted). Zero/negative = free. */
export function overlandHexBaseCost(i, j) {
  const terrain = getTerrainAtOffset(i, j);
  return terrain ? Number(terrain.data?.movementCost ?? 1) : 1;
}

/**
 * Cost of moving along `path` (hexPathBetween output; index 0 = start hex, not
 * charged). With `routeId` set to a movement effect id, entered hexes carrying
 * that effect's tag cost the modified amount; the rest cost terrain.
 * Returns { total, counts: { [terrainName]: { cost, count } }, routeHexes, routeLabel }.
 */
export function overlandPathCost(path, routeId = null, tagCache = new Map()) {
  const route = routeId && routeId !== "standard" ? _findOverlandRoute(path, routeId, tagCache) : null;
  // "Create Path" routes travel along the painted path links (which may bend
  // away from the straight line), every hex on it at the modified cost.
  const along = route?.effect.createPath ? _pathRouteHexes(route.tag.id, path) : null;
  if (along) path = along;
  const entered = path.slice(1);
  let total = 0, routeHexes = 0;
  const counts = {};
  for (const { i, j } of entered) {
    const base = overlandHexBaseCost(i, j);
    let cost   = base;
    const onRoute = !!route && (along ? true : _hexHasTag(i, j, route.tag.id, tagCache));
    if (onRoute) {
      cost = applyMovementEffect(base, route.effect);
      routeHexes++;
    }
    if (cost <= 0) continue;
    total += cost;
    const terrain = getTerrainAtOffset(i, j);
    const name    = onRoute
      ? `${route.effect.label || route.tag.name}`
      : (terrain?.name ?? null);
    if (name) {
      counts[name] ??= { cost, count: 0 };
      counts[name].count++;
    }
  }
  return {
    total: roundCost(total), counts, routeHexes,
    routeLabel: route ? (route.effect.label || route.tag.name) : null,
  };
}

// getResolvedConfig is comparatively heavy (it also resolves encounters), so
// callers pass a per-calculation Map to memoise tag ids by hex.
function _hexTagIds(i, j, cache) {
  const key = `${i},${j}`;
  if (!cache.has(key)) cache.set(key, getResolvedConfig(i, j).tagIds ?? []);
  return cache.get(key);
}

function _hexHasTag(i, j, tagId, cache) {
  return _hexTagIds(i, j, cache).includes(tagId);
}

/** Hexes ({i,j}) along a path tag's links from the move's start to its destination, or null. */
function _pathRouteHexes(tagId, path) {
  const key   = ({ i, j }) => `${i},${j}`;
  const route = pathTagRoute(tagId, key(path[0]), key(path.at(-1)));
  return route ? route.map(k => { const [i, j] = k.split(",").map(Number); return { i, j }; }) : null;
}

function _findOverlandRoute(path, effectId, cache) {
  const tagIds = [...new Set(path.flatMap(({ i, j }) => _hexTagIds(i, j, cache)))];
  return movementEffectsForTags(tagIds).find(r => r.effect.id === effectId) ?? null;
}

/**
 * Route choices for a move: "standard" first, then every movement effect that
 * qualifies for this path —
 *   createPath → start and destination are joined by that tag's painted path
 *                links (a → b → c); merely touching tagged hexes don't count;
 *   otherwise  → the tag is on at least one entered hex.
 * Each: { id, label, cost, tagName? }.
 */
export function overlandRouteOptions(path) {
  const cache    = new Map();
  const standard = overlandPathCost(path, null, cache);
  const options  = [{ id: "standard", label: game.i18n.localize("CM.Movement.StandardTerrain"), cost: standard.total }];
  if (path.length < 2) return options;

  const entered = path.slice(1);
  const tagIds  = [...new Set(path.flatMap(({ i, j }) => _hexTagIds(i, j, cache)))];

  for (const { tag, effect } of movementEffectsForTags(tagIds)) {
    const valid = effect.createPath
      ? !!_pathRouteHexes(tag.id, path)
      : entered.some(({ i, j }) => _hexHasTag(i, j, tag.id, cache));
    if (!valid) continue;
    options.push({
      id:      effect.id,
      label:   effect.label || tag.name,
      tagName: tag.name,
      cost:    overlandPathCost(path, effect.id, cache).total,
    });
  }
  return options;
}

// ── Exploration ───────────────────────────────────────────────────────────────

/**
 * Movement cost of an exploration path. `points` are canvas-space centres.
 * Each segment's measured distance is spread evenly over samples taken every
 * half paint-cell; each sample costs 1 per unit, modified by the movement
 * effects of the tags painted there that affect `action`.
 *   none     → ×1
 *   one      → that effect
 *   several  → `chosenEffectId` if among them, else the costliest (and the
 *              effect ids are reported in `overlaps` so the GM can choose).
 * Returns { distance, cost, overlaps: effectId[], effects: { [id]: label } }.
 */
export function explorationPathCost(points, action = defaultMovementAction(), chosenEffectId = null) {
  const lookup  = makeTagCellLookup();
  const types   = getTagTypes();
  const cache   = new Map();   // tag-id set key → applicable [{ tag, effect }]
  const overlap = new Set();
  const labels  = {};
  const step    = PAINT_CELL_SIZE / 2;
  let distance = 0, cost = 0;

  const effectsAt = (x, y) => {
    const ids = lookup(x, y);
    if (!ids.length) return [];
    const key = ids.join("|");
    if (!cache.has(key)) {
      cache.set(key, movementEffectsForTags(ids, types).filter(({ effect }) => _affectsAction(effect, action)));
    }
    return cache.get(key);
  };

  for (let k = 1; k < (points?.length ?? 0); k++) {
    const a = points[k - 1], b = points[k];
    let d = 0;
    try { d = canvas.grid.measurePath([a, b])?.distance ?? 0; } catch { d = 0; }
    if (!(d > 0)) continue;
    distance += d;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    const per   = d / steps;
    for (let s = 0; s < steps; s++) {
      const t    = (s + 0.5) / steps;
      const effs = effectsAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      if (!effs.length) { cost += per; continue; }
      let pick = effs[0];
      if (effs.length > 1) {
        for (const e of effs) { overlap.add(e.effect.id); labels[e.effect.id] = e.effect.label || e.tag.name; }
        pick = effs.find(e => e.effect.id === chosenEffectId)
          ?? effs.reduce((m, e) => applyMovementEffect(1, e.effect) > applyMovementEffect(1, m.effect) ? e : m);
      }
      labels[pick.effect.id] ??= pick.effect.label || pick.tag.name;
      cost += per * applyMovementEffect(1, pick.effect);
    }
  }
  return { distance, cost, overlaps: [...overlap], effects: labels };
}

// ── Prompts ───────────────────────────────────────────────────────────────────

/**
 * Ask the current user to pick one of `options` ({ id, label, cost }).
 * Resolves to the chosen id, or null if dismissed.
 */
export async function promptMovementChoice({ title, hint = "", options, fmt = (c) => roundCost(c) }) {
  const buttons = options.map((o, idx) => ({
    action:  `opt${idx}`,
    label:   `${escHtml(o.label)} — ${fmt(o.cost)}`,
    default: idx === 0,
    callback: () => o.id,
  }));
  buttons.push({ action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("CM.Movement.Cancel"), callback: () => null });
  try {
    return await foundry.applications.api.DialogV2.wait({
      classes:  ["cm-config-dialog-app", "cm-move-choice-dialog"],
      window:   { title },
      position: { width: 380 },
      content:  hint ? `<p class="cm-move-choice-hint">${hint}</p>` : "",
      buttons,
      rejectClose: false,
    });
  } catch { return null; }
}
