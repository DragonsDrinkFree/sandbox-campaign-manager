/* ============================================================
   Campaign Overview — Sessions Tab
   ============================================================ */

import { CO } from "./co-state.js";
import { MODULE_ID } from "./map-manager.js";
import { escHtml, escAttr, enterToSave } from "./utils.js";
import {
  isDJLinkEnabled, normalizeTagPath, buildTagBlockHTML,
  djTagBadge, attachTagAutocomplete,
} from "./dj-link.js";
import {
  getActiveParty, getActivePartyId, formatWorldTime,
} from "./party-manager.js";
import { formatWorldClock } from "./calendar.js";
import {
  getSessions, saveSessions, newSessionId, newNoteId,
  SESSION_STATUSES, formatSessionDelta, getSessionsForParty,
  getSessionById, completeSession, deleteSessionRecords,
  patchArchivedSession,
} from "./session-manager.js";

// ── Sessions tab ──────────────────────────────────────────────────────────────

export function renderSessionsTab(panel) {
  if (!panel) return;
  panel.innerHTML = _sessionsHTML();
  _bindSessionEvents(panel);
  _refreshSessionList(panel);
}

/** Called externally when notes need refreshing (e.g. from location tab note save). */
export function refreshNotesList(panel) {
  _refreshNotesList(panel);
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
        <button id="cm-sess-rename" class="cm-sess-icon-btn" title="${game.i18n.localize("CM.Sessions.RenameSession")}" style="display:none;">
          <i class="fa-solid fa-pen"></i> ${game.i18n.localize("CM.Sessions.RenameButton")}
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
    const all = { ...getSessions() };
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

  // Rename session (completed sessions)
  panel.querySelector("#cm-sess-rename").addEventListener("click", () => _promptRenameSession(panel));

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
    const dateSpan = dateStr ? `<span class="cm-ss-date">${escHtml(dateStr)}</span>` : "";
    return `<div class="cm-ss-row" data-id="${s.id}">
      <input type="checkbox" class="cm-ss-check" data-id="${s.id}">
      <span class="cm-ss-pill cm-ss-pill--${s.status}">${label}</span>
      <span class="cm-ss-title">${escHtml(s.title)}</span>
      ${dateSpan}
    </div>`;
  }).join("") || `<div class="cm-ss-empty">No sessions match.</div>`;

  const _buildPreview = async (sess) => {
    if (!sess) return `<div class="cm-ss-preview-empty">Hover a session to preview.</div>`;

    if (sess.status === "completed") {
      const doc = journalDoc[sess.id];
      if (!doc)              return `<div class="cm-ss-preview-empty">No journal linked.</div>`;
      const html = doc.text?.content ?? "";
      if (!html) return `<div class="cm-ss-preview-empty">Journal page is empty.</div>`;
      const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(html);
      return `<div class="cm-ss-preview-journal journal-entry-page">${enriched}</div>`;
    }

    // Active / prep — show notes
    const notes = sess.notes ?? [];
    if (!notes.length) return `<div class="cm-ss-preview-empty">No notes yet.</div>`;
    return notes.map(n => {
      const tags = n.tags?.length ? `<div class="cm-ss-preview-tags">${n.tags.map(t => `<span class="cm-ss-preview-tag">${escHtml(t)}</span>`).join("")}</div>` : "";
      return `<div class="cm-ss-preview-note">${tags}<div class="cm-ss-preview-note-text">${escHtml(n.text ?? "")}</div></div>`;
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

          row.addEventListener("mouseenter", async () => {
            list.querySelectorAll(".cm-ss-row").forEach(r => r.classList.remove("hovered"));
            row.classList.add("hovered");
            previewHdr.textContent = sess?.title ?? "Preview";
            previewBody.innerHTML  = await _buildPreview(sess);
            previewBody.querySelectorAll(".content-link").forEach(a => {
              a.addEventListener("click", (e) => {
                e.preventDefault();
                const doc = fromUuidSync(a.dataset.uuid);
                if (doc?.sheet) doc.sheet.render(true);
              });
            });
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
                await deleteSessionRecords(ids);   // removes from active + archive stores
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

  // Show the 10 most recent sessions (getSessionsForParty is newest-first);
  // always include the currently selected one even if it fell past the cap.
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
  if (sess.dateRan)        parts.push(`<i class="fa-solid fa-calendar-day"></i> ${escHtml(sess.dateRan)}`);
  if (sess.worldTimestamp != null) parts.push(`<i class="fa-solid fa-hourglass-start"></i> ${game.i18n.localize("CM.Sessions.WorldStartLabel")}: ${_formatWorldTime(sess.worldTimestamp)}`);
  if (sess.worldDate)      parts.push(`<i class="fa-solid fa-scroll"></i> ${escHtml(sess.worldDate)}`);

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
  const worldTs = note.worldTime != null ? _formatWorldTimeOnly(note.worldTime) : "";
  const tagsHtml = (note.tags ?? []).map(t => djTagBadge(t)).join("");
  const ref = note.locationRef;
  const locationBadge = ref
    ? `<span class="cm-sess-note-location">
         <i class="fa-solid fa-map-location-dot"></i>
         ${ref.hexName && ref.hexName !== "Unknown" ? escHtml(ref.hexName) : `[${ref.i ?? "?"},${ref.j ?? "?"}]`}
       </span>`
    : "";
  return `
    <div class="cm-sess-note-card" data-note-id="${note.id}">
      <div class="cm-sess-note-header">
        <span class="cm-sess-note-delta" title="${game.i18n.localize("CM.Sessions.DeltaTitle")}">${delta}${worldTs ? ` <span class="cm-sess-note-worldtime">(${escHtml(worldTs)})</span>` : ""}</span>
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

  // DJ tag autocomplete on the tags input (no-op when DJ link is off)
  attachTagAutocomplete(log.querySelector(".cm-sess-editor-tags"));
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

  // Targeted clone — only the touched session and its notes array are copied.
  const all = { ...getSessions() };
  const cur = all[sess.id];
  if (!cur) return;
  const s = { ...cur, notes: [...(cur.notes ?? [])] };
  all[sess.id] = s;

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

  const all = { ...getSessions() };
  const cur = all[sess.id];
  if (!cur) return;
  all[sess.id] = { ...cur, notes: (cur.notes ?? []).filter(n => n.id !== noteId) };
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

function _promptRenameSession(panel) {
  const sess = _getActiveSession();
  if (!sess || sess.status !== "completed") return;

  const done = new Promise((resolve) => {
    new Dialog({
      title: game.i18n.localize("CM.Sessions.RenameTitle"),
      content: `<form style="padding:4px 0;">
        <label style="display:block;margin-bottom:4px;font-size:12px;color:#ccc;">${game.i18n.localize("CM.Sessions.RenameLabel")}</label>
        <input id="cm-sess-rename-val" type="text" style="width:100%;box-sizing:border-box;" value="${escAttr(sess.title)}" />
      </form>`,
      buttons: {
        ok: {
          icon: '<i class="fa-solid fa-pen"></i>',
          label: game.i18n.localize("CM.Sessions.RenameButton"),
          callback: (jqHtml) => resolve(jqHtml[0].querySelector("#cm-sess-rename-val")?.value.trim() ?? ""),
        },
        cancel: {
          icon: '<i class="fa-solid fa-xmark"></i>',
          label: game.i18n.localize("CM.Config.Cancel"),
          callback: () => resolve(null),
        },
      },
      default: "ok",
    }, { classes: ["cm-config-dialog-app"], width: 360 }).render(true);
  });

  done.then(async (newTitle) => {
    if (newTitle == null) return;                       // cancelled
    const clean = newTitle || game.i18n.localize("CM.Sessions.DefaultTitle");
    if (clean === sess.title) return;                   // no change

    await patchArchivedSession(sess.id, { title: clean });

    // Rename the linked journal page document, if any.
    if (sess.journalPageUuid) {
      const page = fromUuidSync(sess.journalPageUuid);
      if (page) {
        const pageName = sess.completedAt ? `${clean} (${sess.completedAt})` : clean;
        try {
          await page.update({ name: pageName });
        } catch (err) {
          console.error("SCM | Session journal page rename failed", err);
          ui.notifications?.warn("Session renamed, but the journal page could not be updated.");
        }
      }
    }

    _refreshSessionList(panel);   // rebuilds dropdown + refreshes the detail pane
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

    // Remove session record (from whichever store holds it)
    await deleteSessionRecords(sess.id);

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

  // Slim down the session data (notes live on in the journal page) and move
  // it to the archive store so it stops weighing on every future note write.
  await completeSession(sess.id, {
    id:               sess.id,
    title:            sess.title,
    partyId:          sess.partyId,
    status:           "completed",
    dateRan:          sess.dateRan,
    completedAt,
    realWorldStart:   sess.realWorldStart ?? null,
    realWorldEnd,
    journalPageUuid:  journalPageUuid ?? "",
  });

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
    const djMode = isDJLinkEnabled();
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
        const realName = (ref.hexName && ref.hexName !== "Unknown") ? ref.hexName
                       : (ref.locationName && ref.locationName !== "Unknown") ? ref.locationName
                       : null;
        const locName = realName ?? `[${ref.i ?? "?"},${ref.j ?? "?"}]`;
        html += `\n<h3><i class="fa-solid fa-map-location-dot"></i> ${escHtml(locName)}</h3>`;
        // Skip a location: tag for unnamed locations (coords aren't a valid tag path)
        const locTag = (djMode && realName) ? `location:${normalizeTagPath(realName)}` : null;
        locNotes.forEach(n => { html += "\n" + _noteJournalHtml(n, djMode, locTag); });
      }
    }

    if (withoutLoc.length > 0) {
      if (withLoc.length > 0) html += `\n<h3>General Notes</h3>`;
      withoutLoc.forEach(n => { html += "\n" + _noteJournalHtml(n, djMode, null); });
    }
  }

  return html;
}

/**
 * Render a single session note for the journal page. In DJ-link mode each note
 * becomes a .dj-tag-block (so Dynamic Journal indexes it by tag); otherwise the
 * original plain paragraph format is preserved. Untagged notes fall back to the
 * plain paragraph even in DJ mode.
 */
function _noteJournalHtml(n, djMode, locTag) {
  const delta = n.worldTimestampDelta != null ? `[+${formatSessionDelta(n.worldTimestampDelta)}] ` : "";

  if (djMode) {
    const tags = [...(n.tags ?? [])];
    if (locTag) tags.push(locTag);
    const body  = escHtml(delta) + escHtml(n.text ?? "");
    const block = buildTagBlockHTML(tags, body);
    if (block) return block;
  }

  const tags = (n.tags ?? []).length ? ` <em>(${n.tags.map(t => escHtml(t)).join(", ")})</em>` : "";
  return `<p><strong>${escHtml(delta)}</strong>${tags}<br>${escHtml(n.text ?? "")}</p>`;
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

async function _renderCompletedSession(panel, sess) {
  const dateEl    = panel.querySelector("#cm-sess-completed-date");
  const openBtn   = panel.querySelector("#cm-sess-open-journal");
  const renameBtn = panel.querySelector("#cm-sess-rename");
  const bodyEl    = panel.querySelector("#cm-sess-journal-body");

  // Rename is available for any completed session (renames the record even when
  // no journal page is linked).
  if (renameBtn) renameBtn.style.display = "";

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
    if (content) {
      const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(content);
      bodyEl.innerHTML = `<div class="cm-lv-journal-content">${enriched}</div>`;
      bodyEl.querySelectorAll(".content-link").forEach(a => {
        a.addEventListener("click", (e) => {
          e.preventDefault();
          const linkDoc = fromUuidSync(a.dataset.uuid);
          if (linkDoc?.sheet) linkDoc.sheet.render(true);
        });
      });
    } else {
      bodyEl.innerHTML = `<p class="cm-lv-empty">Page is empty.</p>`;
    }
  }
}

// ── Session patch helper ──────────────────────────────────────────────────────

async function _patchSession(panel, patch) {
  if (!CO.activeSessionId) return;
  // Active store only — completed (archived) sessions are read-only and every
  // caller already guards on status !== "completed".
  const all = { ...getSessions() };
  const cur = all[CO.activeSessionId];
  if (!cur) return;
  all[CO.activeSessionId] = { ...cur, ...patch };
  await saveSessions(all);
}

export function getActiveSession() {
  if (!CO.activeSessionId) return null;
  // Checks both stores — completed sessions live in the archive but can still
  // be selected/viewed. All mutation paths guard on status !== "completed".
  return getSessionById(CO.activeSessionId);
}

// Keep internal alias
const _getActiveSession = getActiveSession;

// ── Formatting helpers ────────────────────────────────────────────────────────

// formatWorldTime is the single calendar-aware implementation in
// party-manager.js — imported above and re-exported here so co-location.js's
// existing `import { formatWorldTime } from "./co-sessions.js"` keeps working.
export { formatWorldTime };

// Keep internal alias
const _formatWorldTime = formatWorldTime;

function _formatWorldTimeOnly(secs) {
  if (secs == null) return "";
  const clock = formatWorldClock(secs);
  if (clock != null) return clock;
  const hpd = game.settings.get(MODULE_ID, "hoursPerDay") ?? 24;
  const s   = Math.floor(Math.abs(Number(secs)));
  const min = Math.floor(s / 60) % 60;
  const hr  = Math.floor(s / 3600) % hpd;
  return `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Add a note to the active session from an external module.
 *
 * @param {object} opts
 * @param {string}   opts.text     - Note body text (required)
 * @param {string[]} [opts.tags]   - Optional tag list
 * @returns {Promise<boolean>} true if the note was saved, false if silently skipped
 *
 * Works for sessions in "active" or "prep" status. Prep-mode notes automatically
 * receive a "prep" tag. Silently returns false (no error, no UI) when there is
 * no selected session or the session is "completed".
 */
export async function addSessionNote({ text, tags = [] } = {}) {
  if (!game.user.isGM) return false;
  const sess = getActiveSession();
  if (!sess || sess.status === "completed") return false;

  const normalizedText = String(text ?? "").trim();
  if (!normalizedText) return false;

  const normalizedTags = (Array.isArray(tags) ? tags : [])
    .map(t => String(t).trim())
    .filter(Boolean);

  if (sess.status === "prep" && !normalizedTags.includes("prep")) {
    normalizedTags.push("prep");
  }

  const all = { ...getSessions() };
  const cur = all[sess.id];
  if (!cur) return false;

  const delta = sess.worldTimestamp != null
    ? (game.time.worldTime - sess.worldTimestamp)
    : null;

  all[sess.id] = {
    ...cur,
    notes: [{
      id:                   newNoteId(),
      worldTimestampDelta:  delta,
      worldTime:            game.time.worldTime,
      tags:                 normalizedTags,
      text:                 normalizedText,
    }, ...(cur.notes ?? [])],
  };

  await saveSessions(all);

  // Refresh the sessions tab if it is currently open
  const sessPanel = CO.panelEl?.querySelector("#cm-co-panel-sessions");
  if (sessPanel) _refreshNotesList(sessPanel);

  return true;
}
