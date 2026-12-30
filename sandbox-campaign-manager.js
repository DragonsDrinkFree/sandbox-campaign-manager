/* ============================================================
   Sandbox Campaign Manager - sandbox-campaign-manager.js
   FoundryVTT V13 — Entry point
   ============================================================ */

import { refreshCampaignOverview, rerenderCampaignOverview, toggleCampaignOverview, closeCampaignOverview, CampaignConfigApp, PartyConfigApp, ResetCampaignOverviewPositionApp } from "./tools/campaign-overview.js";
import { bringToFront, PANEL_SELECTORS, escHtml, isCompendiumRef, loadJournalDoc } from "./tools/utils.js";
import { addSessionNote, getActiveSession } from "./tools/co-sessions.js";
import { startTracker, stopTracker }                     from "./tools/token-tracker.js";
import { toggleMapManagerUI, refreshPanelLists, closeMapManagerUI,
         toggleTerrainVisibility, toggleRegionVisibility, toggleFogVisibility } from "./tools/map-manager-ui.js";
import { getActiveParty, getActivePartyId, getParties, saveParties, getPartyConfig, isWalkingMode, resolveMovementField } from "./tools/party-manager.js";
import { startEncounterWatcher }                          from "./tools/encounter-manager.js";
import { toggleEncountersPopup, closeEncountersPopup }   from "./tools/encounters-popup.js";
import { runMigrationsIfNeeded }                          from "./tools/migrations.js";
import {
  hexPathBetween, overlandPathCost, overlandRouteOptions,
  explorationPathCost, getMoveAction, promptMovementChoice, roundCost,
} from "./tools/movement-effects.js";
import { maybePromptMovementMigration }                  from "./tools/movement-config-migration.js";
import { showSetupWizard, SetupWizardApp }               from "./tools/setup-wizard.js";
import { getSandboxSceneSection }                        from "./tools/sandbox-scene-tab.js";
import { applyTheme, initThemeWatcher }                  from "./tools/theme.js";
import { applyUiScale, toPanelSpace }                    from "./tools/ui-scale.js";
import {
  initMapCornerButton, destroyMapCornerButton, schedulePositionMapCornerButton,
} from "./tools/map-corner-button.js";
import { applyLayerVisibility, refreshLayersMenu, LAYER_SETTING_KEYS } from "./tools/layer-visibility.js";
import {
  toggleExplorationManagerUI, closeExplorationManagerUI, refreshExplorationTagList,
  getResolvedExplorationConfig, getZones, getRooms,
  getExplorationMovementType,
  getPartyExplorationStats,
  getPartyTokenExplBudget,
  clearExplorationMovementCache,
  resolveExplMax,
  setExplMovementEntry,
  deductExplMovement,
  syncExplorationTurnStart,
  onUpdateWorldTimeExploration,
  isInCombatMode,
  setCombatMode,
  fmtExplDist,
} from "./tools/exploration-manager.js";
import {
  initExplorationPainter, destroyExplorationPainter,
  renderExplorationPaint, reloadExplorationPaintFromFlags,
  refreshPaintVisibility, restoreGmVisibility, getEntityAtPoint, EXPLORATION_LAYER_FLAG_KEYS,
} from "./tools/exploration-painter.js";
import {
  MODULE_ID,
  MM,
  initMapGfx, destroyMapGfx,
  migrateIfNeeded,
  renderTerrainOverlay, renderRegionOverlay, renderTagOverlay, renderHexConfigOverlay, renderFogOverlay,
  scheduleTileMirror,
  getTerrainAtPoint, getTerrainAtOffset,
  getRegionAtPoint, getRegionAtOffset,
  getResolvedConfig,
  getMapConfig,
  getSceneSettings,
  getTerrainTypes,
  getRegions,
  getHexData,
  setHexData,
  addHexNote,
  applyAutoVision,
} from "./tools/map-manager.js";

// ── Onboarding version ────────────────────────────────────────────────────────
// Bump this string when new onboarding content is added. Leave it alone for
// patch releases that don't introduce new guided features.
const ONBOARDING_VERSION = "0.6.1";

// ── Settings ──────────────────────────────────────────────────────────────────

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "hoursPerDay", {
    scope: "world", config: false, type: Number, default: 24,
  });
  game.settings.register(MODULE_ID, "minutesPerTurn", {
    scope: "world", config: false, type: Number, default: 10,
  });
  // Length of a "month" for tracker timers (co-timers.js), in days.
  game.settings.register(MODULE_ID, "daysPerMonth", {
    scope: "world", config: false, type: Number, default: 30,
  });

  // DEPRECATED: the turn tracker is now derived from game.time.worldTime in
  // tools/campaign-overview.js. Registration kept so existing world saves don't
  // emit a "missing setting" warning, but the value is no longer read or written.
  game.settings.register(MODULE_ID, "turnTrackerCount", {
    scope: "world", config: false, type: Number, default: 0,
  });
  // List of named countdown timers shown in the Tracker tab's right pane.
  // Shape: [{ id, name, duration, unit?, endsAt, paused, remainingSecsAtPause?, type?, light?, cleanedUp? }, …]
  // (legacy entries may carry remainingAtPause in turns instead of remainingSecsAtPause)
  game.settings.register(MODULE_ID, "trackerTimers", {
    scope: "world", config: false, type: Object, default: [],
  });
  // Saved timer presets (basic or light). Re-applied to any selected token(s).
  // Shape: [{ id, name, duration, unit?, type, light? }, …]
  game.settings.register(MODULE_ID, "trackerTimerPresets", {
    scope: "world", config: false, type: Object, default: [],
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
  // Layer visibility — GM column (client) / Players column (world); see
  // tools/layer-visibility.js.
  game.settings.register(MODULE_ID, "terrainVisible", {
    scope: "client", config: false, type: Boolean, default: false,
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
  game.settings.register(MODULE_ID, "fogVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "tagVisible", {
    scope: "client", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "tagVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: false,
  });
  // Tag route lines (movement tags with "Create Path" — roads, rivers).
  game.settings.register(MODULE_ID, "routeVisible", {
    scope: "client", config: false, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "routeVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: false,
  });
  // Tiles above the fog (Foundry tiles are otherwise hidden under our fog).
  game.settings.register(MODULE_ID, "tileVisible", {
    scope: "client", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "tileVisiblePlayers", {
    scope: "world", config: false, type: Boolean, default: false,
  });
  // Layers-menu column locks (GM interface state).
  game.settings.register(MODULE_ID, "layerLockGM", {
    scope: "client", config: false, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "layerLockPlayers", {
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
  game.settings.register(MODULE_ID, "campaignOverviewPos", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "explorationManagerPos", {
    scope: "client", config: false, type: Object, default: {},
  });
  // Collapsed paint-list sections in the Map / Exploration Manager panels,
  // keyed by section body id: { "cm-mm-terrain-body": true, … }.
  game.settings.register(MODULE_ID, "collapsedPanelSections", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "campaignJournalId", {
    scope: "world", config: false, type: String, default: "",
  });
  game.settings.register(MODULE_ID, "sessions", {
    scope: "world", config: false, type: Object, default: {},
  });
  // Completed sessions live in a separate setting so that every note write
  // (which re-serializes the whole active store) stops scaling with campaign
  // history. Sessions move between the two stores on complete/reopen.
  game.settings.register(MODULE_ID, "sessionsArchive", {
    scope: "world", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "campaignOverviewTabs", {
    scope: "client", config: false, type: Object, default: {},
  });
  game.settings.register(MODULE_ID, "schemaVersion", {
    scope: "world", config: false, type: Number, default: 0,
  });
  game.settings.register(MODULE_ID, "explorationTurnStart", {
    scope: "world", config: false, type: Number, default: 0,
  });
  game.settings.register(MODULE_ID, "onboardingVersion", {
    scope: "world", config: false, type: String, default: "",
  });
  // LEGACY MOVEMENT MIGRATION — one-time "have we shown the wizard?" flag.
  // Remove alongside tools/movement-config-migration.js in a future patch.
  game.settings.register(MODULE_ID, "movementMigrationPrompted", {
    scope: "world", config: false, type: Boolean, default: false,
  });
  // Visible mirror of the onboarding dialog's "Don't show" checkbox. Toggling
  // this propagates to onboardingVersion via onChange, so the GM can flip
  // between seeing and not seeing the popup without waiting for a version bump.
  game.settings.register(MODULE_ID, "suppressOnboarding", {
    name: "CM.Settings.SuppressOnboardingName",
    hint: "CM.Settings.SuppressOnboardingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: (value) => {
      const next = value ? ONBOARDING_VERSION : "";
      if (game.settings.get(MODULE_ID, "onboardingVersion") !== next) {
        game.settings.set(MODULE_ID, "onboardingVersion", next);
      }
    },
  });
  game.settings.register(MODULE_ID, "syncWithDynamicJournal", {
    name: "CM.Settings.SyncDJName", hint: "CM.Settings.SyncDJHint",
    scope: "world", config: true, type: Boolean, default: false,
  });
  // Calendar integration — when enabled, note timestamps use Foundry's native
  // calendar (game.time.calendar) for proper month/day/year dates instead of
  // the bare "Day N, HH:MM" form. See tools/calendar.js.
  game.settings.register(MODULE_ID, "calendarEnabled", {
    name: "CM.Settings.CalendarEnabledName", hint: "CM.Settings.CalendarEnabledHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => rerenderCampaignOverview(),
  });
  // Which calendar backend supplies date strings: Foundry's native calendar
  // (V14+) or Simple Calendar: Reborn's API (V13/V14). See tools/calendar.js
  // for the per-source formatting and feature-detect.
  game.settings.register(MODULE_ID, "calendarSource", {
    name: "CM.Settings.CalendarSourceName", hint: "CM.Settings.CalendarSourceHint",
    scope: "world", config: true, type: String, default: "foundry",
    choices: {
      foundry: "CM.Settings.CalendarSourceFoundry",
      "simple-calendar": "CM.Settings.CalendarSourceSimpleCalendar",
    },
    onChange: () => rerenderCampaignOverview(),
  });
  // ── Appearance (client scope — each player sets their own) ───────────────────
  // Percentage applied as CSS `zoom` on the module's panel roots, scaling
  // fonts, icons and chrome together. All pointer maths is converted through
  // tools/ui-scale.js, so drag/resize/anchoring stay correct at any scale.
  game.settings.register(MODULE_ID, "uiScale", {
    name: "CM.Settings.UiScaleName", hint: "CM.Settings.UiScaleHint",
    scope: "client", config: true, type: Number, default: 100,
    range: { min: 50, max: 200, step: 5 },
    onChange: () => applyUiScale(),
  });
  // "auto" follows Foundry's own colour scheme (core.uiConfig →
  // colorScheme.applications, falling back to prefers-color-scheme); light/dark
  // override it. See tools/theme.js.
  game.settings.register(MODULE_ID, "uiTheme", {
    name: "CM.Settings.UiThemeName", hint: "CM.Settings.UiThemeHint",
    scope: "client", config: true, type: String, default: "auto",
    choices: {
      auto:  "CM.Settings.UiThemeAuto",
      light: "CM.Settings.UiThemeLight",
      dark:  "CM.Settings.UiThemeDark",
    },
    onChange: () => applyTheme(),
  });

  // ── Settings menus ───────────────────────────────────────────────────────────
  game.settings.registerMenu(MODULE_ID, "setupWizard", {
    name:       "CM.Settings.SetupWizardName",
    label:      "CM.Settings.SetupWizardLabel",
    hint:       "CM.Settings.SetupWizardHint",
    icon:       "fa-solid fa-wand-magic-sparkles",
    type:       SetupWizardApp,
    restricted: true,
  });
  game.settings.registerMenu(MODULE_ID, "campaignConfiguration", {
    name:       "CM.Settings.CampaignConfiguration",
    label:      "CM.CampaignOverview.ConfigureButton",
    hint:       "CM.CampaignOverview.ConfigureHint",
    icon:       "fa-solid fa-book-open",
    type:       CampaignConfigApp,
    restricted: true,
  });
  game.settings.registerMenu(MODULE_ID, "partyConfiguration", {
    name:       "CM.Settings.PartyConfiguration",
    label:      "CM.Settings.PartyConfigurationLabel",
    hint:       "CM.Settings.PartyConfigurationHint",
    icon:       "fa-solid fa-users",
    type:       PartyConfigApp,
    restricted: true,
  });
  // Escape hatch for a Campaign Overview window dragged out of the visible
  // viewport (and thus persisted somewhere unreachable). Lives in Module
  // Settings rather than a keybinding — this is a rare recovery action, not
  // something worth binding to a key, and it's more discoverable here.
  game.settings.registerMenu(MODULE_ID, "resetCampaignOverviewPosition", {
    name:       "CM.Settings.ResetCampaignOverviewPositionName",
    label:      "CM.Settings.ResetCampaignOverviewPositionLabel",
    hint:       "CM.Settings.ResetCampaignOverviewPositionHint",
    icon:       "fa-solid fa-arrows-to-dot",
    type:       ResetCampaignOverviewPositionApp,
    restricted: true,
  });
  // ── Keybindings ─────────────────────────────────────────────────────────────
  game.keybindings.register(MODULE_ID, "toggleCampaignOverview", {
    name: "CM.Keybinding.ToggleCampaignOverview",
    editable: [{ key: "KeyF", modifiers: ["Control"] }],
    restricted: true,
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

// Extracted helper — avoids repeating the long dependency object everywhere.
function _startTracker() {
  startTracker({
    getTerrainAtPoint, getRegionAtPoint, getResolvedConfig, getMapConfig, getSceneSettings,
    getMovementRemaining: () => {
      const p = getActiveParty();
      if (!p) return null;
      return _partyMovementCache.has(p.id) ? _partyMovementCache.get(p.id) : (getParties()[p.id]?.movementRemaining ?? null);
    },
    // The overland `updateToken` handler already sends a merged hex/region/
    // terrain/distance/movement/Undo card for GM-triggered tracked party
    // moves — skip the generic info card for those so it isn't duplicated.
    isOverlandTrackedMove: (actorId) => {
      if (!game.user.isGM) return false;
      if (!_isOverlandScene()) return false;
      if ((getMapConfig()?.movementType ?? "untracked") !== "overland") return false;
      const party = getActiveParty();
      if (!party) return false;
      return party.members?.includes(actorId) || party.partyTokenId === actorId;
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
      "encounters": {
        name:    "encounters",
        title:   game.i18n.localize("CM.Controls.Encounters"),
        icon:    "fa-solid fa-eye cm-tool-encounters",
        order:   6,
        button:  true,
        visible: game.user.isGM,
        onChange: (event) => {
          // Foundry V13 passes the click event; fall back to a DOM lookup if not.
          const anchor = event?.currentTarget
            ?? document.querySelector('[data-tool="encounters"]')
            ?? null;
          toggleEncountersPopup(anchor);
        },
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

// Campaign Journal creation and the first-run experience now live in the Setup
// Wizard (tools/setup-wizard.js) — ensureCampaignJournal / showSetupWizard.

Hooks.once("ready", async () => {
  console.debug("SCM | Ready.");

  // Appearance — stamp the theme class and UI scale before any panel opens,
  // then watch <body> for Foundry theme changes (core fires no hook, and its
  // settings form live-previews without persisting; see tools/theme.js).
  applyTheme();
  initThemeWatcher();
  applyUiScale();

  // Expose public API for other modules
  game.modules.get(MODULE_ID).api = {
    // ── Session ──────────────────────────────────────────────────────────────
    addSessionNote,
    getActiveSession,
    // ── Party ────────────────────────────────────────────────────────────────
    getActiveParty,
    getActivePartyId,
    getParties,
    // ── Map queries ──────────────────────────────────────────────────────────
    getTerrainAtPoint,
    getTerrainAtOffset,
    getRegionAtPoint,
    getRegionAtOffset,
    getTerrainTypes,
    getRegions,
    getResolvedConfig,
    getSceneSettings,
    getMapConfig,
    // ── Hex data ─────────────────────────────────────────────────────────────
    getHexData,
    setHexData,
    addHexNote,
  };

  await runMigrationsIfNeeded();
  if (game.user.isGM) {
    const stored = game.settings.get(MODULE_ID, "onboardingVersion");
    // Keep the visible "suppress" toggle in sync with reality. After a version
    // bump, a stale-true visible toggle would be confusing while the popup
    // returns; pulling it back to false also clears the stored version via
    // its onChange cascade, so all paths agree.
    const actuallySuppressed = (stored === ONBOARDING_VERSION);
    if (game.settings.get(MODULE_ID, "suppressOnboarding") !== actuallySuppressed) {
      await game.settings.set(MODULE_ID, "suppressOnboarding", actuallySuppressed);
    }
    // First-run (or after an ONBOARDING_VERSION bump) setup wizard — only the
    // primary GM prompts, to avoid duplicate popups in multi-GM worlds. It
    // handles Campaign Journal creation itself (Create button / Finish safety
    // net), so there's no separate auto-create here.
    if (stored !== ONBOARDING_VERSION && game.users.activeGM?.id === game.user.id) {
      await showSetupWizard();
    }
    // One-time per-actor-type movement migration wizard (legacy — removable).
    await maybePromptMovementMigration();
  }
  _prevActivePartyId = getActivePartyId();
  // syncExplorationTurnStart guards against pre-ready writes; call again now that game is ready
  // to handle the initial-load case where canvasReady fires before ready.
  if (_isExplorationScene()) syncExplorationTurnStart();
  if (_isOverlandScene()) { game.settings.set(MODULE_ID, "trackerActive", true); _startTracker(); }
  startEncounterWatcher({
    getResolvedConfig,
    getResolvedExplorationConfig,
    getSceneSettings,
    getEntityAtPoint,
    getZones,
    getRooms,
    getActiveParty,
  });
});

// ── Canvas hooks ──────────────────────────────────────────────────────────────

Hooks.on("updateWorldTime", (worldTime) => {
  onUpdateWorldTimeExploration(worldTime);
});

// Combat mode stays on while ANY combat in the world is started — checking only
// game.combat (the viewed combat) would drop us out when an inactive combat ends.
const _anyCombatActive = () => game.combats?.contents.some(c => c.started) ?? false;

Hooks.on("combatStart", () => {
  if (_isExplorationScene()) setCombatMode(true);
});

Hooks.on("deleteCombat", () => {
  if (_isExplorationScene()) setCombatMode(_anyCombatActive());
});

Hooks.on("combatEnd", () => {
  if (_isExplorationScene()) setCombatMode(_anyCombatActive());
});

// Drag-HUD throttle: refreshToken fires every animation frame during a drag,
// but the HUD (path measurement + DOM + PIXI line) only needs ~20Hz. Committed
// movement values come from preUpdateToken/updateToken, never from this hook.
let _mvHudLastTick = 0;

Hooks.on("refreshToken", (token) => {
  if (!_isExplorationScene() || getExplorationMovementType() !== "tracked") return;

  // Only act on preview (dragged) clones — real tokens are not in canvas.tokens.preview
  if (!canvas.tokens?.preview?.children?.includes(token)) return;

  if (performance.now() - _mvHudLastTick < 50) return;
  _mvHudLastTick = performance.now();

  const original = token._original;
  if (!original) return;
  const actor = original.document?.actor;
  if (!actor) return;

  const party = _resolveTrackedParty(actor);
  if (!party) return;

  const gs   = canvas.grid.size;
  const w    = token.document.width  * gs;
  const h    = token.document.height * gs;
  const from = _tokenPreMoveCenter.get(original.document.id)
    ?? { x: original.document.x + w / 2, y: original.document.y + h / 2 };
  const toCX = token.document.x + w / 2;
  const toCY = token.document.y + h / 2;

  // Read the drag context's foundPath — Foundry's own computed path including all
  // Ctrl+drag waypoints and pathfinding intermediate steps.
  let dist = 0;
  let pathPoints = [from, { x: toCX, y: toCY }];
  try {
    const context = canvas.tokens._draggedToken
      ?.mouseInteractionManager?.interactionData?.contexts?.[original.document.id];
    if (context?.foundPath?.length >= 2) {
      dist = original.measureMovementPath(context.foundPath).distance;
      // Waypoints are top-left positions — sample tag fields at token centres.
      pathPoints = context.foundPath.map(p => ({ x: p.x + w / 2, y: p.y + h / 2 }));
    } else {
      dist = canvas.grid.measurePath([from, { x: toCX, y: toCY }])?.distance ?? 0;
    }
  } catch { dist = 0; }

  // Out of combat, Movement Override tag fields change the cost: scale the
  // measured distance by the path's cost/distance ratio. Overlapping fields
  // (resolved by the GM on commit) preview at their costliest and show "?".
  let needsChoice = false;
  if (!isInCombatMode() && dist > 0) {
    const action = token.document.movementAction ?? original.document.movementAction;
    const mv     = explorationPathCost(pathPoints, action);
    if (mv.distance > 0) dist *= mv.cost / mv.distance;
    needsChoice = mv.overlaps.length > 0;
  }

  let budgetMax, budgetRemaining, wouldExceed;
  if (isInCombatMode()) {
    const cfg          = getPartyConfig();
    const mode         = getActiveParty()?.movementModes?.[actor.id] ?? "walking";
    // `mode` decides which actor drives the stat (mount actor vs the actor
    // itself); the combat formula (or its per-type fixed-max override) comes
    // from that actor's TYPE config via resolveMovementField.
    const statActor    = isWalkingMode(mode) ? actor : (game.actors.get(mode) ?? actor);
    const rawMax       = resolveMovementField(cfg, statActor, "combat") ?? 0;
    budgetMax       = rawMax > 0 ? rawMax : null;
    budgetRemaining = budgetMax;   // no "used" tracking in combat mode
    wouldExceed     = false;
  } else if (party.partyTokenId === actor.id) {
    // Party token: HUD reflects the whole-party budget (slowest member's remaining).
    const b = getPartyTokenExplBudget(party);
    budgetMax       = b.max > 0 ? b.max : null;
    budgetRemaining = budgetMax !== null ? (b.remaining - dist) : null;
    wouldExceed     = budgetMax !== null && dist > b.remaining;
  } else {
    const entry   = resolveExplMax(actor.id);
    budgetMax       = entry.max > 0 ? entry.max : null;
    budgetRemaining = budgetMax !== null ? (entry.max - entry.used - dist) : null;
    wouldExceed     = budgetMax !== null && dist > (entry.max - entry.used);
  }

  // Position HUD at upper-right corner of the dragged token
  const hud    = _ensureMvHud();
  // _canvasToScreen returns viewport pixels; the HUD carries `zoom`, so
  // convert into its own space (see tools/ui-scale.js).
  const screen = _canvasToScreen(token.document.x + w, token.document.y);
  hud.style.left    = `${toPanelSpace(screen.x + 4)}px`;
  hud.style.top     = `${toPanelSpace(screen.y)}px`;
  hud.style.display = "block";
  hud.className     = wouldExceed ? "cm-mv-hud--over" : "";

  if (budgetMax !== null) {
    const afterRemaining = isInCombatMode()
      ? (budgetMax - dist)
      : budgetRemaining;
    hud.textContent = `(${Math.round(afterRemaining)}/${fmtExplDist(budgetMax)})${needsChoice ? " ?" : ""}`;
  } else {
    hud.textContent = `−${fmtExplDist(dist)} ft${needsChoice ? " ?" : ""}`;
  }

  // Draw drag line
  const line = _ensureMvLine();
  line.clear();
  line.lineStyle(2, wouldExceed ? 0xff4444 : 0xaaaaff, wouldExceed ? 0.85 : 0.55);
  line.moveTo(from.x, from.y);
  line.lineTo(toCX, toCY);
});

// Hide movement HUD on any pointer release — covers cancelled drags where updateToken never fires.
// For committed moves updateToken already hid it; calling _hideMvHud twice is harmless.
document.addEventListener("pointerup", () => requestAnimationFrame(_hideMvHud), { capture: true });

// Foundry core's ApplicationV2#bringToFront() only compares against its own
// private static z-index counter — it never looks at the live DOM, so it has no
// way to know our hand-rolled panels (Campaign Overview, Map Manager, …) exist.
// That makes a real Foundry window (journal, actor sheet, item sheet…) fail to
// re-focus above one of our panels even when Foundry believes it just brought
// itself to top. Route real Foundry windows through the same DOM-driven
// bringToFront() our panels use, so every window shares one stacking order.
//
// Bubble phase is required, not capture: each ApplicationV2 frame binds its own
// pointerdown listener directly on itself with {capture: true} (see
// ApplicationV2#_attachFrameListeners), which stomps style.zIndex with its
// private counter during the capture pass. A capture-phase listener here would
// fire first (document is outside the frame in the capture path) and just get
// overwritten a moment later. Bubble only starts once capture has fully finished,
// so listening on bubble guarantees our write happens last and sticks.
document.addEventListener("pointerdown", (e) => {
  const appRoot = e.target.closest?.(".app, .application");
  if (appRoot) bringToFront(appRoot, PANEL_SELECTORS);
});

// Hides the raw game canvas the instant a new Overland scene begins loading
// — before Foundry has even started drawing its own background texture —
// and only reveals it again once our fog overlay is confirmed drawn on top,
// in the canvasReady handler below. Closes the residual "brief flash of the
// raw map" gap that reordering canvasReady alone couldn't fix, since that
// gap lives in Foundry's own canvasInit → canvasReady pipeline, which runs
// before our code does.
let _fogCurtainActive   = false;
let _fogCurtainFallback = null;

Hooks.on("canvasInit", () => {
  clearTimeout(_fogCurtainFallback);
  _fogCurtainActive = _isOverlandScene() && !!getMapConfig()?.fogEnabled;
  if (!_fogCurtainActive) return;

  const view = canvas.app?.view;
  if (!view) { _fogCurtainActive = false; return; }
  view.style.transition    = "none";   // hide must be instant, not faded
  view.style.opacity       = "0";
  view.style.pointerEvents = "none";

  // Safety net: never leave the canvas stuck hidden if canvasReady never
  // fires, or throws before reaching the reveal below.
  _fogCurtainFallback = setTimeout(_revealFogCurtain, 5000);
});

function _revealFogCurtain() {
  if (!_fogCurtainActive) return;
  _fogCurtainActive = false;
  clearTimeout(_fogCurtainFallback);
  // Double rAF: the first lets the browser process the fog draw that
  // renderFogOverlay() just scheduled; by the second, PIXI's ticker has
  // actually painted a frame that includes it, so fading back in is safe.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const view = canvas.app?.view;
    if (!view) return;
    view.style.transition    = "opacity 180ms ease";
    view.style.opacity       = "";
    view.style.pointerEvents = "";
    setTimeout(() => { view.style.transition = ""; }, 200); // don't leave a permanent transition on Foundry's canvas
  }));
}

Hooks.on("canvasReady", async () => {
  destroyMapGfx();           // null zombie refs first (try-catch safe)
  destroyExplorationPainter();
  closeMapManagerUI();       // cursorGfx is null now, so clearCursorPreview() is a no-op
  initMapGfx();
  initExplorationPainter();
  restoreGmVisibility();
  // Fog must be redrawn immediately after initMapGfx() creates a fresh, empty
  // fog container — anything async (e.g. the migrateIfNeeded() await below)
  // between "blank container attached" and "fog drawn" is a window where the
  // map briefly renders fully revealed. Keep this pair synchronous and adjacent.
  MM.fogVisible = game.settings.get(MODULE_ID, "fogVisible");
  try {
    renderFogOverlay();
  } finally {
    _revealFogCurtain();
  }
  renderExplorationPaint();
  clearExplorationMovementCache();
  _hideMvHud();
  if (_isExplorationScene()) {
    // Pre-populate every token's center position so updateToken can compute accurate
    // move distances on all clients, not just the one that initiated the move.
    const gs = canvas.grid.size;
    for (const td of canvas.scene?.tokens?.contents ?? []) {
      _tokenPreMoveCenter.set(td.id, {
        x: td.x + td.width  * gs / 2,
        y: td.y + td.height * gs / 2,
      });
    }
    syncExplorationTurnStart();
  }

  setCombatMode(_isExplorationScene() && _anyCombatActive());

  await migrateIfNeeded();

  const mmEnabled = _isOverlandScene();
  applyLayerVisibility();   // terrain / region / fog per GM or Players column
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
  renderTagOverlay();
  renderHexConfigOverlay();
  refreshPanelLists();
  ui.controls.render({ reset: true }); // rebuild controls so map-manager visibility reflects this scene
  initMapCornerButton();
  preloadSceneJournals();
});

/**
 * Load every compendium journal this scene links (hex journal, journal-type
 * Additional Sources, tag Additional Source effects) so the synchronous
 * lookups — page lists, Configure Hex, tag editor — can see them. World
 * journals need nothing. Fires "cm:journalsLoaded" so open views re-render.
 */
async function preloadSceneJournals() {
  const scene = canvas.scene;
  if (!scene) return;
  const refs = new Set();
  const mapCfg  = scene.getFlag(MODULE_ID, "mapConfig") ?? {};
  const explCfg = scene.getFlag(MODULE_ID, "explorationConfig") ?? {};
  refs.add(mapCfg.hexJournalId);
  for (const cfg of [mapCfg, explCfg]) {
    for (const src of cfg.additionalSources ?? []) if (src?.type === "journal") refs.add(src.journalId);
  }
  for (const tag of Object.values(scene.getFlag(MODULE_ID, "tagTypes") ?? {})) {
    for (const fx of tag?.data?.effects ?? []) {
      if (fx?.type === "source" && fx.sourceType !== "pdf") { refs.add(fx.journalId); refs.add(fx.defaultPageUuid); }
    }
  }
  const compendium = [...refs].filter(isCompendiumRef);
  if (!compendium.length) return;
  await Promise.all(compendium.map(ref => loadJournalDoc(ref)));
  Hooks.callAll("cm:journalsLoaded");
}

// ── Tiles above fog (Layers → Tiles) ──────────────────────────────────────────
// Keep the tile copies drawn above the fog in step with the real tiles.
for (const hook of ["createTile", "updateTile", "deleteTile", "refreshTile"]) {
  Hooks.on(hook, () => scheduleTileMirror());
}

// ── Map corner button (test) ──────────────────────────────────────────────────
// Tracks the map every frame on the canvas ticker (see map-corner-button.js).
// Padding / size changes redraw the canvas (→ canvasReady), so only the
// scene-enabled flag needs its own re-init here.
Hooks.on("canvasTearDown", () => destroyMapCornerButton());
Hooks.on("cm:uiScaleChanged", () => schedulePositionMapCornerButton());
window.addEventListener("resize", () => schedulePositionMapCornerButton());
Hooks.on("updateScene", (scene, changes) => {
  if (scene.id !== canvas.scene?.id) return;
  if (changes.flags?.[MODULE_ID]?.sceneSettings !== undefined) initMapCornerButton();
  // Newly linked compendium journals (Map Config / Exploration Config / tag effects).
  const mf = changes.flags?.[MODULE_ID] ?? {};
  if (mf.mapConfig !== undefined || mf.explorationConfig !== undefined || mf.tagTypes !== undefined) preloadSceneJournals();
});

Hooks.on("updateScene", (scene, changes) => {
  if (scene.id !== canvas.scene?.id) return;
  if (!changes.flags?.[MODULE_ID]) return;
  if (MM._isPainting) return;
  renderTerrainOverlay();
  renderRegionOverlay();
  renderTagOverlay();
  renderFogOverlay();
  refreshPanelLists();
  const mf = changes.flags[MODULE_ID];
  if (mf.explorationZoneCells !== undefined || mf.explorationLocationCells !== undefined
      || mf.explorationTagCells !== undefined) {
    reloadExplorationPaintFromFlags();
  }
  if (mf.tagTypes !== undefined) {
    // Tag renamed / recolored / deleted — redraw exploration tag fields.
    renderExplorationPaint();
    refreshExplorationTagList();
  }
  if (EXPLORATION_LAYER_FLAG_KEYS.some(k => mf[k] !== undefined)) {
    restoreGmVisibility();
    refreshPaintVisibility();
    refreshLayersMenu();
  }
  if (changes.flags[MODULE_ID].sceneSettings !== undefined) {
    const mmEnabled = _isOverlandScene();
    applyLayerVisibility();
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

// Layer visibility settings changed: players re-apply the GM-controlled world
// (Players column) toggles; GMs just refresh an open Layers menu.
Hooks.on("updateSetting", (setting) => {
  if (!LAYER_SETTING_KEYS.has(setting.key)) return;
  if (game.user.isGM) refreshLayersMenu();
  else applyLayerVisibility();
});

// When the active party changes: swap party tokens on the scene (overland only),
// then re-render fog and overlays since fog status is party-specific.
Hooks.on("updateSetting", async (setting) => {
  if (setting.key !== `${MODULE_ID}.activePartyId`) return;

  const newPartyId = setting.value ?? "";
  const oldPartyId = _prevActivePartyId;
  _prevActivePartyId = newPartyId;

  if (_isOverlandScene() && game.user.isGM && oldPartyId !== newPartyId) {
    // Land any queued movement/position patches before we read + rewrite the
    // parties blob, so the outgoing party's state isn't lost to a stale read.
    await flushPartyPatches();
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

  // Find-or-create this module's section in the shared "Sandbox" tab. Returns
  // the fieldset only on fresh creation; null once it already exists (so we
  // populate unconditionally without duplicating fields on re-render).
  const section = getSandboxSceneSection(app, root, {
    moduleId: MODULE_ID,
    legend:   game.modules.get(MODULE_ID)?.title ?? game.i18n.localize("CM.SceneConfig.Title"),
  });
  if (!section) return;

  const ss        = scene.getFlag(MODULE_ID, "sceneSettings") ?? {};
  const enabled   = !!ss.enabled;
  const sType     = ss.sceneType                ?? "overland";
  const movLims   = ss.movementLimits           ?? "untracked";
  const exMovLims = ss.explorationMovementLimits ?? "untracked";
  const btnLoc    = ss.layersButtonLocation      ?? "top-left";
  const btnLocOpt = (v, key) =>
    `<option value="${v}" ${btnLoc === v ? "selected" : ""}>${game.i18n.localize(`CM.SceneConfig.${key}`)}</option>`;

  // Inputs are named flags.<moduleId>.sceneSettings.<key> so DocumentSheetV2
  // persists them straight into the scene's flags on submit — no custom save
  // handler. The stored shape is unchanged, so all consumers keep working.
  const F = `flags.${MODULE_ID}.sceneSettings`;
  section.insertAdjacentHTML("beforeend", `
    <div class="form-group">
      <label>${game.i18n.localize("CM.SceneConfig.EnableMapManager")}</label>
      <div class="form-fields">
        <label class="checkbox">
          <input type="checkbox" name="${F}.enabled" ${enabled ? "checked" : ""}>
        </label>
      </div>
    </div>
    <div class="cm-ss-body" ${enabled ? "" : 'style="display:none"'}>
      <div class="form-group">
        <label>${game.i18n.localize("CM.SceneConfig.SceneType")}</label>
        <div class="form-fields">
          <select name="${F}.sceneType">
            <option value="overland"    ${sType === "overland"    ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.SceneTypeOverland")}</option>
            <option value="exploration" ${sType === "exploration" ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.SceneTypeExploration")}</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>${game.i18n.localize("CM.SceneConfig.LayersButtonLocation")}</label>
        <div class="form-fields">
          <select name="${F}.layersButtonLocation">
            ${btnLocOpt("top-left",     "LayersButtonTopLeft")}
            ${btnLocOpt("top-right",    "LayersButtonTopRight")}
            ${btnLocOpt("bottom-left",  "LayersButtonBottomLeft")}
            ${btnLocOpt("bottom-right", "LayersButtonBottomRight")}
            ${btnLocOpt("hidden",       "LayersButtonHidden")}
          </select>
        </div>
        <p class="hint">${game.i18n.localize("CM.SceneConfig.LayersButtonLocationHint")}</p>
      </div>
      <div class="cm-ss-overland" ${sType !== "overland"   ? 'style="display:none"' : ""}>
        <div class="form-group">
          <label>${game.i18n.localize("CM.SceneConfig.MovementLimits")}</label>
          <div class="form-fields">
            <select name="${F}.movementLimits">
              <option value="untracked" ${movLims === "untracked" ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsUntracked")}</option>
              <option value="tracked"   ${movLims === "tracked"   ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsTracked")}</option>
            </select>
          </div>
        </div>
      </div>
      <div class="cm-ss-exploration" ${sType !== "exploration" ? 'style="display:none"' : ""}>
        <div class="form-group">
          <label>${game.i18n.localize("CM.SceneConfig.MovementLimits")}</label>
          <div class="form-fields">
            <select name="${F}.explorationMovementLimits">
              <option value="untracked" ${exMovLims === "untracked" ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsUntracked")}</option>
              <option value="tracked"   ${exMovLims === "tracked"   ? "selected" : ""}>${game.i18n.localize("CM.SceneConfig.MovementLimitsTracked")}</option>
            </select>
          </div>
        </div>
      </div>
    </div>`);

  // Client-side show/hide wiring, scoped to our section.
  const enabledCb = section.querySelector(`[name="${F}.enabled"]`);
  const typeEl    = section.querySelector(`[name="${F}.sceneType"]`);
  const body      = section.querySelector(".cm-ss-body");
  const ovEl      = section.querySelector(".cm-ss-overland");
  const exEl      = section.querySelector(".cm-ss-exploration");
  enabledCb?.addEventListener("change", () => {
    body.style.display = enabledCb.checked ? "" : "none";
  });
  typeEl?.addEventListener("change", () => {
    ovEl.style.display = typeEl.value === "overland"    ? "" : "none";
    exEl.style.display = typeEl.value === "exploration" ? "" : "none";
  });
});

// ── Movement cache ────────────────────────────────────────────────────────────
// Keyed by partyId. Authoritative for the session; party.movementRemaining is
// the persistent store (in the "parties" world setting). Cleared on cm:partyRest.

const _partyMovementCache = new Map();

// ── Party-write coalescer ─────────────────────────────────────────────────────
// A single overland party move can hit two updateToken handlers (movement
// deduction + auto-vision position tracking), each of which used to issue its
// own full "parties" settings.set. Patches are merged per party and flushed in
// one write ~100ms after the last patch. _partyMovementCache stays the
// in-session authority for movementRemaining; the flush reads it last so a
// queued tokenGridPos can never stomp a concurrent deduction.

const _pendingPartyPatches = new Map();   // partyId → merged patch object
let _partyFlushTimer = null;

function queuePartyPatch(partyId, patch) {
  _pendingPartyPatches.set(partyId, { ..._pendingPartyPatches.get(partyId), ...patch });
  clearTimeout(_partyFlushTimer);
  _partyFlushTimer = setTimeout(flushPartyPatches, 100);
}

async function flushPartyPatches() {
  clearTimeout(_partyFlushTimer);
  _partyFlushTimer = null;
  if (!_pendingPartyPatches.size) return;
  const patches = new Map(_pendingPartyPatches);
  _pendingPartyPatches.clear();

  const allParties = foundry.utils.deepClone(getParties());
  let changed = false;
  for (const [partyId, patch] of patches) {
    if (!allParties[partyId]) continue;
    Object.assign(allParties[partyId], patch);
    // Movement cache is authoritative in-session — apply it last.
    if (_partyMovementCache.has(partyId)) {
      allParties[partyId].movementRemaining = _partyMovementCache.get(partyId);
    }
    changed = true;
  }
  if (changed) await saveParties(allParties);
}

// Tracks the active party ID from the previous tick so we know which party we
// are switching *away from* when activePartyId changes.
let _prevActivePartyId = "";

Hooks.on("cm:partyRest", (partyId) => {
  _partyMovementCache.delete(partyId);
  // Drop any queued pre-rest movement patch so a pending flush can't overwrite
  // the freshly-reset value (tokenGridPos, if queued, is still valid).
  const pending = _pendingPartyPatches.get(partyId);
  if (pending && "movementRemaining" in pending) {
    delete pending.movementRemaining;
    if (!Object.keys(pending).length) _pendingPartyPatches.delete(partyId);
  }
});

// Manual +/- overland-movement adjustment — mirrors cm:partyRest's cache
// invalidation so the in-session _partyMovementCache doesn't clobber the
// adjustment on the next hex move.
Hooks.on("cm:partyMovementAdjusted", (partyId) => {
  _partyMovementCache.delete(partyId);
  const pending = _pendingPartyPatches.get(partyId);
  if (pending && "movementRemaining" in pending) {
    delete pending.movementRemaining;
    if (!Object.keys(pending).length) _pendingPartyPatches.delete(partyId);
  }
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

// ── Exploration movement tracking ─────────────────────────────────────────────
// Pending exploration exceed-limit prompts: key -> { tokenId, changes }
const _explPendingMoves = new Map();
// Token IDs whose next exploration preUpdateToken check should be skipped (Allow button)
const _explMoveAllowed  = new Set();
// Pre-computed move distance from preUpdateToken (tokenId → distance).
// Consumed by updateToken on the initiating client so we don't need to
// re-derive the old position from tokenDoc (which is already updated there).
const _explPreMoveDist  = new Map();

// ── Movement preview HUD ──────────────────────────────────────────────────────
let _mvHudEl   = null;   // DOM div shown near cursor during drag
let _mvLineGfx = null;   // PIXI.Graphics drag line on canvas.interface

function _ensureMvHud() {
  if (!_mvHudEl) {
    _mvHudEl = document.createElement("div");
    _mvHudEl.id = "cm-mv-hud";
    _mvHudEl.style.display = "none";
    document.body.appendChild(_mvHudEl);
  }
  return _mvHudEl;
}

function _ensureMvLine() {
  if (!_mvLineGfx || _mvLineGfx.destroyed) {
    _mvLineGfx = new PIXI.Graphics();
    (canvas.interface ?? canvas.stage).addChild(_mvLineGfx);
  }
  return _mvLineGfx;
}

function _hideMvHud() {
  if (_mvHudEl) _mvHudEl.style.display = "none";
  if (_mvLineGfx && !_mvLineGfx.destroyed) _mvLineGfx.clear();
  _mvHudLastTick = 0;   // next drag's first frame renders immediately
}

function _canvasToScreen(x, y) {
  const t = canvas.stage.worldTransform;
  return { x: t.a * x + t.c * y + t.tx, y: t.b * x + t.d * y + t.ty };
}

/**
 * Exploration movement cost of a pending update (tokenDoc still at its old
 * position): distance, modified by any Movement Override tag fields crossed
 * (see movement-effects.js). `chosen` resolves overlapping fields.
 */
function _explMoveCost(tokenDoc, changes, options, chosen = null) {
  const gs   = canvas.grid.size;
  const from = { x: tokenDoc.x + tokenDoc.width  * gs / 2, y: tokenDoc.y + tokenDoc.height * gs / 2 };
  const to   = { x: (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2, y: (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2 };
  return explorationPathCost([from, to], getMoveAction(tokenDoc, changes, options), chosen);
}

/**
 * Overlapping Movement Override fields on an exploration move: the GM picks
 * which one governs the overlap. A GM mover gets a dialog; a player's move is
 * held and the GM is whispered a card with one button per option. The choice
 * travels in the re-issued update's options (cmMoveEffect) so every client's
 * deduction agrees.
 */
async function _requestExplOverlapChoice(tokenDoc, changes, options, move) {
  const xy   = { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y };
  const opts = move.overlaps.map(id => ({
    id, label: move.effects[id] ?? id,
    cost: _explMoveCost(tokenDoc, changes, options, id).cost,
  }));
  if (game.user.isGM) {
    const choice = await promptMovementChoice({
      title:   game.i18n.format("CM.Movement.OverlapTitle", { name: tokenDoc.name }),
      hint:    game.i18n.localize("CM.Movement.OverlapHint"),
      options: opts,
      fmt:     fmtExplDist,
    });
    if (choice) await tokenDoc.update(xy, { cmMoveEffect: choice });
    return;
  }
  ui.notifications.info(game.i18n.localize("CM.Movement.WaitingForGm"));
  const btns = opts.map(o => `<button data-cm-move-effect="${o.id}" data-scene="${tokenDoc.parent.id}"
      data-token="${tokenDoc.id}" data-x="${xy.x}" data-y="${xy.y}"
      style="padding:2px 10px;background:#1a2a3a;border:1px solid #3a5a7a;color:#8bb0d7;border-radius:3px;cursor:pointer;">
      ${escHtml(o.label)} — ${fmtExplDist(o.cost)}</button>`).join("");
  ChatMessage.create({
    content: `<div style="border:1px solid #3a5a7a;border-radius:6px;padding:6px 10px;background:#0f1620;font-size:12px;line-height:1.8;color:#aaa;">
      <b style="color:#7ab0dd;">${game.i18n.format("CM.Movement.OverlapTitle", { name: escHtml(tokenDoc.name) })}</b>
      <div>${game.i18n.localize("CM.Movement.OverlapHint")}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:5px;">${btns}</div>
    </div>`,
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
  });
}

/**
 * Overland route choice for a tracked party move: standard terrain or any
 * qualifying Movement Override route (Road / River). The chosen route rides
 * in the re-issued update's options (cmMoveRoute) to the GM's deduction.
 */
async function _promptOverlandRoute(tokenDoc, changes, routes) {
  const choice = await promptMovementChoice({
    title:   game.i18n.format("CM.Movement.RouteTitle", { name: tokenDoc.name }),
    hint:    game.i18n.localize("CM.Movement.RouteHint"),
    options: routes,
  });
  if (!choice) return;
  if (choice !== "standard") {
    const route = routes.find(r => r.id === choice);
    ChatMessage.create({
      content: `<div style="font-size:12px;">${game.i18n.format("CM.Movement.TravelsVia", {
        name: escHtml(tokenDoc.name), label: escHtml(route?.label ?? ""),
        cost: roundCost(route?.cost ?? 0), standard: roundCost(routes[0].cost),
      })}</div>`,
      speaker: ChatMessage.getSpeaker({ token: tokenDoc }),
    });
  }
  await tokenDoc.update({ x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y }, { cmMoveRoute: choice });
}


// Unique grid offsets along the move line (shared with movement-effects.js).
const _getHexesBetween = hexPathBetween;

// Store token centers just before each move so we can compute the full path.
const _tokenPreMoveCenter = new Map();

/** Returns the active party if `actor` is tracked by it (roster member or the
 *  designated party token), else null. */
function _resolveTrackedParty(actor) {
  const party = getActiveParty();
  const tracked = actor && party && (party.members?.includes(actor.id) || party.partyTokenId === actor.id);
  return tracked ? party : null;
}

Hooks.on("preUpdateToken", (tokenDoc, changes, options = {}) => {
  if (changes.x === undefined && changes.y === undefined) return;

  // Undo return trips bypass everything
  if (_moveBypass.has(tokenDoc.id)) return;

  // ── Exploration movement limit check (all users) ───────────────────────────
  if (_isExplorationScene() && getExplorationMovementType() === "tracked") {
    // Capture old center before any early-return (including the combat-mode one
    // below) — updateToken on ALL clients needs this because tokenDoc.x/y is
    // already new by the time that hook fires, and it must stay accurate even
    // during combat so the first post-combat move doesn't measure the entire
    // distance traveled while combat suspended tracking.
    const _preGs = canvas.grid.size;
    _tokenPreMoveCenter.set(tokenDoc.id, {
      x: tokenDoc.x + tokenDoc.width  * _preGs / 2,
      y: tokenDoc.y + tokenDoc.height * _preGs / 2,
    });

    if (isInCombatMode()) return;

    const actor = tokenDoc.actor;
    const party = _resolveTrackedParty(actor);
    if (party) {

      if (_explMoveAllowed.has(tokenDoc.id)) { _explMoveAllowed.delete(tokenDoc.id); return; }

      // Movement cost = distance modified by any Movement Override tag fields
      // crossed. Overlapping fields need the GM to pick one first.
      const move = _explMoveCost(tokenDoc, changes, options, options.cmMoveEffect ?? null);
      if (move.overlaps.length && !options.cmMoveEffect) {
        _requestExplOverlapChoice(tokenDoc, changes, options, move);
        return false;
      }
      const dist = move.cost;
      if (dist > 0) {
        const entry   = resolveExplMax(actor.id);
        const newUsed = entry.used + dist;

        // The party token is gated on the whole party: it can only travel as far
        // as its most-constrained member (smallest remaining). Everyone else is
        // gated on their own budget.
        const isPartyToken = party.partyTokenId === actor.id;
        const budget       = isPartyToken ? getPartyTokenExplBudget(party) : null;
        const overBudget   = isPartyToken
          ? (budget.max > 0 && dist > budget.remaining)
          : (entry.max  > 0 && newUsed > entry.max);

        // Hard block: always cancel; only GM sees the Allow/Cancel prompt.
        // Players are silently blocked — they never get the override option.
        if (overBudget) {
          if (game.user.isGM) {
            const label     = game.i18n.localize("CM.ExplorationMovement.WarningTitle");
            const remaining = fmtExplDist(isPartyToken
              ? budget.remaining
              : Math.max(0, entry.max - entry.used));
            const tokLabel  = isPartyToken
              ? game.i18n.format("CM.ExplorationMovement.PartyTokenLimitedBy", { name: budget.limiting })
              : tokenDoc.name;
            const key       = foundry.utils.randomID(8);
            _explPendingMoves.set(key, { tokenId: tokenDoc.id, changes: { x: changes.x, y: changes.y }, moveEffect: options.cmMoveEffect ?? null });
            ChatMessage.create({
              content: `<div style="border:1px solid #a06020;border-radius:6px;padding:6px 10px;background:#1a1000;font-size:12px;line-height:1.8;color:#aaa;">
                <b style="color:#e8a040;">${label}</b>
                <div><span style="color:#666;">${game.i18n.localize("CM.Movement.Token")}</span> ${tokLabel}
                  &nbsp;·&nbsp; <span style="color:#666;">${game.i18n.localize("CM.Movement.Cost")}</span> <b style="color:#ccc;">${fmtExplDist(dist)}</b>
                  &nbsp;·&nbsp; <span style="color:#666;">${game.i18n.localize("CM.Movement.Remaining")}</span> <b style="color:#ccc;">${remaining}</b>
                </div>
                <div style="display:flex;gap:6px;margin-top:5px;">
                  <button data-cm-expl-allow="${key}" style="padding:2px 12px;background:#1a3a1a;border:1px solid #4a7c4e;color:#8bc78e;border-radius:3px;cursor:pointer;">${game.i18n.localize("CM.Movement.Allow")}</button>
                  <button data-cm-expl-cancel="${key}" style="padding:2px 12px;background:#2a1a1a;border:1px solid #7c4a4a;color:#c78b8b;border-radius:3px;cursor:pointer;">${game.i18n.localize("CM.Movement.Cancel")}</button>
                </div>
              </div>`,
              whisper: ChatMessage.getWhisperRecipients("GM"),
              speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
            });
          }
          return false;
        }

        // Party frontier warning (one-time whisper to the mover).
        // Compare against the highest usage by OTHER members — fires only once
        // an established frontier exists and this member would move ahead of it.
        if (party.partyTokenId !== actor.id) {
          const stats = getPartyExplorationStats(party);
          const otherMaxUsed = (party.members ?? [])
            .filter(id => id !== actor.id)
            .reduce((mx, id) => Math.max(mx, resolveExplMax(id).used), 0);
          if (stats.max > 0 && otherMaxUsed > 0 && newUsed > otherMaxUsed && !entry.warned) {
            entry.warned = true;
            setExplMovementEntry(actor.id, { ...entry }).catch(() => {});
            ChatMessage.create({
              content: game.i18n.localize("CM.ExplorationMovement.PartyWarning"),
              whisper: [game.userId],
              speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
            });
          }
        }
      }
      // Store distance for updateToken on this client — cancelled moves (return false)
      // never reach this line, so only successful moves are recorded.
      if (dist > 0) _explPreMoveDist.set(tokenDoc.id, dist);
    }
    return; // don't fall through to overland path
  }

  // No overland tracking on non-overland scenes
  if (!_isOverlandScene()) return;

  const gs = canvas.grid.size;
  _tokenPreMoveCenter.set(tokenDoc.id, {
    x: tokenDoc.x + tokenDoc.width  * gs / 2,
    y: tokenDoc.y + tokenDoc.height * gs / 2,
  });

  // ── Overland route prompt (initiating client — players included) ──────────
  // Tracked party moves that qualify for a Movement Override route (Road /
  // River) are held while the mover picks standard terrain or the route.
  if ((getMapConfig()?.movementType ?? "untracked") === "overland"
      && options.cmMoveRoute === undefined
      && !_moveAllowed.has(tokenDoc.id)
      && _resolveTrackedParty(tokenDoc.actor)) {
    const routePath = _getHexesBetween(
      tokenDoc.x + tokenDoc.width * gs / 2, tokenDoc.y + tokenDoc.height * gs / 2,
      (changes.x ?? tokenDoc.x) + tokenDoc.width * gs / 2, (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2);
    if (routePath.length > 1) {
      const routes = overlandRouteOptions(routePath);
      if (routes.length > 1) {
        _promptOverlandRoute(tokenDoc, changes, routes);
        return false;
      }
    }
  }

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
  const limitPath = _getHexesBetween(oldCX, oldCY, newCX, newCY);
  if (limitPath.length < 2) return;

  const totalCost = overlandPathCost(limitPath, options.cmMoveRoute ?? null).total;
  if (totalCost <= 0 || totalCost <= storedRemaining) return;

  // ── Exceeds limit: cancel move and send GM prompt ─────────────────────────
  const cfg   = getPartyConfig();
  const label = cfg.derivedFields?.find(f => f.id === "overland")?.label ?? "Overland Movement";
  const key   = foundry.utils.randomID(8);
  _pendingMoves.set(key, { tokenId: tokenDoc.id, changes: { x: changes.x, y: changes.y }, totalCost, partyId: party.id, route: options.cmMoveRoute ?? null });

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

Hooks.on("updateToken", async (tokenDoc, changes, options = {}) => {
  // Undo return trips bypass all movement logic
  if (_moveBypass.has(tokenDoc.id)) { _moveBypass.delete(tokenDoc.id); return; }
  if (changes.x === undefined && changes.y === undefined) return;

  // ── Exploration movement deduction (ALL clients update cache) ─────────────
  // deductExplMovement handles flag persistence only from GM.
  if (_isExplorationScene() && getExplorationMovementType() === "tracked") {
    const gs    = canvas.grid.size;
    const newCX = tokenDoc.x + tokenDoc.width  * gs / 2;
    const newCY = tokenDoc.y + tokenDoc.height * gs / 2;

    // On the initiating client, use the distance computed in preUpdateToken
    // (where tokenDoc.x/y was still the OLD position — guaranteed correct).
    // On non-initiating clients, derive from the last-known position stored
    // in _tokenPreMoveCenter (seeded at canvasReady and updated after each move).
    const storedDist = _explPreMoveDist.get(tokenDoc.id);
    _explPreMoveDist.delete(tokenDoc.id);
    let dist;
    if (storedDist !== undefined) {
      dist = storedDist;
    } else {
      // Same cost maths as the initiating client (Movement Override fields +
      // the GM's overlap choice from options), so every client's cache agrees.
      const old = _tokenPreMoveCenter.get(tokenDoc.id) ?? { x: newCX, y: newCY };
      dist = explorationPathCost([old, { x: newCX, y: newCY }],
        getMoveAction(tokenDoc, changes, options), options.cmMoveEffect ?? null).cost;
    }
    // Always advance the stored position so the next non-initiating-client move
    // computes the correct delta — this must happen even during combat (checked
    // below) so a stale baseline doesn't turn the first post-combat move into a
    // phantom deduction covering the whole distance traveled during the fight.
    _tokenPreMoveCenter.set(tokenDoc.id, { x: newCX, y: newCY });

    if (isInCombatMode()) return;

    const actor = tokenDoc.actor;
    const party = _resolveTrackedParty(actor);
    if (party) {
      if (dist > 0) {
        if (party.partyTokenId === actor.id) {
          // Party-token move charges every member; the party-token actor itself
          // has no real budget (clamp is skipped there) so don't accumulate on it.
          for (const memberId of party.members ?? []) deductExplMovement(memberId, dist);
        } else {
          deductExplMovement(actor.id, dist);
        }
        Hooks.callAll("cm:explorationMovementChanged");
        _hideMvHud();
      }
    }
    return;
  }

  // Overland and other deductions are GM-only
  if (!game.user.isGM) return;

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

  // Sum movement costs for each entered hex (terrain cost; unpainted = 1),
  // using the Movement Override route chosen at the prompt, if any.
  const pathCost      = overlandPathCost(path, options.cmMoveRoute ?? null);
  const totalCost     = pathCost.total;
  const terrainCounts = pathCost.counts;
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

  // Persist to party data (coalesced; cache is authoritative)
  queuePartyPatch(party.id, { movementRemaining: remaining });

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

  // ── Merged movement card: hex/region/terrain, distance, cost, Undo ─────────
  const breakdown = Object.entries(terrainCounts)
    .map(([name, { cost, count }]) => `${name} ×${count} (${roundCost(cost * count)})`)
    .join(", ");

  const destOffset  = canvas.grid.getOffset({ x: newCX, y: newCY });
  const destTerrain = getTerrainAtPoint(newCX, newCY);
  const destRegion  = getRegionAtPoint(newCX, newCY);
  const resolved    = getResolvedConfig(destOffset.i, destOffset.j);
  const hexCfgName  = resolved?.hexName ?? null;
  const hexLabel    = hexCfgName
    ? `<b style="color:#ccc;">${hexCfgName}</b> <span style="color:#555;font-size:11px;">[${destOffset.i},${destOffset.j}]</span>`
    : `<code>[${destOffset.i},${destOffset.j}]</code>`;

  const regionLine = destRegion
    ? `<div><span style="color:#666;">${game.i18n.localize("CM.TokenTracker.Region")}</span> <b style="color:${destRegion.color}">${destRegion.name}</b></div>`
    : "";
  const terrainLine = destTerrain
    ? `<div><span style="color:#666;">${game.i18n.localize("CM.TokenTracker.Terrain")}</span> <b style="color:${destTerrain.color}">${destTerrain.name}</b></div>`
    : "";

  // Real-world distance traveled: hex count × the scene's grid distance-per-hex,
  // not canvas.grid.measurePath's pixel-space measurement — that produces long,
  // ugly floats on hex grids instead of a clean "N hexes × distance" value.
  // Math.round(...*100)/100 guards against float-multiplication artifacts
  // (e.g. 0.1 * 3 === 0.30000000000000004) on fractional distance-per-hex configs.
  const travelDistance = Math.round(enteredHexes.length * (canvas.grid.distance ?? 1) * 100) / 100;
  const hexUnit     = game.i18n.localize(enteredHexes.length === 1 ? "CM.TokenTracker.Hex_unit" : "CM.TokenTracker.Hexes_unit");
  const distanceStr = `${travelDistance} ${canvas.grid.units} (${enteredHexes.length} ${hexUnit})`;

  const movementLine = `<div><span style="color:#666;">${game.i18n.localize("CM.TokenTracker.Movement")}</span> `
    + `<b style="color:#ccc;">${totalCost} (${roundCost(remaining)} ${game.i18n.localize("CM.TokenTracker.RemainingLabel")})</b>`
    + (pathCost.routeLabel ? ` <span style="color:#7ab0dd;">${game.i18n.format("CM.Movement.ViaRoute", { label: pathCost.routeLabel })}</span>` : "")
    + (breakdown ? `<br><span style="font-size:11px;color:#5a7a80;">${breakdown}</span>` : "")
    + `</div>`;

  const content = `<div style="border:1px solid #3a6a7c;border-radius:6px;padding:6px 10px;background:#0f1a1e;font-size:12px;line-height:1.8;color:#aaa;">
    <b style="color:#5ba3bf;">🗺️ ${game.i18n.format("CM.TokenTracker.MovedLabel", { name: actor.name })}</b>
    <div><span style="color:#666;">${game.i18n.localize("CM.TokenTracker.Hex")}</span> ${hexLabel}</div>
    ${regionLine}${terrainLine}
    <div style="border-top:1px solid #23383d;margin-top:4px;padding-top:4px;">
      <span style="color:#666;">${game.i18n.localize("CM.TokenTracker.Distance")}</span> <b style="color:#ccc;">${distanceStr}</b>
    </div>
    ${movementLine}
    <button data-cm-undo="${undoKey}" style="margin-top:4px;padding:2px 10px;background:#1a1a2a;border:1px solid #4a4a7c;color:#8b8bc7;border-radius:3px;cursor:pointer;">${game.i18n.localize("CM.Movement.Undo")}</button>
  </div>`;
  ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
  });
});

// ── Chat button listener ──────────────────────────────────────────────────────
// Handles Allow / Cancel (exceed-limit prompt) and Undo (movement card).
// Bound per-message via renderChatMessageHTML (V13+; the older renderChatMessage
// hook is deprecated) so listeners are attached to the actual DOM node — event
// delegation on #chat-log is unreliable in Foundry.

Hooks.on("renderChatMessageHTML", (message, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root) return;

  // ── Exploration Allow: re-apply a move that was cancelled ────────────────
  const explAllowBtn = root.querySelector("[data-cm-expl-allow]");
  if (explAllowBtn) {
    explAllowBtn.addEventListener("click", async () => {
      if (explAllowBtn.disabled) return;
      const key     = explAllowBtn.dataset.cmExplAllow;
      const pending = _explPendingMoves.get(key);
      if (!pending) { explAllowBtn.disabled = true; explAllowBtn.style.opacity = "0.4"; return; }
      _explPendingMoves.delete(key);
      root.querySelectorAll("[data-cm-expl-allow], [data-cm-expl-cancel]")
        .forEach(b => { b.disabled = true; b.style.opacity = "0.4"; });
      _explMoveAllowed.add(pending.tokenId);
      await canvas.scene?.tokens.get(pending.tokenId)?.update(pending.changes,
        pending.moveEffect ? { cmMoveEffect: pending.moveEffect } : {});
    });
  }

  // ── Exploration Cancel: dismiss the exceed-limit prompt ────────────────────
  const explCancelBtn = root.querySelector("[data-cm-expl-cancel]");
  if (explCancelBtn) {
    explCancelBtn.addEventListener("click", () => {
      if (explCancelBtn.disabled) return;
      _explPendingMoves.delete(explCancelBtn.dataset.cmExplCancel);
      root.querySelectorAll("[data-cm-expl-allow], [data-cm-expl-cancel]")
        .forEach(b => { b.disabled = true; b.style.opacity = "0.4"; });
    });
  }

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
      await canvas.scene?.tokens.get(pending.tokenId)?.update(pending.changes,
        pending.route ? { cmMoveRoute: pending.route } : {});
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

  // ── Overlapping movement fields: GM picks which effect governs the overlap ──
  const moveEffectBtns = root.querySelectorAll("[data-cm-move-effect]");
  moveEffectBtns.forEach(btn => {
    if (!game.user.isGM) { btn.disabled = true; btn.style.opacity = "0.4"; return; }
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      moveEffectBtns.forEach(b => { b.disabled = true; b.style.opacity = "0.4"; });
      const tokenDoc = game.scenes.get(btn.dataset.scene)?.tokens.get(btn.dataset.token);
      if (!tokenDoc) return;
      // The card comes from a player's client, so its data can be forged. Only
      // honour it for a token its author could have moved themselves.
      const x      = Number(btn.dataset.x);
      const y      = Number(btn.dataset.y);
      const author = message.author;
      const allowed = author && (author.isGM || tokenDoc.testUserPermission(author, "OWNER"));
      if (!allowed || !Number.isFinite(x) || !Number.isFinite(y)) {
        ui.notifications.warn(game.i18n.localize("CM.Movement.RequestDenied"));
        return;
      }
      await tokenDoc.update({ x, y },
        { cmMoveEffect: btn.dataset.cmMoveEffect });
    });
  });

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
      queuePartyPatch(undo.partyId, { movementRemaining: undo.remainingBefore });
      await flushPartyPatches();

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
  // Coalesced with the movement-deduction write into a single settings.set.
  const prev = party.tokenGridPos;
  if (prev?.i !== hex.i || prev?.j !== hex.j) {
    queuePartyPatch(party.id, { tokenGridPos: { i: hex.i, j: hex.j } });
  }

  await applyAutoVision(party.id, hex.i, hex.j);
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

  /** Grid offset → merged config { tags (names), tagIds, tagsWithSource, encounters } */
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
