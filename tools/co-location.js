/* ============================================================
   Campaign Overview — Location Tab
   ============================================================ */

import { CO } from "./co-state.js";
import {
  MODULE_ID, getMapConfig, getResolvedConfig, getTerrainAtOffset, getRegionAtOffset,
  getHexData, setHexData, addHexNote, getMapStatusOptions, getDefaultStatusId, getHexStatusForParty,
  getHexTagIds, setHexTagIds, getTagTypes,
} from "./map-manager.js";
import { getCurrentLevelCells, getTagIdsOverlappingLocation } from "./exploration-painter.js";
import { tagSourcesFor, describeTagEffectsHtml } from "./tag-effects.js";
import {
  escHtml, escAttr, liftAbove, safeFromUuid, enterToSave, parsePdfPages, pdfViewerUrl, pdfFileUrl, pdfOffsetNumber,
  loadJournalDoc, isRefLocked,
} from "./utils.js";
import { renderPdfPage } from "./pdf-render.js";
import { anchorRect, toPanelSpace } from "./ui-scale.js";
import { getAdditionalSources, sourcesSignature } from "./additional-sources.js";
import { djTagBadge, attachTagAutocomplete } from "./dj-link.js";
import { getActiveParty, getActivePartyId } from "./party-manager.js";
import { getSessions, saveSessions, newNoteId } from "./session-manager.js";
import { getActiveSession, refreshNotesList, formatWorldTime } from "./co-sessions.js";

// ── Location tab ──────────────────────────────────────────────────────────────

function _locPanel() {
  return CO.panelEl?.querySelector("#cm-co-panel-location");
}

export function renderLocationTab(panel) {
  if (!panel) return;
  panel.innerHTML = _locationTabHTML();
  _bindLocEvents(panel);
  _locUpdateModeUI();
  _locRefreshDisplay();
}

function _locationTabHTML() {
  if (_isExplorScene()) return _locationTabHTMLExploration();
  const sources = _locSources();
  CO.loc._srcSig = sourcesSignature(sources);
  // Fall back to "journal" if a stale activeSubTab (e.g. "zone" from exploration, or a
  // since-deleted source) would leave all panels hidden here.
  if (!_locValidSubTabs(sources, false).includes(CO.loc.activeSubTab)) CO.loc.activeSubTab = "journal";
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
      <!-- Grid: title (full width)  /  status | terrain + region  /  tags (full width, right-aligned) -->
      <div class="cm-lv-hex-header cm-lv-hex-header--grid">
        <div class="cm-lv-hex-title cm-lv-grid-title">
          <button class="cm-lv-hexlink-btn" id="cm-co-lv-hexlink" title="Link hex journal page">
            <i class="fa-solid fa-link"></i>
          </button>
          <span id="cm-co-lv-hexname" class="cm-lv-hexname cm-lv-hexname-unknown">Unknown</span>
        </div>
        <select class="cm-lv-status-select cm-lv-grid-status" id="cm-co-lv-status"></select>
        <div class="cm-lv-meta-row cm-lv-grid-meta">
          <span class="cm-lv-meta-swatch" id="cm-co-lv-terrain-swatch" style="display:none"></span>
          <span class="cm-lv-meta-label">Terrain</span>
          <span class="cm-lv-meta-name" id="cm-co-lv-terrain-name">—</span>
          <span class="cm-lv-meta-swatch cm-lv-meta-gap" id="cm-co-lv-region-swatch" style="display:none"></span>
          <span class="cm-lv-meta-label">Region</span>
          <span class="cm-lv-meta-name" id="cm-co-lv-region-name">—</span>
        </div>
        <!-- row-reverse: the button sits far right and badges stack leftward -->
        <div class="cm-lv-tags-area cm-lv-grid-tags" id="cm-co-lv-tags-area" style="display:none">
          <button class="cm-lv-add-tag-btn" id="cm-co-lv-add-tag-btn" title="Apply a tag to this hex">
            <i class="fa-solid fa-tag"></i>
          </button>
          <span class="cm-lv-tags-list" id="cm-co-lv-tags"></span>
        </div>
      </div>

      <!-- Sub-tab bar -->
      <div class="cm-lv-tabbar">
        <button class="cm-lv-tab ${jActive ? "active" : ""}" data-co-lv-tab="journal">Journal</button>
        ${_srcTabsHtml(sources)}
        <div class="cm-lv-tabbar-spacer"></div>
        <button class="cm-lv-tab cm-lv-tab-notes ${nActive ? "active" : ""}" data-co-lv-tab="notes">Notes</button>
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

        ${_srcPanelsHtml(sources)}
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
    attachTagAutocomplete(panel.querySelector("#cm-co-lv-note-tags"));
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
    const sess = getActiveSession();
    if (sess) {
      const hexData = getHexData(i, j);
      const locationRef = {
        hexNum:  null,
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
        if (sessPanel && CO.activeTab === "sessions") refreshNotesList(sessPanel);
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

  _bindTagHover(panel.querySelector("#cm-co-lv-tags"));

  // Apply an existing tag (search/filter popup). Tags are created in the Map Manager.
  panel.querySelector("#cm-co-lv-add-tag-btn").addEventListener("click", (e) => {
    if (!CO.loc.currentHex) return;
    if (document.getElementById("cm-co-lv-picker")?.dataset.kind === "tag") { locCloseHexPicker(); return; }
    const { i, j } = CO.loc.currentHex;
    _locShowTagPicker(e.currentTarget, i, j);
  });

  // Journal open
  panel.querySelector("#cm-co-lv-journal-open").addEventListener("click", () => {
    if (!CO.loc.currentHex) return;
    const uuid = getHexData(CO.loc.currentHex.i, CO.loc.currentHex.j).journalPageUuid;
    if (!uuid) return;
    loadJournalDoc(uuid).then(doc => doc?.sheet?.render(true));   // compendium pages load on demand
  });

  // Journal unlink
  panel.querySelector("#cm-co-lv-journal-unlink").addEventListener("click", async () => {
    if (!CO.loc.currentHex) return;
    await setHexData(CO.loc.currentHex.i, CO.loc.currentHex.j,
      { journalPageUuid: null, name: null });
    _locRefreshDisplay();
  });

  _bindSourceEvents(panel);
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

  // Additional sources changed (Map Config saved) — rebuild tabs + panels.
  if (CO.loc._srcSig !== sourcesSignature(_locSources())) { renderLocationTab(panel); return; }

  if (_isExplorScene()) { _locRefreshDisplayExploration(); return; }

  const hex = _locResolveHex();
  const hexKey = hex ? `${hex.i},${hex.j}` : null;
  if (CO.loc._srcKey !== hexKey) { CO.loc._srcKey = hexKey; CO.loc.srcState = {}; }
  CO.loc.currentHex = hex;
  if (!hex) { _locShowEmpty(); return; }

  const { i, j }  = hex;
  const resolved   = getResolvedConfig(i, j);
  const terrain    = getTerrainAtOffset(i, j);
  const region     = getRegionAtOffset(i, j);
  const hexData    = getHexData(i, j);
  const statusOpts = getMapStatusOptions();

  // Hex name
  const hexName = hexData.name ?? "Unknown";
  const nameEl = panel.querySelector("#cm-co-lv-hexname");
  nameEl.textContent = hexName;
  nameEl.className   = `cm-lv-hexname${hexName === "Unknown" ? " cm-lv-hexname-unknown" : ""}`;

  // Tags
  const tagsArea = panel.querySelector("#cm-co-lv-tags-area");
  tagsArea.style.display = "";
  // One colored badge per tag; hovering shows its sources + effects (see _bindTagHover).
  const tagSources = new Map();
  for (const t of resolved.tagsWithSource ?? []) {
    const entry = tagSources.get(t.id) ?? { ...t, from: [] };
    entry.from.push(t.from);
    tagSources.set(t.id, entry);
  }
  _hideTagHover();
  panel.querySelector("#cm-co-lv-tags").innerHTML = [...tagSources.values()].map(t =>
    `<span class="cm-lv-tag-badge" style="--cm-tag-color:${escAttr(t.color ?? "#888")}"
       data-tag-id="${escAttr(t.id)}" data-from="${escAttr(t.from.join(", "))}">${escHtml(t.tag)}</span>`
  ).join("");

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

  // Journal / Notes / Additional sources
  _locRenderJournal(panel, hexData.journalPageUuid ?? null);
  _locRenderNotes(panel, hexData.notes ?? []);
  _locRenderSources(panel);
}

// Re-export for shell
export { _locRefreshDisplay as locRefreshDisplay };

// Compendium journals finished loading (scene preload) — redraw journal / source tabs.
Hooks.on("cm:journalsLoaded", () => _locRefreshDisplay());

function _locShowEmpty() {
  const panel = _locPanel();
  if (!panel) return;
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
  _locRenderSources(panel);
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

async function _locRenderJournal(panel, uuid, isEmpty = false, opts = {}) {
  const {
    bodyId      = "cm-co-lv-journal-body",
    nameId      = "cm-co-lv-journal-linked-name",
    openBtnId   = "cm-co-lv-journal-open",
    unlinkBtnId = "cm-co-lv-journal-unlink",
  } = opts;
  const body      = panel.querySelector(`#${bodyId}`);
  const openBtn   = panel.querySelector(`#${openBtnId}`);
  const unlinkBtn = panel.querySelector(`#${unlinkBtnId}`);
  const nameEl    = panel.querySelector(`#${nameId}`);

  if (isEmpty || !uuid) {
    nameEl.textContent    = "";
    if (openBtn)   openBtn.style.display   = "none";
    if (unlinkBtn) unlinkBtn.style.display = "none";
    body.innerHTML = _isExplorScene()
      ? `<p class="cm-lv-empty">No journal linked.<br><small>Link a journal page in the Exploration Manager.</small></p>`
      : `<p class="cm-lv-empty">No journal linked.<br><small>Use the <i class="fa-solid fa-link"></i> button to link a hex page.</small></p>`;
    return;
  }

  // Compendium journals load on demand; a newer render for this panel may have
  // started meanwhile, so drop stale results.
  const token = (body._cmJournalToken = (body._cmJournalToken ?? 0) + 1);
  const doc = await loadJournalDoc(uuid);
  if (body._cmJournalToken !== token) return;
  if (!doc) {
    nameEl.textContent    = "Journal not found";
    nameEl.style.color    = "#e07070";
    if (openBtn)   openBtn.style.display   = "none";
    if (unlinkBtn) unlinkBtn.style.display = "";
    body.innerHTML = `<p class="cm-lv-empty cm-lv-error">Journal not found.<br><small>${escHtml(uuid)}</small></p>`;
    return;
  }

  nameEl.textContent    = doc.name ?? "Journal";
  nameEl.style.color    = "";
  if (openBtn)   openBtn.style.display   = "";
  if (unlinkBtn) unlinkBtn.style.display = "";

  body.innerHTML = await _journalDocHtml(doc);
  _bindContentLinks(body);
}

/** Enriched HTML for a JournalEntryPage (or every page of a JournalEntry). */
async function _journalDocHtml(doc) {
  const enrich = (html) => foundry.applications.ux.TextEditor.implementation.enrichHTML(html);
  if (doc.documentName === "JournalEntryPage") {
    const content = doc.text?.content ?? "";
    return content
      ? `<div class="cm-lv-journal-content">${await enrich(content)}</div>`
      : `<p class="cm-lv-empty">Page is empty.</p>`;
  }
  if (doc.documentName === "JournalEntry") {
    const pages = doc.pages?.contents ?? [];
    if (!pages.length) return `<p class="cm-lv-empty">No pages in this journal.</p>`;
    const parts = [];
    for (let idx = 0; idx < pages.length; idx++) {
      const p = pages[idx];
      const enriched = await enrich(p.text?.content ?? "");
      parts.push(`
        <div class="cm-lv-journal-page">
          ${pages.length > 1 ? `<div class="cm-lv-jp-title">${escHtml(p.name)}</div>` : ""}
          <div class="cm-lv-journal-content">${enriched}</div>
        </div>
        ${idx < pages.length - 1 ? '<hr class="cm-lv-page-sep">' : ""}`);
    }
    return parts.join("");
  }
  return `<p class="cm-lv-empty">Unsupported document type.</p>`;
}

function _bindContentLinks(el) {
  el.querySelectorAll(".content-link").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      loadJournalDoc(a.dataset.uuid)
        .then(doc => doc ?? fromUuid(a.dataset.uuid))
        .then(doc => doc?.sheet?.render(true));
    });
  });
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

function _locNoteItemHTML(note, idx, opts = {}) {
  const { text: ageText, isPast } = _locNoteAge(note.worldTime);
  const partyStr = note.partyName ? `(${escHtml(note.partyName)}) ` : "";
  const ageCls   = isPast ? "cm-lv-note-past" : "cm-lv-note-future";
  const typeBadge = opts.noteType
    ? `<span class="cm-lv-note-type-badge" style="color:${opts.typeColor ?? ""}">[${opts.typeLabel ?? opts.noteType}]</span> `
    : "";
  const typeAttr = opts.noteType ? ` data-note-type="${opts.noteType}"` : "";
  const tagsHtml = (note.tags ?? []).length
    ? `<span class="cm-lv-note-tags">${(note.tags ?? []).map(t => djTagBadge(t)).join("")}</span>`
    : "";
  const worldTimeStr = note.worldTime != null ? formatWorldTime(note.worldTime) : "";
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
  attachTagAutocomplete(bodyEl.querySelector(".cm-lv-note-edit-tags"));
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

export function isExplorScene() {
  return _isExplorScene();
}

function _isExplorScene() {
  const ss = canvas.scene?.getFlag(MODULE_ID, "sceneSettings") ?? {};
  return ss.enabled === true && ss.sceneType === "exploration";
}

function _explorationCellKey(px, py) {
  return `${Math.round(px / EXPLO_CELL) * EXPLO_CELL},${Math.round(py / EXPLO_CELL) * EXPLO_CELL}`;
}

function _getLocationIdAtPixel(px, py) {
  const cells = getCurrentLevelCells("explorationLocationCells");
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
  const cells = getCurrentLevelCells("explorationLocationCells");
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
  const sources = _locSources();
  CO.loc._srcSig = sourcesSignature(sources);
  // Fall back to "journal" if a stale activeSubTab from another scene type (or a
  // since-deleted source) would leave all panels hidden.
  if (!_locValidSubTabs(sources, true).includes(CO.loc.activeSubTab)) CO.loc.activeSubTab = "journal";
  const modeCls  = CO.loc.mode;
  const modeIcon = { party: "fa-users", hover: "fa-eye", locked: "fa-lock" }[modeCls] ?? "fa-users";
  const modeTitle = { party: "Tracking party", hover: "Ctrl held — hovering", locked: "Locked to location" }[modeCls] ?? "";
  const jActive = CO.loc.activeSubTab === "journal";
  const zActive = CO.loc.activeSubTab === "zone";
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
        <button class="cm-lv-tab ${zActive ? "active" : ""}" data-co-lv-tab="zone">Zone</button>
        ${_srcTabsHtml(sources)}
        <div class="cm-lv-tabbar-spacer"></div>
        <button class="cm-lv-tab cm-lv-tab-notes ${nActive ? "active" : ""}" data-co-lv-tab="notes">Notes</button>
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

        <div class="cm-lv-panel ${zActive ? "" : "cm-lv-hidden"}" data-co-lv-panel="zone" id="cm-co-lv-zone-panel">
          <div class="cm-lv-journal-bar" id="cm-co-lv-zone-bar">
            <span class="cm-lv-journal-linked-name" id="cm-co-lv-zone-linked-name"></span>
            <div class="cm-lv-journal-bar-actions">
              <button class="cm-lv-jbar-btn" id="cm-co-lv-zone-open" style="display:none" title="Open zone journal">
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
              </button>
            </div>
          </div>
          <div class="cm-lv-journal-body" id="cm-co-lv-zone-body"></div>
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

        ${_srcPanelsHtml(sources)}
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
      attachTagAutocomplete(panel.querySelector("#cm-co-lv-note-tags"));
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
    const sess = getActiveSession();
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
        if (sessPanel && CO.activeTab === "sessions") refreshNotesList(sessPanel);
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

  // Zone open — opens the journal page bound to the zone covering the current location.
  panel.querySelector("#cm-co-lv-zone-open")?.addEventListener("click", () => {
    const zone = _getZoneForLocation(CO.loc.currentLocationId);
    const uuid = _getExplorationJournalUuid(zone?.journalPageId);
    if (!uuid) return;
    fromUuidSync(uuid)?.sheet?.render(true);
  });

  _bindSourceEvents(panel);
}

// ── Exploration display refresh ────────────────────────────────────────────────

function _locRefreshDisplayExploration() {
  const panel = _locPanel();
  if (!panel || CO.activeTab !== "location" || !CO.visible) return;

  const locationId = _locResolveLocation();
  if (CO.loc._srcKey !== locationId) { CO.loc._srcKey = locationId; CO.loc.srcState = {}; }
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

  // Zone journal — reuse the same renderer, targeting the zone panel's elements.
  const zoneJournalUuid = _getExplorationJournalUuid(zone?.journalPageId);
  _locRenderJournal(panel, zoneJournalUuid, !zoneJournalUuid, {
    bodyId:    "cm-co-lv-zone-body",
    nameId:    "cm-co-lv-zone-linked-name",
    openBtnId: "cm-co-lv-zone-open",
  });

  // Notes (map + zone + location merged)
  const mapNotes  = canvas.scene?.getFlag(MODULE_ID, "explorationMapNotes") ?? [];
  const zones     = canvas.scene?.getFlag(MODULE_ID, "zones") ?? {};
  const zoneNotes = zone ? (zones[zone.id]?.notes ?? []) : [];
  const locNotes  = loc.notes ?? [];
  _locRenderExplorationNotes(panel, mapNotes, zoneNotes, locNotes);

  // Additional sources
  _locRenderSources(panel);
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
  _locRenderJournal(panel, null, true, {
    bodyId:    "cm-co-lv-zone-body",
    nameId:    "cm-co-lv-zone-linked-name",
    openBtnId: "cm-co-lv-zone-open",
  });
  _locRenderExplorationNotes(panel, [], [], []);
  _locRenderSources(panel);
}

// ── Additional sources ─────────────────────────────────────────────────────────
// Each configured source (Map Config → Additional Sources) gets its own sub-tab
// between the built-in Journal/Zone tabs and Notes. Per-entity data lives on
// the hex / zone / location record as `sources[srcId] = { pageUuid, pdfPages }`.
//
// Tags with a "source" effect add further tabs wherever they apply (see
// tag-effects.js). Those carry default content (defaultPageUuid /
// defaultPdfPages); the hex / location's own sources[effectId] overrides it.

function _locSources() {
  const explo = _isExplorScene();
  const cfg   = explo
    ? (canvas.scene?.getFlag(MODULE_ID, "explorationConfig") ?? {})
    : getMapConfig();
  return [...getAdditionalSources(cfg), ...tagSourcesFor(_locTagIds(explo))];
}

/** Tag ids applying to the displayed hex (Map/Terrain/Region/painted) or location (overlapping fields). */
function _locTagIds(explo = _isExplorScene()) {
  if (explo) return getTagIdsOverlappingLocation(_locResolveLocation());
  const hex = _locResolveHex();
  return hex ? (getResolvedConfig(hex.i, hex.j).tagIds ?? []) : [];
}

function _locValidSubTabs(sources, isExplo) {
  return ["journal", ...(isExplo ? ["zone"] : []), "notes", ...sources.map(s => `src:${s.id}`)];
}

function _srcTabsHtml(sources) {
  return sources.map(src => {
    const key   = `src:${src.id}`;
    const tagFx = src.fromTag
      ? { icon: `<i class="fa-solid fa-tag cm-lv-tab-tag-icon"></i> `, title: ` title="${escAttr(`From tag: ${src.fromTag.name}`)}"` }
      : { icon: "", title: "" };
    return `<button class="cm-lv-tab ${CO.loc.activeSubTab === key ? "active" : ""}" data-co-lv-tab="${escAttr(key)}"${tagFx.title}>${tagFx.icon}${escHtml(src.label)}</button>`;
  }).join("");
}

function _srcPanelsHtml(sources) {
  return sources.map(src => {
    const key    = `src:${src.id}`;
    const hidden = CO.loc.activeSubTab === key ? "" : "cm-lv-hidden";
    const attrs  = `class="cm-lv-panel cm-lv-src-panel ${hidden}" data-co-lv-panel="${escAttr(key)}" data-src-id="${escAttr(src.id)}" data-src-type="${escAttr(src.type)}"`;
    if (src.type === "pdf") {
      return `
        <div ${attrs}>
          <div class="cm-lv-pdf-bar">
            <button class="cm-lv-pdf-link-btn cm-src-pdf-pages" title="Set ${escAttr(src.label)} pages">
              <i class="fa-solid fa-file-pdf"></i> Pages
            </button>
            <span class="cm-lv-pdf-page-info cm-src-pdf-info"></span>
            <div class="cm-lv-pdf-nav-group cm-lv-pdf-zoom-group">
              <button class="cm-lv-pdf-nav cm-src-pdf-zoom-out" title="Zoom out">
                <i class="fa-solid fa-magnifying-glass-minus"></i>
              </button>
              <button class="cm-lv-pdf-zoom-level cm-src-pdf-zoom-reset" title="Reset zoom (fit width)">100%</button>
              <button class="cm-lv-pdf-nav cm-src-pdf-zoom-in" title="Zoom in">
                <i class="fa-solid fa-magnifying-glass-plus"></i>
              </button>
            </div>
            <div class="cm-lv-pdf-nav-group">
              <button class="cm-lv-pdf-nav cm-src-pdf-prev" title="Previous page">
                <i class="fa-solid fa-chevron-left"></i>
              </button>
              <button class="cm-lv-pdf-nav cm-src-pdf-next" title="Next page">
                <i class="fa-solid fa-chevron-right"></i>
              </button>
              <button class="cm-lv-pdf-nav cm-src-pdf-popout" title="Open full PDF at this page">
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
              </button>
            </div>
          </div>
          <div class="cm-lv-pdf-canvas-wrap cm-src-pdf-view"></div>
        </div>`;
    }
    return `
        <div ${attrs}>
          <div class="cm-lv-journal-body cm-src-body"></div>
        </div>`;
  }).join("");
}

/**
 * The hex (Overland) or location + covering zone (Exploration) currently displayed.
 * Tag sources use only the primary entity (hex / location) so their default
 * content isn't repeated for the zone.
 */
function _locSourceEntities(src = null) {
  if (src?.fromTag) return _locSourceEntities().slice(0, 1);
  if (_isExplorScene()) {
    const locationId = CO.loc.currentLocationId;
    const loc = locationId ? (canvas.scene?.getFlag(MODULE_ID, "rooms") ?? {})[locationId] : null;
    if (!loc) return [];
    const out  = [{ scope: "location", id: locationId, label: "Location", name: loc.name, sources: loc.sources ?? {} }];
    const zone = _getZoneForLocation(locationId);
    if (zone) out.push({ scope: "zone", id: zone.id, label: "Zone", name: zone.name, sources: zone.sources ?? {} });
    return out;
  }
  const hex = CO.loc.currentHex;
  if (!hex) return [];
  const hexData = getHexData(hex.i, hex.j);
  return [{ scope: "hex", i: hex.i, j: hex.j, label: "Hex", name: hexData.name ?? "Unknown", sources: hexData.sources ?? {} }];
}

/** Merge `patch` into entity.sources[srcId] and persist. The updateScene hook refreshes the tab. */
async function _locSaveEntitySource(ent, srcId, patch) {
  if (ent.scope === "hex") {
    const hexData = getHexData(ent.i, ent.j);
    const sources = { ...(hexData.sources ?? {}) };
    sources[srcId] = { ...(sources[srcId] ?? {}), ...patch };
    await setHexData(ent.i, ent.j, { sources });
    return;
  }
  const flagKey = ent.scope === "zone" ? "zones" : "rooms";
  const update  = {};
  for (const [k, v] of Object.entries(patch)) {
    update[`flags.${MODULE_ID}.${flagKey}.${ent.id}.sources.${srcId}.${k}`] = v;
  }
  await canvas.scene?.update(update);
}

function _locSourcePageUuids() {
  return [
    ..._locSourceEntities().flatMap(ent => Object.values(ent.sources ?? {}).map(v => v?.pageUuid)),
    ..._locSources().map(src => src.defaultPageUuid),   // tag-source defaults
  ].filter(Boolean);
}

function _locRenderSources(panel) {
  if (!panel) return;
  for (const src of _locSources()) {
    const el = panel.querySelector(`.cm-lv-src-panel[data-src-id="${CSS.escape(src.id)}"]`);
    if (!el) continue;
    const entities = _locSourceEntities(src);
    if (src.type === "pdf") _locRenderSourcePdf(el, src, entities);
    else                    _locRenderSourceJournal(el, src, entities);
  }
}

async function _locRenderSourceJournal(el, src, entities) {
  const body = el.querySelector(".cm-src-body");
  if (!body) return;
  if (!entities.length) {
    body.innerHTML = `<p class="cm-lv-empty">${_isExplorScene() ? "No location." : "No hex."}</p>`;
    return;
  }

  // Enrichment is async — drop the result if a newer render started meanwhile.
  const token = (el._cmRenderToken = (el._cmRenderToken ?? 0) + 1);
  const journal  = await loadJournalDoc(src.journalId);
  const sections = [];
  for (const ent of entities) {
    // Tag sources fall back to the tag's default page when the entity has no override.
    const override  = ent.sources?.[src.id]?.pageUuid ?? null;
    const uuid      = override ?? src.defaultPageUuid ?? null;
    const isDefault = !override && !!uuid;
    const doc       = uuid ? await loadJournalDoc(uuid) : null;
    let nameHtml, content = "";
    if (!uuid)     nameHtml = `<span class="cm-lv-src-unlinked">No page linked</span>`;
    else if (!doc) nameHtml = `<span class="cm-lv-error">Page not found</span>`;
    else { nameHtml = escHtml(doc.name); content = await _journalDocHtml(doc); }
    if (isDefault) nameHtml += ` <span class="cm-lv-src-default">(tag default)</span>`;
    const unlinkTitle = src.fromTag ? "Revert to tag default" : "Unlink page";
    sections.push(`
      <div class="cm-lv-src-section">
        <div class="cm-lv-journal-bar">
          <span class="cm-lv-src-scope">${escHtml(ent.label)}</span>
          <span class="cm-lv-journal-linked-name">${nameHtml}</span>
          <div class="cm-lv-journal-bar-actions">
            <button class="cm-lv-jbar-btn cm-src-link" data-scope="${ent.scope}" title="Link ${escAttr(ent.label.toLowerCase())} page"
              ${journal ? "" : "disabled"}><i class="fa-solid fa-link"></i></button>
            ${doc ? `<button class="cm-lv-jbar-btn cm-src-open" data-scope="${ent.scope}" title="Open page">
              <i class="fa-solid fa-arrow-up-right-from-square"></i></button>` : ""}
            ${override ? `<button class="cm-lv-jbar-btn cm-lv-jbar-unlink cm-src-unlink" data-scope="${ent.scope}" title="${unlinkTitle}">
              <i class="fa-solid fa-link-slash"></i></button>` : ""}
          </div>
        </div>
        ${content}
      </div>`);
  }
  if (el._cmRenderToken !== token) return;

  const missing = journal ? "" : `<p class="cm-lv-empty cm-lv-error">Source journal not found.<br><small>Set it in Map Config → Additional Sources.</small></p>`;
  body.innerHTML = missing + sections.join('<hr class="cm-lv-page-sep">');
  _bindContentLinks(body);
}

function _locSourcePdfPages(src, entities) {
  // Tag sources: an empty per-entity range falls back to the tag's default range.
  const all = entities.flatMap(ent => parsePdfPages(ent.sources?.[src.id]?.pdfPages || src.defaultPdfPages || ""));
  return [...new Set(all)].sort((a, b) => a - b);
}

function _locSourcePdfOffset(src) {
  return src.pdfOffsetEnabled ? pdfOffsetNumber(src.pdfOffset) : 0;
}

// Zoom is a multiplier on fit-to-width, kept per source for the session so it
// survives paging and moving between hexes / locations.
const PDF_ZOOM_MIN  = 0.5;
const PDF_ZOOM_MAX  = 3;
const PDF_ZOOM_STEP = 0.25;

function _locPdfZoom(srcId) {
  return (CO.loc.pdfZoom ??= {})[srcId] ?? 1;
}

function _locSetPdfZoom(srcId, zoom) {
  const z = Math.round(Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, zoom)) * 100) / 100;
  (CO.loc.pdfZoom ??= {})[srcId] = z;
}

function _locRenderSourcePdf(el, src, entities) {
  const view     = el.querySelector(".cm-src-pdf-view");
  const infoEl   = el.querySelector(".cm-src-pdf-info");
  const prevBtn  = el.querySelector(".cm-src-pdf-prev");
  const nextBtn  = el.querySelector(".cm-src-pdf-next");
  const popBtn   = el.querySelector(".cm-src-pdf-popout");
  const pagesBtn = el.querySelector(".cm-src-pdf-pages");
  const zoomOut  = el.querySelector(".cm-src-pdf-zoom-out");
  const zoomIn   = el.querySelector(".cm-src-pdf-zoom-in");
  const zoomLbl  = el.querySelector(".cm-src-pdf-zoom-reset");
  const st       = (CO.loc.srcState[src.id] ??= { pageIdx: 0 });
  const pages    = src.pdfSrc ? _locSourcePdfPages(src, entities) : [];
  const zoom     = _locPdfZoom(src.id);

  if (pagesBtn) pagesBtn.disabled = !entities.length;
  _locObservePdfView(el, view);

  // Zoom only applies to the pdf.js canvas, not the native-viewer iframe fallback.
  const canZoom = !!pages.length && view?.tagName !== "IFRAME";
  if (zoomLbl) { zoomLbl.textContent = `${Math.round(zoom * 100)}%`; zoomLbl.disabled = !canZoom; }
  if (zoomOut) zoomOut.disabled = !canZoom || zoom <= PDF_ZOOM_MIN;
  if (zoomIn)  zoomIn.disabled  = !canZoom || zoom >= PDF_ZOOM_MAX;

  if (!pages.length) {
    if (view) _locClearPdfView(view);
    if (infoEl)  infoEl.textContent = src.pdfSrc ? "No PDF pages set" : "No PDF file set";
    if (prevBtn) prevBtn.disabled   = true;
    if (nextBtn) nextBtn.disabled   = true;
    if (popBtn)  popBtn.disabled    = !src.pdfSrc;
    return;
  }

  const idx = Math.min(Math.max(0, st.pageIdx), pages.length - 1);
  st.pageIdx = idx;

  if (infoEl)  infoEl.textContent = `p.${pages[idx]}  (${idx + 1} / ${pages.length})`;
  if (prevBtn) prevBtn.disabled   = idx <= 0;
  if (nextBtn) nextBtn.disabled   = idx >= pages.length - 1;
  if (popBtn)  popBtn.disabled    = false;

  if (view) _locDrawPdfPage(view, src, Math.max(1, pages[idx] + _locSourcePdfOffset(src)), zoom);
}

function _locClearPdfView(view) {
  view._cmRenderKey = null;
  view._cmPdfToken  = (view._cmPdfToken ?? 0) + 1;   // drop any in-flight render
  view._cmPdfTask?.cancel();
  if (view.tagName === "IFRAME") view.src = "about:blank";
  else view.replaceChildren();
}

/** Draw a physical PDF page into the panel view, only when url/page/width/zoom changed. */
async function _locDrawPdfPage(view, src, physPage, zoom = 1) {
  const url   = pdfFileUrl(src.pdfSrc);
  const width = view.clientWidth;
  if (!width) return;   // hidden sub-tab — the ResizeObserver renders it once shown
  const key = `${url}|${physPage}|${view.tagName === "IFRAME" ? "" : `${width}@${zoom}`}`;
  if (view._cmRenderKey === key) return;
  view._cmRenderKey = key;

  if (view.tagName !== "IFRAME") {
    const result = await renderPdfPage(view, url, physPage, zoom);
    // Only a drawn page (or a newer render taking over) settles this key. A
    // render that was hidden mid-load or failed must not stay "current", or
    // every later refresh would skip it and leave "Loading…" up forever.
    if (result === "hidden" || result === "failed") {
      if (view._cmRenderKey === key) view._cmRenderKey = null;
      return;
    }
    if (result) return;
  }

  // Fallback: pdf.js unavailable — use the browser's native viewer in an iframe.
  // Replace the element rather than mutating src — Electron's sandboxed renderer
  // can block in-place navigation on an already-loaded PDF frame.
  const frame = document.createElement("iframe");
  frame.className    = "cm-lv-pdf-frame cm-src-pdf-view";
  frame.src          = pdfViewerUrl(src.pdfSrc, physPage);
  frame._cmRenderKey = `${url}|${physPage}|`;
  view.replaceWith(frame);
}

/** Re-render the current page when the panel is resized or its sub-tab becomes visible. */
function _locObservePdfView(el, view) {
  if (!view || view.tagName === "IFRAME" || view._cmResizeObs) return;
  let timer = null;
  view._cmResizeObs = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!view.isConnected) { view._cmResizeObs.disconnect(); return; }
      const src = _locSources().find(s => s.id === el.dataset.srcId);
      if (src) _locRenderSourcePdf(el, src, _locSourceEntities(src));
    }, 150);
  });
  view._cmResizeObs.observe(view);
}

/** Delegated button handling for every source panel (both scene types). */
function _bindSourceEvents(panel) {
  panel.querySelectorAll(".cm-lv-src-panel").forEach(el => {
    el.addEventListener("click", async (e) => {
      const btn = e.target.closest("button");
      if (!btn || btn.disabled) return;
      const src = _locSources().find(s => s.id === el.dataset.srcId);
      if (!src) return;
      const entities = _locSourceEntities(src);
      const ent      = entities.find(x => x.scope === btn.dataset.scope);
      const cls      = btn.classList;

      if (cls.contains("cm-src-link")) {
        if (ent) _locShowSourcePagePicker(src, ent, btn);
      } else if (cls.contains("cm-src-open")) {
        loadJournalDoc(ent?.sources?.[src.id]?.pageUuid ?? src.defaultPageUuid).then(doc => doc?.sheet?.render(true));
      } else if (cls.contains("cm-src-unlink")) {
        if (ent) await _locSaveEntitySource(ent, src.id, { pageUuid: null });
      } else if (cls.contains("cm-src-pdf-pages")) {
        if (entities.length) _locShowSourcePdfPagesPopup(src, entities);
      } else if (cls.contains("cm-src-pdf-prev") || cls.contains("cm-src-pdf-next")) {
        const pages = _locSourcePdfPages(src, entities);
        if (!pages.length) return;
        const st = (CO.loc.srcState[src.id] ??= { pageIdx: 0 });
        st.pageIdx = cls.contains("cm-src-pdf-next")
          ? Math.min(pages.length - 1, st.pageIdx + 1)
          : Math.max(0, st.pageIdx - 1);
        _locRenderSourcePdf(el, src, entities);
      } else if (cls.contains("cm-src-pdf-zoom-in") || cls.contains("cm-src-pdf-zoom-out")) {
        const dir = cls.contains("cm-src-pdf-zoom-in") ? 1 : -1;
        _locSetPdfZoom(src.id, _locPdfZoom(src.id) + dir * PDF_ZOOM_STEP);
        _locRenderSourcePdf(el, src, entities);
      } else if (cls.contains("cm-src-pdf-zoom-reset")) {
        _locSetPdfZoom(src.id, 1);
        _locRenderSourcePdf(el, src, entities);
      } else if (cls.contains("cm-src-pdf-popout")) {
        if (!src.pdfSrc) return;
        const pages = _locSourcePdfPages(src, entities);
        const idx   = Math.min(CO.loc.srcState[src.id]?.pageIdx ?? 0, pages.length - 1);
        window.open(pdfViewerUrl(src.pdfSrc, pages[idx] ?? 1, _locSourcePdfOffset(src)), "_blank");
      }
    });
  });
}

function _locShowSourcePdfPagesPopup(src, entities) {
  const rows = entities.map(ent => `
    <div class="cm-pdf-explo-row">
      <label>${escHtml(ent.label)}<br><small>${escHtml(ent.name ?? "")}</small></label>
      <input type="text" class="cm-pdf-explo-input" data-scope="${ent.scope}"
        value="${escHtml(ent.sources?.[src.id]?.pdfPages ?? "")}"
        placeholder="${escAttr(src.defaultPdfPages ? `default: ${src.defaultPdfPages}` : "e.g. 41-43, 56")}">
    </div>`).join("");

  const DialogV2 = foundry.applications.api.DialogV2;
  const dlg = new DialogV2({
    window:   { title: `Set ${src.label} Pages` },
    position: { width: 380 },
    classes:  ["cm-dark-dialog"],
    content: `
      <div class="cm-pdf-explo-dialog">
        <p class="cm-pdf-explo-hint">Page ranges, e.g. <code>55</code> or <code>100-101, 103</code></p>
        ${rows}
      </div>`,
    buttons: [
      {
        action: "save", icon: "fa-solid fa-floppy-disk", label: "Save", default: true,
        callback: async (_event, _button, dialog) => {
          const el = dialog.element;
          CO.loc.srcState[src.id] = { pageIdx: 0 };
          for (const ent of entities) {
            const inp = el.querySelector(`.cm-pdf-explo-input[data-scope="${ent.scope}"]`);
            if (!inp) continue;
            const pages = inp.value.trim();
            if (pages === (ent.sources?.[src.id]?.pdfPages ?? "")) continue;
            await _locSaveEntitySource(ent, src.id, { pdfPages: pages });
          }
        },
      },
      { action: "cancel", icon: "fa-solid fa-xmark", label: "Cancel" },
    ],
  });
  const hookId = Hooks.on("renderDialogV2", (app, html) => {
    if (app !== dlg) return;
    Hooks.off("renderDialogV2", hookId);
    const el = html instanceof HTMLElement ? html : html[0];
    el?.querySelector(".cm-pdf-explo-input")?.select();
  });
  dlg.render({ force: true });
}

async function _locShowSourcePagePicker(src, ent, anchorEl) {
  const journal = await loadJournalDoc(src.journalId);
  if (!journal || journal.documentName !== "JournalEntry") {
    ui.notifications?.warn(`${src.label}: source journal not found. Set it in Map Config.`);
    return;
  }
  _locShowPagePicker({
    journal, anchorEl,
    searchPlaceholder: `Search ${src.label} pages…`,
    createPlaceholder: "Page Name",
    createDefault:     ent.name ?? "",
    locked:            isRefLocked(src.journalId),
    onPick: (uuid) => _locSaveEntitySource(ent, src.id, { pageUuid: uuid }),
    onCreate: async (name) => {
      const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
        name, type: "text", text: { content: "" },
      }]);
      const page = created?.[0];
      if (!page) { ui.notifications?.warn("Failed to create journal page."); return; }
      await _locSaveEntitySource(ent, src.id, { pageUuid: page.uuid });
    },
  });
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

export function setupLocListeners() {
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
    if (tokenDoc.parent?.id !== canvas.scene?.id) return;  // wrong scene
    const party = getActiveParty();
    if (!party) return;
    const posChanged = changes.x !== undefined || changes.y !== undefined;

    if (_isExplorScene()) {
      const isMember = party.members?.includes(tokenDoc.actorId) || tokenDoc.actorId === party.partyTokenId;
      if (!isMember) return;
      if (!posChanged) return;
      // Auto-unlock when a party member/token moves
      if (CO.loc.mode === "locked") {
        CO.loc.mode             = "party";
        CO.loc.lockedLocationId = null;
        _locUpdateModeUI();
      }
      const gs = canvas.grid.size;
      CO.loc.partyPixelOverride = {
        actorId: tokenDoc.actorId,
        px: (changes.x ?? tokenDoc.x) + tokenDoc.width  * gs / 2,
        py: (changes.y ?? tokenDoc.y) + tokenDoc.height * gs / 2,
      };
      _locRefreshDisplay();
      CO.loc.partyPixelOverride = null;
      return;
    }

    // Overland: only watch the party token
    if (tokenDoc.actorId !== party.partyTokenId) return;
    if (CO.loc.mode === "locked" && posChanged) {
      CO.loc.mode      = "party";
      CO.loc.lockedHex = null;
      _locUpdateModeUI();
    }
    if (CO.loc.mode !== "party") return;
    if (posChanged) {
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
    if (tokenDoc.parent?.id !== canvas.scene?.id) return;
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
    if (_locSourcePageUuids().includes(pageDoc.uuid)) _locRenderSources(_locPanel());
    if (_isExplorScene()) {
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

  const onDeleteToken = (tokenDoc) => {
    if (CO.loc.mode !== "party") return;
    if (tokenDoc.parent?.id !== canvas.scene?.id) return;
    const party = getActiveParty();
    if (!party) return;
    if (_isExplorScene()) {
      const isMember = party.members?.includes(tokenDoc.actorId) || tokenDoc.actorId === party.partyTokenId;
      if (isMember) _locRefreshDisplay();
      return;
    }
    if (tokenDoc.actorId === party.partyTokenId) _locRefreshDisplay();
  };

  Hooks.on("updateToken",            onToken);
  Hooks.on("createToken",            onCreateToken);
  Hooks.on("deleteToken",            onDeleteToken);
  Hooks.on("updateScene",            onScene);
  Hooks.on("updateJournalEntryPage", onJournalPage);
  CO.loc.hooks = { onToken, onCreateToken, onDeleteToken, onScene, onJournalPage };
}

export function teardownLocListeners() {
  if (CO.loc.moveHandler) { canvas.stage?.off("mousemove", CO.loc.moveHandler); CO.loc.moveHandler = null; }
  if (CO.loc.downHandler) { canvas.stage?.off("mousedown", CO.loc.downHandler); CO.loc.downHandler = null; }
  if (CO.loc.keyDown)     { document.removeEventListener("keydown", CO.loc.keyDown); CO.loc.keyDown = null; }
  if (CO.loc.keyUp)       { document.removeEventListener("keyup",   CO.loc.keyUp);   CO.loc.keyUp   = null; }
  if (CO.loc.hooks) {
    Hooks.off("updateToken",            CO.loc.hooks.onToken);
    Hooks.off("createToken",            CO.loc.hooks.onCreateToken);
    Hooks.off("deleteToken",            CO.loc.hooks.onDeleteToken);
    Hooks.off("updateScene",            CO.loc.hooks.onScene);
    Hooks.off("updateJournalEntryPage", CO.loc.hooks.onJournalPage);
    CO.loc.hooks = null;
  }
  CO.loc.ctrlHeld = false;
  // Reset transient modes — hover depends on Ctrl key listener (now removed),
  // so it would get stuck. Locked is intentional so we leave it.
  if (CO.loc.mode === "hover") {
    CO.loc.mode            = "party";
    CO.loc.hoverHex        = null;
    CO.loc.hoverLocationId = null;
  }
}

// ── Location hex picker ────────────────────────────────────────────────────────

export function locCloseHexPicker() {
  const popup = document.getElementById("cm-co-lv-picker");
  popup?._cmCleanup?.();
  popup?.remove();
}

async function _locShowHexPickerDialog(i, j) {
  locCloseHexPicker();

  const cfg       = getMapConfig();
  const journalId = cfg.hexJournalId;
  if (!journalId) {
    ui.notifications?.warn("No Map Config Journal configured. Set one in Map Config.");
    return;
  }

  const journal = await loadJournalDoc(journalId);   // compendium journals load on demand
  if (!journal || journal.documentName !== "JournalEntry") {
    ui.notifications?.warn("Map Config Journal not found.");
    return;
  }

  _locShowPagePicker({
    journal,
    locked:            isRefLocked(journalId),
    anchorEl:          _locPanel()?.querySelector("#cm-co-lv-hexlink"),
    searchPlaceholder: "Search hex pages…",
    createPlaceholder: "Hex Name",
    createTitle:       "Create new hex page",
    requiredMsg:       "Hex Name is required.",
    onPick:   (uuid, name) => _locLinkHexPage(uuid, name, i, j),
    onCreate: (name) => _locCreateAndLinkHexPage(name, journal, i, j),
  });
}

/**
 * Body-mounted page picker for a JournalEntry: search, pick an existing page,
 * or create a new one. Shared by the hex link button and additional-source tabs.
 */
function _locShowPagePicker({
  journal, anchorEl, onPick, onCreate,
  searchPlaceholder = "Search pages…", createPlaceholder = "Page Name",
  createTitle = "Create new page", createDefault = "", requiredMsg = "Page Name is required.",
  locked = false,   // locked compendium — pages can't be created
}) {
  locCloseHexPicker();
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
      <input class="cm-lv-picker-search" placeholder="${escAttr(searchPlaceholder)}" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-btn" id="cm-co-lv-picker-new-btn"
        title="${escAttr(locked ? game.i18n.localize("CM.Journal.CreateLocked") : createTitle)}" ${locked ? "disabled" : ""}>
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>
    <div class="cm-lv-picker-create-row" id="cm-co-lv-picker-create-row" style="display:none">
      <input class="cm-lv-picker-new-input" id="cm-co-lv-picker-new-name" placeholder="${escAttr(createPlaceholder)}"
        value="${escAttr(createDefault)}" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-confirm" id="cm-co-lv-picker-new-confirm" title="Create page">
        <i class="fa-solid fa-check"></i>
      </button>
    </div>
    <div class="cm-lv-picker-list" id="cm-co-lv-picker-list">${itemsHtml}</div>`;

  const linkBtn = anchorEl;
  const rect    = anchorRect(linkBtn, { left: 100, bottom: 100 });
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
    if (e.key === "Escape") { locCloseHexPicker(); e.stopPropagation(); }
    if (e.key === "Enter") {
      const first = listEl.querySelector(".cm-lv-picker-item:not([style*='none'])");
      if (first) { locCloseHexPicker(); onPick(first.dataset.uuid, first.dataset.name); }
    }
  });
  searchInput.focus();

  const newBtn     = popup.querySelector("#cm-co-lv-picker-new-btn");
  const createRow  = popup.querySelector("#cm-co-lv-picker-create-row");
  const nameInput  = popup.querySelector("#cm-co-lv-picker-new-name");
  const confirmBtn = popup.querySelector("#cm-co-lv-picker-new-confirm");

  newBtn.addEventListener("click", () => {
    if (newBtn.disabled) return;
    const open = createRow.style.display !== "none";
    createRow.style.display = open ? "none" : "";
    newBtn.classList.toggle("cm-lv-picker-new-btn-active", !open);
    if (!open) { nameInput.focus(); nameInput.select(); }
  });

  const doCreate = async () => {
    const name = nameInput.value.trim();
    if (!name) { ui.notifications?.warn(requiredMsg); return; }
    locCloseHexPicker();
    await onCreate(name);
  };

  confirmBtn.addEventListener("click", doCreate);
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter")  { e.preventDefault(); doCreate(); }
    if (e.key === "Escape") { createRow.style.display = "none"; searchInput.focus(); }
  });

  listEl.addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-picker-item");
    if (!item) return;
    locCloseHexPicker();
    await onPick(item.dataset.uuid, item.dataset.name);
  });

  const onOutside = (e) => {
    if (!popup.contains(e.target) && !linkBtn?.contains(e.target)) locCloseHexPicker();
  };
  popup._cmCleanup = () => document.removeEventListener("mousedown", onOutside, true);
  setTimeout(() => { if (popup.isConnected) document.addEventListener("mousedown", onOutside, true); }, 0);
}

/**
 * Body-mounted search/filter list of the scene's tag definitions. Picking one
 * adds it to the hex's painted tag set. Tags already on the hex are omitted;
 * new tags are created in the Map Manager, not here.
 */
function _locShowTagPicker(anchorEl, i, j) {
  locCloseHexPicker();
  const onHex = new Set(getHexTagIds(i, j));
  const all   = Object.values(getTagTypes()).sort((a, b) => a.name.localeCompare(b.name));
  const tags  = all.filter(t => !onHex.has(t.id));

  const popup = document.createElement("div");
  popup.id           = "cm-co-lv-picker";
  popup.className    = "cm-lv-picker-popup";
  popup.dataset.kind = "tag";

  const emptyMsg = !all.length
    ? "No tags defined. Create tags in the Map Manager."
    : "Every tag is already on this hex.";
  const itemsHtml = tags.length
    ? tags.map(t =>
        `<div class="cm-lv-picker-item" data-id="${escAttr(t.id)}" data-name="${escAttr(t.name)}">
           <span class="cm-tag-swatch" style="background:${escAttr(t.color ?? "#888")}"></span>
           <span>${escHtml(t.name)}</span>
         </div>`
      ).join("")
    : `<p class="cm-lv-picker-empty">${escHtml(emptyMsg)}</p>`;

  popup.innerHTML = `
    <div class="cm-lv-picker-search-row">
      <i class="fa-solid fa-magnifying-glass cm-lv-picker-search-icon"></i>
      <input class="cm-lv-picker-search" placeholder="Search tags…" type="text" autocomplete="off">
    </div>
    <div class="cm-lv-picker-list">${itemsHtml}</div>`;

  const rect = anchorRect(anchorEl, { left: 100, bottom: 100 });
  popup.style.left = `${rect.left}px`;
  popup.style.top  = `${rect.bottom + 6}px`;
  document.body.appendChild(popup);

  const searchInput = popup.querySelector(".cm-lv-picker-search");
  const listEl      = popup.querySelector(".cm-lv-picker-list");

  const apply = async (id) => {
    locCloseHexPicker();
    const existing = getHexTagIds(i, j);
    if (id && !existing.includes(id)) await setHexTagIds(i, j, [...existing, id]);
    _locRefreshDisplay();
  };

  searchInput.addEventListener("input", () => {
    if (!tags.length) return;
    const q = searchInput.value.trim().toLowerCase();
    const items = [...listEl.querySelectorAll(".cm-lv-picker-item")];
    items.forEach(item => { item.style.display = item.dataset.name.toLowerCase().includes(q) ? "" : "none"; });
    let emptyEl = listEl.querySelector(".cm-lv-picker-empty");
    if (!emptyEl) { emptyEl = document.createElement("p"); emptyEl.className = "cm-lv-picker-empty"; emptyEl.textContent = "No matches."; listEl.appendChild(emptyEl); }
    emptyEl.style.display = items.some(item => item.style.display !== "none") ? "none" : "";
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { locCloseHexPicker(); e.stopPropagation(); }
    if (e.key === "Enter") {
      const first = listEl.querySelector(".cm-lv-picker-item:not([style*='none'])");
      if (first) apply(first.dataset.id);
    }
  });
  searchInput.focus();

  listEl.addEventListener("click", (e) => {
    const item = e.target.closest(".cm-lv-picker-item");
    if (item) apply(item.dataset.id);
  });

  const onOutside = (e) => {
    if (!popup.contains(e.target) && !anchorEl?.contains(e.target)) locCloseHexPicker();
  };
  popup._cmCleanup = () => document.removeEventListener("mousedown", onOutside, true);
  setTimeout(() => { if (popup.isConnected) document.addEventListener("mousedown", onOutside, true); }, 0);
}

async function _locCreateAndLinkHexPage(hexName, journal, i, j) {
  const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
    name: hexName, type: "text", text: { content: "" },
  }]);
  const page = created?.[0];
  if (!page) { ui.notifications?.warn("Failed to create journal page."); return; }
  await setHexData(i, j, { name: hexName, journalPageUuid: page.uuid });
  _locRefreshDisplay();
}

async function _locLinkHexPage(uuid, pageName, i, j) {
  await setHexData(i, j, { name: pageName, journalPageUuid: uuid });
  _locRefreshDisplay();
}

// ── Tag badge hover: sources + effects ─────────────────────────────────────────

const TAG_HOVER_ID = "cm-tag-effects-tip";

function _hideTagHover() {
  document.getElementById(TAG_HOVER_ID)?.remove();
}

/** Delegated hover on the tag list: shows the tag's name, where it applies from, and its effects. */
function _bindTagHover(listEl) {
  if (!listEl || listEl._cmTagHover) return;
  listEl._cmTagHover = true;
  listEl.addEventListener("mouseover", (e) => {
    const badge = e.target.closest(".cm-lv-tag-badge[data-tag-id]");
    if (!badge || document.getElementById(TAG_HOVER_ID)?.dataset.tagId === badge.dataset.tagId) return;
    const tag = getTagTypes()[badge.dataset.tagId];
    if (!tag) return;
    _hideTagHover();
    const tip = document.createElement("div");
    tip.id = TAG_HOVER_ID;
    tip.dataset.tagId = tag.id;
    tip.innerHTML = `
      <div class="cm-tag-fx-head">
        <span class="cm-tag-swatch" style="background:${escAttr(tag.color ?? "#888")}"></span>
        <strong>${escHtml(tag.name)}</strong>
        ${badge.dataset.from ? `<span class="cm-tag-fx-from">${escHtml(game.i18n.format("CM.Tags.FromSources", { from: badge.dataset.from }))}</span>` : ""}
      </div>
      ${describeTagEffectsHtml(tag)}`;
    const r = anchorRect(badge);
    tip.style.left = `${r.left}px`;
    tip.style.top  = `${r.bottom + 6}px`;
    liftAbove(tip, 10);
    document.body.appendChild(tip);
    // Keep it inside the viewport horizontally (badges sit at the panel's right edge).
    const t = anchorRect(tip);
    if (t.right > toPanelSpace(window.innerWidth) - 4) tip.style.left = `${Math.max(4, r.right - t.width)}px`;
  });
  listEl.addEventListener("mouseout", (e) => {
    const from = e.target.closest(".cm-lv-tag-badge");
    if (!from) return;
    if (e.relatedTarget && from.contains(e.relatedTarget)) return;
    _hideTagHover();
  });
}
