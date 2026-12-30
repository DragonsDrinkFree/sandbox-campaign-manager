/* ============================================================
   Campaign Master — Campaign Overview
   Resizable, draggable multi-tab window.
   Tabs: Sessions (more to follow)
   Header: config gear, close button
   Config: Campaign Journal UUID picker
   Party selector: synced with Party Manager
   ============================================================ */

import { MODULE_ID, getTagEncounters } from "./map-manager.js";
import { escHtml, escAttr, makeDraggable, makeResizable, bringToFront, liftAbove, PANEL_SELECTORS } from "./utils.js";
import { anchorRect, panelViewport } from "./ui-scale.js";
import {
  getParties, getActivePartyId, saveActivePartyId,
} from "./party-manager.js";

// ── Co-module imports ─────────────────────────────────────────────────────────
import { CO } from "./co-state.js";
import { renderSessionsTab } from "./co-sessions.js";
import {
  renderLocationTab, setupLocListeners, teardownLocListeners,
  locRefreshDisplay, locCloseHexPicker,
} from "./co-location.js";
import {
  renderPartyTab, pmRender, setupPartyHooks, teardownPartyHooks, _pmOpenConfigDialog,
} from "./co-party.js";
import { getExplorationConfig, getZones, getRooms, isInCombatMode } from "./exploration-manager.js";
import { renderCombatTab, setupCombatHooks, teardownCombatHooks } from "./co-combat.js";
import {
  renderTimersPane, timersByTurnOfDay, isExpired as _timerExpired,
  purgeExpiredFromPreviousDays, processPendingExpirations, processTimerExpirations,
  getTimers, remainingUnits,
} from "./co-timers.js";
import { getCurrentLevelCells, getTagIdsOverlappingLocation } from "./exploration-painter.js";
import { migrateEncounterEntry } from "./encounter-ui.js";

// Single source of truth for the panel's default position/size — used both as
// the initial placement and as the reset target for resetCampaignOverviewPosition().
const CO_DEFAULT_POS = { left: 120, top: 80, width: 620, height: 480 };
// Minimum strip of the header (drag handle) kept on-screen when restoring a
// saved position, so the panel can never become fully unreachable.
const CO_HEADER_MARGIN = 40;
// ── Settings menu wrapper ─────────────────────────────────────────────────────

export class CampaignConfigApp extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { title: "Campaign Configuration" });
  }
  render() { _openConfig(); return this; }
  async _updateObject() {}
  getData() { return {}; }
}

// Party Manager Configuration, surfaced as its own Game Settings menu entry.
// Same shim pattern as CampaignConfigApp — render() opens the party config
// DialogV2 (which edits the global partyConfig setting, no active party
// needed) and returns without rendering a form of its own.
export class PartyConfigApp extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { title: "Party Manager Configuration" });
  }
  render() { _pmOpenConfigDialog(); return this; }
  async _updateObject() {}
  getData() { return {}; }
}

// Settings-menu entries always render as a clickable button; this class never
// actually opens a form — render() performs the one-shot reset directly and
// returns without rendering, matching CampaignConfigApp's pattern above.
export class ResetCampaignOverviewPositionApp extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { title: "Reset Campaign Overview Position" });
  }
  render() { resetCampaignOverviewPosition(); return this; }
  async _updateObject() {}
  getData() { return {}; }
}

// ── Tab config ────────────────────────────────────────────────────────────────

const _ALL_TABS = ["sessions", "combat", "party", "location", "tracker"];
const _TAB_LABELS = { sessions: "Sessions", combat: "Combat", party: "Party", location: "Location", tracker: "Tracker" };
const _TAB_ICONS  = { sessions: "fa-scroll", combat: "fa-swords", party: "fa-users", location: "fa-map-location-dot", tracker: "fa-hourglass-half" };
// Optional i18n hint shown beside a tab row in the config dialog.
const _TAB_NOTES  = {
  combat:  "CM.CampaignOverview.TabCombatNote",
};

function _getTabConfig() {
  const saved  = game.settings.get(MODULE_ID, "campaignOverviewTabs") ?? {};
  const order  = (saved.order ?? [..._ALL_TABS]).filter(id => _ALL_TABS.includes(id));
  _ALL_TABS.forEach(id => { if (!order.includes(id)) order.push(id); });
  const hidden = (saved.hidden ?? []).filter(id => _ALL_TABS.includes(id));
  return { order, hidden };
}

function _applyTabOrder(el) {
  const cfg = _getTabConfig();
  const bar = el.querySelector("#cm-co-tab-bar");
  if (!bar) return;

  // Reorder buttons by appending them in config order
  cfg.order.forEach(tabId => {
    const btn = bar.querySelector(`[data-tab="${tabId}"]`);
    if (btn) bar.appendChild(btn);
  });

  // Show/hide buttons — skip combat/tracker here; their _updateXxxTab helpers
  // are the single authority (each combines the user setting with an auto-gate).
  bar.querySelectorAll(".cm-co-tab").forEach(btn => {
    const tabId = btn.dataset.tab;
    if (tabId === "combat" || tabId === "tracker") return;
    btn.style.display = cfg.hidden.includes(tabId) ? "none" : "";
  });
  _updateCombatTab(el);
  _updateTrackerTab(el);

  // If active tab is now hidden, switch to first visible
  if (cfg.hidden.includes(CO.activeTab)) {
    const first = cfg.order.find(id => !cfg.hidden.includes(id));
    if (first) {
      CO.activeTab = first;
      _switchTab(el, first);
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

// The Campaign Overview is a GM tool. Hidden buttons and restricted menus are
// only UI, so every function that opens part of it checks for a GM itself.

export function toggleCampaignOverview() {
  if (CO.visible) _hide(); else _show();
}

export function closeCampaignOverview() {
  if (CO.visible) _hide();
}

/** Re-render the active tab if the overview is open — used by settings whose
 *  change alters displayed content (e.g. calendar integration toggle). */
export function rerenderCampaignOverview() {
  if (CO.visible) _render();
}

/** Called from canvasReady — resets location state and re-renders if the location tab is active. */
export function refreshCampaignOverview() {
  if (!CO.visible) return;

  // Always tear down stale listeners and reset location state so switching
  // to the location tab later doesn't carry stale hex/location data.
  teardownLocListeners();
  CO.loc.mode              = "party";
  CO.loc.lockedHex         = null;
  CO.loc.hoverHex          = null;
  CO.loc.currentHex        = null;
  CO.loc.lockedLocationId  = null;
  CO.loc.hoverLocationId   = null;
  CO.loc.currentLocationId = null;
  CO.loc.ctrlHeld          = false;
  CO.loc.partyHexOverride  = null;

  if (CO.activeTab === "location") {
    // Full re-render: the HTML template differs between overland and exploration
    const panel = CO.panelEl?.querySelector("#cm-co-panel-location");
    if (panel) renderLocationTab(panel);
    setupLocListeners();
  }
}

// ── Show / Hide ───────────────────────────────────────────────────────────────

function _show() {
  if (!game.user.isGM) return;
  const el = _ensurePanel();
  el.style.display = "flex";
  bringToFront(el, PANEL_SELECTORS);
  CO.visible = true;
  // Clear out timers that expired before today (covers world reloads that span
  // a day boundary while the overview was closed). GM-gated internally.
  purgeExpiredFromPreviousDays();
  // Restore any light timers whose endsAt was crossed while the world was
  // closed (no updateWorldTime fired for that span). GM-gated internally.
  processPendingExpirations();
  _invalidateTrackerRender();
  _renderTrackerBar(el);
  _render();
  // Refresh tracker visuals whenever world time advances (covers both regular
  // ticks and instantaneous jumps); also keep listening to cmTurnTrackerUpdate
  // so any external callers continue to drive a redraw if they fire it.
  // World-time ticks go through render memoization (a tick that doesn't change
  // any visible cell is a no-op); explicit invalidation hooks force a repaint.
  const refreshTrackerSurfaces = () => {
    if (!CO.visible || !CO.panelEl) return;
    _renderTrackerBar(CO.panelEl);
    if (CO.activeTab === "tracker") _renderTrackerTab(CO.panelEl.querySelector("#cm-co-panel-tracker"));
  };
  const forceRefreshTrackerSurfaces = () => {
    _invalidateTrackerRender();
    refreshTrackerSurfaces();
  };
  CO.tracker.updateHookId    = Hooks.on("cmTurnTrackerUpdate", forceRefreshTrackerSurfaces);
  CO.tracker.worldTimeHookId = Hooks.on("updateWorldTime", (worldTime, delta) => {
    // Forward-crossing light-timer cleanup runs here, before the redraw, so
    // the next render reflects the post-expiry state.
    if (typeof delta === "number") processTimerExpirations(worldTime - delta, worldTime);
    refreshTrackerSurfaces();
  });
  // Refresh when the timer list (or presets list) mutates so the right pane +
  // cell icons stay live. Uses .includes() to be tolerant of either Setting.key
  // format Foundry might hand us. Microtask defer ensures the in-memory cache
  // is fully updated before we re-read it. The `trackerTimers` match also
  // covers `trackerTimerPresets` thanks to the shared prefix.
  CO.tracker.timersHookId    = Hooks.on("updateSetting", (s) => {
    if (s?.key?.includes("trackerTimers")) Promise.resolve().then(forceRefreshTrackerSurfaces);
  });
  CO.tracker.sceneHookId = Hooks.on("canvasReady", () => {
    if (!CO.visible || !CO.panelEl) return;
    _invalidateTrackerRender();
    _renderTrackerBar(CO.panelEl);
  });

  _updateCombatTab(el);
  CO._combatTabHookId = Hooks.on("cm:combatModeChanged", () => {
    if (CO.visible && CO.panelEl) _updateCombatTab(CO.panelEl);
  });

  CO._settingHookId = Hooks.on("updateSetting", (setting) => {
    if (!CO.visible) return;
    if (setting.key === `${MODULE_ID}.activePartyId`) {
      _renderPartySelector();
      // Party changed — reset active session and re-render sessions tab
      CO.activeSessionId = null;
      CO.noteFilter = "";
      const sessPanel = CO.panelEl?.querySelector("#cm-co-panel-sessions");
      if (sessPanel && CO.activeTab === "sessions") renderSessionsTab(sessPanel);
      // Refresh location tab if active
      if (CO.activeTab === "location") locRefreshDisplay();
      // Refresh party tab if active
      if (CO.activeTab === "party") pmRender();
    }
    if (setting.key === `${MODULE_ID}.parties`) _renderPartySelector();
  });
}

function _hide() {
  if (CO.panelEl) CO.panelEl.style.display = "none";
  CO.visible = false;
  if (CO._combatTabHookId !== null) {
    Hooks.off("cm:combatModeChanged", CO._combatTabHookId);
    CO._combatTabHookId = null;
  }
  if (CO._settingHookId !== null) {
    Hooks.off("updateSetting", CO._settingHookId);
    CO._settingHookId = null;
  }
  if (CO.tracker.updateHookId !== null) {
    Hooks.off("cmTurnTrackerUpdate", CO.tracker.updateHookId);
    CO.tracker.updateHookId = null;
  }
  if (CO.tracker.worldTimeHookId != null) {
    Hooks.off("updateWorldTime", CO.tracker.worldTimeHookId);
    CO.tracker.worldTimeHookId = null;
  }
  if (CO.tracker.timersHookId != null) {
    Hooks.off("updateSetting", CO.tracker.timersHookId);
    CO.tracker.timersHookId = null;
  }
  if (CO.tracker.sceneHookId !== null) {
    Hooks.off("canvasReady", CO.tracker.sceneHookId);
    CO.tracker.sceneHookId = null;
  }
  teardownLocListeners();
  teardownPartyHooks();
  locCloseHexPicker();
}

// ── Panel scaffold ─────────────────────────────────────────────────────────────

function _ensurePanel() {
  if (CO.panelEl && document.body.contains(CO.panelEl)) return CO.panelEl;

  const el = document.createElement("div");
  el.id = "cm-campaign-overview";
  el.innerHTML = `
    <!-- ── Header ── -->
    <div class="cm-co-header" id="cm-co-header">
      <span class="cm-co-title">
        <i class="fa-solid fa-book-open" style="margin-right:7px;"></i>
        ${game.i18n.localize("CM.CampaignOverview.Title")}
      </span>
      <div class="cm-header-actions">
        <button id="cm-co-close-btn" title="${game.i18n.localize("CM.CampaignOverview.Close")}">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
    </div>

    <!-- ── Party selector ── -->
    <div class="cm-co-party-bar">
      <label class="cm-co-party-label">
        <i class="fa-solid fa-users"></i>
        ${game.i18n.localize("CM.CampaignOverview.ActiveParty")}
      </label>
      <select id="cm-co-party-select" class="cm-co-party-select"></select>
    </div>

    <!-- ── Time controls ── -->
    <div class="cm-co-time-bar">
      <button class="cm-co-time-btn" data-delta="-86400" title="−1 day">−1d</button>
      <button class="cm-co-time-btn" data-delta="-3600"  title="−1 hour">−1h</button>
      <button class="cm-co-time-btn" data-delta="-600"   title="−10 minutes">−10m</button>
      <button class="cm-co-time-btn cm-co-time-btn--custom" id="cm-co-time-custom" title="Custom time adjustment">Custom</button>
      <button class="cm-co-time-btn" data-delta="600"    title="+10 minutes">+10m</button>
      <button class="cm-co-time-btn" data-delta="3600"   title="+1 hour">+1h</button>
      <button class="cm-co-time-btn" data-delta="86400"  title="+1 day">+1d</button>
    </div>

    <!-- ── Turn tracker bar (exploration only) — derived from world time ── -->
    <div class="cm-co-tracker-bar" id="cm-co-tracker-bar" style="display:none">
      <div class="cm-co-tracker-groups" id="cm-co-tracker-groups"></div>
    </div>

    <!-- ── Tab bar ── -->
    <div class="cm-co-tab-bar" id="cm-co-tab-bar">
      <button class="cm-co-tab active" data-tab="sessions">
        <i class="fa-solid fa-scroll"></i>
        ${game.i18n.localize("CM.CampaignOverview.TabSessions")}
      </button>
      <button class="cm-co-tab" data-tab="combat" style="display:none">
        <i class="fa-solid fa-swords"></i>
        ${game.i18n.localize("CM.CampaignOverview.TabCombat")}
      </button>
      <button class="cm-co-tab" data-tab="party">
        <i class="fa-solid fa-users"></i>
        Party
      </button>
      <button class="cm-co-tab" data-tab="location">
        <i class="fa-solid fa-map-location-dot"></i>
        Location
      </button>
      <button class="cm-co-tab" data-tab="tracker" style="display:none">
        <i class="fa-solid fa-hourglass-half"></i>
        ${game.i18n.localize("CM.CampaignOverview.TabTracker")}
      </button>
    </div>

    <!-- ── Tab content ── -->
    <div class="cm-co-body" id="cm-co-body">
      <div class="cm-co-tab-panel" id="cm-co-panel-sessions"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--party" id="cm-co-panel-party" style="display:none;"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--location" id="cm-co-panel-location" style="display:none;"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--tracker" id="cm-co-panel-tracker" style="display:none;"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--combat" id="cm-co-panel-combat" style="display:none;"></div>
    </div>

    <!-- ── Resize handle ── -->
    <div class="cm-co-resize-handle" id="cm-co-resize"></div>`;

  // Restore position / size — clamped so the header (drag handle) always has
  // a graspable strip on-screen, even if the saved position predates a window
  // resize or was dragged out of view before this clamp existed.
  const pos    = game.settings.get(MODULE_ID, "campaignOverviewPos") ?? {};
  const width  = pos.width  ?? CO_DEFAULT_POS.width;
  const height = pos.height ?? CO_DEFAULT_POS.height;
  // Clamp in the panel's own space — the panel is scaled, so the usable
  // viewport shrinks as the UI scale grows.
  const vp = panelViewport();
  const left = Math.min(
    Math.max(pos.left ?? CO_DEFAULT_POS.left, -(width - CO_HEADER_MARGIN)),
    vp.width - CO_HEADER_MARGIN
  );
  const top = Math.min(
    Math.max(pos.top ?? CO_DEFAULT_POS.top, 0),
    vp.height - CO_HEADER_MARGIN
  );
  el.style.left   = `${left}px`;
  el.style.top    = `${top}px`;
  el.style.width  = `${width}px`;
  el.style.height = `${height}px`;

  document.body.appendChild(el);
  CO.panelEl = el;

  makeDraggable(el, el.querySelector("#cm-co-header"), {
    defaultX: 120, defaultY: 80,
    onEnd: () => _savePos(el),
  });
  makeResizable(el, el.querySelector("#cm-co-resize"), {
    onEnd: () => _savePos(el),
  });
  _bindEvents(el);
  _applyTabOrder(el);

  return el;
}

// ── Turn tracker ──────────────────────────────────────────────────────────────

function _isExplorScene() {
  const ss = canvas.scene?.getFlag(MODULE_ID, "sceneSettings") ?? {};
  return ss.enabled === true && ss.sceneType === "exploration";
}

function _getZoneForLocationCO(locationId) {
  if (!locationId) return null;
  const locCells  = getCurrentLevelCells("explorationLocationCells");
  const zoneCells = getCurrentLevelCells("explorationZoneCells");
  const counts = {};
  for (const [key, locId] of Object.entries(locCells)) {
    if (locId !== locationId) continue;
    const zoneId = zoneCells[key];
    if (zoneId) counts[zoneId] = (counts[zoneId] ?? 0) + 1;
  }
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  const zoneId = entries.sort((a, b) => b[1] - a[1])[0][0];
  const zones  = getZones();
  return zones[zoneId] ? { id: zoneId, ...zones[zoneId] } : null;
}

function _getTrackerTurnEncounters() {
  const cfg   = getExplorationConfig();
  const locId = CO.loc.currentLocationId;
  const zone  = _getZoneForLocationCO(locId);
  const zones = getZones();
  const rooms = getRooms();
  const loc   = locId ? rooms[locId] : null;

  const all = [
    ...(cfg.encounters ?? []),
    ...(zone ? (zones[zone.id]?.encounters ?? []) : []),
    ...(loc?.encounters ?? []),
    // Tag Encounter Table effects of tags overlapping this location (as the Location tab uses).
    ...getTagEncounters(getTagIdsOverlappingLocation(locId)),
  ].map(migrateEncounterEntry).filter(e => e.eventType === "turn");

  // Dedupe by content signature — the encounter override/inheritance system can
  // legitimately put the same entry at multiple levels (map + zone + location),
  // which would otherwise stack identical rows in the cell tooltip. First wins
  // (so map-level beats zone-level beats location-level on identical entries).
  const seen = new Set();
  return all.filter(e => {
    const key = `${e.uuid ?? ""}|${e.name ?? ""}|${e.frequency ?? 1}|${e.color ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// count is passed directly when available to avoid reading a stale world-settings cache.
// ── Turn tracker — world-time derived ─────────────────────────────────────────

// Default line size for the above-tabs strip: 4 sub-groups × 6 cells = 24 turns
// (4 hours at the default 10 min/turn). The Tracker tab calls _trackerState
// with turnsPerLine = turns-per-hour for its 1-hour-per-line layout.
const TURNS_PER_LINE = 24;

function _trackerState(turnsPerLine = TURNS_PER_LINE) {
  const mpt         = game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10;
  const hpd         = game.settings.get(MODULE_ID, "hoursPerDay")    ?? 24;
  const secsPerTurn = mpt * 60;
  const secsPerLine = turnsPerLine * secsPerTurn;
  const secsPerDay  = hpd * 3600;
  const linesPerDay = Math.max(1, Math.ceil(secsPerDay / secsPerLine));
  const wt          = game.time.worldTime;
  const t           = ((wt % secsPerDay) + secsPerDay) % secsPerDay;
  const currentLine = Math.floor(t / secsPerLine);
  const tInLine     = t - currentLine * secsPerLine;
  const filledTurns = Math.floor(tInLine / secsPerTurn);
  const day         = Math.floor(wt / secsPerDay) + 1;
  return { mpt, hpd, secsPerTurn, secsPerLine, secsPerDay,
           turnsPerLine, linesPerDay, currentLine, filledTurns, day };
}

// ── Tracker hover tooltip ─────────────────────────────────────────────────────
// Body-mounted, fixed-position list of encounters for the hovered cell. Each
// row is a uniform-width colored bar matching the encounter's color. Falls
// back to the native title attribute for accessibility.

let _trackerTipEl    = null;
let _trackerTipTimer = null;

function _hideTrackerTip() {
  if (_trackerTipTimer) { clearTimeout(_trackerTipTimer); _trackerTipTimer = null; }
  if (_trackerTipEl)    { _trackerTipEl.remove(); _trackerTipEl = null; }
}

function _showTrackerTip(anchor, encs) {
  _hideTrackerTip();
  if (!document.body.contains(anchor)) return;   // box was re-rendered while timer pending
  const el = document.createElement("div");
  el.className = "cm-co-tracker-tip";
  el.innerHTML = encs.map(e => {
    const color  = e.color ?? "#8a7a2a";
    const label  = e.name ?? e.uuid ?? "Encounter";
    const prefix = e._timer ? `<i class="fa-solid fa-clock"></i> ` : "";
    return `<div class="cm-co-tracker-tip-row" style="--encounter-color:${escAttr(color)}">${prefix}${escHtml(label)}</div>`;
  }).join("");
  document.body.appendChild(el);

  // Position: prefer below the cell; flip above if it would clip; clamp horizontally.
  // Rects and viewport bounds are real viewport pixels; this tooltip is
  // itself scaled, so convert both into its own space before positioning.
  const a  = anchorRect(anchor);
  const tt = anchorRect(el);
  const vp = panelViewport();
  let left = a.left;
  let top  = a.bottom + 4;
  if (left + tt.width > vp.width - 4)   left = vp.width - tt.width - 4;
  if (left < 4)                         left = 4;
  if (top  + tt.height > vp.height - 4) top = a.top - tt.height - 4;
  el.style.left = `${left}px`;
  el.style.top  = `${top}px`;
  _trackerTipEl = el;
}

function _scheduleTrackerTip(anchor, encs) {
  if (_trackerTipTimer) clearTimeout(_trackerTipTimer);
  _trackerTipTimer = setTimeout(() => _showTrackerTip(anchor, encs), 220);
}

// Render one tracker line (24 cells) into rootEl. Used by both the strip and
// each row of the Tracker tab. Encounter highlights match the existing
// frequency-based logic, but evaluated absolutely across the day (so an
// encounter with freq=6 hits turns 6, 12, 18, 24, 30… of the day).
function _renderTrackerLine(rootEl, lineIdx, st, opts = {}) {
  const { isCurrent = false, timerMap = {} } = opts;
  rootEl.innerHTML = "";
  rootEl.classList.toggle("cm-co-tracker-line--current", isCurrent);

  const cells   = st.turnsPerLine;
  const groupsN = Math.max(1, Math.ceil(cells / 6));

  // Encounter highlights: same frequency math as before, but scoped to this
  // line's variable cell count.
  const turnEncs = _getTrackerTurnEncounters();
  const highlights = {};
  for (const enc of turnEncs) {
    const freq = enc.frequency ?? 1;
    if (freq <= 0) continue;
    const lineStart = lineIdx * cells;
    const lineEnd   = lineStart + cells;
    for (let absTurn = Math.ceil((lineStart + 1) / freq) * freq; absTurn <= lineEnd; absTurn += freq) {
      const rel = absTurn - lineStart;
      if (rel >= 1 && rel <= cells) (highlights[rel] ??= []).push(enc);
    }
  }

  const filled = lineIdx <  st.currentLine ? cells
               : lineIdx === st.currentLine ? st.filledTurns
               : 0;

  for (let g = 0; g < groupsN; g++) {
    const grpEl = document.createElement("div");
    grpEl.className = "cm-co-tracker-group";
    for (let b = 1; b <= 6; b++) {
      const idx = g * 6 + b;          // 1-based within line
      if (idx > cells) break;          // partial trailing group
      const absTurnOfDay = lineIdx * cells + (idx - 1); // 0-based turn-of-day
      const encs = highlights[idx] ?? [];
      const tmrs = timerMap[absTurnOfDay] ?? [];
      const box  = document.createElement("div");
      box.className = [
        "cm-co-tracker-box",
        idx <= filled    ? "cm-co-tracker-box--filled"      : "",
        encs.length      ? "cm-co-tracker-box--highlighted" : "",
        encs.length >= 2 ? "cm-co-tracker-box--multi"       : "",
        tmrs.length      ? "cm-co-tracker-box--timer"       : "",
      ].join(" ").trim();
      if (encs.length && encs[0].color) {
        box.style.setProperty("--encounter-color", encs[0].color);
      }
      if (encs.length >= 2 && encs[1].color) {
        box.style.setProperty("--encounter-color-2", encs[1].color);
      }
      // Clock icon for cells where one or more timers expire. Cells that hold
      // only already-expired timers (historical markers for past turns) get a
      // dimmed icon so they read as "this happened" instead of "this is coming".
      if (tmrs.length) {
        const allExpired = tmrs.every(_timerExpired);
        box.innerHTML = `<i class="fa-solid fa-clock${allExpired ? " cm-tm-icon-expired" : ""}"></i>`;
      }

      // Merge encounter + timer hover rows. Timers are flagged so the styled
      // tooltip can render them with a clock prefix (and a neutral gray color).
      // Expired timers get an "(expired)" suffix + duller color so the user can
      // tell historical entries apart from upcoming ones.
      const tipItems = [
        ...encs,
        ...tmrs.map(t => {
          const exp = _timerExpired(t);
          return {
            name:  exp ? `${t.name} (expired)` : t.name,
            color: exp ? "#555555" : "#888888",
            _timer: true,
          };
        }),
      ];
      if (tipItems.length) {
        // No native `title` here — the styled popup is the source of truth.
        // A browser tooltip from `title` would stack on top of our popup.
        box.addEventListener("mouseenter", () => _scheduleTrackerTip(box, tipItems));
        box.addEventListener("mouseleave", _hideTrackerTip);
      }
      grpEl.appendChild(box);
    }
    rootEl.appendChild(grpEl);
  }
}

// ── Tracker render memoization ────────────────────────────────────────────────
// updateWorldTime can fire far more often than the tracker visibly changes
// (clock modules tick every game second). Each render derives a signature of
// everything that affects the DOM; when it matches the last-drawn signature
// the innerHTML rebuild is skipped. Explicit invalidation hooks (timer edits,
// cmTurnTrackerUpdate, canvasReady, opening the panel/tab) clear the sigs.

function _invalidateTrackerRender() {
  CO.tracker._lastBarSig = null;
  CO.tracker._lastTabSig = null;
}

/** Shared portion of the signature: line state + timer icons + encounter highlights. */
function _trackerSharedSig(st, tmap) {
  const tSig = Object.entries(tmap)
    .map(([turn, arr]) => `${turn}:${arr.map(t => `${t.id}${_timerExpired(t) ? "x" : ""}`).join("+")}`)
    .join("|");
  const eSig = _getTrackerTurnEncounters()
    .map(e => `${e.uuid ?? ""}~${e.name ?? ""}~${e.frequency ?? 1}~${e.color ?? ""}`)
    .join("|");
  return [st.day, st.currentLine, st.filledTurns, st.turnsPerLine, st.linesPerDay,
          CO.loc.currentLocationId ?? "", tSig, eSig].join("§");
}

function _renderTrackerBar(panel) {
  const bar    = panel.querySelector("#cm-co-tracker-bar");
  const groups = panel.querySelector("#cm-co-tracker-groups");
  if (!bar || !groups) return;
  const isExplo = _isExplorScene();
  bar.style.display = isExplo ? "" : "none";
  if (!isExplo) { CO.tracker._lastBarSig = null; return; }
  // Strip keeps the default 24-cell / 4-hour line; pass the timer map so any
  // expiry landing in the current 24-cell window shows a clock icon.
  const st   = _trackerState();
  const tmap = timersByTurnOfDay();
  const sig  = _trackerSharedSig(st, tmap);
  if (sig === CO.tracker._lastBarSig && groups.childElementCount) return;
  CO.tracker._lastBarSig = sig;
  _renderTrackerLine(groups, st.currentLine, st, { isCurrent: false, timerMap: tmap });
}

function _renderTrackerTab(panel) {
  if (!panel) return;
  // Tab uses 1-hour-per-line layout (vs the strip's default 24-cell line).
  const mpt          = game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10;
  const turnsPerHour = Math.max(1, Math.round(60 / mpt));
  const st           = _trackerState(turnsPerHour);
  const tmap         = timersByTurnOfDay();
  const hr           = Math.floor((game.time.worldTime / 3600) % st.hpd);
  const min          = Math.floor((game.time.worldTime / 60)   % 60);
  // Tab signature adds the displayed clock and the timers pane content
  // (remaining-turn counts change independently of the day-grid cells).
  const paneSig = getTimers()
    .map(t => `${t.id}:${t.paused ? "p" : ""}${remainingUnits(t)}${t.unit ?? ""}`)
    .join("|");
  const tabSig = `${_trackerSharedSig(st, tmap)}§${hr}:${min}§${paneSig}`;
  if (tabSig === CO.tracker._lastTabSig && panel.childElementCount) return;
  CO.tracker._lastTabSig = tabSig;
  panel.innerHTML = `
    <div class="cm-co-tracker-day-header">
      Day ${st.day} · ${String(hr).padStart(2,"0")}:${String(min).padStart(2,"0")}
      · Hour ${st.currentLine}/${st.linesPerDay - 1}
    </div>
    <div class="cm-co-tracker-panes">
      <div class="cm-co-tracker-pane cm-co-tracker-pane--left">
        <div class="cm-co-tracker-day">
          ${Array.from({length: st.linesPerDay}, (_, i) => `
            <div class="cm-co-tracker-line" data-line="${i}">
              <div class="cm-co-tracker-line-label">${i}</div>
              <div class="cm-co-tracker-line-groups"></div>
            </div>`).join("")}
        </div>
      </div>
      <div class="cm-co-tracker-pane cm-co-tracker-pane--right"></div>
    </div>`;
  panel.querySelectorAll(".cm-co-tracker-line").forEach((lineEl, i) =>
    _renderTrackerLine(lineEl.querySelector(".cm-co-tracker-line-groups"), i, st,
      { isCurrent: i === st.currentLine, timerMap: tmap })
  );
  renderTimersPane(panel.querySelector(".cm-co-tracker-pane--right"));
}

// ── Bind events ───────────────────────────────────────────────────────────────

function _bindEvents(el) {
  // Bring to front on interaction — normal window behavior: CO comes forward
  // when clicked, but another window can still cover it afterward.
  el.addEventListener("pointerdown", () => bringToFront(el, PANEL_SELECTORS));

  // Close
  el.querySelector("#cm-co-close-btn").addEventListener("click", () => _hide());

  // Tab switching
  el.querySelector("#cm-co-tab-bar").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-co-tab");
    if (!btn) return;
    const tab = btn.dataset.tab;
    if (!tab || tab === CO.activeTab) return;
    CO.activeTab = tab;
    _switchTab(el, tab);
  });

  // Party selector
  el.querySelector("#cm-co-party-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    await saveActivePartyId(id || "");
  });

  // Time controls — quick buttons
  el.querySelector(".cm-co-time-bar").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-co-time-btn[data-delta]");
    if (!btn) return;
    game.time.advance(Number(btn.dataset.delta));
  });

  // Time controls — custom
  el.querySelector("#cm-co-time-custom").addEventListener("click", () => {
    _showCustomTimeDialog();
  });

  // Turn tracker reset button removed — strip is now derived from world time.
}

// ── Custom time dialog ────────────────────────────────────────────────────────

function _showCustomTimeDialog() {
  const SCALES = [
    { label: "Minutes", seconds: 60 },
    { label: "Hours",   seconds: 3600 },
    { label: "Days",    seconds: 86400 },
    { label: "Weeks",   seconds: 604800 },
    { label: "Years",   seconds: 31536000 },
  ];
  const scaleOpts = SCALES.map((s, i) => `<option value="${i}">${s.label}</option>`).join("");

  const dlg = new Dialog({
    title: "Custom Time Adjustment",
    content: `
      <div class="cm-co-custom-time">
        <label class="cm-co-ct-label">Amount <span style="color:#777;font-size:11px;">(negative to go back)</span></label>
        <div class="cm-co-ct-row">
          <input type="number" id="cm-ct-amount" class="cm-co-ct-input" value="1" step="1">
          <select id="cm-ct-scale" class="cm-co-ct-select">
            ${scaleOpts}
          </select>
        </div>
      </div>`,
    buttons: {
      apply: {
        icon: '<i class="fa-solid fa-clock"></i>',
        label: "Apply",
        callback: (jqHtml) => {
          const el     = jqHtml[0] ?? jqHtml;
          const amount = Number(el.querySelector("#cm-ct-amount").value) || 0;
          const scale  = SCALES[Number(el.querySelector("#cm-ct-scale").value)];
          if (!amount || !scale) return;
          game.time.advance(Math.round(amount * scale.seconds));
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "apply",
  }, { width: 300, classes: ["cm-co-custom-time-dialog"] });
  dlg.render(true);

  // Layer above whatever's currently on top (dynamic — see liftAbove in utils.js).
  const hookId = Hooks.on("renderDialog", (app) => {
    if (app !== dlg) return;
    Hooks.off("renderDialog", hookId);
    const root = app.element?.[0] ?? app.element;
    if (root) liftAbove(root, 10);
  });
}

// ── Render ────────────────────────────────────────────────────────────────────

function _render() {
  if (!CO.panelEl) return;
  _renderPartySelector();
  _switchTab(CO.panelEl, CO.activeTab);
}

function _renderPartySelector() {
  const sel = CO.panelEl?.querySelector("#cm-co-party-select");
  if (!sel) return;

  const parties   = getParties();
  const activeId  = getActivePartyId();
  const entries   = Object.values(parties).sort((a, b) => a.name.localeCompare(b.name));

  const none = `<option value="">${game.i18n.localize("CM.PartyManager.NoActiveParty")}</option>`;
  const opts = entries.map(p =>
    `<option value="${p.id}" ${p.id === activeId ? "selected" : ""}>${escHtml(p.name)}</option>`
  ).join("");
  sel.innerHTML = none + opts;
}

// ── Tab management ────────────────────────────────────────────────────────────

function _switchTab(el, tab) {
  // Teardown listeners for whichever special tabs were active
  teardownLocListeners();
  teardownPartyHooks();
  teardownCombatHooks();

  // Update button states
  el.querySelectorAll(".cm-co-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  // Show correct panel
  el.querySelectorAll(".cm-co-tab-panel").forEach(panel => {
    panel.style.display = panel.id === `cm-co-panel-${tab}` ? "" : "none";
  });
  // Populate panel content and activate tab-specific state
  if (tab === "sessions") renderSessionsTab(el.querySelector("#cm-co-panel-sessions"));
  if (tab === "party") {
    renderPartyTab(el.querySelector("#cm-co-panel-party"));
    setupPartyHooks();
  }
  if (tab === "location") {
    renderLocationTab(el.querySelector("#cm-co-panel-location"));
    setupLocListeners();
  }
  if (tab === "combat") {
    const combatPanel = el.querySelector("#cm-co-panel-combat");
    renderCombatTab(combatPanel);
    setupCombatHooks(combatPanel);
  }
  if (tab === "tracker") {
    _renderTrackerTab(el.querySelector("#cm-co-panel-tracker"));
  }
}

function _updateCombatTab(el) {
  // Combined gate: the user must allow the Combat tab in settings AND we must
  // actually be in combat for it to surface.
  const allowed = !_getTabConfig().hidden.includes("combat");
  const active  = allowed && isInCombatMode();
  const btn = el.querySelector('[data-tab="combat"]');
  if (!btn) return;

  btn.style.display = active ? "" : "none";

  if (!active && CO.activeTab === "combat") {
    CO.activeTab = "sessions";
    _switchTab(el, "sessions");
  }
  if (active && CO.activeTab !== "combat") {
    CO.activeTab = "combat";
    _switchTab(el, "combat");
  }
}

function _updateTrackerTab(el) {
  // Tracker is always available when the GM enables it in settings — useful
  // for tweaking timers outside of exploration scenes too. (Encounter highlights
  // simply come up empty when there are no exploration encounters to pull from.)
  const allowed = !_getTabConfig().hidden.includes("tracker");
  const btn = el.querySelector('[data-tab="tracker"]');
  if (!btn) return;

  btn.style.display = allowed ? "" : "none";

  if (!allowed && CO.activeTab === "tracker") {
    CO.activeTab = "sessions";
    _switchTab(el, "sessions");
  }
}

// ── Config dialog ─────────────────────────────────────────────────────────────

function _openConfig() {
  if (!game.user.isGM) return;
  // Toggle: close if already open
  const existing = document.getElementById("cm-co-config-dialog");
  if (existing) { existing.remove(); return; }

  const journalId      = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  const journal        = journalId ? game.journal.get(journalId) : null;
  const journalName    = journal?.name ?? (journalId ? `(ID: ${journalId})` : "");
  const tabCfg         = _getTabConfig();
  const hoursPerDay    = game.settings.get(MODULE_ID, "hoursPerDay")    ?? 24;
  const minutesPerTurn = game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10;
  const daysPerMonth   = game.settings.get(MODULE_ID, "daysPerMonth")   ?? 30;

  const tabRowsHTML = tabCfg.order.map(tabId => {
    const noteKey  = _TAB_NOTES[tabId];
    const noteHtml = noteKey
      ? `<span class="cm-co-cfg-tab-note">${game.i18n.localize(noteKey)}</span>`
      : "";
    return `
    <li class="cm-co-cfg-tab-item" data-tab="${tabId}" draggable="true">
      <span class="cm-co-cfg-tab-drag"><i class="fa-solid fa-grip-vertical"></i></span>
      <input type="checkbox" class="cm-co-cfg-tab-vis" data-tab="${tabId}"
        ${tabCfg.hidden.includes(tabId) ? "" : "checked"}>
      <i class="fa-solid ${_TAB_ICONS[tabId]}" style="font-size:11px;color:#777;"></i>
      <span class="cm-co-cfg-tab-label">${_TAB_LABELS[tabId]}</span>${noteHtml}
    </li>`;
  }).join("");

  // Position near the main panel
  const panelRect = anchorRect(CO.panelEl, { left: 120, top: 80, width: 0 });

  const dialog = document.createElement("div");
  dialog.id = "cm-co-config-dialog";
  dialog.className = "cm-co-config-dialog";
  dialog.style.left = `${panelRect.left}px`;
  dialog.style.top  = `${panelRect.top + 44}px`;   // below the header
  // Layer above whatever's currently on top (dynamic — see liftAbove in utils.js).
  liftAbove(dialog, 10);
  dialog.innerHTML = `
    <div class="cm-co-config-header">
      <span><i class="fa-solid fa-gear" style="margin-right:6px;"></i>${game.i18n.localize("CM.CampaignOverview.ConfigTitle")}</span>
      <button id="cm-co-cfg-close" title="${game.i18n.localize("CM.CampaignOverview.Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-co-config-body">
      <div class="cm-co-cfg-group">
        <div class="cm-co-cfg-note">${game.i18n.localize("CM.CampaignOverview.JournalNote")}</div>
        <label class="cm-co-cfg-label">${game.i18n.localize("CM.CampaignOverview.CampaignJournal")}</label>
        <div class="cm-co-cfg-row">
          <input id="cm-co-cfg-journal-uuid"
            class="cm-co-cfg-input"
            type="text"
            placeholder="${game.i18n.localize("CM.CampaignOverview.JournalPlaceholder")}"
            value="${escAttr(journalId)}">
          <button id="cm-co-cfg-journal-browse" class="cm-co-cfg-icon-btn" title="${game.i18n.localize("CM.CampaignOverview.BrowseJournals")}">
            <i class="fa-solid fa-eye"></i>
          </button>
          <button id="cm-co-cfg-journal-create" class="cm-co-cfg-icon-btn" title="${game.i18n.localize("CM.CampaignOverview.CreateJournal")}">
            <i class="fa-solid fa-plus"></i>
          </button>
        </div>
        <div id="cm-co-cfg-journal-name" class="cm-co-cfg-name-hint">
          ${journalName ? `<i class="fa-solid fa-book" style="margin-right:4px;"></i>${escHtml(journalName)}` : ""}
        </div>
        <div class="cm-co-cfg-hint-row">${game.i18n.localize("CM.CampaignOverview.JournalHint")}</div>
      </div>

      <div class="cm-co-cfg-group">
        <label class="cm-co-cfg-label">${game.i18n.localize("CM.Settings.TimeManagement")}</label>
        <div class="cm-co-cfg-field-row">
          <span class="cm-co-cfg-field-label">${game.i18n.localize("CM.Settings.HoursPerDay")}</span>
          <input id="cm-co-cfg-hours-per-day" class="cm-co-cfg-number" type="number" min="1" max="48" step="1" value="${hoursPerDay}">
        </div>
        <div class="cm-co-cfg-hint-row">${game.i18n.localize("CM.Settings.HoursPerDayHint")}</div>
        <div class="cm-co-cfg-field-row" style="margin-top:6px;">
          <span class="cm-co-cfg-field-label">${game.i18n.localize("CM.Settings.MinutesPerTurn")}</span>
          <input id="cm-co-cfg-minutes-per-turn" class="cm-co-cfg-number" type="number" min="1" max="60" step="1" value="${minutesPerTurn}">
        </div>
        <div class="cm-co-cfg-hint-row">${game.i18n.localize("CM.Settings.MinutesPerTurnHint")}</div>
        <div class="cm-co-cfg-field-row" style="margin-top:6px;">
          <span class="cm-co-cfg-field-label">${game.i18n.localize("CM.Settings.DaysPerMonth")}</span>
          <input id="cm-co-cfg-days-per-month" class="cm-co-cfg-number" type="number" min="1" max="100" step="1" value="${daysPerMonth}">
        </div>
        <div class="cm-co-cfg-hint-row">${game.i18n.localize("CM.Settings.DaysPerMonthHint")}</div>
      </div>

      <div class="cm-co-cfg-group">
        <label class="cm-co-cfg-label">Campaign Overview Window: Tabs</label>
        <div class="cm-co-cfg-hint-row" style="margin-bottom:4px;">Drag to reorder · Check to show</div>
        <ul class="cm-co-cfg-tabs-list" id="cm-co-cfg-tabs-list">
          ${tabRowsHTML}
        </ul>
      </div>
    </div>
    <div class="cm-co-config-footer">
      <button id="cm-co-cfg-save" class="cm-co-cfg-btn-primary">${game.i18n.localize("CM.Config.Save")}</button>
      <button id="cm-co-cfg-cancel" class="cm-co-cfg-btn">${game.i18n.localize("CM.Config.Cancel")}</button>
    </div>`;

  document.body.appendChild(dialog);
  makeDraggable(dialog, dialog.querySelector(".cm-co-config-header"));

  const uuidInput = dialog.querySelector("#cm-co-cfg-journal-uuid");
  const nameHint  = dialog.querySelector("#cm-co-cfg-journal-name");

  function _previewJournal(id) {
    const val = id ?? uuidInput.value.trim();
    const doc = val ? game.journal.get(val) : null;
    nameHint.innerHTML = doc
      ? `<i class="fa-solid fa-book" style="margin-right:4px;"></i>${escHtml(doc.name)}`
      : (val ? `<span style="color:#c77;">${game.i18n.localize("CM.Config.HexJournalNotFound")}</span>` : "");
  }
  uuidInput.addEventListener("input", () => _previewJournal());

  // Drag-to-link
  uuidInput.addEventListener("drop", (e) => {
    e.preventDefault();
    try {
      const data = JSON.parse(e.dataTransfer.getData("text/plain"));
      if (data?.type === "JournalEntry" && data?.uuid) {
        const id = data.uuid.split(".").pop();
        uuidInput.value = id;
        _previewJournal(id);
      }
    } catch { /* not JSON */ }
  });
  uuidInput.addEventListener("dragover", (e) => e.preventDefault());

  // Browse / eyeball button
  dialog.querySelector("#cm-co-cfg-journal-browse").addEventListener("click", (e) => {
    e.stopPropagation();
    _openJournalPicker(dialog, uuidInput, _previewJournal);
  });

  // Create new journal
  dialog.querySelector("#cm-co-cfg-journal-create").addEventListener("click", async () => {
    const doc = await JournalEntry.create({ name: "Campaign Journal" });
    if (doc) {
      uuidInput.value = doc.id;
      _previewJournal(doc.id);
    }
  });

  // Tab drag-to-reorder
  const tabList = dialog.querySelector("#cm-co-cfg-tabs-list");
  let _dragSrc = null;
  tabList.addEventListener("dragstart", (e) => {
    _dragSrc = e.target.closest("li");
    e.dataTransfer.effectAllowed = "move";
  });
  tabList.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const target = e.target.closest("li");
    if (target && target !== _dragSrc) {
      const rect  = target.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      tabList.insertBefore(_dragSrc, after ? target.nextSibling : target);
    }
  });
  tabList.addEventListener("dragend", () => { _dragSrc = null; });

  // Buttons
  const _close = () => { document.getElementById("cm-co-journal-picker")?.remove(); dialog.remove(); };
  dialog.querySelector("#cm-co-cfg-close").addEventListener("click",  _close);
  dialog.querySelector("#cm-co-cfg-cancel").addEventListener("click", _close);
  dialog.querySelector("#cm-co-cfg-save").addEventListener("click", async () => {
    const id = uuidInput.value.trim();
    await game.settings.set(MODULE_ID, "campaignJournalId", id);

    // Save time management
    const hpd = Math.max(1, Math.min(48, parseInt(dialog.querySelector("#cm-co-cfg-hours-per-day").value)  || 24));
    const mpt = Math.max(1, Math.min(60, parseInt(dialog.querySelector("#cm-co-cfg-minutes-per-turn").value) || 10));
    await game.settings.set(MODULE_ID, "hoursPerDay",    hpd);
    await game.settings.set(MODULE_ID, "minutesPerTurn", mpt);
    const dpm = Math.max(1, Math.min(100, parseInt(dialog.querySelector("#cm-co-cfg-days-per-month").value) || 30));
    await game.settings.set(MODULE_ID, "daysPerMonth",   dpm);

    // Save tab order + visibility
    const tabOrder  = [...tabList.querySelectorAll("li[data-tab]")].map(li => li.dataset.tab);
    const tabHidden = [...tabList.querySelectorAll("input.cm-co-cfg-tab-vis")]
      .filter(inp => !inp.checked).map(inp => inp.dataset.tab);
    await game.settings.set(MODULE_ID, "campaignOverviewTabs", { order: tabOrder, hidden: tabHidden });
    if (CO.panelEl) _applyTabOrder(CO.panelEl);

    _close();
  });

  // Mousedown outside closes dialog (and picker)
  function _onOutside(e) {
    const picker = document.getElementById("cm-co-journal-picker");
    if (dialog.contains(e.target) || picker?.contains(e.target)) return;
    _close();
    document.removeEventListener("mousedown", _onOutside, true);
  }
  // Defer one frame so this open-click doesn't immediately trigger the handler
  requestAnimationFrame(() => document.addEventListener("mousedown", _onOutside, true));
}

// ── Journal picker ─────────────────────────────────────────────────────────────

function _openJournalPicker(anchorEl, uuidInput, previewFn) {
  // Toggle
  const existing = document.getElementById("cm-co-journal-picker");
  if (existing) { existing.remove(); return; }

  const rect = anchorRect(anchorEl);

  const picker = document.createElement("div");
  picker.id = "cm-co-journal-picker";
  picker.className = "cm-co-journal-picker";
  picker.style.left = `${rect.left}px`;
  picker.style.top  = `${rect.bottom + 4}px`;
  // Layer above whatever's currently on top (dynamic — see liftAbove in utils.js).
  liftAbove(picker, 10);

  const journals = [...game.journal.contents].sort((a, b) => a.name.localeCompare(b.name));

  picker.innerHTML = `
    <div class="cm-co-jp-header">
      <i class="fa-solid fa-book"></i>
      ${game.i18n.localize("CM.CampaignOverview.JournalPickerTitle")}
    </div>
    <div class="cm-co-jp-filter-row">
      <input id="cm-co-jp-filter" class="cm-co-jp-filter" type="text"
        placeholder="${game.i18n.localize("CM.CampaignOverview.JournalPickerFilter")}">
    </div>
    <div class="cm-co-jp-list" id="cm-co-jp-list">
      ${journals.map(j => `
        <div class="cm-co-jp-row" data-id="${j.id}" data-name="${escHtml(j.name)}">
          <span class="cm-co-jp-name"><i class="fa-solid fa-book-open" style="margin-right:5px;opacity:0.5;"></i>${escHtml(j.name)}</span>
          <button class="cm-co-jp-link-btn" title="${game.i18n.localize("CM.CampaignOverview.JournalPickerLink")}">
            <i class="fa-solid fa-link"></i>
          </button>
        </div>`).join("")}
      ${journals.length === 0 ? `<div class="cm-co-jp-empty">${game.i18n.localize("CM.CampaignOverview.JournalPickerEmpty")}</div>` : ""}
    </div>`;

  document.body.appendChild(picker);

  // Filter
  const filterInput = picker.querySelector("#cm-co-jp-filter");
  const list        = picker.querySelector("#cm-co-jp-list");
  filterInput.focus();
  filterInput.addEventListener("input", () => {
    const q = filterInput.value.toLowerCase();
    list.querySelectorAll(".cm-co-jp-row").forEach(row => {
      row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
  });

  // Link buttons
  list.addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-co-jp-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-co-jp-row");
    if (!row) return;
    const id = row.dataset.id;
    uuidInput.value = id;
    previewFn(id);
    picker.remove();
  });
}

function _savePos(panel) {
  game.settings.set(MODULE_ID, "campaignOverviewPos", {
    left:   parseInt(panel.style.left)  || CO_DEFAULT_POS.left,
    top:    parseInt(panel.style.top)   || CO_DEFAULT_POS.top,
    width:  panel.offsetWidth,
    height: panel.offsetHeight,
  });
}

/**
 * Re-fit the panel into the current viewport after a browser resize or a
 * UI-Scale change — unlike _ensurePanel()'s one-time restore clamp, this
 * also shrinks a saved width/height that no longer fits (the piece nothing
 * else does), then persists the result so it doesn't spring back oversized
 * on next reload.
 */
function clampCampaignOverviewSize() {
  const el = CO.panelEl;
  if (!el || !document.body.contains(el) || el.style.display === "none") return;

  const vp = panelViewport();
  const minW = 420, minH = 300; // matches makeResizable()'s defaults for this panel

  const width  = Math.max(minW, Math.min(parseFloat(el.style.width)  || CO_DEFAULT_POS.width,  vp.width  - CO_HEADER_MARGIN));
  const height = Math.max(minH, Math.min(parseFloat(el.style.height) || CO_DEFAULT_POS.height, vp.height - CO_HEADER_MARGIN));

  const left = Math.min(
    Math.max(parseFloat(el.style.left) || CO_DEFAULT_POS.left, -(width - CO_HEADER_MARGIN)),
    Math.max(CO_HEADER_MARGIN, vp.width - width)
  );
  const top = Math.min(
    Math.max(parseFloat(el.style.top) || CO_DEFAULT_POS.top, 0),
    Math.max(0, vp.height - height)
  );

  el.style.left   = `${left}px`;
  el.style.top    = `${top}px`;
  el.style.width  = `${width}px`;
  el.style.height = `${height}px`;
  _savePos(el);
}

let _coResizeDebounce = null;
window.addEventListener("resize", () => {
  clearTimeout(_coResizeDebounce);
  _coResizeDebounce = setTimeout(clampCampaignOverviewSize, 200);
});
Hooks.on("cm:uiScaleChanged", clampCampaignOverviewSize);

/**
 * Escape hatch for a panel dragged out of reach: clears the saved position
 * (so the next open falls back to CO_DEFAULT_POS) and, if the panel is
 * currently mounted, snaps it back immediately. Exposed via a keybinding so
 * it works even when the header itself is unreachable.
 */
export function resetCampaignOverviewPosition() {
  if (!game.user.isGM) return;
  game.settings.set(MODULE_ID, "campaignOverviewPos", {});
  if (CO.panelEl) {
    CO.panelEl.style.left   = `${CO_DEFAULT_POS.left}px`;
    CO.panelEl.style.top    = `${CO_DEFAULT_POS.top}px`;
    CO.panelEl.style.width  = `${CO_DEFAULT_POS.width}px`;
    CO.panelEl.style.height = `${CO_DEFAULT_POS.height}px`;
  }
  ui.notifications.info(game.i18n.localize("CM.Notify.PositionReset"));
}
