/* ============================================================
   Campaign Master — Campaign Overview
   Resizable, draggable multi-tab window.
   Tabs: Sessions (more to follow)
   Header: config gear, close button
   Config: Campaign Journal UUID picker
   Party selector: synced with Party Manager
   ============================================================ */

import {
  MODULE_ID,
  getMapConfig,
  getResolvedConfig,
  getTerrainAtOffset,
  getRegionAtOffset,
  getHexData,
  setHexData,
  addHexNote,
  getMapStatusOptions,
  getDefaultStatusId,
  getHexStatusForParty,
} from "./map-manager.js";
import { escHtml, escAttr, makeDraggable, makeResizable, safeFromUuid, uid, enterToSave } from "./utils.js";
import {
  getParties, getActiveParty, getActivePartyId, saveActivePartyId,
  getPartyConfig, savePartyConfig, saveParties, newPartyId,
  getActorStat, formatTimeDelta,
} from "./party-manager.js";
import {
  getSessions, saveSessions, newSessionId, newNoteId,
  SESSION_STATUSES, formatSessionDelta, getSessionsForParty,
} from "./session-manager.js";

// ── Module state ───────────────────────────────────────────────────────────────

const CO = {
  panelEl:          null,
  visible:          false,
  activeTab:        "sessions",
  activeSessionId:  null,   // currently selected session ID
  noteFilter:       "",     // current note filter string
  _settingHookId:  null,
  // Party tab hooks
  party: {
    timeHookId:    null,
    actorHookId:   null,
    settingHookId: null,
  },
  // Location tab state
  loc: {
    mode:             "party",   // "party" | "hover" | "locked"
    lockedHex:        null,      // { i, j }
    hoverHex:         null,      // { i, j }
    currentHex:       null,      // { i, j } currently displayed
    activeSubTab:     "journal", // "journal" | "notes"
    ctrlHeld:         false,
    partyHexOverride: null,
    moveHandler:      null,
    downHandler:      null,
    keyDown:          null,
    keyUp:            null,
    hooks:            null,
    noteFilter:        "",     // note filter string for hex/exploration notes
    // Exploration-mode state
    lockedLocationId:  null,
    hoverLocationId:   null,
    currentLocationId: null,
  },
};

// ── Tab config ────────────────────────────────────────────────────────────────

const _ALL_TABS = ["sessions", "party", "location"];
const _TAB_LABELS = { sessions: "Sessions", party: "Party", location: "Location" };
const _TAB_ICONS  = { sessions: "fa-scroll", party: "fa-users", location: "fa-map-location-dot" };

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

  // Show/hide buttons
  bar.querySelectorAll(".cm-co-tab").forEach(btn => {
    const tabId = btn.dataset.tab;
    btn.style.display = cfg.hidden.includes(tabId) ? "none" : "";
  });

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

export function toggleCampaignOverview() {
  if (CO.visible) _hide(); else _show();
}

export function closeCampaignOverview() {
  if (CO.visible) _hide();
}

/** Called from canvasReady — re-attaches canvas listeners if the location tab is active. */
export function refreshCampaignOverview() {
  if (!CO.visible || CO.activeTab !== "location") return;
  // Tear down stale PIXI stage listeners and re-attach to the new canvas
  _teardownLocListeners();
  CO.loc.mode             = "party";
  CO.loc.lockedHex        = null;
  CO.loc.hoverHex         = null;
  CO.loc.currentHex       = null;
  CO.loc.lockedLocationId  = null;
  CO.loc.hoverLocationId   = null;
  CO.loc.currentLocationId = null;
  CO.loc.ctrlHeld         = false;
  _setupLocListeners();
  _locRefreshDisplay();
}

// ── Show / Hide ───────────────────────────────────────────────────────────────

function _show() {
  const el = _ensurePanel();
  el.style.display = "flex";
  CO.visible = true;
  _render();
  CO._settingHookId = Hooks.on("updateSetting", (setting) => {
    if (!CO.visible) return;
    if (setting.key === `${MODULE_ID}.activePartyId`) {
      _renderPartySelector();
      // Party changed — reset active session and re-render sessions tab
      CO.activeSessionId = null;
      CO.noteFilter = "";
      const sessPanel = CO.panelEl?.querySelector("#cm-co-panel-sessions");
      if (sessPanel && CO.activeTab === "sessions") _renderSessionsTab(sessPanel);
      // Refresh location tab if active
      if (CO.activeTab === "location") _locRefreshDisplay();
      // Refresh party tab if active
      if (CO.activeTab === "party") _pmRender();
    }
    if (setting.key === `${MODULE_ID}.parties`) _renderPartySelector();
  });
}

function _hide() {
  if (CO.panelEl) CO.panelEl.style.display = "none";
  CO.visible = false;
  if (CO._settingHookId !== null) {
    Hooks.off("updateSetting", CO._settingHookId);
    CO._settingHookId = null;
  }
  _teardownLocListeners();
  _teardownPartyHooks();
  _locCloseHexPicker();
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
        <button id="cm-co-config-btn" title="${game.i18n.localize("CM.CampaignOverview.Configure")}">
          <i class="fa-solid fa-gear"></i>
        </button>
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

    <!-- ── Tab bar ── -->
    <div class="cm-co-tab-bar" id="cm-co-tab-bar">
      <button class="cm-co-tab active" data-tab="sessions">
        <i class="fa-solid fa-scroll"></i>
        ${game.i18n.localize("CM.CampaignOverview.TabSessions")}
      </button>
      <button class="cm-co-tab" data-tab="party">
        <i class="fa-solid fa-users"></i>
        Party
      </button>
      <button class="cm-co-tab" data-tab="location">
        <i class="fa-solid fa-map-location-dot"></i>
        Location
      </button>
    </div>

    <!-- ── Tab content ── -->
    <div class="cm-co-body" id="cm-co-body">
      <div class="cm-co-tab-panel" id="cm-co-panel-sessions"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--party" id="cm-co-panel-party" style="display:none;"></div>
      <div class="cm-co-tab-panel cm-co-tab-panel--location" id="cm-co-panel-location" style="display:none;"></div>
    </div>

    <!-- ── Resize handle ── -->
    <div class="cm-co-resize-handle" id="cm-co-resize"></div>`;

  // Restore position / size
  const pos = game.settings.get(MODULE_ID, "campaignOverviewPos") ?? {};
  el.style.left   = `${pos.left   ?? 120}px`;
  el.style.top    = `${pos.top    ?? 80}px`;
  el.style.width  = `${pos.width  ?? 620}px`;
  el.style.height = `${pos.height ?? 480}px`;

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

// ── Bind events ───────────────────────────────────────────────────────────────

function _bindEvents(el) {
  // Close
  el.querySelector("#cm-co-close-btn").addEventListener("click", () => _hide());

  // Config gear
  el.querySelector("#cm-co-config-btn").addEventListener("click", () => _openConfig());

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

  new Dialog({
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
  }, { width: 300, classes: ["cm-co-custom-time-dialog"] }).render(true);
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
    `<option value="${p.id}" ${p.id === activeId ? "selected" : ""}>${p.name}</option>`
  ).join("");
  sel.innerHTML = none + opts;
}

// ── Tab management ────────────────────────────────────────────────────────────

function _switchTab(el, tab) {
  // Teardown listeners for whichever special tabs were active
  _teardownLocListeners();
  _teardownPartyHooks();

  // Update button states
  el.querySelectorAll(".cm-co-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  // Show correct panel
  el.querySelectorAll(".cm-co-tab-panel").forEach(panel => {
    panel.style.display = panel.id === `cm-co-panel-${tab}` ? "" : "none";
  });
  // Populate panel content and activate tab-specific state
  if (tab === "sessions") _renderSessionsTab(el.querySelector("#cm-co-panel-sessions"));
  if (tab === "party") {
    _renderPartyTab(el.querySelector("#cm-co-panel-party"));
    _setupPartyHooks();
  }
  if (tab === "location") {
    _renderLocationTab(el.querySelector("#cm-co-panel-location"));
    _setupLocListeners();
  }
}

// ── Sessions tab ──────────────────────────────────────────────────────────────

function _renderSessionsTab(panel) {
  if (!panel) return;
  panel.innerHTML = _sessionsHTML();
  _bindSessionEvents(panel);
  _refreshSessionList(panel);
}

function _sessionsHTML() {
  return `
    <!-- Row 1: session selector + search + add + delete -->
    <div class="cm-sess-row cm-sess-row--top">
      <select id="cm-sess-select" class="cm-sess-select"></select>
      <button id="cm-sess-search" class="cm-sess-icon-btn cm-sess-search-btn" title="Search all sessions">
        <i class="fa-solid fa-magnifying-glass"></i>
      </button>
      <button id="cm-sess-add" class="cm-sess-icon-btn" title="${game.i18n.localize("CM.Sessions.AddSession")}">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Sessions.AddSession")}
      </button>
      <button id="cm-sess-delete" class="cm-sess-icon-btn cm-sess-delete-btn" title="Delete Session" style="display:none;">
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>

    <!-- Row 2: status pill + name + world date -->
    <div class="cm-sess-row cm-sess-meta-row" id="cm-sess-meta-row" style="display:none;">
      <span id="cm-sess-status-pill" class="cm-sess-status-pill"></span>
      <input id="cm-sess-title" class="cm-sess-title-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.TitlePlaceholder")}">
      <input id="cm-sess-worlddate" class="cm-sess-worlddate-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.WorldDatePlaceholder")}"
        title="${game.i18n.localize("CM.Sessions.WorldDateTitle")}">
    </div>

    <!-- Row 3: start + finish buttons -->
    <div class="cm-sess-row cm-sess-action-row" id="cm-sess-action-row" style="display:none;">
      <button id="cm-sess-start" class="cm-sess-start-btn" title="${game.i18n.localize("CM.Sessions.StartSession")}">
        <i class="fa-solid fa-play"></i> ${game.i18n.localize("CM.Sessions.StartSession")}
      </button>
      <button id="cm-sess-finish" class="cm-sess-finish-btn" title="Finish Session" style="display:none;">
        <i class="fa-solid fa-flag-checkered"></i> Finish Session
      </button>
    </div>

    <!-- Row 4: date-ran info bar -->
    <div class="cm-sess-info-bar" id="cm-sess-info-bar" style="display:none;"></div>

    <!-- Row 5: filter + new note (active sessions only) -->
    <div class="cm-sess-row cm-sess-filter-row" id="cm-sess-filter-row" style="display:none;">
      <input id="cm-sess-note-filter" class="cm-sess-filter-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.FilterPlaceholder")}">
      <button id="cm-sess-new-note" class="cm-sess-icon-btn" title="${game.i18n.localize("CM.Sessions.NewNote")}">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Sessions.NewNote")}
      </button>
    </div>

    <!-- Notes log (active/prep sessions) -->
    <div class="cm-sess-notes-log" id="cm-sess-notes-log" style="display:none;"></div>

    <!-- Completed session view -->
    <div class="cm-sess-completed-view" id="cm-sess-completed-view" style="display:none;">
      <div class="cm-sess-completed-bar" id="cm-sess-completed-bar">
        <span class="cm-sess-completed-label">
          <i class="fa-solid fa-flag-checkered"></i> Completed
        </span>
        <span id="cm-sess-completed-date" class="cm-sess-completed-date"></span>
        <button id="cm-sess-open-journal" class="cm-sess-icon-btn" title="Open in Journal" style="display:none;">
          <i class="fa-solid fa-book-open"></i> Open Journal
        </button>
      </div>
      <div class="cm-lv-journal-body" id="cm-sess-journal-body"></div>
    </div>

    <!-- No-sessions placeholder -->
    <div class="cm-co-placeholder" id="cm-sess-placeholder" style="display:none;">
      <i class="fa-solid fa-scroll cm-co-placeholder-icon"></i>
      <div class="cm-co-placeholder-text">${game.i18n.localize("CM.Sessions.NoSessions")}</div>
    </div>`;
}

// ── Session events ────────────────────────────────────────────────────────────

function _bindSessionEvents(panel) {
  // Session picker change
  panel.querySelector("#cm-sess-select").addEventListener("change", (e) => {
    CO.activeSessionId = e.target.value || null;
    CO.noteFilter = "";
    _refreshSessionDetail(panel);
  });

  // Session search dialog
  panel.querySelector("#cm-sess-search").addEventListener("click", () => _showSessionSearchDialog(panel));

  // Add new session
  panel.querySelector("#cm-sess-add").addEventListener("click", async () => {
    const partyId = getActivePartyId();
    if (!partyId) {
      ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoActivePartyWarning"));
      return;
    }
    const all = foundry.utils.deepClone(getSessions());
    const id  = newSessionId();
    all[id] = {
      id, title: game.i18n.localize("CM.Sessions.DefaultTitle"),
      partyId, status: "prep",
      dateRan: null, worldTimestamp: null, worldDate: "",
      notes: [],
    };
    await saveSessions(all);
    CO.activeSessionId = id;
    CO.noteFilter = "";
    _refreshSessionList(panel);
  });

  // Title blur → save (blocked for completed sessions)
  panel.querySelector("#cm-sess-title").addEventListener("change", async (e) => {
    const sess = _getActiveSession();
    if (!sess || sess.status === "completed") return;
    await _patchSession(panel, { title: e.target.value.trim() || game.i18n.localize("CM.Sessions.DefaultTitle") });
    _refreshSessionList(panel);   // update dropdown label
  });

  // World date blur → save (blocked for completed sessions)
  panel.querySelector("#cm-sess-worlddate").addEventListener("change", async (e) => {
    const sess = _getActiveSession();
    if (!sess || sess.status === "completed") return;
    await _patchSession(panel, { worldDate: e.target.value });
  });

  // Start session
  panel.querySelector("#cm-sess-start").addEventListener("click", async () => {
    const sess = _getActiveSession();
    if (!sess || sess.status === "completed") return;
    const patch = {
      status:         "active",
      worldTimestamp: game.time.worldTime,
      dateRan:        new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
      realWorldStart: Date.now(),
    };
    await _patchSession(panel, patch);
    _refreshStatusBtn(panel);
    _refreshInfoBar(panel);
    _refreshNotesList(panel);
    _refreshSessionList(panel);
  });

  // Delete session
  panel.querySelector("#cm-sess-delete").addEventListener("click", () => {
    _deleteSession(panel);
  });

  // Finish session
  panel.querySelector("#cm-sess-finish").addEventListener("click", () => {
    _finishSession(panel);
  });

  // Open journal (completed sessions)
  panel.querySelector("#cm-sess-open-journal").addEventListener("click", () => {
    const sess = _getActiveSession();
    if (!sess?.journalPageUuid) return;
    const doc = fromUuidSync(sess.journalPageUuid);
    if (doc) doc.sheet?.render(true);
  });

  // Note filter
  panel.querySelector("#cm-sess-note-filter").addEventListener("input", (e) => {
    CO.noteFilter = e.target.value.toLowerCase();
    _refreshNotesList(panel);
  });

  // New note
  panel.querySelector("#cm-sess-new-note").addEventListener("click", () => {
    _openNoteEditor(panel, null);
  });

  // Notes log event delegation (edit / delete / save / cancel)
  panel.querySelector("#cm-sess-notes-log").addEventListener("click", async (e) => {
    const editBtn   = e.target.closest("[data-note-edit]");
    const deleteBtn = e.target.closest("[data-note-delete]");
    const saveBtn   = e.target.closest("[data-note-save]");
    const cancelBtn = e.target.closest("[data-note-cancel]");

    if (editBtn)   return _openNoteEditor(panel, editBtn.dataset.noteEdit);
    if (deleteBtn) return _deleteNote(panel, deleteBtn.dataset.noteDelete);
    if (saveBtn)   return _saveNoteEditor(panel, saveBtn.dataset.noteSave);
    if (cancelBtn) return _cancelNoteEditor(panel);
  });
}

// ── Session list refresh ──────────────────────────────────────────────────────

function _showSessionSearchDialog(panel) {
  const partyId  = getActivePartyId();
  const sessions = partyId ? getSessionsForParty(partyId) : [];

  const MONTHS = ["January","February","March","April","May","June",
                  "July","August","September","October","November","December"];

  const statusLabel = {
    prep:      game.i18n.localize("CM.Sessions.StatusPrep"),
    active:    game.i18n.localize("CM.Sessions.StatusActive"),
    completed: "Completed",
  };

  // Pre-extract plain text from linked journal pages so they can be searched
  const journalText = {};
  const journalDoc  = {};
  for (const s of sessions) {
    if (s.status === "completed" && s.journalPageUuid) {
      const doc = fromUuidSync(s.journalPageUuid);
      if (doc) {
        journalDoc[s.id]  = doc;
        journalText[s.id] = (doc.text?.content ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
      }
    }
  }

  // Parse realWorldStart into Date for each session that has one
  const sessionDates = {};
  for (const s of sessions) {
    if (s.realWorldStart != null) sessionDates[s.id] = new Date(s.realWorldStart);
  }

  // Collect unique years, months, days present in the data for dropdown options
  const usedYears  = [...new Set(Object.values(sessionDates).map(d => d.getFullYear()))].sort((a,b) => b-a);
  const usedMonths = [...new Set(Object.values(sessionDates).map(d => d.getMonth()))].sort((a,b) => a-b);
  const usedDays   = [...new Set(Object.values(sessionDates).map(d => d.getDate()))].sort((a,b) => a-b);

  const _opt = (val, label) => `<option value="${val}">${label}</option>`;
  const monthOpts = usedMonths.map(m => _opt(m, MONTHS[m])).join("");
  const dayOpts   = usedDays.map(d => _opt(d, d)).join("");
  const yearOpts  = usedYears.map(y => _opt(y, y)).join("");

  const _buildRows = (filtered) => filtered.map(s => {
    const label   = statusLabel[s.status] ?? s.status;
    const dateStr = sessionDates[s.id]
      ? sessionDates[s.id].toLocaleDateString(undefined, { year:"numeric", month:"short", day:"numeric" })
      : (s.dateRan ?? "");
    const dateSpan = dateStr ? `<span class="cm-ss-date">${dateStr}</span>` : "";
    return `<div class="cm-ss-row" data-id="${s.id}">
      <input type="checkbox" class="cm-ss-check" data-id="${s.id}">
      <span class="cm-ss-pill cm-ss-pill--${s.status}">${label}</span>
      <span class="cm-ss-title">${s.title}</span>
      ${dateSpan}
    </div>`;
  }).join("") || `<div class="cm-ss-empty">No sessions match.</div>`;

  const _buildPreview = (sess) => {
    if (!sess) return `<div class="cm-ss-preview-empty">Hover a session to preview.</div>`;

    if (sess.status === "completed") {
      const doc = journalDoc[sess.id];
      if (!doc)              return `<div class="cm-ss-preview-empty">No journal linked.</div>`;
      const html = doc.text?.content ?? "";
      return html
        ? `<div class="cm-ss-preview-journal journal-entry-page">${html}</div>`
        : `<div class="cm-ss-preview-empty">Journal page is empty.</div>`;
    }

    // Active / prep — show notes
    const notes = sess.notes ?? [];
    if (!notes.length) return `<div class="cm-ss-preview-empty">No notes yet.</div>`;
    return notes.map(n => {
      const tags = n.tags?.length ? `<div class="cm-ss-preview-tags">${n.tags.map(t => `<span class="cm-ss-preview-tag">${t}</span>`).join("")}</div>` : "";
      return `<div class="cm-ss-preview-note">${tags}<div class="cm-ss-preview-note-text">${n.text ?? ""}</div></div>`;
    }).join("");
  };

  const content = `
    <div class="cm-ss-layout">
      <div class="cm-ss-left">
        <div class="cm-ss-filters">
          <input class="cm-ss-input" id="cm-ss-name" type="text" placeholder="Filter by name…">
          <div class="cm-ss-date-row">
            <select class="cm-ss-select" id="cm-ss-month">
              <option value="">Month</option>${monthOpts}
            </select>
            <select class="cm-ss-select" id="cm-ss-day">
              <option value="">Day</option>${dayOpts}
            </select>
            <select class="cm-ss-select" id="cm-ss-year">
              <option value="">Year</option>${yearOpts}
            </select>
          </div>
          <input class="cm-ss-input" id="cm-ss-notes" type="text" placeholder="Search notes & journal…">
        </div>
        <div class="cm-ss-list-header">
          <label class="cm-ss-select-all-label">
            <input type="checkbox" id="cm-ss-select-all"> All
          </label>
          <button id="cm-ss-delete-sel" class="cm-ss-delete-sel-btn" disabled>
            <i class="fa-solid fa-trash"></i> Delete (<span id="cm-ss-del-count">0</span>)
          </button>
        </div>
        <div class="cm-ss-list" id="cm-ss-list">${_buildRows(sessions)}</div>
      </div>
      <div class="cm-ss-right">
        <div class="cm-ss-preview-header" id="cm-ss-preview-header">Preview</div>
        <div class="cm-ss-preview-body" id="cm-ss-preview-body">
          <div class="cm-ss-preview-empty">Hover a session to preview.</div>
        </div>
      </div>
    </div>`;

  new Dialog({
    title: "Search Sessions",
    content,
    buttons: { close: { label: "Close" } },
    default: "close",
    render: (html) => {
      const el          = html[0] ?? html;
      const list        = el.querySelector("#cm-ss-list");
      const previewBody = el.querySelector("#cm-ss-preview-body");
      const previewHdr  = el.querySelector("#cm-ss-preview-header");
      const selectAllCb = el.querySelector("#cm-ss-select-all");
      const deleteBtn   = el.querySelector("#cm-ss-delete-sel");
      const delCount    = el.querySelector("#cm-ss-del-count");

      const _updateDeleteBtn = () => {
        const checked = list.querySelectorAll(".cm-ss-check:checked");
        const n = checked.length;
        delCount.textContent = n;
        deleteBtn.disabled = n === 0;
        // Update select-all indeterminate state
        const all = list.querySelectorAll(".cm-ss-check");
        selectAllCb.indeterminate = n > 0 && n < all.length;
        selectAllCb.checked = all.length > 0 && n === all.length;
      };

      const _attachRowHandlers = () => {
        list.querySelectorAll(".cm-ss-row").forEach(row => {
          const sess = sessions.find(s => s.id === row.dataset.id);
          const cb   = row.querySelector(".cm-ss-check");

          row.addEventListener("mouseenter", () => {
            list.querySelectorAll(".cm-ss-row").forEach(r => r.classList.remove("hovered"));
            row.classList.add("hovered");
            previewHdr.textContent = sess?.title ?? "Preview";
            previewBody.innerHTML  = _buildPreview(sess);
          });

          row.addEventListener("click", (e) => {
            // If the click was on the checkbox, let it handle itself
            if (e.target === cb) return;
            CO.activeSessionId = row.dataset.id;
            CO.noteFilter = "";
            _refreshSessionList(panel);
            _refreshSessionDetail(panel);
            el.closest(".app.dialog")?.querySelector(".header-button.close")?.click();
          });

          cb.addEventListener("change", _updateDeleteBtn);
        });
        _updateDeleteBtn();
      };

      selectAllCb.addEventListener("change", () => {
        list.querySelectorAll(".cm-ss-check").forEach(cb => { cb.checked = selectAllCb.checked; });
        _updateDeleteBtn();
      });

      deleteBtn.addEventListener("click", () => {
        const ids = [...list.querySelectorAll(".cm-ss-check:checked")].map(cb => cb.dataset.id);
        if (!ids.length) return;

        const toDelete  = sessions.filter(s => ids.includes(s.id));
        const hasJournal = toDelete.some(s => s.status === "completed" && s.journalPageUuid);
        const names = toDelete.map(s => `<li>${escHtml(s.title)}</li>`).join("");

        new Dialog({
          title: "Delete Sessions",
          content: `<p>Permanently delete ${ids.length} session${ids.length > 1 ? "s" : ""}?</p>
            <ul style="font-size:12px;color:#bbb;max-height:120px;overflow-y:auto;margin:6px 0;">${names}</ul>
            <p style="font-size:12px;color:#999;">This cannot be undone.</p>
            ${hasJournal ? `<label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:#ccc;cursor:pointer;">
              <input type="checkbox" id="cm-ss-del-journals" style="accent-color:#c04040;">
              <span>Also delete linked journal pages</span>
            </label>` : ""}`,
          buttons: {
            confirm: {
              icon: '<i class="fa-solid fa-trash"></i>',
              label: "Delete",
              callback: async (jqHtml) => {
                const delJournals = hasJournal && jqHtml[0].querySelector("#cm-ss-del-journals")?.checked;
                if (delJournals) {
                  for (const s of toDelete) {
                    if (s.journalPageUuid) {
                      const page = fromUuidSync(s.journalPageUuid);
                      if (page) await page.parent?.deleteEmbeddedDocuments("JournalEntryPage", [page.id]);
                    }
                  }
                }
                const all = foundry.utils.deepClone(getSessions());
                for (const id of ids) delete all[id];
                await saveSessions(all);
                if (ids.includes(CO.activeSessionId)) CO.activeSessionId = null;
                CO.noteFilter = "";
                _refreshSessionList(panel);
                _refreshSessionDetail(panel);
                el.closest(".app.dialog")?.querySelector(".header-button.close")?.click();
              },
            },
            cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
          },
          default: "cancel",
        }, { classes: ["cm-config-dialog-app"], width: 420 }).render(true);
      });

      const _filter = () => {
        const name  = el.querySelector("#cm-ss-name").value.trim().toLowerCase();
        const month = el.querySelector("#cm-ss-month").value;  // "" or 0-11
        const day   = el.querySelector("#cm-ss-day").value;    // "" or 1-31
        const year  = el.querySelector("#cm-ss-year").value;   // "" or YYYY
        const query = el.querySelector("#cm-ss-notes").value.trim().toLowerCase();

        const filtered = sessions.filter(s => {
          if (name && !s.title?.toLowerCase().includes(name)) return false;

          // Date dropdowns — match against realWorldStart
          if (month !== "" || day !== "" || year !== "") {
            const d = sessionDates[s.id];
            if (!d) return false;
            if (month !== "" && d.getMonth()    !== Number(month)) return false;
            if (day   !== "" && d.getDate()     !== Number(day))   return false;
            if (year  !== "" && d.getFullYear() !== Number(year))  return false;
          }

          if (query) {
            const inNotes   = s.notes?.some(n => n.text?.toLowerCase().includes(query));
            const inJournal = journalText[s.id]?.includes(query);
            if (!inNotes && !inJournal) return false;
          }
          return true;
        });
        list.innerHTML = _buildRows(filtered);
        _attachRowHandlers();
      };

      el.querySelectorAll(".cm-ss-input, .cm-ss-select").forEach(inp => inp.addEventListener("input", _filter));
      _attachRowHandlers();
    },
  }, { width: 760, height: 520, classes: ["cm-ss-dialog"] }).render(true);
}

function _refreshSessionList(panel) {
  const sel      = panel.querySelector("#cm-sess-select");
  const partyId  = getActivePartyId();
  const sessions = partyId ? getSessionsForParty(partyId) : [];

  const placeholder = panel.querySelector("#cm-sess-placeholder");

  if (sessions.length === 0) {
    sel.innerHTML = `<option value="">${game.i18n.localize("CM.Sessions.NoSessionsOption")}</option>`;
    if (!CO.activeSessionId) {
      placeholder.style.display = "";
      panel.querySelector("#cm-sess-meta-row").style.display  = "none";
      panel.querySelector("#cm-sess-info-bar").style.display  = "none";
      panel.querySelector("#cm-sess-filter-row").style.display = "none";
      panel.querySelector("#cm-sess-notes-log").style.display  = "none";
      return;
    }
  } else {
    placeholder.style.display = "none";
  }

  // Ensure activeSessionId is valid for this party
  if (!sessions.find(s => s.id === CO.activeSessionId)) {
    CO.activeSessionId = sessions[0]?.id ?? null;
  }

  const statusLabel = {
    prep:      game.i18n.localize("CM.Sessions.StatusPrep"),
    active:    game.i18n.localize("CM.Sessions.StatusActive"),
    completed: "Completed",
  };

  // Show last 10 sessions; always include the currently active one
  const MAX_SHOWN = 10;
  let shown = sessions.slice(0, MAX_SHOWN);
  if (CO.activeSessionId && !shown.find(s => s.id === CO.activeSessionId)) {
    const pinned = sessions.find(s => s.id === CO.activeSessionId);
    if (pinned) shown = [pinned, ...shown.slice(0, MAX_SHOWN - 1)];
  }
  const overflow = sessions.length > shown.length;

  if (sessions.length === 0) {
    sel.innerHTML = `<option value="">${game.i18n.localize("CM.Sessions.NoSessionsOption")}</option>`;
  } else {
    sel.innerHTML = shown.map(s =>
      `<option value="${s.id}" ${s.id === CO.activeSessionId ? "selected" : ""}>
        [${statusLabel[s.status] ?? s.status}] ${s.title}
      </option>`
    ).join("");
    if (overflow) {
      sel.innerHTML += `<option value="" disabled>— ${sessions.length - shown.length} more, use 🔍 to search —</option>`;
    }
  }

  _refreshSessionDetail(panel);
}

function _refreshSessionDetail(panel) {
  const sess = _getActiveSession();

  const metaRow       = panel.querySelector("#cm-sess-meta-row");
  const actionRow     = panel.querySelector("#cm-sess-action-row");
  const filterRow     = panel.querySelector("#cm-sess-filter-row");
  const notesLog      = panel.querySelector("#cm-sess-notes-log");
  const completedView = panel.querySelector("#cm-sess-completed-view");
  const placeholder   = panel.querySelector("#cm-sess-placeholder");

  const _hideAll = () => {
    metaRow.style.display       = "none";
    actionRow.style.display     = "none";
    filterRow.style.display     = "none";
    notesLog.style.display      = "none";
    completedView.style.display = "none";
  };

  const deleteBtn = panel.querySelector("#cm-sess-delete");

  if (!sess) {
    _hideAll();
    placeholder.style.display = "";
    if (deleteBtn) deleteBtn.style.display = "none";
    return;
  }

  if (deleteBtn) deleteBtn.style.display = "";
  placeholder.style.display = "none";
  metaRow.style.display     = "";

  // Populate editable fields (readonly for completed)
  const titleInput = panel.querySelector("#cm-sess-title");
  const dateInput  = panel.querySelector("#cm-sess-worlddate");
  titleInput.value    = sess.title;
  dateInput.value     = sess.worldDate ?? "";
  titleInput.readOnly = sess.status === "completed";
  dateInput.readOnly  = sess.status === "completed";

  _refreshStatusBtn(panel);
  _refreshInfoBar(panel);

  if (sess.status === "completed") {
    // Show completed view; hide notes/filter
    actionRow.style.display     = "none";
    filterRow.style.display     = "none";
    notesLog.style.display      = "none";
    completedView.style.display = "";
    _renderCompletedSession(panel, sess);
  } else {
    // Active / prep — show notes interface
    actionRow.style.display     = "";
    filterRow.style.display     = "";
    notesLog.style.display      = "";
    completedView.style.display = "none";
    _refreshNotesList(panel);
  }
}

function _refreshStatusBtn(panel) {
  const sess = _getActiveSession();
  if (!sess) return;

  // Status pill
  const pill = panel.querySelector("#cm-sess-status-pill");
  if (pill) {
    const PILL_LABEL = { prep: "Prep", active: "Active", completed: "Completed" };
    pill.textContent = PILL_LABEL[sess.status] ?? sess.status;
    pill.className   = `cm-sess-status-pill cm-sess-status-pill--${sess.status}`;
  }

  // Start / Finish buttons
  const startBtn  = panel.querySelector("#cm-sess-start");
  const finishBtn = panel.querySelector("#cm-sess-finish");
  if (!startBtn) return;

  if (sess.status === "completed") {
    startBtn.style.display  = "none";
    if (finishBtn) finishBtn.style.display = "none";
    return;
  }

  startBtn.style.display = "";
  if (sess.status === "active") {
    startBtn.innerHTML = `<i class="fa-solid fa-rotate-right"></i> ${game.i18n.localize("CM.Sessions.RestartSession")}`;
    startBtn.title     = game.i18n.localize("CM.Sessions.RestartSessionTitle");
    startBtn.classList.add("cm-sess-start-btn--restart");
    if (finishBtn) finishBtn.style.display = "";
  } else {
    startBtn.innerHTML = `<i class="fa-solid fa-play"></i> ${game.i18n.localize("CM.Sessions.StartSession")}`;
    startBtn.title     = game.i18n.localize("CM.Sessions.StartSession");
    startBtn.classList.remove("cm-sess-start-btn--restart");
    if (finishBtn) finishBtn.style.display = "none";
  }
}

function _refreshInfoBar(panel) {
  const bar  = panel.querySelector("#cm-sess-info-bar");
  const sess = _getActiveSession();
  if (!sess) { bar.style.display = "none"; return; }

  const parts = [];
  if (sess.dateRan)        parts.push(`<i class="fa-solid fa-calendar-day"></i> ${sess.dateRan}`);
  if (sess.worldTimestamp != null) parts.push(`<i class="fa-solid fa-hourglass-start"></i> ${game.i18n.localize("CM.Sessions.WorldStartLabel")}: ${_formatWorldTime(sess.worldTimestamp)}`);
  if (sess.worldDate)      parts.push(`<i class="fa-solid fa-scroll"></i> ${sess.worldDate}`);

  if (parts.length) {
    bar.innerHTML = parts.join('<span class="cm-sess-info-sep">·</span>');
    bar.style.display = "";
  } else {
    bar.style.display = "none";
  }
}

// ── Notes list ────────────────────────────────────────────────────────────────

function _refreshNotesList(panel) {
  const log  = panel.querySelector("#cm-sess-notes-log");
  const sess = _getActiveSession();
  if (!log || !sess) return;

  // Preserve any open editor row
  const openEditorId = log.querySelector(".cm-sess-note-editor")?.dataset.editorFor ?? null;
  const openEditorIsNew = log.querySelector(".cm-sess-note-editor")?.dataset.editorNew === "1";

  const notes = (sess.notes ?? []).filter(n => {
    if (!CO.noteFilter) return true;
    const q = CO.noteFilter;
    return n.text?.toLowerCase().includes(q)
      || n.tags?.some(t => t.toLowerCase().includes(q));
  });

  if (notes.length === 0 && !openEditorIsNew) {
    log.innerHTML = `<div class="cm-sess-notes-empty">${game.i18n.localize("CM.Sessions.NoNotes")}</div>`;
    // Re-inject new-note editor if it was open
    if (openEditorIsNew) log.insertAdjacentHTML("afterbegin", _noteEditorHTML(null, sess));
    return;
  }

  log.innerHTML = notes.map(n => _noteCardHTML(n, sess)).join("");

  // Restore open editor if applicable
  if (openEditorIsNew) {
    log.insertAdjacentHTML("afterbegin", _noteEditorHTML(null, sess));
  } else if (openEditorId) {
    const card = log.querySelector(`[data-note-id="${openEditorId}"]`);
    if (card) card.replaceWith(_createNoteEditorEl(openEditorId, sess));
  }
}

function _noteCardHTML(note, sess) {
  const delta   = note.worldTimestampDelta != null ? `+${formatSessionDelta(note.worldTimestampDelta)}` : "—";
  const worldTs = note.worldTime != null ? _formatWorldTime(note.worldTime) : "";
  const tagsHtml = (note.tags ?? []).map(t =>
    `<span class="cm-sess-note-tag">${escHtml(t)}</span>`).join("");
  const ref = note.locationRef;
  const locationBadge = ref
    ? `<span class="cm-sess-note-location" title="Hex ${escAttr(String(ref.hexNum))}">
         <i class="fa-solid fa-map-location-dot"></i>
         Hex #${escHtml(String(ref.hexNum))}${ref.hexName && ref.hexName !== "Unknown" ? ` — ${escHtml(ref.hexName)}` : ""}
       </span>`
    : "";
  return `
    <div class="cm-sess-note-card" data-note-id="${note.id}">
      <div class="cm-sess-note-header">
        <span class="cm-sess-note-delta" title="${game.i18n.localize("CM.Sessions.DeltaTitle")}">${delta}${worldTs ? ` <span class="cm-sess-note-worldtime" title="World time">(${escHtml(worldTs)})</span>` : ""}</span>
        <span class="cm-sess-note-tags">${tagsHtml}</span>
        <div class="cm-sess-note-actions">
          <button data-note-edit="${note.id}" class="cm-sess-note-btn" title="${game.i18n.localize("CM.Sessions.EditNote")}">
            <i class="fa-solid fa-pen"></i>
          </button>
          <button data-note-delete="${note.id}" class="cm-sess-note-btn cm-sess-note-btn--danger" title="${game.i18n.localize("CM.Sessions.DeleteNote")}">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </div>
      ${locationBadge}
      <div class="cm-sess-note-text">${escHtml(note.text ?? "")}</div>
    </div>`;
}

// ── Note editor ───────────────────────────────────────────────────────────────

function _noteEditorHTML(noteId, sess) {
  const note  = noteId ? (sess.notes ?? []).find(n => n.id === noteId) : null;
  const delta = sess.worldTimestamp != null
    ? formatSessionDelta(game.time.worldTime - sess.worldTimestamp)
    : "—";
  const isNew = !noteId;
  return `
    <div class="cm-sess-note-editor" data-editor-for="${noteId ?? ""}" data-editor-new="${isNew ? "1" : ""}">
      <div class="cm-sess-editor-header">
        <span class="cm-sess-editor-delta">
          <i class="fa-solid fa-hourglass" style="opacity:.5;margin-right:4px;"></i>
          ${isNew ? delta : (note?.worldTimestampDelta != null ? `+${formatSessionDelta(note.worldTimestampDelta)}` : "—")}
        </span>
        <input class="cm-sess-editor-tags" type="text"
          placeholder="${game.i18n.localize("CM.Sessions.TagsPlaceholder")}"
          value="${escAttr((note?.tags ?? []).join(", "))}">
      </div>
      <textarea class="cm-sess-editor-text"
        placeholder="${game.i18n.localize("CM.Sessions.NotePlaceholder")}"
        rows="4">${escHtml(note?.text ?? "")}</textarea>
      <div class="cm-sess-editor-footer">
        <button data-note-save="${noteId ?? ""}" class="cm-co-cfg-btn-primary">
          ${game.i18n.localize("CM.Config.Save")}
        </button>
        <button data-note-cancel class="cm-co-cfg-btn">
          ${game.i18n.localize("CM.Config.Cancel")}
        </button>
      </div>
    </div>`;
}

function _createNoteEditorEl(noteId, sess) {
  const tmp = document.createElement("div");
  tmp.innerHTML = _noteEditorHTML(noteId, sess);
  return tmp.firstElementChild;
}

function _openNoteEditor(panel, noteId) {
  const log  = panel.querySelector("#cm-sess-notes-log");
  const sess = _getActiveSession();
  if (!log || !sess) return;

  // Close any existing editor first
  log.querySelector(".cm-sess-note-editor")?.remove();

  if (noteId) {
    // Replace the existing card with an editor in place
    const card = log.querySelector(`[data-note-id="${noteId}"]`);
    if (card) card.replaceWith(_createNoteEditorEl(noteId, sess));
  } else {
    // New note: prepend editor to log
    log.insertAdjacentHTML("afterbegin", _noteEditorHTML(null, sess));
  }

  // Focus the textarea and attach Enter-to-save
  const ta = log.querySelector(".cm-sess-editor-text");
  if (ta) {
    ta.focus();
    enterToSave(ta, () => {
      const saveBtn = log.querySelector(`[data-note-save]`);
      if (saveBtn) saveBtn.click();
    });
  }
}

function _cancelNoteEditor(panel) {
  const log = panel.querySelector("#cm-sess-notes-log");
  if (!log) return;
  const editor = log.querySelector(".cm-sess-note-editor");
  if (!editor) return;
  const noteId = editor.dataset.editorFor || null;
  editor.remove();
  // If editing an existing note, re-render its card
  if (noteId) _refreshNotesList(panel);
}

async function _saveNoteEditor(panel, noteId) {
  const log  = panel.querySelector("#cm-sess-notes-log");
  const sess = _getActiveSession();
  if (!log || !sess) return;

  const editor   = log.querySelector(".cm-sess-note-editor");
  if (!editor) return;

  const rawTags  = editor.querySelector(".cm-sess-editor-tags").value;
  const tags     = rawTags.split(",").map(t => t.trim()).filter(Boolean);
  const text     = editor.querySelector(".cm-sess-editor-text").value.trim();

  // Remove editor before refreshing so the preservation logic doesn't re-insert it
  editor.remove();

  const all  = foundry.utils.deepClone(getSessions());
  const s    = all[sess.id];
  if (!s) return;
  s.notes ??= [];

  const isNew = !noteId;
  if (isNew) {
    const delta = sess.worldTimestamp != null
      ? (game.time.worldTime - sess.worldTimestamp)
      : null;
    s.notes.unshift({ id: newNoteId(), worldTimestampDelta: delta, worldTime: game.time.worldTime, tags, text });
  } else {
    const idx = s.notes.findIndex(n => n.id === noteId);
    if (idx !== -1) {
      s.notes[idx] = { ...s.notes[idx], tags, text };
    }
  }

  await saveSessions(all);
  _refreshNotesList(panel);
}

async function _deleteNote(panel, noteId) {
  const sess = _getActiveSession();
  if (!sess) return;

  const all  = foundry.utils.deepClone(getSessions());
  const s    = all[sess.id];
  if (!s) return;
  s.notes = (s.notes ?? []).filter(n => n.id !== noteId);
  await saveSessions(all);
  _refreshNotesList(panel);
}

// ── Session completion ────────────────────────────────────────────────────────

function _finishSession(panel) {
  const sess = _getActiveSession();
  if (!sess || sess.status !== "active") return;

  const confirmed = new Promise((resolve) => {
    new Dialog({
      title: "Finish Session",
      content: `<p>Complete <strong>${escHtml(sess.title)}</strong>?</p>
        <p style="font-size:12px;color:#999;">This will create a journal page from the session notes and lock the session.</p>`,
      buttons: {
        confirm: {
          icon: '<i class="fa-solid fa-flag-checkered"></i>',
          label: "Finish Session",
          callback: () => resolve(true),
        },
        cancel: {
          icon: '<i class="fa-solid fa-xmark"></i>',
          label: "Cancel",
          callback: () => resolve(false),
        },
      },
      default: "cancel",
    }, { classes: ["cm-config-dialog-app"], width: 360 }).render(true);
  });

  confirmed.then(async (ok) => {
    if (!ok) return;
    await _completeSession(panel);
  });
}

function _deleteSession(panel) {
  const sess = _getActiveSession();
  if (!sess) return;

  const isCompleted = sess.status === "completed";
  const hasJournal  = isCompleted && !!sess.journalPageUuid;

  const extraContent = hasJournal
    ? `<label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12px;color:#ccc;cursor:pointer;">
        <input type="checkbox" id="cm-sess-del-journal" style="accent-color:#c04040;cursor:pointer;" />
        <span>Also delete the journal page for this session</span>
       </label>`
    : "";

  const result = new Promise((resolve) => {
    new Dialog({
      title: "Delete Session",
      content: `<p>Delete <strong>${escHtml(sess.title)}</strong>?</p>
        <p style="font-size:12px;color:#999;">This cannot be undone.</p>
        ${extraContent}`,
      buttons: {
        confirm: {
          icon: '<i class="fa-solid fa-trash"></i>',
          label: "Delete",
          callback: (jqHtml) => {
            const delJournal = hasJournal && jqHtml[0].querySelector("#cm-sess-del-journal")?.checked;
            resolve({ ok: true, delJournal });
          },
        },
        cancel: {
          icon: '<i class="fa-solid fa-xmark"></i>',
          label: "Cancel",
          callback: () => resolve({ ok: false }),
        },
      },
      default: "cancel",
    }, { classes: ["cm-config-dialog-app"], width: 360 }).render(true);
  });

  result.then(async ({ ok, delJournal }) => {
    if (!ok) return;

    // Optionally delete journal page
    if (delJournal && sess.journalPageUuid) {
      const page = fromUuidSync(sess.journalPageUuid);
      if (page) await page.parent?.deleteEmbeddedDocuments("JournalEntryPage", [page.id]);
    }

    // Remove session record
    const all = foundry.utils.deepClone(getSessions());
    delete all[sess.id];
    await saveSessions(all);

    CO.activeSessionId = null;
    CO.noteFilter = "";
    _refreshSessionList(panel);
  });
}

async function _completeSession(panel) {
  const sess = _getActiveSession();
  if (!sess) return;

  const party          = getActiveParty();
  const partyName      = party?.name ?? "Unknown Party";
  const realWorldEnd   = Date.now();
  const completedAt    = new Date(realWorldEnd).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const endWorldTs     = game.time.worldTime;

  // Build the journal page HTML content
  const pageHtml = _buildSessionJournalHTML(sess, partyName, completedAt, endWorldTs, realWorldEnd);

  // Get or create the party category page in the campaign journal, then create the session page
  let journalPageUuid = null;
  const journalId = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  const journal   = journalId ? game.journal.get(journalId) : null;

  if (journal) {
    try {
      // Get or create the native V13 JournalEntryCategory for this party
      const categoryId = await _ensurePartyCategory(journal, partyName);

      // Create session journal page, assigned to the party's category
      const pageData = {
        name:  `${sess.title} (${completedAt})`,
        type:  "text",
        text:  { content: pageHtml, format: 1 },
        flags: { [MODULE_ID]: { sessionParty: partyName, sessionId: sess.id } },
      };
      if (categoryId) pageData.category = categoryId;

      const created = await journal.createEmbeddedDocuments("JournalEntryPage", [pageData]);
      journalPageUuid = created[0]?.uuid ?? null;
    } catch (err) {
      console.error("Campaign Overview | Failed to create session journal page:", err);
      ui.notifications.warn("Could not create journal page — session will still be marked complete.");
    }
  } else {
    ui.notifications.warn("No Campaign Journal configured. Session completed without a journal page.");
  }

  // Slim down the session data — keep only what we need
  const all = foundry.utils.deepClone(getSessions());
  all[sess.id] = {
    id:               sess.id,
    title:            sess.title,
    partyId:          sess.partyId,
    status:           "completed",
    dateRan:          sess.dateRan,
    completedAt,
    realWorldStart:   sess.realWorldStart ?? null,
    realWorldEnd,
    journalPageUuid:  journalPageUuid ?? "",
  };
  await saveSessions(all);

  _refreshSessionList(panel);
}

async function _ensurePartyCategory(journal, partyName) {
  // Use Foundry V13's native JournalEntryCategory system
  if (!journal.categories) return null;
  const existing = journal.categories.find(c => c.name === partyName);
  if (existing) return existing.id;
  try {
    const [created] = await journal.createEmbeddedDocuments("JournalEntryCategory", [{ name: partyName }]);
    return created?.id ?? null;
  } catch (err) {
    console.warn("Campaign Overview | Could not create journal category:", err.message);
    return null;
  }
}

function _buildSessionJournalHTML(sess, partyName, completedAt, endWorldTs, realWorldEnd) {
  const startWorld = sess.worldTimestamp != null ? _formatWorldTime(sess.worldTimestamp) : "—";
  const endWorld   = endWorldTs != null ? _formatWorldTime(endWorldTs) : "—";

  const rwStart    = sess.realWorldStart != null ? _formatRealDateTime(sess.realWorldStart) : (sess.dateRan ?? "—");
  const rwEnd      = realWorldEnd        != null ? _formatRealDateTime(realWorldEnd)        : completedAt;
  const rwDuration = (sess.realWorldStart != null && realWorldEnd != null)
    ? _formatRealDuration(sess.realWorldStart, realWorldEnd) : null;

  // Header
  let html = `<h2>Session Info</h2>
<p><strong>Party:</strong> ${escHtml(partyName)}</p>
<p><strong>Session Start:</strong> ${escHtml(rwStart)}</p>
<p><strong>Session End:</strong> ${escHtml(rwEnd)}</p>${rwDuration ? `\n<p><strong>Duration:</strong> ${escHtml(rwDuration)}</p>` : ""}
<p><strong>World Start:</strong> ${escHtml(startWorld)}</p>
<p><strong>World End:</strong> ${escHtml(endWorld)}</p>`;

  if (sess.worldDate) {
    html += `\n<p><strong>In-World Date:</strong> ${escHtml(sess.worldDate)}</p>`;
  }

  // Notes
  const notes = sess.notes ?? [];
  if (notes.length > 0) {
    html += `\n<hr>\n<h2>Session Notes</h2>`;

    // Group by location if any have a locationRef
    const withLoc    = notes.filter(n => n.locationRef);
    const withoutLoc = notes.filter(n => !n.locationRef);

    if (withLoc.length > 0) {
      // Gather unique locations
      const locGroups = {};
      withLoc.forEach(n => {
        const key = `${n.locationRef.i},${n.locationRef.j}`;
        if (!locGroups[key]) locGroups[key] = { ref: n.locationRef, notes: [] };
        locGroups[key].notes.push(n);
      });

      for (const { ref, notes: locNotes } of Object.values(locGroups)) {
        const locLabel = ref.hexName && ref.hexName !== "Unknown"
          ? `Hex #${escHtml(String(ref.hexNum))} — ${escHtml(ref.hexName)}`
          : `Hex #${escHtml(String(ref.hexNum))}`;
        html += `\n<h3><i class="fa-solid fa-map-location-dot"></i> ${locLabel}</h3>`;
        locNotes.forEach(n => {
          const delta = n.worldTimestampDelta != null ? `[+${formatSessionDelta(n.worldTimestampDelta)}] ` : "";
          const tags  = (n.tags ?? []).length ? ` <em>(${n.tags.map(t => escHtml(t)).join(", ")})</em>` : "";
          html += `\n<p><strong>${escHtml(delta)}</strong>${tags}<br>${escHtml(n.text)}</p>`;
        });
      }
    }

    if (withoutLoc.length > 0) {
      if (withLoc.length > 0) html += `\n<h3>General Notes</h3>`;
      withoutLoc.forEach(n => {
        const delta = n.worldTimestampDelta != null ? `[+${formatSessionDelta(n.worldTimestampDelta)}] ` : "";
        const tags  = (n.tags ?? []).length ? ` <em>(${n.tags.map(t => escHtml(t)).join(", ")})</em>` : "";
        html += `\n<p><strong>${escHtml(delta)}</strong>${tags}<br>${escHtml(n.text)}</p>`;
      });
    }
  }

  return html;
}

function _formatRealDateTime(ms) {
  return new Date(ms).toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function _formatRealDuration(startMs, endMs) {
  const totalMins = Math.round(Math.abs(endMs - startMs) / 60000);
  const hrs  = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0)  return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

function _renderCompletedSession(panel, sess) {
  const dateEl   = panel.querySelector("#cm-sess-completed-date");
  const openBtn  = panel.querySelector("#cm-sess-open-journal");
  const bodyEl   = panel.querySelector("#cm-sess-journal-body");

  // Show date and duration in the bar
  if (dateEl) {
    const parts = [];
    if (sess.completedAt) parts.push(sess.completedAt);
    if (sess.realWorldStart && sess.realWorldEnd) {
      parts.push(`· ${_formatRealDuration(sess.realWorldStart, sess.realWorldEnd)}`);
    }
    dateEl.textContent = parts.length ? `— ${parts.join(" ")}` : "";
  }

  if (!sess.journalPageUuid) {
    if (openBtn) openBtn.style.display = "none";
    if (bodyEl) bodyEl.innerHTML = `<p class="cm-lv-empty">No journal page linked to this session.</p>`;
    return;
  }

  const doc = fromUuidSync(sess.journalPageUuid);
  if (!doc) {
    if (openBtn) openBtn.style.display = "none";
    if (bodyEl) bodyEl.innerHTML = `<p class="cm-lv-empty cm-lv-error">Journal page not found.</p>`;
    return;
  }

  if (openBtn) openBtn.style.display = "";

  const content = doc.text?.content ?? "";
  if (bodyEl) {
    bodyEl.innerHTML = content
      ? `<div class="cm-lv-journal-content">${content}</div>`
      : `<p class="cm-lv-empty">Page is empty.</p>`;
  }
}

// ── Session patch helper ──────────────────────────────────────────────────────

async function _patchSession(panel, patch) {
  if (!CO.activeSessionId) return;
  const all = foundry.utils.deepClone(getSessions());
  if (!all[CO.activeSessionId]) return;
  Object.assign(all[CO.activeSessionId], patch);
  await saveSessions(all);
}

function _getActiveSession() {
  if (!CO.activeSessionId) return null;
  return getSessions()[CO.activeSessionId] ?? null;
}

// ── Formatting helpers ────────────────────────────────────────────────────────

function _formatWorldTime(secs) {
  if (secs == null) return "—";
  const hpd = game.settings.get(MODULE_ID, "hoursPerDay") ?? 24;
  const spd = hpd * 3600;
  const s   = Math.floor(Math.abs(Number(secs)));
  const min = Math.floor(s / 60) % 60;
  const hr  = Math.floor(s / 3600) % hpd;
  const day = Math.floor(s / spd) + 1;
  return `Day ${day}, ${String(hr).padStart(2,"0")}:${String(min).padStart(2,"0")}`;
}

// _escHtml / _escAttr → imported from utils.js as escHtml / escAttr

// ── Config dialog ─────────────────────────────────────────────────────────────

function _openConfig() {
  // Toggle: close if already open
  const existing = document.getElementById("cm-co-config-dialog");
  if (existing) { existing.remove(); return; }

  const journalId   = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  const journal     = journalId ? game.journal.get(journalId) : null;
  const journalName = journal?.name ?? (journalId ? `(ID: ${journalId})` : "");
  const tabCfg      = _getTabConfig();

  const tabRowsHTML = tabCfg.order.map(tabId => `
    <li class="cm-co-cfg-tab-item" data-tab="${tabId}" draggable="true">
      <span class="cm-co-cfg-tab-drag"><i class="fa-solid fa-grip-vertical"></i></span>
      <input type="checkbox" class="cm-co-cfg-tab-vis" data-tab="${tabId}"
        ${tabCfg.hidden.includes(tabId) ? "" : "checked"}>
      <i class="fa-solid ${_TAB_ICONS[tabId]}" style="font-size:11px;color:#777;"></i>
      <span class="cm-co-cfg-tab-label">${_TAB_LABELS[tabId]}</span>
    </li>`).join("");

  // Position near the main panel
  const panelRect = CO.panelEl?.getBoundingClientRect() ?? { left: 120, top: 80, width: 0 };

  const dialog = document.createElement("div");
  dialog.id = "cm-co-config-dialog";
  dialog.className = "cm-co-config-dialog";
  dialog.style.left = `${panelRect.left}px`;
  dialog.style.top  = `${panelRect.top + 44}px`;   // below the header
  dialog.innerHTML = `
    <div class="cm-co-config-header">
      <span><i class="fa-solid fa-gear" style="margin-right:6px;"></i>${game.i18n.localize("CM.CampaignOverview.ConfigTitle")}</span>
      <button id="cm-co-cfg-close" title="${game.i18n.localize("CM.CampaignOverview.Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-co-config-body">
      <div class="cm-co-cfg-group">
        <label class="cm-co-cfg-label">${game.i18n.localize("CM.CampaignOverview.CampaignJournal")}</label>
        <div class="cm-co-cfg-row">
          <input id="cm-co-cfg-journal-uuid"
            class="cm-co-cfg-input"
            type="text"
            placeholder="${game.i18n.localize("CM.CampaignOverview.JournalPlaceholder")}"
            value="${journalId}">
          <button id="cm-co-cfg-journal-browse" class="cm-co-cfg-icon-btn" title="${game.i18n.localize("CM.CampaignOverview.BrowseJournals")}">
            <i class="fa-solid fa-eye"></i>
          </button>
        </div>
        <div id="cm-co-cfg-journal-name" class="cm-co-cfg-name-hint">
          ${journalName ? `<i class="fa-solid fa-book" style="margin-right:4px;"></i>${journalName}` : ""}
        </div>
        <div class="cm-co-cfg-hint-row">${game.i18n.localize("CM.CampaignOverview.JournalHint")}</div>
      </div>

      <div class="cm-co-cfg-group">
        <label class="cm-co-cfg-label">Tabs</label>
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
      ? `<i class="fa-solid fa-book" style="margin-right:4px;"></i>${doc.name}`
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

  const rect = anchorEl.getBoundingClientRect();

  const picker = document.createElement("div");
  picker.id = "cm-co-journal-picker";
  picker.className = "cm-co-journal-picker";
  picker.style.left = `${rect.left}px`;
  picker.style.top  = `${rect.bottom + 4}px`;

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
        <div class="cm-co-jp-row" data-id="${j.id}" data-name="${j.name.replace(/"/g, "&quot;")}">
          <span class="cm-co-jp-name"><i class="fa-solid fa-book-open" style="margin-right:5px;opacity:0.5;"></i>${j.name}</span>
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

// _makeDraggable / _makeResizable → imported from utils.js as makeDraggable / makeResizable

function _savePos(panel) {
  game.settings.set(MODULE_ID, "campaignOverviewPos", {
    left:   parseInt(panel.style.left)  || 120,
    top:    parseInt(panel.style.top)   || 80,
    width:  panel.offsetWidth,
    height: panel.offsetHeight,
  });
}

// ── Location tab ──────────────────────────────────────────────────────────────

function _locPanel() {
  return CO.panelEl?.querySelector("#cm-co-panel-location");
}

function _renderLocationTab(panel) {
  if (!panel) return;
  panel.innerHTML = _locationTabHTML();
  _bindLocEvents(panel);
  _locUpdateModeUI();
  _locRefreshDisplay();
}

function _locationTabHTML() {
  if (_isExplorScene()) return _locationTabHTMLExploration();
  const modeCls = CO.loc.mode;
  const modeIcon = { party: "fa-users", hover: "fa-eye", locked: "fa-lock" }[modeCls] ?? "fa-users";
  const modeTitle = { party: "Tracking party token", hover: "Ctrl held — hovering", locked: "Locked to hex" }[modeCls] ?? "";
  const jActive = CO.loc.activeSubTab === "journal";
  const nActive = CO.loc.activeSubTab === "notes";
  return `
    <div class="cm-co-lv-wrap">
      <!-- Mode bar -->
      <div class="cm-co-lv-mode-bar">
        <span class="cm-lv-mode-pill cm-lv-mode-${modeCls}" id="cm-co-lv-mode-pill" title="${modeTitle}">
          <i class="fa-solid ${modeIcon}"></i>
        </span>
        <button class="cm-lv-release-btn" id="cm-co-lv-release" title="Release lock"
          ${modeCls === "locked" ? "" : 'style="display:none"'}>
          <i class="fa-solid fa-lock-open"></i> Release
        </button>
      </div>

      <!-- Hex header -->
      <div class="cm-lv-hex-header">
        <div class="cm-lv-hex-primary">
          <div class="cm-lv-hex-title">
            <button class="cm-lv-hexlink-btn" id="cm-co-lv-hexlink" title="Link hex journal page">
              <i class="fa-solid fa-link"></i>
            </button>
            <span id="cm-co-lv-hexnum" class="cm-lv-hexnum">??</span>
            <span class="cm-lv-hexsep"> — </span>
            <span id="cm-co-lv-hexname" class="cm-lv-hexname cm-lv-hexname-unknown">Unknown</span>
          </div>
          <div class="cm-lv-tags-area" id="cm-co-lv-tags-area" style="display:none">
            <span class="cm-lv-tags-list" id="cm-co-lv-tags"></span>
            <button class="cm-lv-add-tag-btn" id="cm-co-lv-add-tag-btn" title="Add tag to hex">
              <i class="fa-solid fa-tag"></i>
            </button>
          </div>
        </div>
        <div class="cm-lv-hex-meta">
          <select class="cm-lv-status-select" id="cm-co-lv-status"></select>
          <div class="cm-lv-meta-row">
            <span class="cm-lv-meta-swatch" id="cm-co-lv-terrain-swatch" style="display:none"></span>
            <span class="cm-lv-meta-label">Terrain</span>
            <span class="cm-lv-meta-name" id="cm-co-lv-terrain-name">—</span>
          </div>
          <div class="cm-lv-meta-row">
            <span class="cm-lv-meta-swatch" id="cm-co-lv-region-swatch" style="display:none"></span>
            <span class="cm-lv-meta-label">Region</span>
            <span class="cm-lv-meta-name" id="cm-co-lv-region-name">—</span>
          </div>
        </div>
      </div>

      <!-- Sub-tab bar -->
      <div class="cm-lv-tabbar">
        <button class="cm-lv-tab ${jActive ? "active" : ""}" data-co-lv-tab="journal">Journal</button>
        <button class="cm-lv-tab ${nActive ? "active" : ""}" data-co-lv-tab="notes">Notes</button>
        <div class="cm-lv-tabbar-spacer"></div>
        <button class="cm-lv-add-note-btn" id="cm-co-lv-add-note-btn">
          <i class="fa-solid fa-plus"></i> Add Note
        </button>
      </div>

      <!-- Content -->
      <div class="cm-lv-content">
        <div class="cm-lv-panel ${jActive ? "" : "cm-lv-hidden"}" data-co-lv-panel="journal" id="cm-co-lv-journal-panel">
          <div class="cm-lv-journal-bar" id="cm-co-lv-journal-bar">
            <span class="cm-lv-journal-linked-name" id="cm-co-lv-journal-linked-name"></span>
            <div class="cm-lv-journal-bar-actions">
              <button class="cm-lv-jbar-btn" id="cm-co-lv-journal-open" style="display:none" title="Open journal">
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
              </button>
              <button class="cm-lv-jbar-btn cm-lv-jbar-unlink" id="cm-co-lv-journal-unlink" style="display:none" title="Unlink journal">
                <i class="fa-solid fa-link-slash"></i>
              </button>
            </div>
          </div>
          <div class="cm-lv-journal-body" id="cm-co-lv-journal-body"></div>
        </div>

        <div class="cm-lv-panel ${nActive ? "" : "cm-lv-hidden"}" data-co-lv-panel="notes">
          <input class="cm-lv-note-filter" id="cm-co-lv-note-filter"
                 type="text" placeholder="Filter notes…">
          <div class="cm-lv-notes-list" id="cm-co-lv-notes-list"></div>
          <div class="cm-lv-add-note-area cm-lv-hidden" id="cm-co-lv-add-note-area">
            <input class="cm-lv-note-tags-input" id="cm-co-lv-note-tags"
                   type="text" placeholder="Tags (comma separated)…">
            <textarea class="cm-lv-note-textarea" id="cm-co-lv-note-input"
                      placeholder="Write a note…" rows="3"></textarea>
            <div class="cm-lv-add-note-actions">
              <button class="cm-lv-note-save-btn" id="cm-co-lv-note-save">Save</button>
              <button class="cm-lv-note-cancel-btn" id="cm-co-lv-note-cancel">Cancel</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

function _bindLocEvents(panel) {
  if (_isExplorScene()) { _bindLocEventsExploration(panel); return; }
  // Release lock
  panel.querySelector("#cm-co-lv-release").addEventListener("click", () => {
    CO.loc.mode      = "party";
    CO.loc.lockedHex = null;
    _locUpdateModeUI();
    _locRefreshDisplay();
  });

  // Sub-tabs
  panel.querySelectorAll("[data-co-lv-tab]").forEach(tab => {
    tab.addEventListener("click", () => {
      CO.loc.activeSubTab = tab.dataset.coLvTab;
      panel.querySelectorAll("[data-co-lv-tab]").forEach(t =>
        t.classList.toggle("active", t === tab));
      panel.querySelectorAll("[data-co-lv-panel]").forEach(p =>
        p.classList.toggle("cm-lv-hidden", p.dataset.coLvPanel !== CO.loc.activeSubTab));
    });
  });

  // Note filter
  panel.querySelector("#cm-co-lv-note-filter")?.addEventListener("input", (e) => {
    CO.loc.noteFilter = e.target.value.toLowerCase();
    _locRefreshDisplay();
  });

  // Add Note button
  panel.querySelector("#cm-co-lv-add-note-btn").addEventListener("click", () => {
    if (CO.loc.activeSubTab !== "notes") panel.querySelector('[data-co-lv-tab="notes"]').click();
    panel.querySelector("#cm-co-lv-add-note-area").classList.remove("cm-lv-hidden");
    panel.querySelector("#cm-co-lv-note-input").focus();
  });

  // Enter-to-save on add-note textarea
  const addNoteInput = panel.querySelector("#cm-co-lv-note-input");
  if (addNoteInput) enterToSave(addNoteInput, () => panel.querySelector("#cm-co-lv-note-save")?.click());

  // Note save
  panel.querySelector("#cm-co-lv-note-save").addEventListener("click", async () => {
    const text = panel.querySelector("#cm-co-lv-note-input").value.trim();
    if (!text || !CO.loc.currentHex) return;
    const { i, j } = CO.loc.currentHex;
    const party = getActiveParty();
    const tags  = (panel.querySelector("#cm-co-lv-note-tags")?.value ?? "").split(",").map(t => t.trim()).filter(Boolean);

    // Save to hex notes
    await addHexNote(i, j, text, party?.id ?? null, party?.name ?? null, tags);

    // Also save to active session notes with a location reference
    const sess = _getActiveSession();
    if (sess) {
      const hexData = getHexData(i, j);
      const locationRef = {
        hexNum:  hexData.hexNumber ?? "??",
        hexName: hexData.name ?? "Unknown",
        i, j,
      };
      const all   = foundry.utils.deepClone(getSessions());
      const s     = all[sess.id];
      if (s) {
        s.notes ??= [];
        const delta = sess.worldTimestamp != null ? (game.time.worldTime - sess.worldTimestamp) : null;
        s.notes.unshift({ id: newNoteId(), worldTimestampDelta: delta, worldTime: game.time.worldTime, tags, text, locationRef });
        await saveSessions(all);
        // Refresh session tab if it's currently visible
        const sessPanel = CO.panelEl?.querySelector("#cm-co-panel-sessions");
        if (sessPanel && CO.activeTab === "sessions") _refreshNotesList(sessPanel);
      }
    }

    _locClearAddNoteArea(panel);
    _locRefreshDisplay();
  });

  // Note cancel
  panel.querySelector("#cm-co-lv-note-cancel").addEventListener("click", () => {
    _locClearAddNoteArea(panel);
  });

  // Notes list — delegated edit/delete
  panel.querySelector("#cm-co-lv-notes-list").addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-note-item");
    if (!item) return;
    const idx = parseInt(item.dataset.idx);
    if (e.target.closest(".cm-lv-note-del"))        await _locDeleteNote(idx);
    else if (e.target.closest(".cm-lv-note-save"))   await _locSaveNoteEdit(item, idx);
    else if (e.target.closest(".cm-lv-note-cancel")) _locRefreshDisplay();
    else if (e.target.closest(".cm-lv-note-edit"))   _locEnterNoteEdit(item);
  });

  // Status dropdown
  panel.querySelector("#cm-co-lv-status").addEventListener("change", async (e) => {
    if (!CO.loc.currentHex) return;
    const partyId    = getActivePartyId();
    const hexData    = getHexData(CO.loc.currentHex.i, CO.loc.currentHex.j);
    const partyStatus = { ...(hexData.partyStatus ?? {}), [partyId]: e.target.value || null };
    await setHexData(CO.loc.currentHex.i, CO.loc.currentHex.j, { partyStatus });
  });

  // Hex link button
  panel.querySelector("#cm-co-lv-hexlink").addEventListener("click", () => {
    if (!CO.loc.currentHex) return;
    _locShowHexPickerDialog(CO.loc.currentHex.i, CO.loc.currentHex.j);
  });

  // Add tag
  panel.querySelector("#cm-co-lv-add-tag-btn").addEventListener("click", () => {
    if (!CO.loc.currentHex) return;
    const area = panel.querySelector("#cm-co-lv-tags-area");
    if (area.querySelector(".cm-lv-tag-input")) return;
    const input = document.createElement("input");
    input.type        = "text";
    input.className   = "cm-lv-tag-input";
    input.placeholder = "New tag…";
    area.appendChild(input);
    input.focus();
    let saved = false;
    const save = async () => {
      if (saved) return; saved = true;
      const tag = input.value.trim(); input.remove();
      if (tag && CO.loc.currentHex) {
        const { i, j } = CO.loc.currentHex;
        const existing  = getHexData(i, j).tags ?? [];
        if (!existing.includes(tag)) await setHexData(i, j, { tags: [...existing, tag] });
      }
      _locRefreshDisplay();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter")  { e.preventDefault(); save(); }
      if (e.key === "Escape") { saved = true; input.remove(); _locRefreshDisplay(); }
    });
    input.addEventListener("blur", save);
  });

  // Journal open
  panel.querySelector("#cm-co-lv-journal-open").addEventListener("click", () => {
    if (!CO.loc.currentHex) return;
    const uuid = getHexData(CO.loc.currentHex.i, CO.loc.currentHex.j).journalPageUuid;
    if (!uuid) return;
    fromUuidSync(uuid)?.sheet?.render(true);
  });

  // Journal unlink
  panel.querySelector("#cm-co-lv-journal-unlink").addEventListener("click", async () => {
    if (!CO.loc.currentHex) return;
    await setHexData(CO.loc.currentHex.i, CO.loc.currentHex.j,
      { journalPageUuid: null, hexNumber: null, name: null });
    _locRefreshDisplay();
  });
}

// ── Location display refresh ───────────────────────────────────────────────────

function _locGetPartyHex() {
  if (CO.loc.partyHexOverride) return CO.loc.partyHexOverride;
  const party = getActiveParty();
  if (!party?.partyTokenId) return null;
  const tokenDoc = canvas.scene?.tokens?.find(t => t.actorId === party.partyTokenId);
  if (!tokenDoc) return null;
  const gs = canvas.grid.size;
  const cx = tokenDoc.x + tokenDoc.width  * gs / 2;
  const cy = tokenDoc.y + tokenDoc.height * gs / 2;
  return canvas.grid.getOffset({ x: cx, y: cy });
}

function _locResolveHex() {
  if (CO.loc.mode === "locked") return CO.loc.lockedHex;
  if (CO.loc.mode === "hover")  return CO.loc.hoverHex;
  return _locGetPartyHex();
}

function _locRefreshDisplay() {
  const panel = _locPanel();
  if (!panel || CO.activeTab !== "location" || !CO.visible) return;

  if (_isExplorScene()) { _locRefreshDisplayExploration(); return; }

  const hex = _locResolveHex();
  CO.loc.currentHex = hex;
  if (!hex) { _locShowEmpty(); return; }

  const { i, j }  = hex;
  const resolved   = getResolvedConfig(i, j);
  const terrain    = getTerrainAtOffset(i, j);
  const region     = getRegionAtOffset(i, j);
  const hexData    = getHexData(i, j);
  const statusOpts = getMapStatusOptions();

  // Hex num / name
  const hexNum  = hexData.hexNumber ?? "??";
  const hexName = hexData.name ?? "Unknown";
  panel.querySelector("#cm-co-lv-hexnum").textContent = hexNum;
  const nameEl = panel.querySelector("#cm-co-lv-hexname");
  nameEl.textContent = hexName;
  nameEl.className   = `cm-lv-hexname${hexName === "Unknown" ? " cm-lv-hexname-unknown" : ""}`;

  // Tags
  const tagsArea = panel.querySelector("#cm-co-lv-tags-area");
  tagsArea.style.display = "";
  panel.querySelector("#cm-co-lv-tags").textContent =
    resolved.tags?.length ? resolved.tags.join("  ·  ") : "";

  // Terrain
  const tName   = panel.querySelector("#cm-co-lv-terrain-name");
  const tSwatch = panel.querySelector("#cm-co-lv-terrain-swatch");
  if (terrain) {
    tName.textContent        = terrain.name;
    tSwatch.style.background = terrain.color;
    tSwatch.style.display    = "inline-block";
  } else {
    tName.textContent     = "—";
    tSwatch.style.display = "none";
  }

  // Region
  const rName   = panel.querySelector("#cm-co-lv-region-name");
  const rSwatch = panel.querySelector("#cm-co-lv-region-swatch");
  if (region) {
    rName.textContent        = region.name;
    rSwatch.style.background = region.color;
    rSwatch.style.display    = "inline-block";
  } else {
    rName.textContent     = "—";
    rSwatch.style.display = "none";
  }

  // Status
  _locPopulateStatus(panel, statusOpts, getHexStatusForParty(hexData, getActivePartyId()) ?? "");

  // Journal / Notes
  _locRenderJournal(panel, hexData.journalPageUuid ?? null);
  _locRenderNotes(panel, hexData.notes ?? []);
}

function _locShowEmpty() {
  const panel = _locPanel();
  if (!panel) return;
  panel.querySelector("#cm-co-lv-hexnum").textContent           = "??";
  const nameEl = panel.querySelector("#cm-co-lv-hexname");
  nameEl.textContent = "—";
  nameEl.className   = "cm-lv-hexname cm-lv-hexname-unknown";
  panel.querySelector("#cm-co-lv-tags-area").style.display      = "none";
  panel.querySelector("#cm-co-lv-terrain-name").textContent     = "—";
  panel.querySelector("#cm-co-lv-terrain-swatch").style.display = "none";
  panel.querySelector("#cm-co-lv-region-name").textContent      = "—";
  panel.querySelector("#cm-co-lv-region-swatch").style.display  = "none";
  panel.querySelector("#cm-co-lv-status").innerHTML             = "";
  _locRenderJournal(panel, null, true);
  _locRenderNotes(panel, []);
}

function _locUpdateModeUI() {
  const panel = _locPanel();
  if (!panel) return;
  const pill    = panel.querySelector("#cm-co-lv-mode-pill");
  const release = panel.querySelector("#cm-co-lv-release");
  if (!pill) return;
  const isExplo = _isExplorScene();
  const cfg = {
    party:  { icon: "fa-users", title: isExplo ? "Tracking party" : "Tracking party token", cls: "cm-lv-mode-party"  },
    hover:  { icon: "fa-eye",   title: "Ctrl held — hovering",                               cls: "cm-lv-mode-hover"  },
    locked: { icon: "fa-lock",  title: isExplo ? "Locked to location" : "Locked to hex",    cls: "cm-lv-mode-locked" },
  }[CO.loc.mode];
  pill.innerHTML = `<i class="fa-solid ${cfg.icon}"></i>`;
  pill.title     = cfg.title;
  pill.className = `cm-lv-mode-pill ${cfg.cls}`;
  if (release) release.style.display = CO.loc.mode === "locked" ? "" : "none";
}

function _locPopulateStatus(panel, opts, current) {
  const sel         = panel.querySelector("#cm-co-lv-status");
  const effectiveId = current || getDefaultStatusId();
  sel.innerHTML = "";
  for (const opt of (opts ?? [])) {
    const o = document.createElement("option");
    o.value       = opt.id;
    o.textContent = opt.label;
    if (opt.id === effectiveId) o.selected = true;
    sel.appendChild(o);
  }
}

function _locRenderJournal(panel, uuid, isEmpty = false) {
  const body      = panel.querySelector("#cm-co-lv-journal-body");
  const openBtn   = panel.querySelector("#cm-co-lv-journal-open");
  const unlinkBtn = panel.querySelector("#cm-co-lv-journal-unlink");
  const nameEl    = panel.querySelector("#cm-co-lv-journal-linked-name");

  if (isEmpty || !uuid) {
    nameEl.textContent    = "";
    openBtn.style.display = "none";
    if (unlinkBtn) unlinkBtn.style.display = "none";
    body.innerHTML = _isExplorScene()
      ? `<p class="cm-lv-empty">No journal linked.<br><small>Link a journal page in the Exploration Manager.</small></p>`
      : `<p class="cm-lv-empty">No journal linked.<br><small>Use the <i class="fa-solid fa-link"></i> button to link a hex page.</small></p>`;
    return;
  }

  const doc = fromUuidSync(uuid);
  if (!doc) {
    nameEl.textContent    = "Journal not found";
    nameEl.style.color    = "#e07070";
    openBtn.style.display = "none";
    if (unlinkBtn) unlinkBtn.style.display = "";
    body.innerHTML = `<p class="cm-lv-empty cm-lv-error">Journal not found.<br><small>${escHtml(uuid)}</small></p>`;
    return;
  }

  nameEl.textContent    = doc.name ?? "Journal";
  nameEl.style.color    = "";
  openBtn.style.display = "";
  if (unlinkBtn) unlinkBtn.style.display = "";

  if (doc.documentName === "JournalEntryPage") {
    const content = doc.text?.content ?? "";
    body.innerHTML = content
      ? `<div class="cm-lv-journal-content">${content}</div>`
      : `<p class="cm-lv-empty">Page is empty.</p>`;
  } else if (doc.documentName === "JournalEntry") {
    const pages = doc.pages?.contents ?? [];
    if (!pages.length) {
      body.innerHTML = `<p class="cm-lv-empty">No pages in this journal.</p>`;
    } else {
      body.innerHTML = pages.map((p, idx) => `
        <div class="cm-lv-journal-page">
          ${pages.length > 1 ? `<div class="cm-lv-jp-title">${escHtml(p.name)}</div>` : ""}
          <div class="cm-lv-journal-content">${p.text?.content ?? ""}</div>
        </div>
        ${idx < pages.length - 1 ? '<hr class="cm-lv-page-sep">' : ""}
      `).join("");
    }
  } else {
    body.innerHTML = `<p class="cm-lv-empty">Unsupported document type.</p>`;
  }
}

function _locRenderNotes(panel, allNotes) {
  const list  = panel.querySelector("#cm-co-lv-notes-list");
  const isGM  = game.user?.isGM ?? false;
  let   items = allNotes.map((note, idx) => ({ note, idx }));
  if (!isGM) {
    const partyId = getActivePartyId();
    items = items.filter(({ note }) => !note.partyId || note.partyId === partyId);
  }
  if (CO.loc.noteFilter) {
    const q = CO.loc.noteFilter;
    items = items.filter(({ note }) =>
      note.text?.toLowerCase().includes(q)
      || (note.tags ?? []).some(t => t.toLowerCase().includes(q)));
  }
  if (!items.length) {
    list.innerHTML = `<p class="cm-lv-empty">${CO.loc.noteFilter ? "No matching notes." : "No notes yet."}</p>`;
    return;
  }
  list.innerHTML = items.reverse().map(({ note, idx }) =>
    _locNoteItemHTML(note, idx)
  ).join("");
}

function _locNoteAge(noteWorldTime) {
  const hpd       = game.settings.get(MODULE_ID, "hoursPerDay") ?? 24;
  const spd       = hpd * 3600;
  const delta     = game.time.worldTime - noteWorldTime;
  const isPast    = delta >= 0;
  const abs       = Math.abs(delta);
  const totalDays = Math.floor(abs / spd);
  const months    = Math.floor(totalDays / 30);
  const days      = totalDays % 30;
  const hours     = Math.floor((abs % spd) / 3600);
  const parts     = [];
  if (months > 0) parts.push(`${months} Month${months !== 1 ? "s" : ""}`);
  if (days   > 0) parts.push(`${days} Day${days !== 1 ? "s" : ""}`);
  if (!parts.length) parts.push(hours > 0 ? `${hours} Hr${hours !== 1 ? "s" : ""}` : "< 1 Hr");
  return { text: parts.join(", "), isPast };
}

/**
 * Shared HTML for a single note item, used by both hex-location and exploration notes.
 * @param {object} note          - Note object with text, worldTime, partyName
 * @param {number} idx           - Index within its source array
 * @param {object} [opts]
 * @param {string} [opts.noteType]  - "map"|"zone"|"location" (exploration only)
 * @param {string} [opts.typeLabel] - Display label for the type badge
 * @param {string} [opts.typeColor] - CSS color for the type badge
 */
function _locNoteItemHTML(note, idx, opts = {}) {
  const { text: ageText, isPast } = _locNoteAge(note.worldTime);
  const partyStr = note.partyName ? `(${escHtml(note.partyName)}) ` : "";
  const ageCls   = isPast ? "cm-lv-note-past" : "cm-lv-note-future";
  const typeBadge = opts.noteType
    ? `<span class="cm-lv-note-type-badge" style="color:${opts.typeColor ?? ""}">[${opts.typeLabel ?? opts.noteType}]</span> `
    : "";
  const typeAttr = opts.noteType ? ` data-note-type="${opts.noteType}"` : "";
  const tagsHtml = (note.tags ?? []).length
    ? `<span class="cm-lv-note-tags">${(note.tags ?? []).map(t => `<span class="cm-sess-note-tag">${escHtml(t)}</span>`).join("")}</span>`
    : "";
  const worldTimeStr = note.worldTime != null ? _formatWorldTime(note.worldTime) : "";
  const tagsAttr = (note.tags ?? []).length ? ` data-tags="${escAttr((note.tags ?? []).join(","))}"` : "";
  return `
    <div class="cm-lv-note-item" data-idx="${idx}"${typeAttr}${tagsAttr}>
      <div class="cm-lv-note-header ${ageCls}">
        <span class="cm-lv-note-who">${typeBadge}${partyStr}${escHtml(ageText)}${worldTimeStr ? ` <span class="cm-lv-note-timestamp" title="World time">(${escHtml(worldTimeStr)})</span>` : ""}:</span>
        <div class="cm-lv-note-btns">
          <button class="cm-lv-note-edit" title="Edit note"><i class="fa-solid fa-pencil"></i></button>
          <button class="cm-lv-note-del"  title="Delete note"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
      ${tagsHtml}
      <div class="cm-lv-note-body" data-raw="${escAttr(note.text)}">${escHtml(note.text)}</div>
    </div>`;
}

// ── Location note add/edit helpers ────────────────────────────────────────────

function _locClearAddNoteArea(panel) {
  panel.querySelector("#cm-co-lv-note-input").value = "";
  const tagsInput = panel.querySelector("#cm-co-lv-note-tags");
  if (tagsInput) tagsInput.value = "";
  panel.querySelector("#cm-co-lv-add-note-area").classList.add("cm-lv-hidden");
}

function _locEnterNoteEdit(item) {
  const bodyEl   = item.querySelector(".cm-lv-note-body");
  const text     = bodyEl.dataset.raw ?? bodyEl.textContent;
  const existingTags = item.dataset.tags ?? "";
  bodyEl.innerHTML = `
    <input class="cm-lv-note-tags-input cm-lv-note-edit-tags" type="text"
           placeholder="Tags (comma separated)…" value="${escAttr(existingTags)}">
    <textarea class="cm-lv-note-textarea cm-lv-note-edit-ta" rows="3">${escHtml(text)}</textarea>
    <div class="cm-lv-add-note-actions">
      <button class="cm-lv-note-save-btn cm-lv-note-save">Save</button>
      <button class="cm-lv-note-cancel-btn cm-lv-note-cancel">Cancel</button>
    </div>`;
  item.querySelector(".cm-lv-note-btns").style.display = "none";
  const ta = bodyEl.querySelector("textarea");
  ta.focus();
  enterToSave(ta, () => item.querySelector(".cm-lv-note-save")?.click());
}

async function _locSaveNoteEdit(item, idx) {
  if (!CO.loc.currentHex) return;
  const ta = item.querySelector(".cm-lv-note-edit-ta");
  if (!ta) return;
  const newText = ta.value.trim();
  if (!newText) return;
  const rawTags = item.querySelector(".cm-lv-note-edit-tags")?.value ?? "";
  const tags    = rawTags.split(",").map(t => t.trim()).filter(Boolean);
  const { i, j } = CO.loc.currentHex;
  const hexData  = getHexData(i, j);
  const notes    = Array.isArray(hexData.notes) ? [...hexData.notes] : [];
  if (!notes[idx]) return;
  notes[idx] = { ...notes[idx], text: newText, tags };
  await setHexData(i, j, { notes });
  _locRefreshDisplay();
}

async function _locDeleteNote(idx) {
  if (!CO.loc.currentHex) return;
  const { i, j } = CO.loc.currentHex;
  const hexData  = getHexData(i, j);
  const notes    = Array.isArray(hexData.notes) ? [...hexData.notes] : [];
  notes.splice(idx, 1);
  await setHexData(i, j, { notes });
  _locRefreshDisplay();
}

// ── Exploration scene helpers ──────────────────────────────────────────────────

const EXPLO_CELL = 16; // matches exploration-painter.js CELL constant

function _isExplorScene() {
  const ss = canvas.scene?.getFlag(MODULE_ID, "sceneSettings") ?? {};
  return ss.enabled === true && ss.sceneType === "exploration";
}

function _explorationCellKey(px, py) {
  // Painter snaps with Math.round, so stored keys are "snappedPixelX,snappedPixelY" — NOT indices
  return `${Math.round(px / EXPLO_CELL) * EXPLO_CELL},${Math.round(py / EXPLO_CELL) * EXPLO_CELL}`;
}

function _getLocationIdAtPixel(px, py) {
  const cells = canvas.scene?.getFlag(MODULE_ID, "explorationLocationCells") ?? {};
  return cells[_explorationCellKey(px, py)] ?? null;
}

function _locGetPartyLocation() {
  const party = getActiveParty();
  if (!party) return null;

  // 1. Party token on canvas — use its position
  if (party.partyTokenId) {
    const tokenDoc = canvas.scene?.tokens?.find(t => t.actorId === party.partyTokenId);
    if (tokenDoc) {
      const ovr = CO.loc.partyPixelOverride;
      const gs = canvas.grid.size;
      const px = (ovr?.actorId === party.partyTokenId ? ovr.px : null) ?? tokenDoc.x + tokenDoc.width  * gs / 2;
      const py = (ovr?.actorId === party.partyTokenId ? ovr.py : null) ?? tokenDoc.y + tokenDoc.height * gs / 2;
      return _getLocationIdAtPixel(px, py);
    }
  }

  // 2. No party token — find location with the most party members
  const members = party.members ?? [];
  if (!members.length) return null;
  const cells = canvas.scene?.getFlag(MODULE_ID, "explorationLocationCells") ?? {};
  const counts = {};
  for (const actorId of members) {
    const tokenDoc = canvas.scene?.tokens?.find(t => t.actorId === actorId);
    if (!tokenDoc) continue;
    const ovr = CO.loc.partyPixelOverride;
    const gs = canvas.grid.size;
    const px = (ovr?.actorId === actorId ? ovr.px : null) ?? tokenDoc.x + tokenDoc.width  * gs / 2;
    const py = (ovr?.actorId === actorId ? ovr.py : null) ?? tokenDoc.y + tokenDoc.height * gs / 2;
    const locId = cells[_explorationCellKey(px, py)];
    if (locId) counts[locId] = (counts[locId] ?? 0) + 1;
  }
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  return entries.sort((a, b) => b[1] - a[1])[0][0];
}

function _locResolveLocation() {
  if (CO.loc.mode === "locked") return CO.loc.lockedLocationId;
  if (CO.loc.mode === "hover")  return CO.loc.hoverLocationId;
  return _locGetPartyLocation();
}

function _getZoneForLocation(locationId) {
  if (!locationId) return null;
  const locCells  = canvas.scene?.getFlag(MODULE_ID, "explorationLocationCells") ?? {};
  const zoneCells = canvas.scene?.getFlag(MODULE_ID, "explorationZoneCells")     ?? {};
  const counts = {};
  for (const [key, locId] of Object.entries(locCells)) {
    if (locId !== locationId) continue;
    const zoneId = zoneCells[key];
    if (zoneId) counts[zoneId] = (counts[zoneId] ?? 0) + 1;
  }
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  const zoneId = entries.sort((a, b) => b[1] - a[1])[0][0];
  const zones  = canvas.scene?.getFlag(MODULE_ID, "zones") ?? {};
  return zones[zoneId] ? { id: zoneId, ...zones[zoneId] } : null;
}

function _getExplorationJournalUuid(journalPageId) {
  if (!journalPageId) return null;
  const cfg = canvas.scene?.getFlag(MODULE_ID, "explorationConfig") ?? {};
  if (!cfg.journalId) return null;
  const journal = safeFromUuid(cfg.journalId);
  if (!journal) return null;
  const page = journal.pages?.get(journalPageId);
  return page?.uuid ?? null;
}

// ── Exploration tab HTML ───────────────────────────────────────────────────────

function _locationTabHTMLExploration() {
  const modeCls  = CO.loc.mode;
  const modeIcon = { party: "fa-users", hover: "fa-eye", locked: "fa-lock" }[modeCls] ?? "fa-users";
  const modeTitle = { party: "Tracking party", hover: "Ctrl held — hovering", locked: "Locked to location" }[modeCls] ?? "";
  const jActive = CO.loc.activeSubTab === "journal";
  const nActive = CO.loc.activeSubTab === "notes";
  return `
    <div class="cm-co-lv-wrap">
      <!-- Mode bar -->
      <div class="cm-co-lv-mode-bar">
        <span class="cm-lv-mode-pill cm-lv-mode-${modeCls}" id="cm-co-lv-mode-pill" title="${modeTitle}">
          <i class="fa-solid ${modeIcon}"></i>
        </span>
        <button class="cm-lv-release-btn" id="cm-co-lv-release" title="Release lock"
          ${modeCls === "locked" ? "" : 'style="display:none"'}>
          <i class="fa-solid fa-lock-open"></i> Release
        </button>
      </div>

      <!-- Location header -->
      <div class="cm-lv-hex-header">
        <div class="cm-lv-hex-primary">
          <div class="cm-lv-hex-title">
            <span id="cm-co-lv-hexname" class="cm-lv-hexname cm-lv-hexname-unknown">Unknown</span>
          </div>
        </div>
        <div class="cm-lv-hex-meta">
          <div class="cm-lv-meta-row">
            <span class="cm-lv-meta-swatch" id="cm-co-lv-zone-swatch" style="display:none"></span>
            <span class="cm-lv-meta-label">Zone</span>
            <span class="cm-lv-meta-name" id="cm-co-lv-zone-name">—</span>
          </div>
        </div>
      </div>

      <!-- Sub-tab bar -->
      <div class="cm-lv-tabbar">
        <button class="cm-lv-tab ${jActive ? "active" : ""}" data-co-lv-tab="journal">Journal</button>
        <button class="cm-lv-tab ${nActive ? "active" : ""}" data-co-lv-tab="notes">Notes</button>
        <div class="cm-lv-tabbar-spacer"></div>
        <div class="cm-lv-explo-note-btns">
          <button class="cm-lv-add-note-btn" data-note-type="map" title="Add Map Note">
            <i class="fa-solid fa-map"></i>
          </button>
          <button class="cm-lv-add-note-btn" data-note-type="zone" title="Add Zone Note">
            <i class="fa-solid fa-layer-group"></i>
          </button>
          <button class="cm-lv-add-note-btn" data-note-type="location" title="Add Location Note">
            <i class="fa-solid fa-door-open"></i>
          </button>
        </div>
      </div>

      <!-- Content -->
      <div class="cm-lv-content">
        <div class="cm-lv-panel ${jActive ? "" : "cm-lv-hidden"}" data-co-lv-panel="journal" id="cm-co-lv-journal-panel">
          <div class="cm-lv-journal-bar" id="cm-co-lv-journal-bar">
            <span class="cm-lv-journal-linked-name" id="cm-co-lv-journal-linked-name"></span>
            <div class="cm-lv-journal-bar-actions">
              <button class="cm-lv-jbar-btn" id="cm-co-lv-journal-open" style="display:none" title="Open journal">
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
              </button>
            </div>
          </div>
          <div class="cm-lv-journal-body" id="cm-co-lv-journal-body"></div>
        </div>

        <div class="cm-lv-panel ${nActive ? "" : "cm-lv-hidden"}" data-co-lv-panel="notes">
          <input class="cm-lv-note-filter" id="cm-co-lv-note-filter"
                 type="text" placeholder="Filter notes…">
          <div class="cm-lv-notes-list" id="cm-co-lv-notes-list"></div>
          <div class="cm-lv-add-note-area cm-lv-hidden" id="cm-co-lv-add-note-area">
            <div class="cm-lv-note-type-label" id="cm-co-lv-note-type-label"></div>
            <input class="cm-lv-note-tags-input" id="cm-co-lv-note-tags"
                   type="text" placeholder="Tags (comma separated)…">
            <textarea class="cm-lv-note-textarea" id="cm-co-lv-note-input"
                      placeholder="Write a note…" rows="3"></textarea>
            <div class="cm-lv-add-note-actions">
              <button class="cm-lv-note-save-btn"   id="cm-co-lv-note-save">Save</button>
              <button class="cm-lv-note-cancel-btn" id="cm-co-lv-note-cancel">Cancel</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

// ── Exploration tab events ─────────────────────────────────────────────────────

function _bindLocEventsExploration(panel) {
  // Release lock
  panel.querySelector("#cm-co-lv-release").addEventListener("click", () => {
    CO.loc.mode            = "party";
    CO.loc.lockedLocationId = null;
    _locUpdateModeUI();
    _locRefreshDisplay();
  });

  // Sub-tabs
  panel.querySelectorAll("[data-co-lv-tab]").forEach(tab => {
    tab.addEventListener("click", () => {
      CO.loc.activeSubTab = tab.dataset.coLvTab;
      panel.querySelectorAll("[data-co-lv-tab]").forEach(t =>
        t.classList.toggle("active", t === tab));
      panel.querySelectorAll("[data-co-lv-panel]").forEach(p =>
        p.classList.toggle("cm-lv-hidden", p.dataset.coLvPanel !== CO.loc.activeSubTab));
    });
  });

  // Note filter
  panel.querySelector("#cm-co-lv-note-filter")?.addEventListener("input", (e) => {
    CO.loc.noteFilter = e.target.value.toLowerCase();
    _locRefreshDisplay();
  });

  // Add note buttons (Map / Zone / Location)
  panel.querySelectorAll(".cm-lv-add-note-btn[data-note-type]").forEach(btn => {
    btn.addEventListener("click", () => {
      const noteType = btn.dataset.noteType;
      if (CO.loc.activeSubTab !== "notes") panel.querySelector('[data-co-lv-tab="notes"]').click();
      const area = panel.querySelector("#cm-co-lv-add-note-area");
      area.classList.remove("cm-lv-hidden");
      area.dataset.noteType = noteType;
      const labels = { map: "Map Note", zone: "Zone Note", location: "Location Note" };
      panel.querySelector("#cm-co-lv-note-type-label").textContent = labels[noteType] ?? "Note";
      panel.querySelector("#cm-co-lv-note-input").focus();
    });
  });

  // Enter-to-save on add-note textarea
  const addNoteInput = panel.querySelector("#cm-co-lv-note-input");
  if (addNoteInput) enterToSave(addNoteInput, () => panel.querySelector("#cm-co-lv-note-save")?.click());

  // Note save
  panel.querySelector("#cm-co-lv-note-save").addEventListener("click", async () => {
    const text     = panel.querySelector("#cm-co-lv-note-input").value.trim();
    const noteType = panel.querySelector("#cm-co-lv-add-note-area").dataset.noteType ?? "location";
    if (!text) return;

    const party = getActiveParty();
    const tags    = (panel.querySelector("#cm-co-lv-note-tags")?.value ?? "").split(",").map(t => t.trim()).filter(Boolean);
    const note  = { id: newNoteId(), worldTime: game.time.worldTime, text, partyId: party?.id ?? null, partyName: party?.name ?? null, tags };
    await _saveExplorationNote(noteType, note);

    // Also add to active session notes
    const sess = _getActiveSession();
    if (sess) {
      const locationId = CO.loc.currentLocationId;
      const loc  = locationId ? (canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {})[locationId] : null;
      const all  = foundry.utils.deepClone(getSessions());
      const s    = all[sess.id];
      if (s) {
        s.notes ??= [];
        const delta = sess.worldTimestamp != null ? (game.time.worldTime - sess.worldTimestamp) : null;
        s.notes.unshift({ id: newNoteId(), worldTimestampDelta: delta, worldTime: game.time.worldTime, tags, text,
          locationRef: { locationName: loc?.name ?? "Unknown", locationId, noteType } });
        await saveSessions(all);
        const sessPanel = CO.panelEl?.querySelector("#cm-co-panel-sessions");
        if (sessPanel && CO.activeTab === "sessions") _refreshNotesList(sessPanel);
      }
    }

    _locClearAddNoteArea(panel);
    _locRefreshDisplay();
  });

  // Note cancel
  panel.querySelector("#cm-co-lv-note-cancel").addEventListener("click", () => {
    _locClearAddNoteArea(panel);
  });

  // Notes list — delegated edit/delete
  panel.querySelector("#cm-co-lv-notes-list").addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-note-item");
    if (!item) return;
    const idx      = parseInt(item.dataset.idx);
    const noteType = item.dataset.noteType;
    if (e.target.closest(".cm-lv-note-del"))        await _locDeleteExplorationNote(idx, noteType);
    else if (e.target.closest(".cm-lv-note-save"))   await _locSaveExplorationNoteEdit(item, idx, noteType);
    else if (e.target.closest(".cm-lv-note-cancel")) _locRefreshDisplay();
    else if (e.target.closest(".cm-lv-note-edit"))   _locEnterNoteEdit(item);
  });

  // Journal open
  panel.querySelector("#cm-co-lv-journal-open").addEventListener("click", () => {
    const locationId = CO.loc.currentLocationId;
    if (!locationId) return;
    const loc  = (canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {})[locationId];
    const uuid = _getExplorationJournalUuid(loc?.journalPageId);
    if (!uuid) return;
    fromUuidSync(uuid)?.sheet?.render(true);
  });
}

// ── Exploration display refresh ────────────────────────────────────────────────

function _locRefreshDisplayExploration() {
  const panel = _locPanel();
  if (!panel || CO.activeTab !== "location" || !CO.visible) return;

  const locationId = _locResolveLocation();
  CO.loc.currentLocationId = locationId;
  const locations = canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {};
  const loc       = locationId ? locations[locationId] : null;

  if (!loc) { _locShowEmptyExploration(); return; }

  // Name
  const nameEl = panel.querySelector("#cm-co-lv-hexname");
  if (nameEl) {
    nameEl.textContent = loc.name ?? "Unknown";
    nameEl.className   = `cm-lv-hexname${!loc.name ? " cm-lv-hexname-unknown" : ""}`;
  }

  // Zone
  const zone    = _getZoneForLocation(locationId);
  const zSwatch = panel.querySelector("#cm-co-lv-zone-swatch");
  const zName   = panel.querySelector("#cm-co-lv-zone-name");
  if (zone && zSwatch && zName) {
    zName.textContent        = zone.name;
    zSwatch.style.background = zone.color;
    zSwatch.style.display    = "inline-block";
  } else if (zSwatch && zName) {
    zName.textContent     = "—";
    zSwatch.style.display = "none";
  }

  // Journal
  const journalUuid = _getExplorationJournalUuid(loc.journalPageId);
  _locRenderJournal(panel, journalUuid);

  // Notes (map + zone + location merged)
  const mapNotes  = canvas.scene?.getFlag(MODULE_ID, "explorationMapNotes") ?? [];
  const zones     = canvas.scene?.getFlag(MODULE_ID, "zones") ?? {};
  const zoneNotes = zone ? (zones[zone.id]?.notes ?? []) : [];
  const locNotes  = loc.notes ?? [];
  _locRenderExplorationNotes(panel, mapNotes, zoneNotes, locNotes);
}

function _locShowEmptyExploration() {
  const panel = _locPanel();
  if (!panel) return;
  const nameEl = panel.querySelector("#cm-co-lv-hexname");
  if (nameEl) { nameEl.textContent = "—"; nameEl.className = "cm-lv-hexname cm-lv-hexname-unknown"; }
  const zSwatch = panel.querySelector("#cm-co-lv-zone-swatch");
  const zName   = panel.querySelector("#cm-co-lv-zone-name");
  if (zSwatch) zSwatch.style.display = "none";
  if (zName)   zName.textContent     = "—";
  _locRenderJournal(panel, null, true);
  _locRenderExplorationNotes(panel, [], [], []);
}

function _locRenderExplorationNotes(panel, mapNotes, zoneNotes, locNotes) {
  const list = panel.querySelector("#cm-co-lv-notes-list");
  if (!list) return;

  const toItems = (notes, noteType) =>
    (notes ?? []).map((note, idx) => ({ note, idx, noteType }));

  let all = [
    ...toItems(mapNotes,  "map"),
    ...toItems(zoneNotes, "zone"),
    ...toItems(locNotes,  "location"),
  ].sort((a, b) => (b.note.worldTime ?? 0) - (a.note.worldTime ?? 0));

  if (CO.loc.noteFilter) {
    const q = CO.loc.noteFilter;
    all = all.filter(({ note }) =>
      note.text?.toLowerCase().includes(q)
      || (note.tags ?? []).some(t => t.toLowerCase().includes(q)));
  }

  if (!all.length) { list.innerHTML = `<p class="cm-lv-empty">${CO.loc.noteFilter ? "No matching notes." : "No notes yet."}</p>`; return; }

  const typeLabel = { map: "Map", zone: "Zone", location: "Location" };
  const typeColor = { map: "#5588aa", zone: "#6688aa", location: "#aa8866" };

  list.innerHTML = all.map(({ note, idx, noteType }) =>
    _locNoteItemHTML(note, idx, {
      noteType,
      typeLabel: typeLabel[noteType],
      typeColor: typeColor[noteType],
    })
  ).join("");
}

// ── Exploration note save / delete / edit ──────────────────────────────────────

async function _saveExplorationNote(noteType, note) {
  const scene = canvas.scene;
  if (!scene) return;

  if (noteType === "map") {
    const notes = [note, ...(scene.getFlag(MODULE_ID, "explorationMapNotes") ?? [])];
    await scene.setFlag(MODULE_ID, "explorationMapNotes", notes);
    return;
  }
  if (noteType === "zone") {
    const zone = _getZoneForLocation(CO.loc.currentLocationId);
    if (!zone?.id) return;
    const prev  = scene.getFlag(MODULE_ID, "zones") ?? {};
    const notes = [note, ...(prev[zone.id]?.notes ?? [])];
    await scene.update({ [`flags.${MODULE_ID}.zones.${zone.id}.notes`]: notes });
    return;
  }
  if (noteType === "location") {
    const locationId = CO.loc.currentLocationId;
    if (!locationId) return;
    const prev  = scene.getFlag(MODULE_ID, "rooms") ?? {};
    const notes = [note, ...(prev[locationId]?.notes ?? [])];
    await scene.update({ [`flags.${MODULE_ID}.rooms.${locationId}.notes`]: notes });
  }
}

async function _locDeleteExplorationNote(idx, noteType) {
  const scene = canvas.scene;
  if (!scene) return;

  if (noteType === "map") {
    const notes = [...(scene.getFlag(MODULE_ID, "explorationMapNotes") ?? [])];
    notes.splice(idx, 1);
    await scene.setFlag(MODULE_ID, "explorationMapNotes", notes);
  } else if (noteType === "zone") {
    const zone = _getZoneForLocation(CO.loc.currentLocationId);
    if (!zone?.id) return;
    const prev  = scene.getFlag(MODULE_ID, "zones") ?? {};
    const notes = [...(prev[zone.id]?.notes ?? [])];
    notes.splice(idx, 1);
    await scene.update({ [`flags.${MODULE_ID}.zones.${zone.id}.notes`]: notes });
  } else if (noteType === "location") {
    const locationId = CO.loc.currentLocationId;
    if (!locationId) return;
    const prev  = scene.getFlag(MODULE_ID, "rooms") ?? {};
    const notes = [...(prev[locationId]?.notes ?? [])];
    notes.splice(idx, 1);
    await scene.update({ [`flags.${MODULE_ID}.rooms.${locationId}.notes`]: notes });
  }
  _locRefreshDisplay();
}

async function _locSaveExplorationNoteEdit(item, idx, noteType) {
  const ta = item.querySelector(".cm-lv-note-edit-ta");
  if (!ta) return;
  const newText = ta.value.trim();
  if (!newText) return;
  const rawTags = item.querySelector(".cm-lv-note-edit-tags")?.value ?? "";
  const tags    = rawTags.split(",").map(t => t.trim()).filter(Boolean);
  const scene = canvas.scene;
  if (!scene) return;

  if (noteType === "map") {
    const notes = [...(scene.getFlag(MODULE_ID, "explorationMapNotes") ?? [])];
    if (!notes[idx]) return;
    notes[idx] = { ...notes[idx], text: newText, tags };
    await scene.setFlag(MODULE_ID, "explorationMapNotes", notes);
  } else if (noteType === "zone") {
    const zone = _getZoneForLocation(CO.loc.currentLocationId);
    if (!zone?.id) return;
    const prev  = scene.getFlag(MODULE_ID, "zones") ?? {};
    const notes = [...(prev[zone.id]?.notes ?? [])];
    if (!notes[idx]) return;
    notes[idx] = { ...notes[idx], text: newText, tags };
    await scene.update({ [`flags.${MODULE_ID}.zones.${zone.id}.notes`]: notes });
  } else if (noteType === "location") {
    const locationId = CO.loc.currentLocationId;
    if (!locationId) return;
    const prev  = scene.getFlag(MODULE_ID, "rooms") ?? {};
    const notes = [...(prev[locationId]?.notes ?? [])];
    if (!notes[idx]) return;
    notes[idx] = { ...notes[idx], text: newText, tags };
    await scene.update({ [`flags.${MODULE_ID}.rooms.${locationId}.notes`]: notes });
  }
  _locRefreshDisplay();
}

// ── Location canvas / keyboard / hook listeners ────────────────────────────────

function _setupLocListeners() {
  if (CO.loc.moveHandler) return; // already active

  // Canvas
  const moveHandler = (event) => {
    if (CO.loc.mode !== "hover") return;
    const pos = event.data.getLocalPosition(canvas.stage);
    if (_isExplorScene()) {
      const locId = _getLocationIdAtPixel(pos.x, pos.y);
      if (CO.loc.hoverLocationId === locId) return;
      CO.loc.hoverLocationId = locId;
    } else {
      if (!canvas?.grid) return;
      const off = canvas.grid.getOffset({ x: pos.x, y: pos.y });
      if (CO.loc.hoverHex?.i === off.i && CO.loc.hoverHex?.j === off.j) return;
      CO.loc.hoverHex = { i: off.i, j: off.j };
    }
    _locRefreshDisplay();
  };

  const downHandler = (event) => {
    if (!CO.loc.ctrlHeld || event.data.button !== 0) return;
    const pos = event.data.getLocalPosition(canvas.stage);
    if (_isExplorScene()) {
      CO.loc.mode            = "locked";
      CO.loc.lockedLocationId = _getLocationIdAtPixel(pos.x, pos.y);
      CO.loc.hoverLocationId  = null;
    } else {
      const off = canvas.grid.getOffset({ x: pos.x, y: pos.y });
      CO.loc.mode      = "locked";
      CO.loc.lockedHex = { i: off.i, j: off.j };
      CO.loc.hoverHex  = null;
    }
    _locUpdateModeUI();
    _locRefreshDisplay();
  };

  canvas.stage.on("mousemove", moveHandler);
  canvas.stage.on("mousedown", downHandler);
  CO.loc.moveHandler = moveHandler;
  CO.loc.downHandler = downHandler;

  // Keyboard
  const keyDown = (e) => {
    if (e.key !== "Control" || CO.loc.ctrlHeld) return;
    CO.loc.ctrlHeld = true;
    if (CO.loc.mode === "party") {
      CO.loc.mode = "hover";
      if (_isExplorScene()) {
        CO.loc.hoverLocationId = CO.loc.currentLocationId;
      } else {
        CO.loc.hoverHex = CO.loc.currentHex;
      }
      _locUpdateModeUI();
    }
  };

  const keyUp = (e) => {
    if (e.key !== "Control" || !CO.loc.ctrlHeld) return;
    CO.loc.ctrlHeld = false;
    if (CO.loc.mode === "hover") {
      CO.loc.mode = "party";
      if (_isExplorScene()) {
        CO.loc.hoverLocationId = null;
      } else {
        CO.loc.hoverHex = null;
      }
      _locUpdateModeUI();
      _locRefreshDisplay();
    }
  };

  document.addEventListener("keydown", keyDown);
  document.addEventListener("keyup",   keyUp);
  CO.loc.keyDown = keyDown;
  CO.loc.keyUp   = keyUp;

  // Foundry hooks
  const onToken = (tokenDoc, changes) => {
    if (CO.loc.mode === "hover") return;
    const party = getActiveParty();
    if (!party) return;

    if (_isExplorScene()) {
      // Watch all party members for exploration mode
      const isMember = party.members?.includes(tokenDoc.actorId) || tokenDoc.actorId === party.partyTokenId;
      if (!isMember) return;
      if (changes.x !== undefined || changes.y !== undefined) {
        // updateToken fires before tokenDoc reflects the new position, so pass
        // the new pixel centre as an override so _locGetPartyLocation() uses
        // the destination rather than the stale origin.
        const gs = canvas.grid.size;
        CO.loc.partyPixelOverride = {
          actorId: tokenDoc.actorId,
          px: (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2,
          py: (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2,
        };
        _locRefreshDisplay();
        CO.loc.partyPixelOverride = null;
      }
      return;
    }

    // Overland: only watch the party token
    if (tokenDoc.actorId !== party.partyTokenId) return;
    if (CO.loc.mode === "locked" && (changes.x !== undefined || changes.y !== undefined)) {
      CO.loc.mode      = "party";
      CO.loc.lockedHex = null;
      _locUpdateModeUI();
    }
    if (CO.loc.mode !== "party") return;
    if (changes.x !== undefined || changes.y !== undefined) {
      const gs = canvas.grid.size;
      const cx = (changes.x ?? tokenDoc.x) + (tokenDoc.width  * gs) / 2;
      const cy = (changes.y ?? tokenDoc.y) + (tokenDoc.height * gs) / 2;
      CO.loc.partyHexOverride = canvas.grid.getOffset({ x: cx, y: cy });
    }
    _locRefreshDisplay();
    CO.loc.partyHexOverride = null;
  };

  const onCreateToken = (tokenDoc) => {
    if (CO.loc.mode !== "party") return;
    const party = getActiveParty();
    if (!party) return;
    if (_isExplorScene()) {
      const isMember = party.members?.includes(tokenDoc.actorId) || tokenDoc.actorId === party.partyTokenId;
      if (isMember) _locRefreshDisplay();
      return;
    }
    if (tokenDoc.actorId !== party.partyTokenId) return;
    _locRefreshDisplay();
  };

  const onScene = (scene, changes) => {
    if (scene.id !== canvas.scene?.id) return;
    if (changes.flags?.[MODULE_ID]) _locRefreshDisplay();
  };

  const onJournalPage = (pageDoc) => {
    if (_isExplorScene()) {
      // In exploration mode, refresh if any linked location journal changed
      const locationId = CO.loc.currentLocationId;
      if (!locationId) return;
      const loc  = (canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {})[locationId];
      const uuid = _getExplorationJournalUuid(loc?.journalPageId);
      if (uuid && pageDoc.uuid === uuid) _locRenderJournal(_locPanel(), uuid);
      return;
    }
    if (!CO.loc.currentHex) return;
    const hexData = getHexData(CO.loc.currentHex.i, CO.loc.currentHex.j);
    if (!hexData?.journalPageUuid || pageDoc.uuid !== hexData.journalPageUuid) return;
    _locRenderJournal(_locPanel(), hexData.journalPageUuid);
  };

  Hooks.on("updateToken",            onToken);
  Hooks.on("createToken",            onCreateToken);
  Hooks.on("updateScene",            onScene);
  Hooks.on("updateJournalEntryPage", onJournalPage);
  CO.loc.hooks = { onToken, onCreateToken, onScene, onJournalPage };
}

function _teardownLocListeners() {
  if (CO.loc.moveHandler) { canvas.stage?.off("mousemove", CO.loc.moveHandler); CO.loc.moveHandler = null; }
  if (CO.loc.downHandler) { canvas.stage?.off("mousedown", CO.loc.downHandler); CO.loc.downHandler = null; }
  if (CO.loc.keyDown)     { document.removeEventListener("keydown", CO.loc.keyDown); CO.loc.keyDown = null; }
  if (CO.loc.keyUp)       { document.removeEventListener("keyup",   CO.loc.keyUp);   CO.loc.keyUp   = null; }
  if (CO.loc.hooks) {
    Hooks.off("updateToken",            CO.loc.hooks.onToken);
    Hooks.off("createToken",            CO.loc.hooks.onCreateToken);
    Hooks.off("updateScene",            CO.loc.hooks.onScene);
    Hooks.off("updateJournalEntryPage", CO.loc.hooks.onJournalPage);
    CO.loc.hooks = null;
  }
  CO.loc.ctrlHeld = false;
}

// ── Location hex picker ────────────────────────────────────────────────────────

function _locCloseHexPicker() {
  document.getElementById("cm-co-lv-picker")?.remove();
}

function _locShowHexPickerDialog(i, j) {
  _locCloseHexPicker();

  const cfg       = getMapConfig();
  const journalId = cfg.hexJournalId;
  if (!journalId) {
    ui.notifications?.warn("No Map Config Journal configured. Set one in Map Config.");
    return;
  }

  const journal = safeFromUuid(journalId);
  if (!journal || journal.documentName !== "JournalEntry") {
    ui.notifications?.warn("Map Config Journal not found.");
    return;
  }

  const pages = journal.pages?.contents ?? [];

  const popup = document.createElement("div");
  popup.id        = "cm-co-lv-picker";
  popup.className = "cm-lv-picker-popup";

  const itemsHtml = pages.length
    ? pages.map(p =>
        `<div class="cm-lv-picker-item" data-uuid="${escAttr(p.uuid)}" data-name="${escAttr(p.name)}">
           <i class="fa-solid fa-file-lines"></i>
           <span>${escHtml(p.name)}</span>
         </div>`
      ).join("")
    : `<p class="cm-lv-picker-empty">No pages in this journal.</p>`;

  popup.innerHTML = `
    <div class="cm-lv-picker-search-row">
      <i class="fa-solid fa-magnifying-glass cm-lv-picker-search-icon"></i>
      <input class="cm-lv-picker-search" placeholder="Search hex pages…" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-btn" id="cm-co-lv-picker-new-btn" title="Create new hex page">
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>
    <div class="cm-lv-picker-create-row" id="cm-co-lv-picker-create-row" style="display:none">
      <input class="cm-lv-picker-new-input" id="cm-co-lv-picker-new-num"  placeholder="Hex #"    type="text" autocomplete="off">
      <input class="cm-lv-picker-new-input" id="cm-co-lv-picker-new-name" placeholder="Hex Name" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-confirm" id="cm-co-lv-picker-new-confirm" title="Create page">
        <i class="fa-solid fa-check"></i>
      </button>
    </div>
    <div class="cm-lv-picker-list" id="cm-co-lv-picker-list">${itemsHtml}</div>`;

  const linkBtn = _locPanel()?.querySelector("#cm-co-lv-hexlink");
  const rect    = linkBtn?.getBoundingClientRect() ?? { left: 100, bottom: 100 };
  popup.style.left = `${rect.left}px`;
  popup.style.top  = `${rect.bottom + 6}px`;
  document.body.appendChild(popup);

  const searchInput = popup.querySelector(".cm-lv-picker-search");
  const listEl      = popup.querySelector("#cm-co-lv-picker-list");

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    listEl.querySelectorAll(".cm-lv-picker-item").forEach(item => {
      item.style.display = item.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
    const anyVisible = [...listEl.querySelectorAll(".cm-lv-picker-item")].some(item => item.style.display !== "none");
    let emptyEl = listEl.querySelector(".cm-lv-picker-empty");
    if (!emptyEl) { emptyEl = document.createElement("p"); emptyEl.className = "cm-lv-picker-empty"; emptyEl.textContent = "No matches."; listEl.appendChild(emptyEl); }
    emptyEl.style.display = anyVisible ? "none" : "";
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { _locCloseHexPicker(); e.stopPropagation(); }
    if (e.key === "Enter") {
      const first = listEl.querySelector(".cm-lv-picker-item:not([style*='none'])");
      if (first) { _locCloseHexPicker(); _locLinkHexPage(first.dataset.uuid, first.dataset.name, i, j); }
    }
  });
  searchInput.focus();

  const newBtn     = popup.querySelector("#cm-co-lv-picker-new-btn");
  const createRow  = popup.querySelector("#cm-co-lv-picker-create-row");
  const numInput   = popup.querySelector("#cm-co-lv-picker-new-num");
  const nameInput  = popup.querySelector("#cm-co-lv-picker-new-name");
  const confirmBtn = popup.querySelector("#cm-co-lv-picker-new-confirm");

  newBtn.addEventListener("click", () => {
    const open = createRow.style.display !== "none";
    createRow.style.display = open ? "none" : "";
    newBtn.classList.toggle("cm-lv-picker-new-btn-active", !open);
    if (!open) numInput.focus();
  });

  const doCreate = async () => {
    const num  = numInput.value.trim();
    const name = nameInput.value.trim();
    if (!num || !name) { ui.notifications?.warn("Hex # and Hex Name are required."); return; }
    _locCloseHexPicker();
    await _locCreateAndLinkHexPage(num, name, journal, i, j);
  };

  confirmBtn.addEventListener("click", doCreate);
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter")  { e.preventDefault(); doCreate(); }
    if (e.key === "Escape") { createRow.style.display = "none"; searchInput.focus(); }
  });
  numInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter")  { e.preventDefault(); nameInput.focus(); }
    if (e.key === "Escape") { createRow.style.display = "none"; searchInput.focus(); }
  });

  listEl.addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-picker-item");
    if (!item) return;
    _locCloseHexPicker();
    await _locLinkHexPage(item.dataset.uuid, item.dataset.name, i, j);
  });

  const onOutside = (e) => {
    if (!popup.contains(e.target) && e.target !== linkBtn) {
      _locCloseHexPicker();
      document.removeEventListener("mousedown", onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);
}

async function _locCreateAndLinkHexPage(hexNum, hexName, journal, i, j) {
  const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
    name: `${hexNum} - ${hexName}`, type: "text", text: { content: "" },
  }]);
  const page = created?.[0];
  if (!page) { ui.notifications?.warn("Failed to create journal page."); return; }
  await setHexData(i, j, { hexNumber: hexNum, name: hexName, journalPageUuid: page.uuid });
  _locRefreshDisplay();
}

async function _locLinkHexPage(uuid, pageName, i, j) {
  const dashIdx = pageName.indexOf(" - ");
  let hexNumber = null;
  let name      = pageName;
  if (dashIdx > -1) {
    hexNumber = pageName.slice(0, dashIdx).trim() || null;
    name      = pageName.slice(dashIdx + 3).trim() || pageName;
  }
  await setHexData(i, j, { hexNumber, name, journalPageUuid: uuid });
  _locRefreshDisplay();
}

// ── Party tab ─────────────────────────────────────────────────────────────────

// Private constants mirroring those in party-manager-ui.js
const _CO_PM_RESERVED_DERIVED_IDS = new Set(["overland", "exploration"]);
const _CO_PM_RESERVED_DERIVED_DEFAULTS = [
  { id: "overland",    label: "Overland Movement",   color: "#8899bb", path: "", derivation: "lowest" },
  { id: "exploration", label: "Exploration Movement", color: "#8899bb", path: "", derivation: "lowest" },
];

function _pmPanel() {
  return CO.panelEl?.querySelector("#cm-co-panel-party");
}

function _renderPartyTab(panel) {
  if (!panel) return;
  panel.innerHTML = _partyTabHTML();
  _bindPartyTabEvents(panel);
  _pmRender();
}

function _partyTabHTML() {
  return `
    <div class="cm-pm-body">
      <!-- Party CRUD -->
      <div class="cm-pm-section">
        <div class="cm-pm-row">
          <button id="cm-co-pm-new-btn"    class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.NewParty")}"><i class="fa-solid fa-plus"></i></button>
          <button id="cm-co-pm-rename-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.RenameParty")}"><i class="fa-solid fa-pen"></i></button>
          <button id="cm-co-pm-delete-btn" class="cm-pm-icon-btn cm-pm-danger" title="${game.i18n.localize("CM.PartyManager.DeleteParty")}"><i class="fa-solid fa-trash"></i></button>
          <button id="cm-co-pm-config-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.Configure")}"><i class="fa-solid fa-gear"></i></button>
          <button id="cm-co-pm-tracker-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.Controls.TokenTracker")}"><i class="fa-solid fa-route"></i></button>
        </div>
      </div>

      <!-- World time -->
      <div class="cm-pm-section" id="cm-co-pm-time-section" style="display:none;">
        <div class="cm-pm-section-label">${game.i18n.localize("CM.PartyManager.PartyTime")}</div>
        <div class="cm-pm-time-row">
          <span id="cm-co-pm-sync-dot" class="cm-pm-sync cm-pm-sync-none" title="${game.i18n.localize("CM.PartyManager.NoTimeSaved")}">●</span>
          <span id="cm-co-pm-time-delta" class="cm-pm-time-delta">${game.i18n.localize("CM.PartyManager.NoTimeSaved")}</span>
          <button id="cm-co-pm-time-save" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.SaveTime")}</button>
          <button id="cm-co-pm-time-load" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.LoadTime")}</button>
        </div>
      </div>

      <!-- Party members -->
      <div class="cm-pm-section" id="cm-co-pm-members-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyMembers")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-co-pm-members" class="cm-pm-drop-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>
        </div>
      </div>

      <!-- Party token + derived resources -->
      <div class="cm-pm-section" id="cm-co-pm-token-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyToken")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-co-pm-token-zone" class="cm-pm-drop-zone cm-pm-single-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>
        </div>
        <div class="cm-pm-time-row" style="margin-top:4px;">
          <button id="cm-co-pm-rest-btn" class="cm-pm-btn-sm" title="${game.i18n.localize("CM.PartyManager.RestTitle")}">
            <i class="fa-solid fa-campground" style="margin-right:4px;"></i>${game.i18n.localize("CM.PartyManager.Rest")}
          </button>
          <label id="cm-co-pm-overland-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.OverlandLabel")}</span>
            <input type="number" id="cm-co-pm-overland-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
          <label id="cm-co-pm-exploration-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.ExplorationLabel")}</span>
            <input type="number" id="cm-co-pm-exploration-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
        </div>
      </div>
    </div>`;
}

function _bindPartyTabEvents(panel) {
  panel.querySelector("#cm-co-pm-new-btn").addEventListener("click",    () => _pmPromptNewParty());
  panel.querySelector("#cm-co-pm-rename-btn").addEventListener("click", () => _pmPromptRenameParty());
  panel.querySelector("#cm-co-pm-delete-btn").addEventListener("click", () => _pmPromptDeleteParty());
  panel.querySelector("#cm-co-pm-config-btn").addEventListener("click", () => _pmOpenConfigDialog());

  panel.querySelector("#cm-co-pm-tracker-btn").addEventListener("click", () => {
    const next = !game.settings.get(MODULE_ID, "trackerActive");
    window.CampaignMaster?.setTrackerActive?.(next);
  });

  panel.querySelector("#cm-co-pm-time-save").addEventListener("click", () => _pmSaveTime());
  panel.querySelector("#cm-co-pm-time-load").addEventListener("click", () => _pmLoadTime());
  panel.querySelector("#cm-co-pm-rest-btn").addEventListener("click",  () => _pmRest());

  panel.querySelector("#cm-co-pm-overland-max").addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.overlandMax = e.target.value;
    await savePartyConfig(cfg);
  });
  panel.querySelector("#cm-co-pm-exploration-max").addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.explorationMax = e.target.value;
    await savePartyConfig(cfg);
  });

  // Delegated remove buttons
  panel.addEventListener("click", async (e) => {
    const btn = e.target.closest(".cm-pm-remove-btn");
    if (!btn) return;
    await _pmRemoveMember(btn.dataset.id, btn.dataset.slot);
  });

  // Avatar click — open actor sheet
  panel.addEventListener("click", (e) => {
    const img = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (!img) return;
    game.actors.get(img.dataset.actorid)?.sheet?.render(true);
  });

  _pmBindDropZone(panel.querySelector("#cm-co-pm-members"),    "member");
  _pmBindDropZone(panel.querySelector("#cm-co-pm-token-zone"), "token");
}

// ── Party render functions ─────────────────────────────────────────────────────

function _pmRender() {
  const panel = _pmPanel();
  if (!panel) return;
  _pmRenderSelector();
  _pmRefreshTimeSection();
  _pmRenderMembers();
  _pmRenderToken();
  _pmRefreshRestControls();
}

function _pmRenderSelector() {
  const panel  = _pmPanel();
  if (!panel) return;
  const parties  = getParties();
  const activeId = getActivePartyId();
  const hasParty = !!(activeId && parties[activeId]);
  panel.querySelector("#cm-co-pm-rename-btn").disabled = !hasParty;
  panel.querySelector("#cm-co-pm-delete-btn").disabled = !hasParty;
  panel.querySelector("#cm-co-pm-time-section").style.display    = hasParty ? "" : "none";
  panel.querySelector("#cm-co-pm-members-section").style.display = hasParty ? "" : "none";
  panel.querySelector("#cm-co-pm-token-section").style.display   = hasParty ? "" : "none";

  // Sync tracker toggle button state
  const trackerBtn = panel.querySelector("#cm-co-pm-tracker-btn");
  if (trackerBtn) trackerBtn.classList.toggle("active", !!game.settings.get(MODULE_ID, "trackerActive"));
}

function _pmRefreshTimeSection() {
  const panel = _pmPanel();
  if (!panel) return;
  const party = getActiveParty();
  if (!party) return;

  const deltaEl = panel.querySelector("#cm-co-pm-time-delta");
  const dot     = panel.querySelector("#cm-co-pm-sync-dot");

  if (party.timestamp == null) {
    if (deltaEl) { deltaEl.textContent = game.i18n.localize("CM.PartyManager.NoTimeSaved"); deltaEl.className = "cm-pm-time-delta"; }
    if (dot)     { dot.className = "cm-pm-sync cm-pm-sync-none"; dot.title = game.i18n.localize("CM.PartyManager.NoSavedTime"); }
    return;
  }

  const inSync = Math.abs(game.time.worldTime - party.timestamp) < 2;
  if (deltaEl) {
    deltaEl.textContent = inSync ? game.i18n.localize("CM.PartyManager.InSync") : formatTimeDelta(party.timestamp, game.time.worldTime);
    deltaEl.className   = `cm-pm-time-delta${inSync ? " cm-pm-time-insync" : ""}`;
  }
  if (dot) {
    dot.className = `cm-pm-sync ${inSync ? "cm-pm-sync-ok" : "cm-pm-sync-off"}`;
    dot.title     = inSync ? game.i18n.localize("CM.PartyManager.InSync") : game.i18n.localize("CM.PartyManager.TimeDiffers");
  }
}

function _pmRenderMembers() {
  const panel = _pmPanel();
  const zone  = panel?.querySelector("#cm-co-pm-members");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();
  if (!party?.members?.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>`;
    return;
  }
  zone.innerHTML = party.members.map(id => _pmMemberRowHtml(id, cfg, "member")).join("");
}

function _pmRenderToken() {
  const panel = _pmPanel();
  const zone  = panel?.querySelector("#cm-co-pm-token-zone");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();

  const derived = _pmMergeDefaultDerived(cfg.derivedFields ?? [])
    .filter(f => {
      if (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    return true;
      if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) return true;
      return !!f.path?.trim();
    })
    .map(f => {
      let computed;
      if      (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    computed = Number(cfg.overlandMax);
      else if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) computed = Number(cfg.explorationMax);
      else computed = _pmComputeDerived(f, party);
      return { ...f, computed };
    })
    .filter(f => f.computed != null);

  if (!party?.partyTokenId && !derived.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>`;
    return;
  }

  let html = party?.partyTokenId ? _pmMemberRowHtml(party.partyTokenId, { trackedFields: [] }, "token") : "";

  if (derived.length) {
    const movementType = (getMapConfig() ?? {}).movementType ?? "untracked";
    html += `<div class="cm-pm-derived-section">
      <div class="cm-pm-derived-hdr">${game.i18n.localize("CM.PartyManager.DerivedResources")}</div>
      ${derived.map(f => {
        let valStr = String(f.computed);
        if (f.id === movementType && party?.movementRemaining != null)
          valStr = `${party.movementRemaining} / ${f.computed}`;
        return `<div class="cm-pm-derived-row" style="color:${f.color || "#8899bb"}">
          <span class="cm-pm-derived-lbl">${f.label}</span>
          <span class="cm-pm-derived-val">${valStr}</span>
          <span class="cm-pm-derived-deriv">${f.derivation}</span>
        </div>`;
      }).join("")}
    </div>`;
  }

  zone.innerHTML = html;
}

function _pmRefreshRestControls() {
  const panel = _pmPanel();
  if (!panel) return;
  const cfg = getPartyConfig();

  const overlandLabel    = panel.querySelector("#cm-co-pm-overland-label");
  const explorationLabel = panel.querySelector("#cm-co-pm-exploration-label");
  const overlandInput    = panel.querySelector("#cm-co-pm-overland-max");
  const explorationInput = panel.querySelector("#cm-co-pm-exploration-max");

  if (overlandLabel) {
    overlandLabel.style.display = cfg.overrideOverland ? "" : "none";
    if (cfg.overrideOverland && overlandInput && overlandInput !== document.activeElement)
      overlandInput.value = cfg.overlandMax ?? "";
  }
  if (explorationLabel) {
    explorationLabel.style.display = cfg.overrideExploration ? "" : "none";
    if (cfg.overrideExploration && explorationInput && explorationInput !== document.activeElement)
      explorationInput.value = cfg.explorationMax ?? "";
  }
}

function _pmMemberRowHtml(actorId, cfg, slot) {
  const actor = game.actors.get(actorId);
  if (!actor) {
    return `<div class="cm-pm-member-row cm-pm-missing">
      <span class="cm-pm-member-name" style="color:#666;font-style:italic;">Unknown actor</span>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }

  const img        = actor.img  ?? "icons/svg/mystery-man.svg";
  const name       = actor.name ?? "Unknown";
  const labelColor  = cfg.labelColor  ?? "#555555";
  const statFontSize = cfg.statFontSize ?? 16;

  function _renderTrackedField(f) {
    if (f.type === "currmax") {
      const val    = getActorStat(actor, f.path);
      const valMax = f.pathMax?.trim() ? getActorStat(actor, f.pathMax) : null;
      if (val == null && valMax == null) return null;
      const maxColor = f.colorMax || "#aa3030";
      const lbl = f.label ? `<span style="color:${labelColor}">${f.label}: </span>` : "";
      let s = lbl;
      if (val    != null) s += `<span style="color:${f.color || "#e04040"};font-weight:600">${val}</span>`;
      if (val    != null && valMax != null) s += `<span class="cm-pm-stat-sep" style="color:${labelColor}"> / </span>`;
      if (valMax != null) s += `<span style="color:${maxColor}">${valMax}</span>`;
      if (f.showPct && val != null && valMax != null && Number(valMax) !== 0) {
        const pct = Math.round(Number(val) / Number(valMax) * 100);
        s += ` <span style="color:${maxColor};font-size:9px">(${pct}%)</span>`;
      }
      return s;
    } else {
      const val = getActorStat(actor, f.path);
      if (val == null) return null;
      const lbl = f.label ? `<span style="color:${labelColor}">${f.label}: </span>` : "";
      return `${lbl}<span style="color:${f.color || "#aaa"}">${val}</span>`;
    }
  }

  // Group fields by row number (preserving order), render each group on its own line
  const rowMap = new Map();
  (cfg.trackedFields ?? []).filter(f => f.path?.trim()).forEach(f => {
    const r = f.row ?? 1;
    if (!rowMap.has(r)) rowMap.set(r, []);
    rowMap.get(r).push(f);
  });

  const statsHtml = [...rowMap.values()]
    .map(fields => {
      const parts = fields.map(_renderTrackedField).filter(Boolean);
      return parts.length
        ? `<div class="cm-pm-member-stats" style="font-size:${statFontSize}px">${parts.join('<span class="cm-pm-stat-dot"> · </span>')}</div>`
        : "";
    })
    .filter(Boolean)
    .join("");

  return `<div class="cm-pm-member-row">
    <img class="cm-pm-avatar" src="${img}" title="${name}" data-actorid="${actorId}" />
    <div class="cm-pm-member-info">
      <div class="cm-pm-member-name">${name}</div>
      ${statsHtml}
    </div>
    <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
      <i class="fa-solid fa-times"></i>
    </button>
  </div>`;
}

// ── Party CRUD ────────────────────────────────────────────────────────────────

function _pmPromptNewParty() {
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.NewPartyTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.NewPartyPlaceholder")}</label>
      <input id="cm-co-pm-new-name" type="text" style="width:100%;box-sizing:border-box;" placeholder="My Party" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.NewParty"),
        callback: async (html) => {
          const name = html.find("#cm-co-pm-new-name").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          const id = newPartyId();
          parties[id] = { id, name, timestamp: null, members: [], partyTokenId: null };
          await saveParties(parties);
          await saveActivePartyId(id);
          _pmRender();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => d.element?.find("#cm-co-pm-new-name")?.focus(), 80);
}

function _pmPromptRenameParty() {
  const party = getActiveParty();
  if (!party) return;
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.RenameTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.RenameLabel")}</label>
      <input id="cm-co-pm-rename-val" type="text" style="width:100%;box-sizing:border-box;"
             value="${party.name.replace(/"/g, "&quot;")}" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.RenameButton"),
        callback: async (html) => {
          const name = html.find("#cm-co-pm-rename-val").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          if (!parties[party.id]) return;
          parties[party.id].name = name;
          await saveParties(parties);
          _pmRender();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => { const inp = d.element?.find("#cm-co-pm-rename-val"); inp?.focus(); inp?.[0]?.select(); }, 80);
}

function _pmPromptDeleteParty() {
  const party = getActiveParty();
  if (!party) return;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.DeleteTitle"),
    content: game.i18n.format("CM.PartyManager.DeleteContent", { name: party.name }),
    yes: async () => {
      const parties = foundry.utils.deepClone(getParties());
      delete parties[party.id];
      await saveParties(parties);
      const remaining = Object.keys(parties);
      await saveActivePartyId(remaining[0] ?? "");
      _pmRender();
    },
  });
}

// ── Party time ────────────────────────────────────────────────────────────────

async function _pmSaveTime() {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  parties[party.id].timestamp = game.time.worldTime;
  await saveParties(parties);
  _pmRefreshTimeSection();
}

async function _pmLoadTime() {
  const party = getActiveParty();
  if (!party || party.timestamp == null) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoSavedTime"));
  const target = party.timestamp;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.LoadTimeTitle"),
    content: game.i18n.format("CM.PartyManager.LoadTimeContent", {
      timeDelta: formatTimeDelta(target, game.time.worldTime) ?? game.i18n.localize("CM.PartyManager.InSync"),
    }),
    yes: async () => {
      const delta = target - game.time.worldTime;
      if (delta !== 0) await game.time.advance(delta);
      _pmRefreshTimeSection();
    },
  });
}

// ── Party rest ────────────────────────────────────────────────────────────────

async function _pmRest() {
  const party = getActiveParty();
  if (!party) return;
  const cfg = getPartyConfig();

  if (cfg.restMacro?.trim()) {
    const macro = game.macros.getName(cfg.restMacro.trim()) ?? game.macros.get(cfg.restMacro.trim());
    if (macro) await macro.execute();
    else ui.notifications.warn(game.i18n.format("CM.PartyManager.RestMacroNotFound", { name: cfg.restMacro }));
  }

  if (cfg.restRestoresMovement !== false) {
    const movementType = (getMapConfig() ?? {}).movementType ?? "untracked";
    let budget = null;
    if (movementType !== "untracked") {
      if      (movementType === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    budget = Number(cfg.overlandMax);
      else if (movementType === "exploration" && cfg.overrideExploration && cfg.explorationMax) budget = Number(cfg.explorationMax);
      else {
        const fields = _pmMergeDefaultDerived(cfg.derivedFields ?? []);
        const field  = fields.find(f => f.id === movementType && f.path?.trim());
        if (field) budget = _pmComputeDerived(field, party);
      }
    }
    const parties = foundry.utils.deepClone(getParties());
    if (!parties[party.id]) return;
    parties[party.id].movementRemaining = budget;
    await saveParties(parties);
    Hooks.call("cm:partyRest", party.id);
    _pmRenderToken();
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccess", {
      party: party.name,
      budget: budget != null ? game.i18n.format("CM.PartyManager.RestBudget", { budget }) : "",
    }));
  } else {
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccessNoBudget", { party: party.name }));
  }
}

// ── Party members ─────────────────────────────────────────────────────────────

async function _pmAddMember(actorId, slot) {
  const party = getActiveParty();
  if (!party) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoActivePartyWarning"));
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  if (slot === "token") {
    p.partyTokenId = actorId;
  } else {
    if (!Array.isArray(p.members)) p.members = [];
    if (p.members.includes(actorId)) return;
    p.members.push(actorId);
  }
  await saveParties(parties);
  if (slot === "token") { _pmRenderToken(); }
  else { _pmRenderMembers(); _pmRenderToken(); }
}

async function _pmRemoveMember(actorId, slot) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  if (slot === "token") { p.partyTokenId = null; }
  else { p.members = (p.members ?? []).filter(id => id !== actorId); }
  await saveParties(parties);
  if (slot === "token") { _pmRenderToken(); }
  else { _pmRenderMembers(); _pmRenderToken(); }
}

function _pmBindDropZone(zone, slot) {
  if (!zone) return;
  zone.addEventListener("dragover",  (e) => { e.preventDefault(); zone.classList.add("cm-pm-drag-over"); });
  zone.addEventListener("dragleave", ()  => zone.classList.remove("cm-pm-drag-over"));
  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    zone.classList.remove("cm-pm-drag-over");
    let data;
    try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
    if (data.type !== "Actor") return;
    let actorId = data.id ?? null;
    if (!actorId && data.uuid) { const doc = await fromUuid(data.uuid); actorId = doc?.id ?? null; }
    if (!actorId) return;
    await _pmAddMember(actorId, slot);
  });
}

// ── Party hooks ────────────────────────────────────────────────────────────────

function _setupPartyHooks() {
  if (CO.party.timeHookId) return; // already active
  CO.party.timeHookId = Hooks.on("updateWorldTime", () => _pmRefreshTimeSection());
  CO.party.actorHookId = Hooks.on("updateActor", (actor) => {
    if (!CO.visible || CO.activeTab !== "party") return;
    const party = getActiveParty();
    if (!party) return;
    if (party.members?.includes(actor.id)) { _pmRenderMembers(); _pmRenderToken(); }
    else if (party.partyTokenId === actor.id) _pmRenderToken();
  });
  CO.party.settingHookId = Hooks.on("updateSetting", (setting) => {
    if (!CO.visible || CO.activeTab !== "party") return;
    if (setting.key?.includes("activePartyId")) _pmRender();
    if (setting.key?.includes("parties") && !setting.key?.includes("activePartyId")) { _pmRenderSelector(); _pmRenderToken(); }
    if (setting.key?.includes("partyConfig")) { _pmRefreshRestControls(); _pmRenderMembers(); _pmRenderToken(); }
    if (setting.key === `${MODULE_ID}.trackerActive`) {
      const btn = _pmPanel()?.querySelector("#cm-co-pm-tracker-btn");
      if (btn) btn.classList.toggle("active", !!setting.value);
    }
  });
}

function _teardownPartyHooks() {
  if (CO.party.timeHookId)    { Hooks.off("updateWorldTime", CO.party.timeHookId); CO.party.timeHookId = null; }
  if (CO.party.actorHookId)   { Hooks.off("updateActor",     CO.party.actorHookId);   CO.party.actorHookId = null; }
  if (CO.party.settingHookId) { Hooks.off("updateSetting",   CO.party.settingHookId); CO.party.settingHookId = null; }
}

// ── Party derived field helpers ────────────────────────────────────────────────

function _pmMergeDefaultDerived(saved) {
  const result = [];
  for (const def of _CO_PM_RESERVED_DERIVED_DEFAULTS) {
    const found = saved.find(f => f.id === def.id);
    result.push(found ? { ...def, ...found } : { ...def });
  }
  for (const f of saved) {
    if (!_CO_PM_RESERVED_DERIVED_IDS.has(f.id)) result.push(f);
  }
  return result;
}

function _pmComputeDerived(field, party) {
  if (!field.path?.trim() || !party?.members?.length) return null;
  const values = party.members
    .map(id => game.actors.get(id))
    .filter(Boolean)
    .map(a => { const v = getActorStat(a, field.path); return v != null ? Number(v) : null; })
    .filter(v => v != null && !isNaN(v));
  if (!values.length) return null;
  switch (field.derivation) {
    case "max":     return Math.max(...values);
    case "lowest":  return Math.min(...values);
    case "total":   return values.reduce((a, b) => a + b, 0);
    case "average": return Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10;
    default:        return null;
  }
}

// ── Party config dialog ────────────────────────────────────────────────────────

function _pmTrackedFieldRowHtml(f) {
  const cm  = f.type === "currmax";
  const row = f.row ?? 1;
  return `<div class="cm-cfg-field-row" data-id="${f.id}" draggable="true">
    <span class="cm-cfg-field-drag" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></span>
    <div class="cm-cfg-field-main">
      <div class="cm-cfg-field-top">
        <select class="cm-cfg-type">
          <option value="single"  ${!cm ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeSingle")}</option>
          <option value="currmax" ${ cm ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeCurrMax")}</option>
        </select>
        <div class="cm-cfg-colors">
          <input type="color" class="cm-cfg-color"     value="${f.color    || "#aaaaaa"}" title="${game.i18n.localize("CM.PartyConfig.ValueColor")}" />
          <input type="color" class="cm-cfg-color-max" value="${f.colorMax || "#666666"}" title="${game.i18n.localize("CM.PartyConfig.MaxColor")}" style="visibility:${cm ? "visible" : "hidden"}" />
        </div>
        <input type="text" class="cm-cfg-label" value="${(f.label || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.Label")}" />
        <label class="cm-cfg-row-label" title="Display row — fields with the same number share a line">
          <span>Row</span>
          <input type="number" class="cm-cfg-row-num" min="1" max="9" step="1" value="${row}" />
        </label>
        <button class="cm-cfg-remove" title="${game.i18n.localize("CM.PartyConfig.Remove")}">×</button>
      </div>
      <div class="cm-cfg-paths">
        <div class="cm-cfg-path-row">
          <input type="text" class="cm-cfg-path" value="${(f.path || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.DotPath")}" />
          <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
        </div>
        <div class="cm-cfg-path-row cm-cfg-max-row" style="display:${cm ? "" : "none"}">
          <input type="text" class="cm-cfg-path-max" value="${(f.pathMax || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.MaxPath")}" />
          <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
        </div>
        <label class="cm-cfg-max-row cm-cfg-pct-label" style="display:${cm ? "flex" : "none"}">
          <input type="checkbox" class="cm-cfg-show-pct" ${f.showPct ? "checked" : ""} />
          <span>${game.i18n.localize("CM.PartyConfig.ShowPercent")}</span>
        </label>
      </div>
    </div>
  </div>`;
}

function _pmDerivedFieldRowHtml(f, reserved) {
  const dv = f.derivation ?? "lowest";
  return `<div class="cm-cfg-derived-row" data-id="${f.id}">
    <select class="cm-cfg-deriv">
      <option value="lowest"  ${dv === "lowest"  ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Lowest")}</option>
      <option value="max"     ${dv === "max"      ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Highest")}</option>
      <option value="average" ${dv === "average"  ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Average")}</option>
      <option value="total"   ${dv === "total"    ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Total")}</option>
    </select>
    <input type="color" class="cm-cfg-color" value="${f.color || "#8899bb"}" />
    <input type="text" class="cm-cfg-label" value="${(f.label || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.Label")}" />
    <div class="cm-cfg-paths">
      <div class="cm-cfg-path-row">
        <input type="text" class="cm-cfg-path" value="${(f.path || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.DotPath")}" />
        <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
      </div>
    </div>
    <button class="cm-cfg-remove" ${reserved ? `disabled title="${game.i18n.localize("CM.PartyConfig.CannotRemoveDefault")}"` : `title="${game.i18n.localize("CM.PartyConfig.Remove")}"`}>×</button>
  </div>`;
}

function _pmBindTrackedRowEvents(row) {
  row.querySelector(".cm-cfg-type")?.addEventListener("change", (e) => {
    const cm = e.target.value === "currmax";
    row.querySelector(".cm-cfg-color-max").style.visibility = cm ? "visible" : "hidden";
    row.querySelectorAll(".cm-cfg-max-row").forEach(el => el.style.display = cm ? "" : "none");
  });
  row.querySelector(".cm-cfg-remove")?.addEventListener("click", () => row.remove());
}

function _pmOpenAttributeInspector(targetInput) {
  const token = canvas.tokens?.controlled?.[0];
  const actor = token?.actor ?? null;
  if (!actor) { ui.notifications.warn(game.i18n.localize("CM.PartyManager.SelectTokenFirst")); return; }

  const attrs    = foundry.utils.flattenObject(actor.toObject());
  const filtered = Object.entries(attrs)
    .filter(([k, v]) => !/^(items|effects)\b/.test(k) && !/\._id$|^_id$|^flags\./.test(k) && ["number","string","boolean"].includes(typeof v))
    .sort(([a], [b]) => a.localeCompare(b));

  const rowsHtml = filtered.map(([path, value]) =>
    `<div class="cm-attr-row" data-path="${path.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${path}</span>
      <span class="cm-attr-val">${String(value).slice(0, 30)}</span>
      <button class="cm-attr-use" type="button" title="${game.i18n.localize("CM.PartyConfig.UseThisPath")}"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const insp = new Dialog({
    title: game.i18n.localize("CM.PartyConfig.InspectTitle"),
    content: `<div class="cm-attr-inspector">
      <div class="cm-attr-search-row"><i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-co-attr-search" type="text" placeholder="${game.i18n.localize("CM.PartyConfig.FilterPlaceholder")}" />
      </div>
      <div class="cm-attr-actor-name">${game.i18n.localize("CM.PartyConfig.TokenLabel")} <b>${actor.name}</b></div>
      <div id="cm-co-attr-list" class="cm-attr-list">${rowsHtml || `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyConfig.NoAttributes")}</div>`}</div>
    </div>`,
    buttons: { close: { label: game.i18n.localize("CM.PartyManager.Close") } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 440, height: 480, resizable: true });
  insp.render(true);

  setTimeout(() => {
    const root = insp.element?.[0];
    if (!root) return;
    const searchInput = root.querySelector("#cm-co-attr-search");
    const list        = root.querySelector("#cm-co-attr-list");
    searchInput?.addEventListener("input", () => {
      const q = searchInput.value.toLowerCase();
      list.querySelectorAll(".cm-attr-row").forEach(row => {
        row.style.display = row.dataset.path.toLowerCase().includes(q) ? "" : "none";
      });
    });
    searchInput?.focus();
    list?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-attr-use");
      if (!btn) return;
      const path = btn.closest(".cm-attr-row")?.dataset.path;
      if (!path) return;
      targetInput.value = path;
      targetInput.dispatchEvent(new Event("input", { bubbles: true }));
      insp.close();
    });
  }, 80);
}

function _pmOpenMacroPicker(targetInput) {
  const macros = Array.from(game.macros).sort((a, b) => a.name.localeCompare(b.name));
  if (!macros.length) { ui.notifications.warn("No macros found in this world."); return; }

  const rowsHtml = macros.map(m =>
    `<div class="cm-attr-row" data-name="${m.name.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${m.name}</span>
      <span class="cm-attr-val" style="color:#666">${m.type ?? "script"}</span>
      <button class="cm-attr-use" type="button" title="Use this macro"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const picker = new Dialog({
    title: "Pick a Macro",
    content: `<div class="cm-attr-inspector">
      <div class="cm-attr-search-row"><i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-co-macro-search" type="text" placeholder="Filter macros…" />
      </div>
      <div id="cm-co-macro-list" class="cm-attr-list">${rowsHtml}</div>
    </div>`,
    buttons: { close: { label: "Close" } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 380, height: 360, resizable: true });
  picker.render(true);

  setTimeout(() => {
    const root = picker.element?.[0];
    if (!root) return;
    const searchInput = root.querySelector("#cm-co-macro-search");
    const list        = root.querySelector("#cm-co-macro-list");
    searchInput?.addEventListener("input", () => {
      const q = searchInput.value.toLowerCase();
      list.querySelectorAll(".cm-attr-row").forEach(row => {
        row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
      });
    });
    searchInput?.focus();
    list?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-attr-use");
      if (!btn) return;
      const name = btn.closest(".cm-attr-row")?.dataset.name;
      if (!name) return;
      targetInput.value = name;
      picker.close();
    });
  }, 80);
}

function _pmOpenConfigDialog() {
  const cfg     = getPartyConfig();
  const tracked = foundry.utils.deepClone(cfg.trackedFields ?? []);
  const derived = _pmMergeDefaultDerived(foundry.utils.deepClone(cfg.derivedFields ?? []));

  const trackedHtml = tracked.map(_pmTrackedFieldRowHtml).join("") ||
    `<div class="cm-pm-empty" id="cm-cfg-tracked-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`;
  // Reserved movement fields go into the Movement Configuration section; only show non-reserved in derived list
  const overlandDerived    = derived.find(f => f.id === "overland")    ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "overland");
  const explorationDerived = derived.find(f => f.id === "exploration") ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "exploration");
  const nonReservedDerived = derived.filter(f => !_CO_PM_RESERVED_DERIVED_IDS.has(f.id));
  const derivedHtml = nonReservedDerived.map(f => _pmDerivedFieldRowHtml(f, false)).join("");
  const restRestoresMovement = cfg.restRestoresMovement !== false;

  const content = `<div class="cm-cfg-dialog">
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.PartyRest")}</span>
        <span class="cm-cfg-hint">Actions triggered by the Rest button</span>
      </div>
      <label class="cm-cfg-label-color-row">
        <input type="checkbox" id="cm-cfg-rest-movement" ${restRestoresMovement ? "checked" : ""} />
        <span>${game.i18n.localize("CM.PartyConfig.RestRestoresMovement")}</span>
      </label>
      <div class="cm-cfg-rest-macro-row">
        <div class="cm-cfg-path-row">
          <span class="cm-cfg-field-label">${game.i18n.localize("CM.PartyConfig.RunOnRest")}</span>
          <input type="text" id="cm-cfg-rest-macro" class="cm-cfg-path"
                 value="${(cfg.restMacro || "").replace(/"/g, "&quot;")}"
                 placeholder="Macro name or ID (optional)" />
          <button id="cm-cfg-rest-macro-pick" class="cm-cfg-path-inspect" type="button" title="Pick a macro">
            <i class="fa-solid fa-scroll"></i>
          </button>
        </div>
      </div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>Movement Configuration</span>
        <span class="cm-cfg-hint">Derived calculation and optional fixed maximum override</span>
      </div>
      <div class="cm-cfg-movement-block">
        <div class="cm-cfg-movement-block-hdr">Overland Movement</div>
        ${_pmDerivedFieldRowHtml(overlandDerived, true)}
        <label class="cm-cfg-label-color-row cm-cfg-movement-override">
          <input type="checkbox" id="cm-cfg-override-overland" ${cfg.overrideOverland ? "checked" : ""} />
          <span>Fixed Maximum — overrides derived calculation</span>
        </label>
      </div>
      <div class="cm-cfg-movement-block">
        <div class="cm-cfg-movement-block-hdr">Exploration Movement</div>
        ${_pmDerivedFieldRowHtml(explorationDerived, true)}
        <label class="cm-cfg-label-color-row cm-cfg-movement-override">
          <input type="checkbox" id="cm-cfg-override-exploration" ${cfg.overrideExploration ? "checked" : ""} />
          <span>Fixed Maximum — overrides derived calculation</span>
        </label>
      </div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.TrackedFields")}</span>
        <span class="cm-cfg-hint">Shown on each party member</span>
        <button id="cm-cfg-add-tracked" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <label class="cm-cfg-label-color-row">
        <input type="color" id="cm-cfg-label-color" value="${cfg.labelColor || "#555555"}" title="${game.i18n.localize("CM.PartyConfig.LabelColor")}" />
        <span>${game.i18n.localize("CM.PartyConfig.LabelColor")}</span>
        <select id="cm-cfg-stat-font-size" class="cm-cfg-stat-font-size-sel" title="Stat font size">
          <option value="12" ${(cfg.statFontSize ?? 16) === 12 ? "selected" : ""}>Small</option>
          <option value="15" ${(cfg.statFontSize ?? 16) === 15 ? "selected" : ""}>Medium</option>
          <option value="19" ${(cfg.statFontSize ?? 16) === 19 ? "selected" : ""}>Large</option>
        </select>
        <span style="font-size:10px;color:#666">Font Size</span>
      </label>
      <div id="cm-cfg-tracked-list">${trackedHtml}</div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyManager.DerivedResources")}</span>
        <span class="cm-cfg-hint">Computed from all members · shown on party token</span>
        <button id="cm-cfg-add-derived" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddDerivedField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <div id="cm-cfg-derived-list">${derivedHtml || `<div class="cm-pm-empty" id="cm-cfg-derived-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`}</div>
    </div>
  </div>`;

  const d = new Dialog({
    title: game.i18n.localize("CM.PartyConfig.Title"),
    content,
    buttons: {
      save: {
        label: game.i18n.localize("CM.Config.Save"),
        callback: async (jqHtml) => {
          const root = jqHtml[0];
          const newTracked = [];
          root.querySelectorAll(".cm-cfg-field-row").forEach(row => {
            newTracked.push({
              id:       row.dataset.id,
              type:     row.querySelector(".cm-cfg-type").value,
              label:    row.querySelector(".cm-cfg-label").value.trim(),
              color:    row.querySelector(".cm-cfg-color").value,
              path:     row.querySelector(".cm-cfg-path").value.trim(),
              colorMax: row.querySelector(".cm-cfg-color-max").value,
              pathMax:  row.querySelector(".cm-cfg-path-max").value.trim(),
              showPct:  row.querySelector(".cm-cfg-show-pct")?.checked ?? false,
              row:      Number(row.querySelector(".cm-cfg-row-num")?.value ?? 1) || 1,
            });
          });
          const newDerived = [];
          root.querySelectorAll(".cm-cfg-derived-row").forEach(row => {
            newDerived.push({
              id:         row.dataset.id,
              derivation: row.querySelector(".cm-cfg-deriv").value,
              label:      row.querySelector(".cm-cfg-label").value.trim(),
              color:      row.querySelector(".cm-cfg-color").value,
              path:       row.querySelector(".cm-cfg-path").value.trim(),
            });
          });
          const labelColor           = root.querySelector("#cm-cfg-label-color")?.value ?? "#555555";
          const statFontSize         = parseInt(root.querySelector("#cm-cfg-stat-font-size")?.value) || 16;
          const restMacro            = root.querySelector("#cm-cfg-rest-macro")?.value.trim() ?? "";
          const restRestoresMovement = root.querySelector("#cm-cfg-rest-movement")?.checked ?? true;
          const overrideOverland     = root.querySelector("#cm-cfg-override-overland")?.checked ?? false;
          const overrideExploration  = root.querySelector("#cm-cfg-override-exploration")?.checked ?? false;
          const existing = getPartyConfig();
          await savePartyConfig({
            trackedFields: newTracked, derivedFields: newDerived, labelColor, statFontSize,
            restMacro, restRestoresMovement, overrideOverland, overrideExploration,
            overlandMax:    existing.overlandMax    ?? "",
            explorationMax: existing.explorationMax ?? "",
          });
          _pmRenderMembers();
          _pmRenderToken();
          _pmRefreshRestControls();
        },
      },
      cancel: { label: "Cancel" },
    },
    default: "save",
  }, { classes: ["cm-config-dialog-app"], width: 540 });

  d.render(true);

  setTimeout(() => {
    const root = d.element?.[0];
    if (!root) return;

    root.querySelector("#cm-cfg-add-tracked")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), type: "single", label: "", color: "#aaaaaa", path: "", colorMax: "#666666", pathMax: "", row: 1 };
      const container = root.querySelector("#cm-cfg-tracked-list");
      container.querySelector("#cm-cfg-tracked-empty")?.remove();
      container.insertAdjacentHTML("beforeend", _pmTrackedFieldRowHtml(f));
      _pmBindTrackedRowEvents(container.lastElementChild);
    });

    root.querySelector("#cm-cfg-add-derived")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), derivation: "lowest", label: "", color: "#8899bb", path: "" };
      const container = root.querySelector("#cm-cfg-derived-list");
      container.querySelector("#cm-cfg-derived-empty")?.remove();
      container.insertAdjacentHTML("beforeend", _pmDerivedFieldRowHtml(f, false));
    });

    root.querySelector("#cm-cfg-derived-list")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-remove:not([disabled])");
      if (btn) btn.closest(".cm-cfg-derived-row")?.remove();
    });

    root.querySelectorAll(".cm-cfg-field-row").forEach(row => _pmBindTrackedRowEvents(row));

    // Drag-to-reorder tracked fields
    const trackedList = root.querySelector("#cm-cfg-tracked-list");
    let _tfDragSrc = null;
    trackedList?.addEventListener("dragstart", (e) => {
      const row = e.target.closest(".cm-cfg-field-row");
      if (!row) return;
      _tfDragSrc = row;
      row.classList.add("cm-cfg-dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    trackedList?.addEventListener("dragover", (e) => {
      e.preventDefault();
      const row = e.target.closest(".cm-cfg-field-row");
      if (!row || row === _tfDragSrc) return;
      const rect = row.getBoundingClientRect();
      if (e.clientY < rect.top + rect.height / 2) trackedList.insertBefore(_tfDragSrc, row);
      else row.after(_tfDragSrc);
    });
    trackedList?.addEventListener("dragend", () => {
      _tfDragSrc?.classList.remove("cm-cfg-dragging");
      _tfDragSrc = null;
    });

    root.querySelector("#cm-cfg-rest-macro-pick")?.addEventListener("click", (e) => {
      e.preventDefault();
      _pmOpenMacroPicker(root.querySelector("#cm-cfg-rest-macro"));
    });

    root.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-path-inspect");
      if (!btn || btn.id === "cm-cfg-rest-macro-pick") return;
      e.preventDefault();
      const inp = btn.closest(".cm-cfg-path-row")?.querySelector("input");
      if (inp) _pmOpenAttributeInspector(inp);
    });
  }, 80);
}
