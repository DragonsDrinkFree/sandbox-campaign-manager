/* ============================================================
   Campaign Master — Campaign Overview
   Resizable, draggable multi-tab window.
   Tabs: Sessions (more to follow)
   Header: config gear, close button
   Config: Campaign Journal UUID picker
   Party selector: synced with Party Manager
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import {
  getParties, getActivePartyId, saveActivePartyId,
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
};

// ── Public API ────────────────────────────────────────────────────────────────

export function toggleCampaignOverview() {
  if (CO.visible) _hide(); else _show();
}

export function closeCampaignOverview() {
  if (CO.visible) _hide();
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

    <!-- ── Tab bar ── -->
    <div class="cm-co-tab-bar" id="cm-co-tab-bar">
      <button class="cm-co-tab active" data-tab="sessions">
        <i class="fa-solid fa-scroll"></i>
        ${game.i18n.localize("CM.CampaignOverview.TabSessions")}
      </button>
    </div>

    <!-- ── Tab content ── -->
    <div class="cm-co-body" id="cm-co-body">
      <div class="cm-co-tab-panel" id="cm-co-panel-sessions"></div>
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

  _makeDraggable(el, el.querySelector("#cm-co-header"));
  _makeResizable(el, el.querySelector("#cm-co-resize"));
  _bindEvents(el);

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
  // Update button states
  el.querySelectorAll(".cm-co-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  // Show correct panel
  el.querySelectorAll(".cm-co-tab-panel").forEach(panel => {
    panel.style.display = panel.id === `cm-co-panel-${tab}` ? "" : "none";
  });
  // Populate panel content
  if (tab === "sessions") _renderSessionsTab(el.querySelector("#cm-co-panel-sessions"));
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
    <!-- Row 1: session selector + add -->
    <div class="cm-sess-row cm-sess-row--top">
      <select id="cm-sess-select" class="cm-sess-select"></select>
      <button id="cm-sess-add" class="cm-sess-icon-btn" title="${game.i18n.localize("CM.Sessions.AddSession")}">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Sessions.AddSession")}
      </button>
    </div>

    <!-- Row 2: status + name + start -->
    <div class="cm-sess-row cm-sess-meta-row" id="cm-sess-meta-row" style="display:none;">
      <select id="cm-sess-status" class="cm-sess-status-select">
        <option value="prep">${game.i18n.localize("CM.Sessions.StatusPrep")}</option>
        <option value="active">${game.i18n.localize("CM.Sessions.StatusActive")}</option>
        <option value="archived">${game.i18n.localize("CM.Sessions.StatusArchived")}</option>
      </select>
      <input id="cm-sess-title" class="cm-sess-title-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.TitlePlaceholder")}">
      <input id="cm-sess-worlddate" class="cm-sess-worlddate-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.WorldDatePlaceholder")}"
        title="${game.i18n.localize("CM.Sessions.WorldDateTitle")}">
      <button id="cm-sess-start" class="cm-sess-start-btn" title="${game.i18n.localize("CM.Sessions.StartSession")}">
        <i class="fa-solid fa-play"></i> ${game.i18n.localize("CM.Sessions.StartSession")}
      </button>
    </div>

    <!-- Row 3: date-ran info bar -->
    <div class="cm-sess-info-bar" id="cm-sess-info-bar" style="display:none;"></div>

    <!-- Row 4: filter + new note -->
    <div class="cm-sess-row cm-sess-filter-row" id="cm-sess-filter-row" style="display:none;">
      <input id="cm-sess-note-filter" class="cm-sess-filter-input" type="text"
        placeholder="${game.i18n.localize("CM.Sessions.FilterPlaceholder")}">
      <button id="cm-sess-new-note" class="cm-sess-icon-btn" title="${game.i18n.localize("CM.Sessions.NewNote")}">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Sessions.NewNote")}
      </button>
    </div>

    <!-- Notes log -->
    <div class="cm-sess-notes-log" id="cm-sess-notes-log" style="display:none;"></div>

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

  // Status change
  panel.querySelector("#cm-sess-status").addEventListener("change", async (e) => {
    await _patchSession(panel, { status: e.target.value });
    _refreshStatusBtn(panel);
    _refreshInfoBar(panel);
  });

  // Title blur → save
  panel.querySelector("#cm-sess-title").addEventListener("change", async (e) => {
    await _patchSession(panel, { title: e.target.value.trim() || game.i18n.localize("CM.Sessions.DefaultTitle") });
    _refreshSessionList(panel);   // update dropdown label
  });

  // World date blur → save
  panel.querySelector("#cm-sess-worlddate").addEventListener("change", async (e) => {
    await _patchSession(panel, { worldDate: e.target.value });
  });

  // Start session
  panel.querySelector("#cm-sess-start").addEventListener("click", async () => {
    const sess = _getActiveSession();
    if (!sess) return;
    // If already active/archived — do nothing special for now (button becomes "Restart")
    const patch = {
      status:         "active",
      worldTimestamp: game.time.worldTime,
      dateRan:        new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    };
    await _patchSession(panel, patch);
    panel.querySelector("#cm-sess-status").value = "active";
    _refreshStatusBtn(panel);
    _refreshInfoBar(panel);
    _refreshNotesList(panel);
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
    prep:     game.i18n.localize("CM.Sessions.StatusPrep"),
    active:   game.i18n.localize("CM.Sessions.StatusActive"),
    archived: game.i18n.localize("CM.Sessions.StatusArchived"),
  };

  sel.innerHTML = sessions.map(s =>
    `<option value="${s.id}" ${s.id === CO.activeSessionId ? "selected" : ""}>
      [${statusLabel[s.status] ?? s.status}] ${s.title}
    </option>`
  ).join("");

  if (sessions.length === 0) sel.innerHTML = `<option value="">${game.i18n.localize("CM.Sessions.NoSessionsOption")}</option>`;

  _refreshSessionDetail(panel);
}

function _refreshSessionDetail(panel) {
  const sess = _getActiveSession();

  const metaRow   = panel.querySelector("#cm-sess-meta-row");
  const filterRow = panel.querySelector("#cm-sess-filter-row");
  const notesLog  = panel.querySelector("#cm-sess-notes-log");
  const placeholder = panel.querySelector("#cm-sess-placeholder");

  if (!sess) {
    metaRow.style.display   = "none";
    filterRow.style.display = "none";
    notesLog.style.display  = "none";
    placeholder.style.display = "";
    return;
  }

  placeholder.style.display = "none";
  metaRow.style.display     = "";
  filterRow.style.display   = "";
  notesLog.style.display    = "";

  panel.querySelector("#cm-sess-status").value    = sess.status;
  panel.querySelector("#cm-sess-title").value     = sess.title;
  panel.querySelector("#cm-sess-worlddate").value = sess.worldDate ?? "";

  _refreshStatusBtn(panel);
  _refreshInfoBar(panel);
  _refreshNotesList(panel);
}

function _refreshStatusBtn(panel) {
  const sess = _getActiveSession();
  const btn  = panel.querySelector("#cm-sess-start");
  if (!sess || !btn) return;

  if (sess.status === "active") {
    btn.innerHTML = `<i class="fa-solid fa-rotate-right"></i> ${game.i18n.localize("CM.Sessions.RestartSession")}`;
    btn.title = game.i18n.localize("CM.Sessions.RestartSessionTitle");
    btn.classList.add("cm-sess-start-btn--restart");
  } else {
    btn.innerHTML = `<i class="fa-solid fa-play"></i> ${game.i18n.localize("CM.Sessions.StartSession")}`;
    btn.title = game.i18n.localize("CM.Sessions.StartSession");
    btn.classList.remove("cm-sess-start-btn--restart");
  }
  btn.disabled = sess.status === "archived";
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
  const tagsHtml = (note.tags ?? []).map(t =>
    `<span class="cm-sess-note-tag">${_escHtml(t)}</span>`).join("");
  return `
    <div class="cm-sess-note-card" data-note-id="${note.id}">
      <div class="cm-sess-note-header">
        <span class="cm-sess-note-delta" title="${game.i18n.localize("CM.Sessions.DeltaTitle")}">${delta}</span>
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
      <div class="cm-sess-note-text">${_escHtml(note.text ?? "")}</div>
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
          value="${_escAttr((note?.tags ?? []).join(", "))}">
      </div>
      <textarea class="cm-sess-editor-text"
        placeholder="${game.i18n.localize("CM.Sessions.NotePlaceholder")}"
        rows="4">${_escHtml(note?.text ?? "")}</textarea>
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

  // Focus the textarea
  log.querySelector(".cm-sess-editor-text")?.focus();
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
    s.notes.unshift({ id: newNoteId(), worldTimestampDelta: delta, tags, text });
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
  const s   = Math.floor(Math.abs(Number(secs)));
  const min = Math.floor(s / 60) % 60;
  const hr  = Math.floor(s / 3600) % 24;
  const day = Math.floor(s / 86400) + 1;
  return `Day ${day}, ${String(hr).padStart(2,"0")}:${String(min).padStart(2,"0")}`;
}

function _escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function _escAttr(str) {
  return String(str ?? "").replace(/"/g, "&quot;");
}

// ── Config dialog ─────────────────────────────────────────────────────────────

function _openConfig() {
  // Toggle: close if already open
  const existing = document.getElementById("cm-co-config-dialog");
  if (existing) { existing.remove(); return; }

  const journalId   = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  const journal     = journalId ? game.journal.get(journalId) : null;
  const journalName = journal?.name ?? (journalId ? `(ID: ${journalId})` : "");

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
    </div>
    <div class="cm-co-config-footer">
      <button id="cm-co-cfg-save" class="cm-co-cfg-btn-primary">${game.i18n.localize("CM.Config.Save")}</button>
      <button id="cm-co-cfg-cancel" class="cm-co-cfg-btn">${game.i18n.localize("CM.Config.Cancel")}</button>
    </div>`;

  document.body.appendChild(dialog);
  _makeDraggable(dialog, dialog.querySelector(".cm-co-config-header"));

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

  // Buttons
  const _close = () => { document.getElementById("cm-co-journal-picker")?.remove(); dialog.remove(); };
  dialog.querySelector("#cm-co-cfg-close").addEventListener("click",  _close);
  dialog.querySelector("#cm-co-cfg-cancel").addEventListener("click", _close);
  dialog.querySelector("#cm-co-cfg-save").addEventListener("click", async () => {
    const id = uuidInput.value.trim();
    await game.settings.set(MODULE_ID, "campaignJournalId", id);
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

// ── Drag / Resize helpers ─────────────────────────────────────────────────────

function _makeDraggable(panel, handle) {
  let startX, startY, startLeft, startTop;
  handle.addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) return;
    e.preventDefault();
    startX    = e.clientX; startY    = e.clientY;
    startLeft = parseInt(panel.style.left) || 120;
    startTop  = parseInt(panel.style.top)  || 80;
    const onMove = (e) => {
      panel.style.left = `${startLeft + e.clientX - startX}px`;
      panel.style.top  = `${startTop  + e.clientY - startY}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      _savePos(panel);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}

function _makeResizable(panel, handle) {
  let startX, startY, startW, startH;
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    startX = e.clientX; startY = e.clientY;
    startW = panel.offsetWidth;
    startH = panel.offsetHeight;
    const onMove = (e) => {
      const newW = Math.max(420, startW + e.clientX - startX);
      const newH = Math.max(300, startH + e.clientY - startY);
      panel.style.width  = `${newW}px`;
      panel.style.height = `${newH}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      _savePos(panel);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}

function _savePos(panel) {
  game.settings.set(MODULE_ID, "campaignOverviewPos", {
    left:   parseInt(panel.style.left)  || 120,
    top:    parseInt(panel.style.top)   || 80,
    width:  panel.offsetWidth,
    height: panel.offsetHeight,
  });
}
