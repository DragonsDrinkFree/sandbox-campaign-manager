/* ============================================================
   Sandbox Campaign Manager — Location Viewer
   Persistent GM panel showing detailed hex info.

   Modes:
     "party"  — tracks the active party token's hex (default)
     "hover"  — Ctrl held: shows hex under the cursor
     "locked" — Ctrl+click: locked to a specific hex until released

   Owned hex fields (set only by this panel):
     hexNumber      — editable campaign reference (e.g. "0412")
     partyStatus    — { [partyId]: statusId } — per-party fog status
     journalPageUuid— UUID of linked JournalEntry or JournalEntryPage
     notes          — [{ worldTime, partyId, partyName, text }]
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

import { getActiveParty, getActivePartyId, formatWorldTime } from "./party-manager.js";

// ── State ──────────────────────────────────────────────────────────────────────

const LV = {
  active:            false,
  panelEl:           null,
  mode:              "party",   // "party" | "hover" | "locked"
  lockedHex:         null,      // { i, j }
  hoverHex:          null,      // { i, j }
  currentHex:        null,      // { i, j } currently displayed
  activeTab:         "journal",
  ctrlHeld:          false,
  _partyHexOverride: null,      // set by updateToken hook for accurate position
  _moveHandler:      null,
  _downHandler:      null,
  _keyDown:          null,
  _keyUp:            null,
  _hooks:            null,
  _ro:               null,      // ResizeObserver for size persistence
};

// ── Public API ─────────────────────────────────────────────────────────────────

export function openLocationViewer() {
  if (LV.active) { _refreshDisplay(); return; }
  LV.active = true;
  const panel = _ensurePanel();
  panel.style.display = "flex";
  _setupKeyListeners();
  _setupCanvasListeners();
  _setupHooks();
  _refreshDisplay();
}

export function closeLocationViewer() {
  if (!LV.active) return;
  LV.active = false;
  if (LV.panelEl) LV.panelEl.style.display = "none";
  _closeHexPicker();
  _teardownKeyListeners();
  _teardownCanvasListeners();
  _teardownHooks();
  LV.mode      = "party";
  LV.lockedHex = null;
  LV.hoverHex  = null;
  LV.ctrlHeld  = false;
}

export function toggleLocationViewer() {
  if (LV.active) closeLocationViewer();
  else           openLocationViewer();
}

/** Called on canvasReady — resets mode and refreshes for the new scene. */
export function refreshLocationViewer() {
  if (LV.active) {
    LV.mode      = "party";
    LV.lockedHex = null;
    LV.hoverHex  = null;
    _updateModeUI();
    _refreshDisplay();
  } else if (game?.settings?.get(MODULE_ID, "locationViewerActive")) {
    openLocationViewer();
  }
}

// ── Panel construction ─────────────────────────────────────────────────────────

function _ensurePanel() {
  if (LV.panelEl && document.body.contains(LV.panelEl)) return LV.panelEl;

  const el = document.createElement("div");
  el.id = "cm-location-viewer";
  el.style.display = "none";
  el.innerHTML = `
    <div class="cm-lv-header" id="cm-lv-header">
      <span class="cm-lv-mode-pill cm-lv-mode-party" id="cm-lv-mode-pill" title="Tracking party token">
        <i class="fa-solid fa-users"></i>
      </span>
      <span class="cm-lv-header-title">Location Viewer</span>
      <div class="cm-lv-header-actions">
        <button class="cm-lv-release-btn" id="cm-lv-release" title="Release lock" style="display:none">
          <i class="fa-solid fa-lock-open"></i>
        </button>
        <button class="cm-lv-hdr-btn" id="cm-lv-close" title="Close">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
    </div>

    <div class="cm-lv-hex-header">
      <div class="cm-lv-hex-primary">
        <div class="cm-lv-hex-title" id="cm-lv-title">
          <button class="cm-lv-hexlink-btn" id="cm-lv-hexlink" title="Link hex journal page">
            <i class="fa-solid fa-link"></i>
          </button>
          <span id="cm-lv-hexnum-display" class="cm-lv-hexnum">??</span>
          <span class="cm-lv-hexsep"> — </span>
          <span id="cm-lv-hexname-display" class="cm-lv-hexname cm-lv-hexname-unknown">Unknown</span>
        </div>
        <div class="cm-lv-tags-area" id="cm-lv-tags-area" style="display:none">
          <span class="cm-lv-tags-list" id="cm-lv-tags"></span>
          <button class="cm-lv-add-tag-btn" id="cm-lv-add-tag-btn" title="Add tag to hex">
            <i class="fa-solid fa-tag"></i>
          </button>
        </div>
      </div>
      <div class="cm-lv-hex-meta">
        <select class="cm-lv-status-select" id="cm-lv-status"></select>
        <div class="cm-lv-meta-row">
          <span class="cm-lv-meta-swatch" id="cm-lv-terrain-swatch" style="display:none"></span>
          <span class="cm-lv-meta-label">Terrain</span>
          <span class="cm-lv-meta-name" id="cm-lv-terrain-name">—</span>
        </div>
        <div class="cm-lv-meta-row">
          <span class="cm-lv-meta-swatch" id="cm-lv-region-swatch" style="display:none"></span>
          <span class="cm-lv-meta-label">Region</span>
          <span class="cm-lv-meta-name" id="cm-lv-region-name">—</span>
        </div>
      </div>
    </div>

    <div class="cm-lv-tabbar">
      <button class="cm-lv-tab active" data-tab="journal">Journal</button>
      <button class="cm-lv-tab" data-tab="notes">Notes</button>
      <div class="cm-lv-tabbar-spacer"></div>
      <button class="cm-lv-add-note-btn" id="cm-lv-add-note-btn">
        <i class="fa-solid fa-plus"></i> Add Note
      </button>
    </div>

    <div class="cm-lv-content">
      <div class="cm-lv-panel" data-panel="journal" id="cm-lv-journal-panel">
        <div class="cm-lv-journal-bar" id="cm-lv-journal-bar">
          <span class="cm-lv-journal-linked-name" id="cm-lv-journal-linked-name"></span>
          <div class="cm-lv-journal-bar-actions">
            <button class="cm-lv-jbar-btn" id="cm-lv-journal-open" style="display:none" title="Open journal">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </button>
            <button class="cm-lv-jbar-btn cm-lv-jbar-unlink" id="cm-lv-journal-unlink" style="display:none" title="Unlink journal">
              <i class="fa-solid fa-link-slash"></i>
            </button>
          </div>
        </div>
        <div class="cm-lv-journal-body" id="cm-lv-journal-body"></div>
      </div>

      <div class="cm-lv-panel cm-lv-hidden" data-panel="notes">
        <div class="cm-lv-notes-list" id="cm-lv-notes-list"></div>
        <div class="cm-lv-add-note-area cm-lv-hidden" id="cm-lv-add-note-area">
          <textarea class="cm-lv-note-textarea" id="cm-lv-note-input"
                    placeholder="Write a note…" rows="3"></textarea>
          <div class="cm-lv-add-note-actions">
            <button class="cm-lv-note-save-btn" id="cm-lv-note-save">Save</button>
            <button class="cm-lv-note-cancel-btn" id="cm-lv-note-cancel">Cancel</button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(el);
  LV.panelEl = el;
  LV._ro = new ResizeObserver(_savePos);
  LV._ro.observe(el);

  _restorePos(el);
  _makeDraggable(el, el.querySelector("#cm-lv-header"));
  _bindPanelEvents(el);
  return el;
}

function _bindPanelEvents(el) {
  // ── Close ──
  // Click the toolbox toggle button so Foundry properly deactivates its internal state.
  // Falling back to direct close if the button isn't found.
  el.querySelector("#cm-lv-close").addEventListener("click", () => {
    const toolBtn = document.querySelector('[data-tool="location-viewer"]');
    if (toolBtn) {
      toolBtn.click();
    } else {
      // On a different toolbox tab — update the setting so it's the source of truth,
      // then the updateSetting hook in the main module will sync the controls state.
      game.settings.set(MODULE_ID, "locationViewerActive", false);
      closeLocationViewer();
    }
  });

  // ── Release lock ──
  el.querySelector("#cm-lv-release").addEventListener("click", () => {
    LV.mode      = "party";
    LV.lockedHex = null;
    _updateModeUI();
    _refreshDisplay();
  });

  // ── Tabs ──
  el.querySelectorAll(".cm-lv-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      LV.activeTab = tab.dataset.tab;
      el.querySelectorAll(".cm-lv-tab").forEach(t => t.classList.toggle("active", t === tab));
      el.querySelectorAll(".cm-lv-panel").forEach(p =>
        p.classList.toggle("cm-lv-hidden", p.dataset.panel !== LV.activeTab));
    });
  });

  // ── Add Note button ──
  el.querySelector("#cm-lv-add-note-btn").addEventListener("click", () => {
    if (LV.activeTab !== "notes") el.querySelector('[data-tab="notes"]').click();
    el.querySelector("#cm-lv-add-note-area").classList.remove("cm-lv-hidden");
    el.querySelector("#cm-lv-note-input").focus();
  });

  el.querySelector("#cm-lv-note-save").addEventListener("click", async () => {
    const text = el.querySelector("#cm-lv-note-input").value.trim();
    if (!text || !LV.currentHex) return;
    const party = getActiveParty();
    await addHexNote(LV.currentHex.i, LV.currentHex.j, text,
      party?.id ?? null, party?.name ?? null);
    el.querySelector("#cm-lv-note-input").value = "";
    el.querySelector("#cm-lv-add-note-area").classList.add("cm-lv-hidden");
    _refreshDisplay();
  });

  el.querySelector("#cm-lv-note-cancel").addEventListener("click", () => {
    el.querySelector("#cm-lv-note-input").value = "";
    el.querySelector("#cm-lv-add-note-area").classList.add("cm-lv-hidden");
  });

  // ── Notes list — delegated edit/delete ──
  el.querySelector("#cm-lv-notes-list").addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-note-item");
    if (!item) return;
    const idx = parseInt(item.dataset.idx);
    if (e.target.closest(".cm-lv-note-del"))    await _deleteNote(idx);
    else if (e.target.closest(".cm-lv-note-save")) await _saveNoteEdit(item, idx);
    else if (e.target.closest(".cm-lv-note-cancel")) _refreshDisplay();
    else if (e.target.closest(".cm-lv-note-edit"))   _enterNoteEdit(item);
  });

  // ── Status dropdown ──
  el.querySelector("#cm-lv-status").addEventListener("change", async (e) => {
    if (!LV.currentHex) return;
    const partyId = getActivePartyId();
    const hexData  = getHexData(LV.currentHex.i, LV.currentHex.j);
    const partyStatus = { ...(hexData.partyStatus ?? {}), [partyId]: e.target.value || null };
    await setHexData(LV.currentHex.i, LV.currentHex.j, { partyStatus });
  });

  // ── Chain link button — opens hex page picker ──
  el.querySelector("#cm-lv-hexlink").addEventListener("click", () => {
    if (!LV.currentHex) return;
    _showHexPickerDialog(LV.currentHex.i, LV.currentHex.j);
  });

  // ── Add tag button ──
  el.querySelector("#cm-lv-add-tag-btn").addEventListener("click", () => {
    if (!LV.currentHex) return;
    const area = el.querySelector("#cm-lv-tags-area");
    if (area.querySelector(".cm-lv-tag-input")) return; // already open
    const input = document.createElement("input");
    input.type        = "text";
    input.className   = "cm-lv-tag-input";
    input.placeholder = "New tag…";
    area.appendChild(input);
    input.focus();

    let saved = false;
    const save = async () => {
      if (saved) return;
      saved = true;
      const tag = input.value.trim();
      input.remove();
      if (tag && LV.currentHex) {
        const { i, j } = LV.currentHex;
        const existing = getHexData(i, j).tags ?? [];
        if (!existing.includes(tag)) {
          await setHexData(i, j, { tags: [...existing, tag] });
        }
      }
      _refreshDisplay();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter")  { e.preventDefault(); save(); }
      if (e.key === "Escape") { saved = true; input.remove(); _refreshDisplay(); }
    });
    input.addEventListener("blur", save);
  });

  // ── Journal link bar ──
  el.querySelector("#cm-lv-journal-open").addEventListener("click", () => {
    if (!LV.currentHex) return;
    const uuid = getHexData(LV.currentHex.i, LV.currentHex.j).journalPageUuid;
    if (!uuid) return;
    const doc = fromUuidSync(uuid);
    doc?.sheet?.render(true);
  });

  // Unlink clears the journal link AND the hex # / name
  el.querySelector("#cm-lv-journal-unlink").addEventListener("click", async () => {
    if (!LV.currentHex) return;
    await setHexData(LV.currentHex.i, LV.currentHex.j,
      { journalPageUuid: null, hexNumber: null, name: null });
    _refreshDisplay();
  });
}

// ── Hex page picker ────────────────────────────────────────────────────────────

/** Opens a custom dark floating popup listing all Map Config Journal pages. */
function _showHexPickerDialog(i, j) {
  _closeHexPicker();

  const cfg       = getMapConfig();
  const journalId = cfg.hexJournalId;

  if (!journalId) {
    ui.notifications?.warn("No Map Config Journal configured. Set one in Map Config.");
    return;
  }

  let journal = null;
  try { journal = fromUuidSync(journalId); } catch(e) {}
  journal = journal ?? game.journal?.get(journalId);

  if (!journal || journal.documentName !== "JournalEntry") {
    ui.notifications?.warn("Map Config Journal not found.");
    return;
  }

  const pages = journal.pages?.contents ?? [];

  const popup = document.createElement("div");
  popup.id        = "cm-lv-picker";
  popup.className = "cm-lv-picker-popup";

  const itemsHtml = pages.length
    ? pages.map(p =>
        `<div class="cm-lv-picker-item" data-uuid="${_esc(p.uuid)}" data-name="${_esc(p.name)}">
           <i class="fa-solid fa-file-lines"></i>
           <span>${_esc(p.name)}</span>
         </div>`
      ).join("")
    : `<p class="cm-lv-picker-empty">No pages in this journal.</p>`;

  popup.innerHTML = `
    <div class="cm-lv-picker-search-row">
      <i class="fa-solid fa-magnifying-glass cm-lv-picker-search-icon"></i>
      <input class="cm-lv-picker-search" placeholder="Search hex pages…" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-btn" id="cm-lv-picker-new-btn" title="Create new hex page">
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>
    <div class="cm-lv-picker-create-row" id="cm-lv-picker-create-row" style="display:none">
      <input class="cm-lv-picker-new-input" id="cm-lv-picker-new-num"  placeholder="Hex #"   type="text" autocomplete="off">
      <input class="cm-lv-picker-new-input" id="cm-lv-picker-new-name" placeholder="Hex Name" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-confirm" id="cm-lv-picker-new-confirm" title="Create page">
        <i class="fa-solid fa-check"></i>
      </button>
    </div>
    <div class="cm-lv-picker-list" id="cm-lv-picker-list">${itemsHtml}</div>`;

  // Position below the link button
  const linkBtn = LV.panelEl?.querySelector("#cm-lv-hexlink");
  const rect    = linkBtn?.getBoundingClientRect() ?? { left: 100, bottom: 100 };
  popup.style.left = `${rect.left}px`;
  popup.style.top  = `${rect.bottom + 6}px`;

  document.body.appendChild(popup);

  // Filter on search input
  const searchInput = popup.querySelector(".cm-lv-picker-search");
  const listEl      = popup.querySelector("#cm-lv-picker-list");
  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    listEl.querySelectorAll(".cm-lv-picker-item").forEach(item => {
      item.style.display = item.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
    // Show empty state if nothing visible
    let anyVisible = [...listEl.querySelectorAll(".cm-lv-picker-item")]
      .some(item => item.style.display !== "none");
    let emptyEl = listEl.querySelector(".cm-lv-picker-empty");
    if (!emptyEl) {
      emptyEl = document.createElement("p");
      emptyEl.className = "cm-lv-picker-empty";
      emptyEl.textContent = "No matches.";
      listEl.appendChild(emptyEl);
    }
    emptyEl.style.display = anyVisible ? "none" : "";
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { _closeHexPicker(); e.stopPropagation(); }
    if (e.key === "Enter") {
      const first = listEl.querySelector(".cm-lv-picker-item:not([style*='none'])");
      if (first) { _closeHexPicker(); _linkHexPage(first.dataset.uuid, first.dataset.name, i, j); }
    }
  });
  searchInput.focus();

  // ── Create new page form ──
  const newBtn     = popup.querySelector("#cm-lv-picker-new-btn");
  const createRow  = popup.querySelector("#cm-lv-picker-create-row");
  const numInput   = popup.querySelector("#cm-lv-picker-new-num");
  const nameInput  = popup.querySelector("#cm-lv-picker-new-name");
  const confirmBtn = popup.querySelector("#cm-lv-picker-new-confirm");

  newBtn.addEventListener("click", () => {
    const open = createRow.style.display !== "none";
    createRow.style.display = open ? "none" : "";
    newBtn.classList.toggle("cm-lv-picker-new-btn-active", !open);
    if (!open) numInput.focus();
  });

  const doCreate = async () => {
    const num  = numInput.value.trim();
    const name = nameInput.value.trim();
    if (!num || !name) {
      ui.notifications?.warn("Hex # and Hex Name are required.");
      return;
    }
    _closeHexPicker();
    await _createAndLinkHexPage(num, name, journal, i, j);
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

  // Click a page to link
  listEl.addEventListener("click", async (e) => {
    const item = e.target.closest(".cm-lv-picker-item");
    if (!item) return;
    _closeHexPicker();
    await _linkHexPage(item.dataset.uuid, item.dataset.name, i, j);
  });

  // Close on outside click
  const onOutside = (e) => {
    if (!popup.contains(e.target) && e.target !== linkBtn) {
      _closeHexPicker();
      document.removeEventListener("mousedown", onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);
}

function _closeHexPicker() {
  document.getElementById("cm-lv-picker")?.remove();
}

/** Creates a new page in the Map Config Journal and links it to the hex. */
async function _createAndLinkHexPage(hexNum, hexName, journal, i, j) {
  const pageName = `${hexNum} - ${hexName}`;
  const created  = await journal.createEmbeddedDocuments("JournalEntryPage", [{
    name: pageName,
    type: "text",
    text: { content: "" },
  }]);
  const page = created?.[0];
  if (!page) {
    ui.notifications?.warn("Failed to create journal page.");
    return;
  }
  await setHexData(i, j, { hexNumber: hexNum, name: hexName, journalPageUuid: page.uuid });
  _refreshDisplay();
}

/**
 * Links a journal page to a hex, parsing hex # and name from the page name.
 * Page name format: "1011 - Fountains of Youth"
 */
async function _linkHexPage(uuid, pageName, i, j) {
  const dashIdx = pageName.indexOf(" - ");
  let hexNumber = null;
  let name      = pageName;
  if (dashIdx > -1) {
    hexNumber = pageName.slice(0, dashIdx).trim() || null;
    name      = pageName.slice(dashIdx + 3).trim() || pageName;
  }
  await setHexData(i, j, { hexNumber, name, journalPageUuid: uuid });
  _refreshDisplay();
}

// ── Note edit / delete helpers ─────────────────────────────────────────────────

function _enterNoteEdit(item) {
  const bodyEl = item.querySelector(".cm-lv-note-body");
  const text   = bodyEl.dataset.raw ?? bodyEl.textContent;
  bodyEl.innerHTML = `
    <textarea class="cm-lv-note-textarea cm-lv-note-edit-ta" rows="3">${_esc(text)}</textarea>
    <div class="cm-lv-add-note-actions">
      <button class="cm-lv-note-save-btn cm-lv-note-save">Save</button>
      <button class="cm-lv-note-cancel-btn cm-lv-note-cancel">Cancel</button>
    </div>`;
  item.querySelector(".cm-lv-note-btns").style.display = "none";
  bodyEl.querySelector("textarea").focus();
}

async function _saveNoteEdit(item, idx) {
  if (!LV.currentHex) return;
  const ta = item.querySelector(".cm-lv-note-edit-ta");
  if (!ta) return;
  const newText = ta.value.trim();
  if (!newText) return;
  const { i, j } = LV.currentHex;
  const hexData  = getHexData(i, j);
  const notes    = Array.isArray(hexData.notes) ? [...hexData.notes] : [];
  if (!notes[idx]) return;
  notes[idx] = { ...notes[idx], text: newText };
  await setHexData(i, j, { notes });
  _refreshDisplay();
}

async function _deleteNote(idx) {
  if (!LV.currentHex) return;
  const { i, j } = LV.currentHex;
  const hexData  = getHexData(i, j);
  const notes    = Array.isArray(hexData.notes) ? [...hexData.notes] : [];
  notes.splice(idx, 1);
  await setHexData(i, j, { notes });
  _refreshDisplay();
}

// ── Display refresh ────────────────────────────────────────────────────────────

function _getPartyHex() {
  // Prefer the override set directly from the updateToken hook (avoids stale reads)
  if (LV._partyHexOverride) return LV._partyHexOverride;
  const party = getActiveParty();
  if (!party?.partyTokenId) return null;
  const tokenDoc = canvas.scene?.tokens?.find(t => t.actorId === party.partyTokenId);
  if (!tokenDoc) return null;
  const gs = canvas.grid.size;
  const cx = tokenDoc.x + tokenDoc.width  * gs / 2;
  const cy = tokenDoc.y + tokenDoc.height * gs / 2;
  return canvas.grid.getOffset({ x: cx, y: cy });
}

function _resolveHex() {
  if (LV.mode === "locked") return LV.lockedHex;
  if (LV.mode === "hover")  return LV.hoverHex;
  return _getPartyHex();
}

function _refreshDisplay() {
  const el = LV.panelEl;
  if (!el || !LV.active) return;

  const hex = _resolveHex();
  LV.currentHex = hex;

  if (!hex) { _showEmpty(); return; }

  const { i, j }  = hex;
  const resolved   = getResolvedConfig(i, j);
  const terrain    = getTerrainAtOffset(i, j);
  const region     = getRegionAtOffset(i, j);
  const hexData    = getHexData(i, j);
  const statusOpts = getMapStatusOptions();

  // ── Title: [🔗] hexNum — hexName on one line ──
  const hexNum  = hexData.hexNumber ?? "??";
  const hexName = hexData.name ?? "Unknown";
  const numEl   = el.querySelector("#cm-lv-hexnum-display");
  const nameEl  = el.querySelector("#cm-lv-hexname-display");

  numEl.textContent  = hexNum;
  nameEl.textContent = hexName;
  nameEl.className   = `cm-lv-hexname${hexName === "Unknown" ? " cm-lv-hexname-unknown" : ""}`;

  // ── Tags ──
  const tagsArea = el.querySelector("#cm-lv-tags-area");
  const tagsEl   = el.querySelector("#cm-lv-tags");
  tagsArea.style.display = "";
  tagsEl.textContent = resolved.tags?.length
    ? resolved.tags.join("  ·  ")
    : "";

  // ── Terrain ──
  const tName   = el.querySelector("#cm-lv-terrain-name");
  const tSwatch = el.querySelector("#cm-lv-terrain-swatch");
  if (terrain) {
    tName.textContent          = terrain.name;
    tSwatch.style.background   = terrain.color;
    tSwatch.style.display      = "inline-block";
  } else {
    tName.textContent   = "—";
    tSwatch.style.display = "none";
  }

  // ── Region ──
  const rName   = el.querySelector("#cm-lv-region-name");
  const rSwatch = el.querySelector("#cm-lv-region-swatch");
  if (region) {
    rName.textContent        = region.name;
    rSwatch.style.background = region.color;
    rSwatch.style.display    = "inline-block";
  } else {
    rName.textContent    = "—";
    rSwatch.style.display = "none";
  }

  // ── Status dropdown ──
  _populateStatus(statusOpts, getHexStatusForParty(hexData, getActivePartyId()) ?? "");

  // ── Journal tab ──
  _renderJournal(hexData.journalPageUuid ?? null);

  // ── Notes tab ──
  _renderNotes(hexData.notes ?? []);
}

function _showEmpty() {
  const el = LV.panelEl;
  el.querySelector("#cm-lv-hexnum-display").textContent  = "??";
  el.querySelector("#cm-lv-hexname-display").textContent = "—";
  el.querySelector("#cm-lv-hexname-display").className   = "cm-lv-hexname cm-lv-hexname-unknown";
  el.querySelector("#cm-lv-tags-area").style.display      = "none";
  el.querySelector("#cm-lv-terrain-name").textContent   = "—";
  el.querySelector("#cm-lv-terrain-swatch").style.display = "none";
  el.querySelector("#cm-lv-region-name").textContent    = "—";
  el.querySelector("#cm-lv-region-swatch").style.display  = "none";
  el.querySelector("#cm-lv-status").innerHTML       = "";
  _renderJournal(null, true);
  _renderNotes([]);
}

function _populateStatus(opts, current) {
  const sel        = LV.panelEl.querySelector("#cm-lv-status");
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

function _renderJournal(uuid, isEmpty = false) {
  const el        = LV.panelEl;
  const body      = el.querySelector("#cm-lv-journal-body");
  const openBtn   = el.querySelector("#cm-lv-journal-open");
  const unlinkBtn = el.querySelector("#cm-lv-journal-unlink");
  const nameEl    = el.querySelector("#cm-lv-journal-linked-name");

  if (isEmpty || !uuid) {
    nameEl.textContent      = "";
    openBtn.style.display   = "none";
    unlinkBtn.style.display = "none";
    body.innerHTML = `<p class="cm-lv-empty">No journal linked.<br>
      <small>Use the <i class="fa-solid fa-link"></i> button to link a hex page.</small></p>`;
    return;
  }

  const doc = fromUuidSync(uuid);
  if (!doc) {
    nameEl.textContent      = "Journal not found";
    nameEl.style.color      = "#e07070";
    openBtn.style.display   = "none";
    unlinkBtn.style.display = "";
    body.innerHTML = `<p class="cm-lv-empty cm-lv-error">Journal not found.<br><small>${_esc(uuid)}</small></p>`;
    return;
  }

  // Linked and found
  nameEl.textContent      = doc.name ?? "Journal";
  nameEl.style.color      = "";
  openBtn.style.display   = "";
  unlinkBtn.style.display = "";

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
          ${pages.length > 1 ? `<div class="cm-lv-jp-title">${_esc(p.name)}</div>` : ""}
          <div class="cm-lv-journal-content">${p.text?.content ?? ""}</div>
        </div>
        ${idx < pages.length - 1 ? '<hr class="cm-lv-page-sep">' : ""}
      `).join("");
    }
  } else {
    body.innerHTML = `<p class="cm-lv-empty">Unsupported document type.</p>`;
  }
}

function _renderNotes(allNotes) {
  const list = LV.panelEl.querySelector("#cm-lv-notes-list");

  // GM sees every note regardless of party; players only see notes for the active party.
  const isGM = game.user?.isGM ?? false;
  let items = allNotes.map((note, idx) => ({ note, idx }));
  if (!isGM) {
    const partyId = getActivePartyId();
    items = items.filter(({ note }) => !note.partyId || note.partyId === partyId);
  }

  if (!items.length) {
    list.innerHTML = `<p class="cm-lv-empty">No notes yet.</p>`;
    return;
  }

  // Render newest-first; data-idx is the original index into hexData.notes[] so
  // edit/delete operations address the correct entry even after player filtering.
  list.innerHTML = items.reverse().map(({ note, idx }) => {
    const { text: ageText, isPast } = _noteAge(note.worldTime);
    const partyStr  = note.partyName ? `(${_esc(note.partyName)}) ` : "";
    const ageCls    = isPast ? "cm-lv-note-past" : "cm-lv-note-future";
    return `
      <div class="cm-lv-note-item" data-idx="${idx}">
        <div class="cm-lv-note-header ${ageCls}">
          <span class="cm-lv-note-who">${partyStr}${_esc(ageText)}:</span>
          <div class="cm-lv-note-btns">
            <button class="cm-lv-note-edit" title="Edit note"><i class="fa-solid fa-pencil"></i></button>
            <button class="cm-lv-note-del"  title="Delete note"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>
        <div class="cm-lv-note-body" data-raw="${_esc(note.text)}">${_esc(note.text)}</div>
      </div>`;
  }).join("");
}

// ── Note age formatter ─────────────────────────────────────────────────────────

function _noteAge(noteWorldTime) {
  const delta  = game.time.worldTime - noteWorldTime;  // positive = past
  const isPast = delta >= 0;
  const abs    = Math.abs(delta);

  const totalDays = Math.floor(abs / 86400);
  const months    = Math.floor(totalDays / 30);
  const days      = totalDays % 30;
  const hours     = Math.floor((abs % 86400) / 3600);

  const parts = [];
  if (months > 0) parts.push(`${months} Month${months !== 1 ? "s" : ""}`);
  if (days   > 0) parts.push(`${days} Day${days !== 1 ? "s" : ""}`);
  if (!parts.length) parts.push(hours > 0 ? `${hours} Hr${hours !== 1 ? "s" : ""}` : "< 1 Hr");

  return { text: parts.join(", "), isPast };
}

// ── Mode UI ────────────────────────────────────────────────────────────────────

function _updateModeUI() {
  const el = LV.panelEl;
  if (!el) return;
  const pill    = el.querySelector("#cm-lv-mode-pill");
  const release = el.querySelector("#cm-lv-release");

  const cfg = {
    party:  { icon: "fa-users",     title: "Tracking party token",   cls: "cm-lv-mode-party"  },
    hover:  { icon: "fa-eye",       title: "Ctrl held — hovering",   cls: "cm-lv-mode-hover"  },
    locked: { icon: "fa-lock",      title: "Locked to hex",          cls: "cm-lv-mode-locked" },
  }[LV.mode];

  pill.innerHTML = `<i class="fa-solid ${cfg.icon}"></i>`;
  pill.title     = cfg.title;
  pill.className = `cm-lv-mode-pill ${cfg.cls}`;
  release.style.display = LV.mode === "locked" ? "" : "none";
}

// ── Canvas listeners ───────────────────────────────────────────────────────────

function _setupCanvasListeners() {
  const moveHandler = (event) => {
    if (LV.mode !== "hover" || !canvas?.grid) return;
    const pos = event.data.getLocalPosition(canvas.stage);
    const off = canvas.grid.getOffset({ x: pos.x, y: pos.y });
    if (LV.hoverHex?.i === off.i && LV.hoverHex?.j === off.j) return;
    LV.hoverHex = { i: off.i, j: off.j };
    _refreshDisplay();
  };

  const downHandler = (event) => {
    if (!LV.ctrlHeld || event.data.button !== 0) return;
    const pos = event.data.getLocalPosition(canvas.stage);
    const off = canvas.grid.getOffset({ x: pos.x, y: pos.y });
    LV.mode      = "locked";
    LV.lockedHex = { i: off.i, j: off.j };
    LV.hoverHex  = null;
    _updateModeUI();
    _refreshDisplay();
  };

  canvas.stage.on("mousemove", moveHandler);
  canvas.stage.on("mousedown", downHandler);
  LV._moveHandler = moveHandler;
  LV._downHandler = downHandler;
}

function _teardownCanvasListeners() {
  if (LV._moveHandler) { canvas.stage?.off("mousemove", LV._moveHandler); LV._moveHandler = null; }
  if (LV._downHandler) { canvas.stage?.off("mousedown", LV._downHandler); LV._downHandler = null; }
}

// ── Keyboard listeners ─────────────────────────────────────────────────────────

function _setupKeyListeners() {
  const keyDown = (e) => {
    if (e.key !== "Control" || LV.ctrlHeld) return;
    LV.ctrlHeld = true;
    if (LV.mode === "party") {
      LV.mode     = "hover";
      LV.hoverHex = LV.currentHex; // start from the current party hex
      _updateModeUI();
    }
  };

  const keyUp = (e) => {
    if (e.key !== "Control" || !LV.ctrlHeld) return;
    LV.ctrlHeld = false;
    if (LV.mode === "hover") {
      LV.mode     = "party";
      LV.hoverHex = null;
      _updateModeUI();
      _refreshDisplay();
    }
  };

  document.addEventListener("keydown", keyDown);
  document.addEventListener("keyup",   keyUp);
  LV._keyDown = keyDown;
  LV._keyUp   = keyUp;
}

function _teardownKeyListeners() {
  if (LV._keyDown) { document.removeEventListener("keydown", LV._keyDown); LV._keyDown = null; }
  if (LV._keyUp)   { document.removeEventListener("keyup",   LV._keyUp);   LV._keyUp   = null; }
}

// ── Foundry hooks ──────────────────────────────────────────────────────────────

function _setupHooks() {
  const onToken = (tokenDoc, changes) => {
    if (LV.mode === "hover") return;
    const party = getActiveParty();
    if (!party || tokenDoc.actorId !== party.partyTokenId) return;
    // Auto-release lock when the party token moves
    if (LV.mode === "locked" && (changes.x !== undefined || changes.y !== undefined)) {
      LV.mode      = "party";
      LV.lockedHex = null;
      _updateModeUI();
    }
    if (LV.mode !== "party") return;
    // Use hook data directly for accurate position (changes.x/y = final snapped values)
    if (changes.x !== undefined || changes.y !== undefined) {
      const gs = canvas.grid.size;
      const cx = (changes.x ?? tokenDoc.x) + (tokenDoc.width  * gs) / 2;
      const cy = (changes.y ?? tokenDoc.y) + (tokenDoc.height * gs) / 2;
      LV._partyHexOverride = canvas.grid.getOffset({ x: cx, y: cy });
    }
    _refreshDisplay();
    LV._partyHexOverride = null;
  };

  const onCreateToken = (tokenDoc) => {
    if (LV.mode !== "party") return;
    const party = getActiveParty();
    if (!party || tokenDoc.actorId !== party.partyTokenId) return;
    _refreshDisplay();
  };

  const onSetting = (setting) => {
    if (setting.key !== `${MODULE_ID}.activePartyId`) return;
    if (LV.mode === "party") _refreshDisplay();
  };

  const onScene = (scene, changes) => {
    if (scene.id !== canvas.scene?.id) return;
    if (changes.flags?.[MODULE_ID]) _refreshDisplay();
  };

  const onJournalPage = (pageDoc) => {
    if (!LV.currentHex) return;
    const hexData = getHexData(LV.currentHex.i, LV.currentHex.j);
    if (!hexData?.journalPageUuid || pageDoc.uuid !== hexData.journalPageUuid) return;
    _renderJournal(hexData.journalPageUuid);
  };

  Hooks.on("updateToken",            onToken);
  Hooks.on("createToken",            onCreateToken);
  Hooks.on("updateSetting",          onSetting);
  Hooks.on("updateScene",            onScene);
  Hooks.on("updateJournalEntryPage", onJournalPage);
  LV._hooks = { onToken, onCreateToken, onSetting, onScene, onJournalPage };
}

function _teardownHooks() {
  if (!LV._hooks) return;
  Hooks.off("updateToken",            LV._hooks.onToken);
  Hooks.off("createToken",            LV._hooks.onCreateToken);
  Hooks.off("updateSetting",          LV._hooks.onSetting);
  Hooks.off("updateScene",            LV._hooks.onScene);
  Hooks.off("updateJournalEntryPage", LV._hooks.onJournalPage);
  LV._hooks = null;
}

// ── Position persistence ───────────────────────────────────────────────────────

function _savePos() {
  const el = LV.panelEl;
  if (!el || !LV.active) return;
  const left = parseInt(el.style.left);
  const top  = parseInt(el.style.top);
  const w    = el.offsetWidth;
  const h    = el.offsetHeight;
  if (!isNaN(left) && !isNaN(top) && w > 0 && h > 0) {
    game.settings.set(MODULE_ID, "locationViewerPos", { left, top, width: w, height: h });
  }
}

function _restorePos(el) {
  const pos = game.settings.get(MODULE_ID, "locationViewerPos");
  if (pos?.left != null && pos?.top != null) {
    el.style.left  = `${pos.left}px`;
    el.style.top   = `${pos.top}px`;
    el.style.right = "";
    if (pos.width)  el.style.width  = `${pos.width}px`;
    if (pos.height) el.style.height = `${pos.height}px`;
  } else {
    el.style.top   = "80px";
    el.style.right = "80px";
  }
}

// ── Drag to move ───────────────────────────────────────────────────────────────

function _makeDraggable(panel, handle) {
  let startX, startY, startLeft, startTop;
  handle.addEventListener("mousedown", (e) => {
    if (e.target.closest("button") || e.target.closest("input")) return;
    e.preventDefault();
    const rect = panel.getBoundingClientRect();
    startLeft  = rect.left;
    startTop   = rect.top;
    startX     = e.clientX;
    startY     = e.clientY;
    panel.style.left  = `${startLeft}px`;
    panel.style.right = "";
    panel.style.top   = `${startTop}px`;

    const onMove = (ev) => {
      panel.style.left = `${startLeft + ev.clientX - startX}px`;
      panel.style.top  = `${startTop  + ev.clientY - startY}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
      _savePos();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}

// ── Utility ────────────────────────────────────────────────────────────────────

function _esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
