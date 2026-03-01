/* ============================================================
   Campaign Master - campaign-master.js
   FoundryVTT V13 — Entry point
   ============================================================ */

import { startHexPreview, stopHexPreview }               from "./tools/hex-preview.js";
import { startTracker, stopTracker }                     from "./tools/token-tracker.js";
import { toggleMapManagerUI, refreshPanelLists }         from "./tools/map-manager-ui.js";
import { togglePartyManagerUI }                          from "./tools/party-manager-ui.js";
import { getActiveParty, getParties, saveParties } from "./tools/party-manager.js";
import { startEncounterWatcher }                          from "./tools/encounter-manager.js";
import {
  MODULE_ID,
  MM,
  initMapGfx, destroyMapGfx,
  migrateIfNeeded,
  renderTerrainOverlay, renderRegionOverlay, renderHexConfigOverlay,
  getTerrainAtPoint, getTerrainAtOffset,
  getRegionAtPoint, getRegionAtOffset,
  getResolvedConfig,
  getMapConfig,
} from "./tools/map-manager.js";

// ── Settings ──────────────────────────────────────────────────────────────────

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "hexPreviewActive", {
    scope: "client", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "trackerActive", {
    scope: "client", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "terrainVisible", {
    scope: "client", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "regionVisible", {
    scope: "client", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "parties", {
    scope: "world", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "activePartyId", {
    scope: "world", config: false, type: String, default: "",
  });
  game.settings.register(MODULE_ID, "partyConfig", {
    scope: "world", config: false, type: Object, default: {},
  });
});

// ── Scene Controls ────────────────────────────────────────────────────────────

Hooks.on("getSceneControlButtons", (controls) => {
  controls[MODULE_ID] = {
    name:        MODULE_ID,
    title:       "Campaign Master",
    icon:        "fa-solid fa-hexagon",
    order:       99,
    visible:     true,
    activeTool:  "select",
    tools: {
      "select": {
        name:    "select",
        title:   "Select",
        icon:    "fa-solid fa-arrow-pointer",
        order:   0,
        visible: true,
      },
      "hex-preview": {
        name:    "hex-preview",
        title:   "Hex Preview",
        icon:    "fa-solid fa-magnifying-glass",
        order:   1,
        toggle:  true,
        active:  game.settings.get(MODULE_ID, "hexPreviewActive"),
        visible: true,
        onChange: (event, active) => {
          // Guard: only act when the state actually changes, preventing Foundry
          // from auto-starting the preview when the control group tab is opened.
          if (!!active === game.settings.get(MODULE_ID, "hexPreviewActive")) return;
          game.settings.set(MODULE_ID, "hexPreviewActive", active);
          if (active) startHexPreview(); else stopHexPreview();
        },
      },
      "token-tracker": {
        name:    "token-tracker",
        title:   "Token Movement Tracker",
        icon:    "fa-solid fa-route",
        order:   2,
        toggle:  true,
        active:  game.settings.get(MODULE_ID, "trackerActive"),
        visible: true,
        onChange: (event, active) => {
          game.settings.set(MODULE_ID, "trackerActive", active);
          if (active) startTracker({ getTerrainAtPoint, getRegionAtPoint, getResolvedConfig, getMapConfig, getMovementRemaining: () => { const p = getActiveParty(); if (!p) return null; return _partyMovementCache.has(p.id) ? _partyMovementCache.get(p.id) : (getParties()[p.id]?.movementRemaining ?? null); }}); else stopTracker();
        },
      },
      "map-manager": {
        name:    "map-manager",
        title:   "Map Manager",
        icon:    "fa-solid fa-map",
        order:   3,
        button:  true,
        visible: game.user.isGM,
        onChange: () => toggleMapManagerUI(),
      },
      "party-manager": {
        name:    "party-manager",
        title:   "Party Manager",
        icon:    "fa-solid fa-users",
        order:   4,
        button:  true,
        visible: game.user.isGM,
        onChange: () => togglePartyManagerUI(),
      },
    },
  };
});

// ── Ready ─────────────────────────────────────────────────────────────────────

Hooks.once("ready", () => {
  console.log("Campaign Master | Ready.");
  if (game.settings.get(MODULE_ID, "hexPreviewActive")) startHexPreview();
  if (game.settings.get(MODULE_ID, "trackerActive"))     startTracker({ getTerrainAtPoint, getRegionAtPoint, getResolvedConfig, getMapConfig, getMovementRemaining: () => { const p = getActiveParty(); if (!p) return null; return _partyMovementCache.has(p.id) ? _partyMovementCache.get(p.id) : (getParties()[p.id]?.movementRemaining ?? null); }});
  startEncounterWatcher({ getResolvedConfig, getMapConfig });
});

// ── Canvas hooks ──────────────────────────────────────────────────────────────

Hooks.on("canvasReady", async () => {
  destroyMapGfx();
  initMapGfx();

  await migrateIfNeeded();

  MM.terrainVisible = game.settings.get(MODULE_ID, "terrainVisible");
  MM.regionVisible  = game.settings.get(MODULE_ID, "regionVisible");
  if (MM.terrainGfx) MM.terrainGfx.visible = MM.terrainVisible;
  if (MM.regionGfx)  MM.regionGfx.visible  = MM.regionVisible;

  renderTerrainOverlay();
  renderRegionOverlay();
  renderHexConfigOverlay();
});

Hooks.on("updateScene", (scene, changes) => {
  if (scene.id !== canvas.scene?.id) return;
  if (!changes.flags?.[MODULE_ID]) return;
  if (MM._isPainting) return;
  renderTerrainOverlay();
  renderRegionOverlay();
  refreshPanelLists();
});

// ── Movement cache ────────────────────────────────────────────────────────────
// Keyed by partyId. Authoritative for the session; party.movementRemaining is
// the persistent store (in the "parties" world setting). Cleared on cm:partyRest.

const _partyMovementCache = new Map();

Hooks.on("cm:partyRest", (partyId) => {
  _partyMovementCache.delete(partyId);
});


// Sample pixel positions along the move line and convert to unique grid offsets.
// Fine enough sampling (every 40% of a cell) ensures no hex is skipped.
function _getHexesBetween(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (canvas.grid.size * 0.4)));
  const seen = new Set(), result = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const offset = canvas.grid.getOffset({ x: x0 + dx * t, y: y0 + dy * t });
    const key = `${offset.i},${offset.j}`;
    if (!seen.has(key)) { seen.add(key); result.push(offset); }
  }
  return result;
}

// Store token centers just before each move so we can compute the full path.
const _tokenPreMoveCenter = new Map();

Hooks.on("preUpdateToken", (tokenDoc, changes) => {
  if (changes.x === undefined && changes.y === undefined) return;
  const gs = canvas.grid.size;
  _tokenPreMoveCenter.set(tokenDoc.id, {
    x: tokenDoc.x + tokenDoc.width  * gs / 2,
    y: tokenDoc.y + tokenDoc.height * gs / 2,
  });
});

Hooks.on("updateToken", async (tokenDoc, changes) => {
  if (!game.user.isGM) return;
  if (changes.x === undefined && changes.y === undefined) return;

  const mapCfg       = getMapConfig() ?? {};
  const movementType = mapCfg.movementType ?? "untracked";
  if (movementType !== "overland") return;   // exploration handled separately

  const actor = tokenDoc.actor;
  if (!actor) return;

  // Only track party members and the party token
  const party = getActiveParty();
  if (!party) return;
  if (!party.members?.includes(actor.id) && party.partyTokenId !== actor.id) return;

  const gs    = canvas.grid.size;
  // Use changes.x/y for the new position — tokenDoc.x/y still holds the old value at hook time
  const newCX = (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2;
  const newCY = (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2;
  const old   = _tokenPreMoveCenter.get(tokenDoc.id) ?? { x: newCX, y: newCY };
  _tokenPreMoveCenter.delete(tokenDoc.id);

  // All hexes along the path; skip index 0 (starting hex — not entered, already there)
  const path          = _getHexesBetween(old.x, old.y, newCX, newCY);
  const enteredHexes  = path.slice(1);
  if (!enteredHexes.length) return;

  // Sum movement costs for each entered hex.
  // Unpainted hexes cost 1 (base); terrain types can override that cost.
  let totalCost = 0;
  const terrainCounts = {};
  for (const { i, j } of enteredHexes) {
    const center  = canvas.grid.getCenterPoint({ i, j });
    const terrain = getTerrainAtPoint(center.x, center.y);
    const cost    = terrain ? Number(terrain.data?.movementCost ?? 1) : 1;
    if (cost <= 0) continue;
    totalCost += cost;
    if (terrain) {
      if (!terrainCounts[terrain.name]) terrainCounts[terrain.name] = { cost, count: 0 };
      terrainCounts[terrain.name].count++;
    }
  }
  if (totalCost <= 0) return;

  // Init cache from party's stored remaining — bail if not yet set (Rest initialises it)
  if (!_partyMovementCache.has(party.id)) {
    const stored = getParties()[party.id]?.movementRemaining;
    if (stored == null) return;
    _partyMovementCache.set(party.id, stored);
  }
  const remaining = Math.max(0, _partyMovementCache.get(party.id) - totalCost);
  _partyMovementCache.set(party.id, remaining);

  // Persist to party data (fire-and-forget; cache is authoritative)
  const allParties = foundry.utils.deepClone(getParties());
  if (allParties[party.id]) {
    allParties[party.id].movementRemaining = remaining;
    saveParties(allParties);
  }

  // Whisper breakdown to GM
  const breakdown = Object.entries(terrainCounts)
    .map(([name, { cost, count }]) => `${name} ×${count} (${cost * count})`)
    .join(", ");
  const content = `<b>${actor.name}</b> — movement used: <b>${totalCost}</b>`
    + (breakdown ? `<br><span style="font-size:11px;color:#aaa">${breakdown}</span>` : "")
    + `<br>Party Remaining: <b>${remaining}</b>`;
  ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: "Campaign Master" },
  });
});

// ── Public API ────────────────────────────────────────────────────────────────

window.CampaignMaster = {
  /** World pixel → terrain type object or null */
  getTerrainAtPoint(x, y) { return getTerrainAtPoint(x, y); },

  /** Grid offset → terrain type object or null */
  getTerrainAtOffset(i, j) { return getTerrainAtOffset(i, j); },

  /** Token center → terrain type object or null */
  getTerrainForToken(token) {
    return getTerrainAtPoint(token.x + token.w / 2, token.y + token.h / 2);
  },

  /** World pixel → region object or null */
  getRegionAtPoint(x, y) { return getRegionAtPoint(x, y); },

  /** Grid offset → region object or null */
  getRegionAtOffset(i, j) { return getRegionAtOffset(i, j); },

  /** Token center → region object or null */
  getRegionForToken(token) {
    return getRegionAtPoint(token.x + token.w / 2, token.y + token.h / 2);
  },

  /** World pixel → { terrain, region } both resolved to objects (or null) */
  getCellStateAtPoint(x, y) {
    return {
      terrain: getTerrainAtPoint(x, y),
      region:  getRegionAtPoint(x, y),
    };
  },

  /** Grid offset → merged config { tags, tagsWithSource, encounter } */
  getResolvedConfig(i, j) { return getResolvedConfig(i, j); },

  // ── Party movement API ──────────────────────────────────────────────────

  /**
   * Returns the current remaining overland movement for the active party,
   * or for a specific party by ID. Returns null if the party hasn't rested yet.
   * @param {string} [partyId] - Party ID; defaults to the active party.
   * @returns {number|null}
   */
  getMovementRemaining(partyId) {
    const id = partyId ?? getActivePartyId();
    if (!id) return null;
    // Return from in-memory cache if populated (authoritative during session)
    if (_partyMovementCache.has(id)) return _partyMovementCache.get(id);
    return getParties()[id]?.movementRemaining ?? null;
  },

  /**
   * Sets the remaining overland movement for the active party (or a specific
   * party by ID) and updates both the in-memory cache and persistent storage.
   * Pass null to clear the value (marks party as "not yet rested").
   * @param {number|null} value
   * @param {string} [partyId] - Party ID; defaults to the active party.
   */
  async setMovementRemaining(value, partyId) {
    const id = partyId ?? getActivePartyId();
    if (!id) return;
    const allParties = foundry.utils.deepClone(getParties());
    if (!allParties[id]) return;
    allParties[id].movementRemaining = value ?? null;
    // Update in-memory cache immediately so the next move uses the new value
    if (value == null) _partyMovementCache.delete(id);
    else               _partyMovementCache.set(id, value);
    await saveParties(allParties);
  },
};
