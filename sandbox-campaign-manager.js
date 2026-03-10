/* ============================================================
   Sandbox Campaign Manager - sandbox-campaign-manager.js
   FoundryVTT V13 — Entry point
   ============================================================ */

import { refreshCampaignOverview, toggleCampaignOverview, closeCampaignOverview } from "./tools/campaign-overview.js";
import { startTracker, stopTracker }                     from "./tools/token-tracker.js";
import { toggleMapManagerUI, refreshPanelLists, closeMapManagerUI,
         toggleTerrainVisibility, toggleRegionVisibility, toggleFogVisibility } from "./tools/map-manager-ui.js";
import { getActiveParty, getActivePartyId, getParties, saveParties, getPartyConfig } from "./tools/party-manager.js";
import { startEncounterWatcher }                          from "./tools/encounter-manager.js";
import { runMigrationsIfNeeded }                          from "./tools/migrations.js";
import { toggleExplorationManagerUI, closeExplorationManagerUI } from "./tools/exploration-manager.js";
import {
  initExplorationPainter, destroyExplorationPainter,
  renderExplorationPaint, reloadExplorationPaintFromFlags,
} from "./tools/exploration-painter.js";
import {
  MODULE_ID,
  MM,
  initMapGfx, destroyMapGfx,
  migrateIfNeeded,
  renderTerrainOverlay, renderRegionOverlay, renderHexConfigOverlay, renderFogOverlay,
  getTerrainAtPoint, getTerrainAtOffset,
  getRegionAtPoint, getRegionAtOffset,
  getResolvedConfig,
  getMapConfig,
  getSceneSettings,
  applyAutoVision,
} from "./tools/map-manager.js";

// ── Settings ──────────────────────────────────────────────────────────────────

Hooks.once("init", () => {
  // ── Configure Settings (config: true — visible in the settings UI) ───────────
  // ── Time Management settings ──────────────────────────────────────────────
  game.settings.register(MODULE_ID, "hoursPerDay", {
    name:  "CM.Settings.HoursPerDay",
    hint:  "CM.Settings.HoursPerDayHint",
    group: "CM.Settings.TimeManagement",
    scope:   "world",
    config:  true,
    type:    Number,
    default: 24,
    range:   { min: 1, max: 48, step: 1 },
  });

  game.settings.register(MODULE_ID, "minutesPerTurn", {
    name:  "CM.Settings.MinutesPerTurn",
    hint:  "CM.Settings.MinutesPerTurnHint",
    group: "CM.Settings.TimeManagement",
    scope:   "world",
    config:  true,
    type:    Number,
    default: 10,
    range:   { min: 1, max: 60, step: 1 },
  });

  // ── Internal settings (config: false) ────────────────────────────────────────
  game.settings.register(MODULE_ID, "locationViewerActive", {
    scope: "client", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "locationViewerPos", {
    scope: "client", config: false, type: Object, default: {},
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
  game.settings.register(MODULE_ID, "fogVisible", {
    scope: "client", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "terrainVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "regionVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: false,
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
  game.settings.register(MODULE_ID, "campaignOverviewPos", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "explorationManagerPos", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "campaignJournalId", {
    scope: "world", config: false, type: String, default: "",
  });
  game.settings.register(MODULE_ID, "sessions", {
    scope: "world", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "campaignOverviewTabs", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "schemaVersion", {
    scope: "world", config: false, type: Number, default: 0,
  });

  // ── Keybindings ─────────────────────────────────────────────────────────────
  game.keybindings.register(MODULE_ID, "toggleCampaignOverview", {
    name: "CM.Keybinding.ToggleCampaignOverview",
    editable: [{ key: "KeyF", modifiers: ["Control"] }],
    onDown: () => { toggleCampaignOverview(); return true; },
  });
  game.keybindings.register(MODULE_ID, "toggleMapManager", {
    name: "CM.Keybinding.ToggleMapManager",
    editable: [],
    restricted: true,
    onDown: () => { toggleMapManagerUI(); return true; },
  });
  game.keybindings.register(MODULE_ID, "toggleTerrainVis", {
    name: "CM.Keybinding.ToggleTerrainVis",
    editable: [],
    restricted: true,
    onDown: () => { toggleTerrainVisibility(); return true; },
  });
  game.keybindings.register(MODULE_ID, "toggleRegionVis", {
    name: "CM.Keybinding.ToggleRegionVis",
    editable: [],
    restricted: true,
    onDown: () => { toggleRegionVisibility(); return true; },
  });
  game.keybindings.register(MODULE_ID, "toggleFogVis", {
    name: "CM.Keybinding.ToggleFogVis",
    editable: [],
    restricted: true,
    onDown: () => { toggleFogVisibility(); return true; },
  });
});

// ── Scene Controls ────────────────────────────────────────────────────────────

function _isOverlandScene() {
  const ss = getSceneSettings();
  return ss.enabled === true && ss.sceneType === "overland";
}

function _isExplorationScene() {
  const ss = getSceneSettings();
  return ss.enabled === true && ss.sceneType === "exploration";
}

// Returns effective PIXI layer visibility for the current user:
// GMs use their own client toggle; players use the GM-controlled world setting.
function _effectiveVisible(gmVisible, playerSettingKey) {
  return game.user.isGM ? gmVisible : game.settings.get(MODULE_ID, playerSettingKey);
}

// Extracted helper — avoids repeating the long dependency object everywhere.
function _startTracker() {
  startTracker({
    getTerrainAtPoint, getRegionAtPoint, getResolvedConfig, getMapConfig, getSceneSettings,
    getMovementRemaining: () => {
      const p = getActiveParty();
      if (!p) return null;
      return _partyMovementCache.has(p.id) ? _partyMovementCache.get(p.id) : (getParties()[p.id]?.movementRemaining ?? null);
    },
  });
}

Hooks.on("getSceneControlButtons", (controls) => {
  controls[MODULE_ID] = {
    name:        MODULE_ID,
    title:       game.i18n.localize("CM.Controls.CampaignMaster"),
    icon:        "fa-solid fa-hexagon",
    order:       99,
    visible:     game.user.isGM,
    activeTool:  "select",
    tools: {
      "select": {
        name:    "select",
        title:   game.i18n.localize("CM.Controls.Select"),
        icon:    "fa-solid fa-arrow-pointer",
        order:   0,
        visible: true,
      },
      "map-manager": {
        name:    "map-manager",
        title:   game.i18n.localize("CM.Controls.MapManager"),
        icon:    "fa-solid fa-map",
        order:   3,
        button:  true,
        visible: game.user.isGM && _isOverlandScene(),
        onChange: () => toggleMapManagerUI(),
      },
      "exploration-manager": {
        name:    "exploration-manager",
        title:   game.i18n.localize("CM.Controls.ExplorationManager"),
        icon:    "fa-solid fa-dungeon",
        order:   4,
        button:  true,
        visible: game.user.isGM && _isExplorationScene(),
        onChange: () => toggleExplorationManagerUI(),
      },
      "campaign-overview": {
        name:    "campaign-overview",
        title:   game.i18n.localize("CM.Controls.CampaignOverview"),
        icon:    "fa-solid fa-book-open",
        order:   5,
        button:  true,
        visible: game.user.isGM,
        onChange: () => toggleCampaignOverview(),
      },
    },
  };
});

// ── Ready ─────────────────────────────────────────────────────────────────────

// Tracker toggle — called from Campaign Overview party tab via window.CampaignMaster.setTrackerActive().
function _setTrackerActive(active) {
  game.settings.set(MODULE_ID, "trackerActive", active);
  if (active) _startTracker(); else stopTracker();
}

Hooks.once("ready", async () => {
  console.log("Campaign Master | Ready.");
  await runMigrationsIfNeeded();
  _prevActivePartyId = getActivePartyId();
  if (_isOverlandScene()) { game.settings.set(MODULE_ID, "trackerActive", true); _startTracker(); }
  startEncounterWatcher({ getResolvedConfig });
});

// ── Canvas hooks ──────────────────────────────────────────────────────────────

Hooks.on("canvasReady", async () => {
  destroyMapGfx();           // null zombie refs first (try-catch safe)
  destroyExplorationPainter();
  closeMapManagerUI();       // cursorGfx is null now, so clearCursorPreview() is a no-op
  initMapGfx();
  initExplorationPainter();
  renderExplorationPaint();

  await migrateIfNeeded();

  MM.terrainVisible = game.settings.get(MODULE_ID, "terrainVisible");
  MM.regionVisible  = game.settings.get(MODULE_ID, "regionVisible");
  MM.fogVisible     = game.settings.get(MODULE_ID, "fogVisible");
  const mmEnabled = _isOverlandScene();
  if (MM.terrainGfx)   MM.terrainGfx.visible   = mmEnabled && _effectiveVisible(MM.terrainVisible, "terrainVisiblePlayers");
  if (MM.regionGfx)    MM.regionGfx.visible     = mmEnabled && _effectiveVisible(MM.regionVisible, "regionVisiblePlayers");
  if (MM.hexConfigGfx) MM.hexConfigGfx.visible  = mmEnabled;

  // Auto-manage tools: tracker on by default for overland, both off+hidden otherwise
  if (mmEnabled) {
    game.settings.set(MODULE_ID, "trackerActive", true);
    _startTracker();
  } else {
    stopTracker();
  }

  refreshCampaignOverview();

  renderTerrainOverlay();
  renderRegionOverlay();
  renderHexConfigOverlay();
  renderFogOverlay();
  refreshPanelLists();
  ui.controls.render({ reset: true }); // rebuild controls so map-manager visibility reflects this scene
});

Hooks.on("updateScene", (scene, changes) => {
  if (scene.id !== canvas.scene?.id) return;
  if (!changes.flags?.[MODULE_ID]) return;
  if (MM._isPainting) return;
  renderTerrainOverlay();
  renderRegionOverlay();
  renderFogOverlay();
  refreshPanelLists();
  const mf = changes.flags[MODULE_ID];
  if (mf.explorationZoneCells !== undefined || mf.explorationLocationCells !== undefined) {
    reloadExplorationPaintFromFlags();
  }
  if (changes.flags[MODULE_ID].sceneSettings !== undefined) {
    const mmEnabled = _isOverlandScene();
    if (MM.terrainGfx)   MM.terrainGfx.visible   = mmEnabled && _effectiveVisible(MM.terrainVisible, "terrainVisiblePlayers");
    if (MM.regionGfx)    MM.regionGfx.visible     = mmEnabled && _effectiveVisible(MM.regionVisible, "regionVisiblePlayers");
    if (MM.hexConfigGfx) MM.hexConfigGfx.visible  = mmEnabled;
    if (mmEnabled) {
      game.settings.set(MODULE_ID, "trackerActive", true);
      _startTracker();
    } else {
      stopTracker();
    }
    ui.controls.render({ reset: true }); // sceneSettings changed — rebuild button visibility
  }
});

// Re-evaluate PIXI layer visibility for players when the GM changes the world toggle.
Hooks.on("updateSetting", (setting) => {
  if (game.user.isGM) return;
  const key = setting.key;
  if (key !== `${MODULE_ID}.terrainVisiblePlayers` && key !== `${MODULE_ID}.regionVisiblePlayers`) return;
  const mmEnabled = _isOverlandScene();
  if (MM.terrainGfx) MM.terrainGfx.visible = mmEnabled && game.settings.get(MODULE_ID, "terrainVisiblePlayers");
  if (MM.regionGfx)  MM.regionGfx.visible  = mmEnabled && game.settings.get(MODULE_ID, "regionVisiblePlayers");
});

// When the active party changes: swap party tokens on the scene (overland only),
// then re-render fog and overlays since fog status is party-specific.
Hooks.on("updateSetting", async (setting) => {
  if (setting.key !== `${MODULE_ID}.activePartyId`) return;

  const newPartyId = setting.value ?? "";
  const oldPartyId = _prevActivePartyId;
  _prevActivePartyId = newPartyId;

  if (_isOverlandScene() && game.user.isGM && oldPartyId !== newPartyId) {
    const allParties = foundry.utils.deepClone(getParties());

    // ── Save outgoing party token position and remove it from the scene ──────
    if (oldPartyId) {
      const oldParty = allParties[oldPartyId];
      if (oldParty?.partyTokenId) {
        const tokenDoc = canvas.scene.tokens.find(t => t.actor?.id === oldParty.partyTokenId);
        if (tokenDoc) {
          const gs     = canvas.grid.size;
          const cx     = tokenDoc.x + tokenDoc.width  * gs / 2;
          const cy     = tokenDoc.y + tokenDoc.height * gs / 2;
          const offset = canvas.grid.getOffset({ x: cx, y: cy });
          oldParty.tokenGridPos = { i: offset.i, j: offset.j };
          await saveParties(allParties);
          await tokenDoc.delete();
        }
      }
    }

    // ── Place incoming party token at its stored grid position ────────────────
    if (newPartyId) {
      const newParty = getParties()[newPartyId];
      if (newParty?.partyTokenId && newParty.tokenGridPos) {
        // Don't create a duplicate if the actor's token is already on the scene
        const existing = canvas.scene.tokens.find(t => t.actor?.id === newParty.partyTokenId);
        if (!existing) {
          const actor = game.actors.get(newParty.partyTokenId);
          if (actor) {
            const { i, j } = newParty.tokenGridPos;
            const tokenData = actor.prototypeToken.toObject();
            tokenData.actorId = actor.id;  // link token → actor (not included in prototypeToken data)
            const center = canvas.grid.getCenterPoint({ i, j });
            tokenData.x = center.x - (tokenData.width  * canvas.grid.size / 2);
            tokenData.y = center.y - (tokenData.height * canvas.grid.size / 2);
            await canvas.scene.createEmbeddedDocuments("Token", [tokenData]);
          }
        }
      }
    }
  }

  if (!_isOverlandScene()) return;
  renderFogOverlay();
  renderTerrainOverlay();
  renderRegionOverlay();
});

// ── Scene Configuration UI ────────────────────────────────────────────────────

Hooks.on("renderSceneConfig", (app, html) => {
  if (!game.user.isGM) return;
  const root  = html instanceof HTMLElement ? html : (html[0] ?? html);
  const scene = app.document ?? app.object;
  if (!root || !scene) return;

  const ss       = scene.getFlag(MODULE_ID, "sceneSettings") ?? {};
  const enabled  = !!ss.enabled;
  const sType    = ss.sceneType      ?? "overland";
  const movLims  = ss.movementLimits ?? "untracked";

  const fieldset = document.createElement("fieldset");
  fieldset.className = "cm-scene-fieldset";
  fieldset.innerHTML = `
    <legend>${game.i18n.localize("CM.SceneConfig.Title")}</legend>
    <div class="form-group">
      <label>${game.i18n.localize("CM.SceneConfig.EnableMapManager")}</label>
      <div class="form-fields">
        <label class="checkbox">
          <input type="checkbox" id="cm-ss-enabled" ${enabled ? "checked" : ""}>
        </label>
      </div>
    </div>
    <div id="cm-ss-body" ${enabled ? "" : 'style="display:none"'}>
      <div class="form-group">
        <label>${game.i18n.localize("CM.SceneConfig.SceneType")}</label>
        <div class="form-fields">
          <select id="cm-ss-type">
            <option value="overland"    ${sType === "overland"    ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.SceneTypeOverland")}</option>
            <option value="exploration" ${sType === "exploration" ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.SceneTypeExploration")}</option>
          </select>
        </div>
      </div>
      <div id="cm-ss-overland" ${sType !== "overland"   ? 'style="display:none"' : ""}>
        <div class="form-group">
          <label>${game.i18n.localize("CM.SceneConfig.MovementLimits")}</label>
          <div class="form-fields">
            <select id="cm-ss-movement">
              <option value="untracked" ${movLims === "untracked" ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsUntracked")}</option>
              <option value="tracked"   ${movLims === "tracked"   ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsTracked")}</option>
            </select>
          </div>
        </div>
      </div>
      <div id="cm-ss-exploration" ${sType !== "exploration" ? 'style="display:none"' : ""}>
        <p style="font-size:0.85em;color:#888;margin:4px 0;">
          Enable Map Manager and set scene type to Exploration to activate the Exploration Manager.
        </p>
      </div>
    </div>`;

  // Show/hide wiring
  const enabledCb = fieldset.querySelector("#cm-ss-enabled");
  const body      = fieldset.querySelector("#cm-ss-body");
  const typeEl    = fieldset.querySelector("#cm-ss-type");
  const ovEl      = fieldset.querySelector("#cm-ss-overland");
  const exEl      = fieldset.querySelector("#cm-ss-exploration");
  enabledCb.addEventListener("change", () => {
    body.style.display = enabledCb.checked ? "" : "none";
  });
  typeEl.addEventListener("change", () => {
    ovEl.style.display = typeEl.value === "overland"   ? "" : "none";
    exEl.style.display = typeEl.value === "exploration" ? "" : "none";
  });

  // Inject before footer
  const footer = root.querySelector("footer")
    ?? root.querySelector(".form-footer")
    ?? root.querySelector(".sheet-footer");
  if (footer) footer.before(fieldset);
  else (root.querySelector("form") ?? root).appendChild(fieldset);

  // Save when the config form submits
  const form = root.querySelector("form") ?? root.closest("form");
  if (form) {
    form.addEventListener("submit", () => {
      scene.setFlag(MODULE_ID, "sceneSettings", {
        enabled:        enabledCb.checked,
        sceneType:      typeEl.value,
        movementLimits: fieldset.querySelector("#cm-ss-movement")?.value ?? "untracked",
      });
    });
  }
});

// ── Movement cache ────────────────────────────────────────────────────────────
// Keyed by partyId. Authoritative for the session; party.movementRemaining is
// the persistent store (in the "parties" world setting). Cleared on cm:partyRest.

const _partyMovementCache = new Map();

// Tracks the active party ID from the previous tick so we know which party we
// are switching *away from* when activePartyId changes.
let _prevActivePartyId = "";

Hooks.on("cm:partyRest", (partyId) => {
  _partyMovementCache.delete(partyId);
});

// Pending exceed-limit prompts: key -> { tokenId, changes, totalCost, partyId }
const _pendingMoves = new Map();
// Undo data for the most recent move per token: key -> { tokenId, oldX, oldY, cost, remainingBefore, partyId }
const _undoData     = new Map();
// Most recent undo key per token (so a new move invalidates the old undo button)
const _tokenUndoKey = new Map();
// Token IDs whose next preUpdateToken limit-check should be skipped (Allow button)
const _moveAllowed  = new Set();
// Token IDs whose next updateToken deduction should be skipped entirely (undo return trip)
const _moveBypass   = new Set();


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

  // Undo return trips bypass everything — skip center storage and limit check
  if (_moveBypass.has(tokenDoc.id)) return;

  // No movement tracking on non-overland scenes
  if (!_isOverlandScene()) return;

  const gs = canvas.grid.size;
  _tokenPreMoveCenter.set(tokenDoc.id, {
    x: tokenDoc.x + tokenDoc.width  * gs / 2,
    y: tokenDoc.y + tokenDoc.height * gs / 2,
  });

  // ── Overland movement limit check (GM only) ───────────────────────────────
  if (!game.user.isGM) return;
  if ((getMapConfig()?.movementType ?? "untracked") !== "overland") return;

  const actor = tokenDoc.actor;
  if (!actor) return;
  const party = getActiveParty();
  if (!party) return;
  if (!party.members?.includes(actor.id) && party.partyTokenId !== actor.id) return;

  // "Allow" button was clicked for this token — let the move through this once
  if (_moveAllowed.has(tokenDoc.id)) { _moveAllowed.delete(tokenDoc.id); return; }

  // Get current remaining (null = party hasn't rested, don't gate)
  const storedRemaining = _partyMovementCache.has(party.id)
    ? _partyMovementCache.get(party.id)
    : (getParties()[party.id]?.movementRemaining ?? null);
  if (storedRemaining == null) return;

  // Compute cost using the same hex-sampling logic as updateToken (all sync)
  const oldCX = tokenDoc.x + tokenDoc.width  * gs / 2;
  const oldCY = tokenDoc.y + tokenDoc.height * gs / 2;
  const newCX = (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2;
  const newCY = (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2;
  const enteredHexes = _getHexesBetween(oldCX, oldCY, newCX, newCY).slice(1);
  if (!enteredHexes.length) return;

  let totalCost = 0;
  for (const { i, j } of enteredHexes) {
    const center  = canvas.grid.getCenterPoint({ i, j });
    const terrain = getTerrainAtPoint(center.x, center.y);
    const cost    = terrain ? Number(terrain.data?.movementCost ?? 1) : 1;
    if (cost > 0) totalCost += cost;
  }
  if (totalCost <= 0 || totalCost <= storedRemaining) return;

  // ── Exceeds limit: cancel move and send GM prompt ─────────────────────────
  const cfg   = getPartyConfig();
  const label = cfg.derivedFields?.find(f => f.id === "overland")?.label ?? "Overland Movement";
  const key   = foundry.utils.randomID(8);
  _pendingMoves.set(key, { tokenId: tokenDoc.id, changes: { x: changes.x, y: changes.y }, totalCost, partyId: party.id });

  ChatMessage.create({
    content: `<div style="border:1px solid #a06020;border-radius:6px;padding:6px 10px;background:#1a1000;font-size:12px;line-height:1.8;color:#aaa;">
      <b style="color:#e8a040;">${game.i18n.format("CM.Movement.WarningTitle", {label})}</b>
      <div><span style="color:#666;">${game.i18n.localize("CM.Movement.Token")}</span> ${tokenDoc.name}
        &nbsp;·&nbsp; <span style="color:#666;">${game.i18n.localize("CM.Movement.Cost")}</span> <b style="color:#ccc;">${totalCost}</b>
        &nbsp;·&nbsp; <span style="color:#666;">${game.i18n.localize("CM.Movement.Remaining")}</span> <b style="color:#ccc;">${storedRemaining}</b>
      </div>
      <div style="display:flex;gap:6px;margin-top:5px;">
        <button data-cm-allow="${key}" style="padding:2px 12px;background:#1a3a1a;border:1px solid #4a7c4e;color:#8bc78e;border-radius:3px;cursor:pointer;">${game.i18n.localize("CM.Movement.Allow")}</button>
        <button data-cm-cancel="${key}" style="padding:2px 12px;background:#2a1a1a;border:1px solid #7c4a4a;color:#c78b8b;border-radius:3px;cursor:pointer;">${game.i18n.localize("CM.Movement.Cancel")}</button>
      </div>
    </div>`,
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
  });

  return false; // cancel the token update
});

Hooks.on("updateToken", async (tokenDoc, changes) => {
  // Undo return trips bypass all movement logic
  if (_moveBypass.has(tokenDoc.id)) { _moveBypass.delete(tokenDoc.id); return; }

  if (!game.user.isGM) return;
  if (changes.x === undefined && changes.y === undefined) return;

  // No movement deduction on non-overland scenes
  if (!_isOverlandScene()) return;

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
  const remainingBefore = _partyMovementCache.get(party.id);
  const remaining       = Math.max(0, remainingBefore - totalCost);
  _partyMovementCache.set(party.id, remaining);

  // Persist to party data (fire-and-forget; cache is authoritative)
  const allParties = foundry.utils.deepClone(getParties());
  if (allParties[party.id]) {
    allParties[party.id].movementRemaining = remaining;
    saveParties(allParties);
  }

  // Store undo data; a new move for the same token invalidates the previous entry
  const prevKey = _tokenUndoKey.get(tokenDoc.id);
  if (prevKey) _undoData.delete(prevKey);
  const undoKey = foundry.utils.randomID(8);
  _undoData.set(undoKey, {
    tokenId:         tokenDoc.id,
    oldX:            old.x - tokenDoc.width  * gs / 2,  // token top-left before move
    oldY:            old.y - tokenDoc.height * gs / 2,
    cost:            totalCost,
    remainingBefore,                                      // restore to this on undo
    partyId:         party.id,
  });
  _tokenUndoKey.set(tokenDoc.id, undoKey);

  // Whisper breakdown to GM with Undo button
  const breakdown = Object.entries(terrainCounts)
    .map(([name, { cost, count }]) => `${name} ×${count} (${cost * count})`)
    .join(", ");
  const content = `<b>${actor.name}</b> — ${game.i18n.localize("CM.Movement.UsedLabel")} <b>${totalCost}</b>`
    + (breakdown ? `<br><span style="font-size:11px;color:#aaa">${breakdown}</span>` : "")
    + `<br>${game.i18n.localize("CM.Movement.PartyRemainingLabel")} <b>${remaining}</b>`
    + `<br><button data-cm-undo="${undoKey}" style="margin-top:4px;padding:2px 10px;`
    +   `background:#1a1a2a;border:1px solid #4a4a7c;color:#8b8bc7;border-radius:3px;cursor:pointer;">`
    +   `${game.i18n.localize("CM.Movement.Undo")}</button>`;
  ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
  });
});

// ── Chat button listener ──────────────────────────────────────────────────────
// Handles Allow / Cancel (exceed-limit prompt) and Undo (movement card).
// Bound per-message via renderChatMessage so listeners are attached to the
// actual DOM node — event delegation on #chat-log is unreliable in Foundry.

Hooks.on("renderChatMessage", (_message, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root) return;

  // ── Allow: re-apply a move that was cancelled for exceeding the limit ──────
  const allowBtn = root.querySelector("[data-cm-allow]");
  if (allowBtn) {
    allowBtn.addEventListener("click", async () => {
      if (allowBtn.disabled) return;
      const key     = allowBtn.dataset.cmAllow;
      const pending = _pendingMoves.get(key);
      if (!pending) { allowBtn.disabled = true; allowBtn.style.opacity = "0.4"; return; }
      _pendingMoves.delete(key);
      root.querySelectorAll("button[data-cm-allow], button[data-cm-cancel]")
        .forEach(b => { b.disabled = true; b.style.opacity = "0.4"; });
      _moveAllowed.add(pending.tokenId);
      await canvas.scene?.tokens.get(pending.tokenId)?.update(pending.changes);
    });
  }

  // ── Cancel: dismiss the exceed-limit prompt ────────────────────────────────
  const cancelBtn = root.querySelector("[data-cm-cancel]");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      if (cancelBtn.disabled) return;
      _pendingMoves.delete(cancelBtn.dataset.cmCancel);
      root.querySelectorAll("button[data-cm-allow], button[data-cm-cancel]")
        .forEach(b => { b.disabled = true; b.style.opacity = "0.4"; });
    });
  }

  // ── Undo: return token to pre-move position and refund movement ────────────
  const undoBtn = root.querySelector("[data-cm-undo]");
  if (undoBtn) {
    undoBtn.addEventListener("click", async () => {
      if (undoBtn.disabled) return;
      const key  = undoBtn.dataset.cmUndo;
      const undo = _undoData.get(key);
      if (!undo) { undoBtn.disabled = true; undoBtn.style.opacity = "0.4"; return; }
      _undoData.delete(key);
      _tokenUndoKey.delete(undo.tokenId);
      undoBtn.disabled      = true;
      undoBtn.style.opacity = "0.4";

      // Refund movement immediately so the cache is correct before the return trip
      _partyMovementCache.set(undo.partyId, undo.remainingBefore);
      const allParties = foundry.utils.deepClone(getParties());
      if (allParties[undo.partyId]) {
        allParties[undo.partyId].movementRemaining = undo.remainingBefore;
        saveParties(allParties);
      }

      // Move token back — bypass flag prevents deduction on the return trip
      _moveBypass.add(undo.tokenId);
      await canvas.scene?.tokens.get(undo.tokenId)?.update({ x: undo.oldX, y: undo.oldY });
    });
  }
});

// ── Auto Vision + position tracking: fires when the party token moves ─────────

Hooks.on("updateToken", async (tokenDoc, changes) => {
  if (!game.user.isGM) return;
  if (changes.x === undefined && changes.y === undefined) return;
  if (!_isOverlandScene()) return;

  const party = getActiveParty();
  if (!party?.partyTokenId) return;

  const actor = tokenDoc.actor;
  if (!actor || actor.id !== party.partyTokenId) return;

  const gs    = canvas.grid.size;
  const newCX = (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2;
  const newCY = (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2;
  const hex   = canvas.grid.getOffset({ x: newCX, y: newCY });

  // Keep the party's stored grid position current so it is available when
  // another party is switched in (and this party's token needs to be re-placed).
  const prev = party.tokenGridPos;
  if (prev?.i !== hex.i || prev?.j !== hex.j) {
    const allParties = foundry.utils.deepClone(getParties());
    if (allParties[party.id]) {
      allParties[party.id].tokenGridPos = { i: hex.i, j: hex.j };
      // Preserve in-memory movement remaining so this save doesn't overwrite a concurrent deduction
      if (_partyMovementCache.has(party.id)) {
        allParties[party.id].movementRemaining = _partyMovementCache.get(party.id);
      }
      saveParties(allParties); // fire-and-forget
    }
  }

  await applyAutoVision(party.id, hex.i, hex.j);
});

// ── Exploration diagnostic: chat message on token move ────────────────────────

const EXPLO_DIAG_CELL = 16; // must match painter CELL constant

Hooks.on("updateToken", async (tokenDoc, changes) => {
  if (changes.x === undefined && changes.y === undefined) return;
  if (!_isExplorationScene()) return;

  const gs  = canvas.grid.size;
  const px  = (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2;
  const py  = (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2;
  const snX = Math.round(px / EXPLO_DIAG_CELL) * EXPLO_DIAG_CELL;
  const snY = Math.round(py / EXPLO_DIAG_CELL) * EXPLO_DIAG_CELL;
  const key = `${snX},${snY}`;

  const locCells  = canvas.scene?.getFlag(MODULE_ID, "explorationLocationCells") ?? {};
  const zoneCells = canvas.scene?.getFlag(MODULE_ID, "explorationZoneCells")     ?? {};
  const locationId = locCells[key] ?? null;
  const zoneId     = zoneCells[key] ?? null;

  const locations = canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {};
  const zones     = canvas.scene?.getFlag(MODULE_ID, "zones") ?? {};
  const locName   = locationId ? (locations[locationId]?.name ?? `[id:${locationId}]`) : "none";
  const zoneName  = zoneId     ? (zones[zoneId]?.name         ?? `[id:${zoneId}]`)     : "none";

  const content = `<div style="font-family:monospace;font-size:11px;line-height:1.5;padding:4px 6px;background:#111;border:1px solid #444;border-radius:4px;">
    <b>[CM Exploration Diagnostic]</b><br>
    Token: <b>${tokenDoc.name}</b><br>
    Canvas px: (${Math.round(px)}, ${Math.round(py)})<br>
    Cell key: <b>${key}</b><br>
    Location IDs in flag: ${Object.keys(locCells).length} cells<br>
    Zone IDs in flag: ${Object.keys(zoneCells).length} cells<br>
    Location: <b>${locName}</b> ${locationId ? `(${locationId})` : ""}<br>
    Zone: <b>${zoneName}</b> ${zoneId ? `(${zoneId})` : ""}
  </div>`;

  ChatMessage.create({ content, whisper: [game.user.id], speaker: { alias: "CM Debug" } });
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

  // ── Tracker API ─────────────────────────────────────────────────────────

  /**
   * Enable or disable the overland movement tracker.
   * @param {boolean} active
   */
  setTrackerActive(active) { _setTrackerActive(active); },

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
