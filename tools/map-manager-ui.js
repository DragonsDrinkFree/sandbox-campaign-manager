/* ============================================================
   Campaign Master — Map Manager UI
   Floating panel: terrain types, regions, brush, paint/erase modes
   ============================================================ */

import {
  MM,
  MODULE_ID,
  getTerrainTypes, getRegions,
  getTerrainCells, getRegionCells,
  getHexConfigs, getMapConfig,
  setSceneFlag,
  cellKey,
  startPainting, stopPainting,
  renderTerrainOverlay, renderRegionOverlay, renderHexConfigOverlay, renderFogOverlay,
  flushPaint,
  destroyHoverTooltip,
  DEFAULT_STATUS_OPTIONS,
  getMapStatusOptions,
} from "./map-manager.js";
import { escHtml, makeDraggable, safeFromUuid } from "./utils.js";

// ── Open / close ──────────────────────────────────────────────────────────────

export function toggleMapManagerUI() {
  const existing = document.getElementById("cm-map-manager");
  if (existing) { existing.remove(); stopPainting(); destroyHoverTooltip(); return; }
  buildMapManagerUI();
}

export function closeMapManagerUI() {
  const existing = document.getElementById("cm-map-manager");
  if (!existing) return;
  existing.remove();
  stopPainting();
  destroyHoverTooltip();
}

// ── Visibility toggle helpers (also callable from keybindings) ────────────────

export function toggleTerrainVisibility() {
  MM.terrainVisible = !MM.terrainVisible;
  game.settings.set(MODULE_ID, "terrainVisible", MM.terrainVisible);
  if (MM.terrainGfx) MM.terrainGfx.visible = MM.terrainVisible;
  document.querySelector("#cm-toggle-terrain-vis")?.classList.toggle("active", MM.terrainVisible);
}

export function toggleRegionVisibility() {
  MM.regionVisible = !MM.regionVisible;
  game.settings.set(MODULE_ID, "regionVisible", MM.regionVisible);
  if (MM.regionGfx) MM.regionGfx.visible = MM.regionVisible;
  document.querySelector("#cm-toggle-region-vis")?.classList.toggle("active", MM.regionVisible);
}

export function toggleFogVisibility() {
  MM.fogVisible = !MM.fogVisible;
  game.settings.set(MODULE_ID, "fogVisible", MM.fogVisible);
  renderFogOverlay();
  document.querySelector("#cm-toggle-fog-vis")?.classList.toggle("active", MM.fogVisible);
}

// ── Build panel ───────────────────────────────────────────────────────────────

function buildMapManagerUI() {
  document.getElementById("cm-map-manager")?.remove();

  const panel = document.createElement("div");
  panel.id = "cm-map-manager";
  panel.innerHTML = _panelHTML();
  document.body.appendChild(panel);
  panel.style.left = "100px";
  panel.style.top  = "80px";

  makeDraggable(panel, panel.querySelector(".cm-panel-header"));
  _bindEvents(panel);
  _refreshAll(panel);
  // Start canvas mode immediately so events are intercepted even before
  // a brush is selected, preventing the previous canvas tool from firing.
  startPainting();
}

// ── HTML template ─────────────────────────────────────────────────────────────

function _panelHTML() {
  return `
  <div class="cm-panel-header">
    <span><i class="fa-solid fa-map"></i> ${game.i18n.localize("CM.MapManager.Title")}</span>
    <div class="cm-header-actions">
      <button id="cm-toggle-terrain-vis" title="${game.i18n.localize("CM.MapManager.ToggleTerrain")}"
        class="${MM.terrainVisible ? "active" : ""}">
        <i class="fa-solid fa-mountain"></i>
      </button>
      <button id="cm-toggle-region-vis" title="${game.i18n.localize("CM.MapManager.ToggleRegions")}"
        class="${MM.regionVisible ? "active" : ""}">
        <i class="fa-solid fa-border-all"></i>
      </button>
      ${game.user?.isGM ? `<button id="cm-toggle-fog-vis" title="${game.i18n.localize("CM.MapManager.ToggleFog")}"
        class="${MM.fogVisible ? "active" : ""}">
        <i class="fa-solid fa-cloud"></i>
      </button>` : ""}
      <button id="cm-close-mm" title="${game.i18n.localize("CM.MapManager.Close")}"><i class="fa-solid fa-xmark"></i></button>
    </div>
  </div>

  <div class="cm-panel-tabs">
    <button class="cm-panel-tab active" data-tab="paint">
      <i class="fa-solid fa-paintbrush"></i> Paint
    </button>
    <button class="cm-panel-tab" data-tab="import-export">
      <i class="fa-solid fa-arrows-rotate"></i> Import / Export
    </button>
  </div>

  <div class="cm-panel-tab-body" id="cm-tab-paint">

  <div class="cm-player-vis-row">
    <span>${game.i18n.localize("CM.MapManager.PlayersSee")}</span>
    <button id="cm-toggle-terrain-players" title="${game.i18n.localize("CM.MapManager.ToggleTerrainPlayers")}"
      class="${game.settings.get(MODULE_ID, "terrainVisiblePlayers") ? "active" : ""}"
      data-pv="${game.settings.get(MODULE_ID, "terrainVisiblePlayers") ? "on" : "off"}">
      <i class="fa-solid fa-mountain"></i>
    </button>
    <button id="cm-toggle-region-players" title="${game.i18n.localize("CM.MapManager.ToggleRegionsPlayers")}"
      class="${game.settings.get(MODULE_ID, "regionVisiblePlayers") ? "active" : ""}"
      data-pv="${game.settings.get(MODULE_ID, "regionVisiblePlayers") ? "on" : "off"}">
      <i class="fa-solid fa-border-all"></i>
    </button>
  </div>

  <div class="cm-map-config-row">
    <button id="cm-map-config" class="cm-map-config-btn">
      <i class="fa-solid fa-gear"></i> ${game.i18n.localize("CM.MapManager.MapConfig")}
    </button>
  </div>

  <div class="cm-section-label">Paint Fog Status</div>
  <div class="cm-fog-status-paint-row">
    <select id="cm-fog-status-paint">
      <option value="">— None —</option>
    </select>
  </div>

  <div class="cm-section-label">${game.i18n.localize("CM.MapManager.TerrainTypes")}</div>
  <div id="cm-terrain-type-list" class="cm-type-list"></div>
  <div class="cm-add-row">
    <input id="cm-new-terrain-name" type="text" placeholder="${game.i18n.localize("CM.MapManager.NewTerrainPlaceholder")}" maxlength="32">
    <input id="cm-new-terrain-color" type="color" value="#44aa44">
    <button id="cm-add-terrain" title="${game.i18n.localize("CM.MapManager.AddTerrain")}"><i class="fa-solid fa-plus"></i></button>
  </div>

  <div class="cm-section-label">${game.i18n.localize("CM.MapManager.Regions")}</div>
  <div id="cm-region-list" class="cm-type-list"></div>
  <div class="cm-add-row">
    <input id="cm-new-region-name" type="text" placeholder="${game.i18n.localize("CM.MapManager.NewRegionPlaceholder")}" maxlength="32">
    <input id="cm-new-region-color" type="color" value="#4488cc">
    <button id="cm-add-region" title="${game.i18n.localize("CM.MapManager.AddRegion")}"><i class="fa-solid fa-plus"></i></button>
  </div>

  <div class="cm-section-label">${game.i18n.localize("CM.MapManager.BrushSize")}</div>
  <div class="cm-brush-row">
    <button id="cm-brush-dec" class="cm-brush-btn">−</button>
    <div class="cm-brush-display">
      <span id="cm-brush-size">${MM.brushSize}</span>
      <span class="cm-brush-label">${game.i18n.localize(MM.brushSize !== 1 ? "CM.MapManager.Cells" : "CM.MapManager.Cell")}</span>
    </div>
    <button id="cm-brush-inc" class="cm-brush-btn">+</button>
  </div>

  <div class="cm-section-label">${game.i18n.localize("CM.MapManager.Mode")}</div>
  <div class="cm-paint-controls">
    <button id="cm-paint-btn" class="cm-mode-btn">
      <i class="fa-solid fa-paintbrush"></i> ${game.i18n.localize("CM.MapManager.Paint")}
    </button>
    <button id="cm-erase-btn" class="cm-mode-btn">
      <i class="fa-solid fa-eraser"></i> ${game.i18n.localize("CM.MapManager.Erase")}
    </button>
    <button id="cm-configure-btn" class="cm-mode-btn">
      <i class="fa-solid fa-gear"></i> ${game.i18n.localize("CM.MapManager.Configure")}
    </button>
  </div>

  <div id="cm-erase-options" class="cm-erase-options" style="display:none">
    <label class="cm-checkbox-row">
      <input type="checkbox" id="cm-erase-terrain" ${MM.eraseTerrain ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.EraseTerrain")}</span>
    </label>
    <label class="cm-checkbox-row">
      <input type="checkbox" id="cm-erase-region" ${MM.eraseRegion ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.EraseRegion")}</span>
    </label>
    <label class="cm-checkbox-row">
      <input type="checkbox" id="cm-erase-hexconfig" ${MM.eraseHexConfig ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.EraseHexConfig")}</span>
    </label>
  </div>

  <div class="cm-hard-borders-row">
    <span class="cm-hint">${game.i18n.localize("CM.MapManager.HardBorders")}</span>
    <label class="cm-checkbox-row">
      <input type="checkbox" id="cm-hard-terrain" ${MM.hardTerrainBorders ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.EraseTerrain")}</span>
    </label>
    <label class="cm-checkbox-row">
      <input type="checkbox" id="cm-hard-borders" ${MM.hardBorders ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.Regions")}</span>
    </label>
  </div>

  <div class="cm-clear-row">
    <button id="cm-clear-all" class="cm-clear-btn">
      <i class="fa-solid fa-trash"></i> ${game.i18n.localize("CM.MapManager.ClearAll")}
    </button>
  </div>

  <div id="cm-active-label" class="cm-active-label">${game.i18n.localize("CM.MapManager.SelectHint")}</div>

  </div>

  <div class="cm-panel-tab-body" id="cm-tab-import-export" style="display:none">

  <div class="cm-ie-blurb">This functionality allows you to import/export configuration options from an exported file or from an existing scene.</div>

  <div class="cm-ie-sections">
    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="mapConfig" checked> Map Configuration
      </label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="hexJournalId" checked> Linked Map Journal</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="tags" checked> Tags</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="encounters" checked> Encounter Tables</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="statusOptions" checked> Location Status</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="fog" checked> Fog Overlay Configuration</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="vision" checked> Vision</label>
    </div>
    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="terrain" checked> Terrain
      </label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="terrain" data-field="basic" checked> Basic Configuration</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="terrain" data-field="encounters" checked> Encounters</label>
    </div>
    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="region" checked> Regions
      </label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="region" data-field="basic" checked> Basic Configuration</label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="region" data-field="encounters" checked> Encounter Tables</label>
    </div>
  </div>

  <div class="cm-ie-clear-row">
    <label class="cm-ie-option">
      <input type="checkbox" id="cm-ie-clear">
      Clear selected sections before importing
    </label>
  </div>

  <div class="cm-ie-actions">
    <button id="cm-ie-import-scene" class="cm-ie-btn">
      <i class="fa-solid fa-map"></i> Import from Scene
    </button>
    <button id="cm-ie-import-file" class="cm-ie-btn">
      <i class="fa-solid fa-file-import"></i> Import from File
    </button>
    <input type="file" id="cm-ie-file-input" accept=".json" style="display:none">
    <button id="cm-ie-export" class="cm-ie-btn cm-ie-btn-export">
      <i class="fa-solid fa-file-export"></i> Export to File
    </button>
  </div>

  </div>
  `;
}

// ── Event binding ─────────────────────────────────────────────────────────────

function _bindEvents(panel) {
  // Panel tab switching
  panel.querySelectorAll(".cm-panel-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      panel.querySelectorAll(".cm-panel-tab").forEach(t => t.classList.remove("active"));
      panel.querySelectorAll(".cm-panel-tab-body").forEach(b => { b.style.display = "none"; });
      tab.classList.add("active");
      panel.querySelector(`#cm-tab-${tab.dataset.tab}`).style.display = "";
    });
  });

  // Close
  panel.querySelector("#cm-close-mm").addEventListener("click", () => {
    panel.remove(); stopPainting(); destroyHoverTooltip();
  });

  // Visibility toggles
  panel.querySelector("#cm-toggle-terrain-vis").addEventListener("click", () => toggleTerrainVisibility());
  panel.querySelector("#cm-toggle-region-vis").addEventListener("click", () => toggleRegionVisibility());
  panel.querySelector("#cm-toggle-fog-vis")?.addEventListener("click", () => toggleFogVisibility());

  // Player visibility toggles
  panel.querySelector("#cm-toggle-terrain-players").addEventListener("click", async (e) => {
    const btn  = e.currentTarget;
    const next = !game.settings.get(MODULE_ID, "terrainVisiblePlayers");
    await game.settings.set(MODULE_ID, "terrainVisiblePlayers", next);
    btn.classList.toggle("active", next);
    btn.dataset.pv = next ? "on" : "off";
  });
  panel.querySelector("#cm-toggle-region-players").addEventListener("click", async (e) => {
    const btn  = e.currentTarget;
    const next = !game.settings.get(MODULE_ID, "regionVisiblePlayers");
    await game.settings.set(MODULE_ID, "regionVisiblePlayers", next);
    btn.classList.toggle("active", next);
    btn.dataset.pv = next ? "on" : "off";
  });

  // Map Config
  panel.querySelector("#cm-map-config").addEventListener("click", async () => {
    const result = await _showConfigDialog(game.i18n.localize("CM.Config.MapConfigTitle"), null, null, getMapConfig() ?? {}, []);
    if (result !== null) { await setSceneFlag("mapConfig", result.data); renderFogOverlay(); _refreshFogStatusDropdown(panel); }
  });

  // Fog status paint dropdown
  panel.querySelector("#cm-fog-status-paint").addEventListener("change", (e) => {
    const id = e.target.value || null;
    MM.activeFogStatusId = id;
    if (id) {
      // Deselect terrain and region when a status is selected
      MM.activeTerrainId = null;
      MM.activeRegionId  = null;
      MM.erasing         = false;
      _refreshTerrainList(panel);
      _refreshRegionList(panel);
    }
    _refreshModeButtons(panel);
    _refreshActiveLabel(panel);
  });

  // Add terrain type
  panel.querySelector("#cm-add-terrain").addEventListener("click", async () => {
    const nameEl  = panel.querySelector("#cm-new-terrain-name");
    const colorEl = panel.querySelector("#cm-new-terrain-color");
    const name = nameEl.value.trim();
    if (!name) { nameEl.focus(); return; }
    const id    = foundry.utils.randomID(8);
    const types = foundry.utils.deepClone(getTerrainTypes());
    types[id]   = { id, name, color: colorEl.value, data: {} };
    await setSceneFlag("terrainTypes", types);
    nameEl.value = "";
    _refreshTerrainList(panel);
  });

  // Add region
  panel.querySelector("#cm-add-region").addEventListener("click", async () => {
    const nameEl  = panel.querySelector("#cm-new-region-name");
    const colorEl = panel.querySelector("#cm-new-region-color");
    const name = nameEl.value.trim();
    if (!name) { nameEl.focus(); return; }
    const id      = foundry.utils.randomID(8);
    const regions = foundry.utils.deepClone(getRegions());
    regions[id]   = { id, name, color: colorEl.value, data: {} };
    await setSceneFlag("regions", regions);
    nameEl.value = "";
    _refreshRegionList(panel);
  });

  // Brush size
  panel.querySelector("#cm-brush-dec").addEventListener("click", () => {
    if (MM.brushSize <= 1) return;
    MM.brushSize--;
    _updateBrushDisplay(panel);
  });
  panel.querySelector("#cm-brush-inc").addEventListener("click", () => {
    if (MM.brushSize >= 5) return;
    MM.brushSize++;
    _updateBrushDisplay(panel);
  });

  // Paint / Erase mode buttons
  // Canvas handlers stay active while the panel is open; these only toggle state.
  panel.querySelector("#cm-paint-btn").addEventListener("click", () => {
    MM.erasing       = false;
    MM.configureMode = false;
    _refreshModeButtons(panel);
    _refreshActiveLabel(panel);
  });
  panel.querySelector("#cm-erase-btn").addEventListener("click", () => {
    MM.erasing       = !MM.erasing;
    MM.configureMode = false;
    if (MM.erasing) _ensureVisible(panel);
    _refreshModeButtons(panel);
    _refreshActiveLabel(panel);
  });
  panel.querySelector("#cm-configure-btn").addEventListener("click", () => {
    MM.configureMode = !MM.configureMode;
    MM.erasing       = false;
    _refreshModeButtons(panel);
    _refreshActiveLabel(panel);
  });

  // Erase checkboxes
  panel.querySelector("#cm-erase-terrain").addEventListener("change", (e) => {
    MM.eraseTerrain = e.target.checked;
  });
  panel.querySelector("#cm-erase-region").addEventListener("change", (e) => {
    MM.eraseRegion = e.target.checked;
  });
  panel.querySelector("#cm-erase-hexconfig").addEventListener("change", (e) => {
    MM.eraseHexConfig = e.target.checked;
  });

  // Hard borders
  panel.querySelector("#cm-hard-terrain").addEventListener("change", (e) => {
    MM.hardTerrainBorders = e.target.checked;
  });
  panel.querySelector("#cm-hard-borders").addEventListener("change", (e) => {
    MM.hardBorders = e.target.checked;
  });

  // Terrain type list — click to select, edit, or trash
  panel.querySelector("#cm-terrain-type-list").addEventListener("click", (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    if (e.target.closest(".cm-delete-type")) {
      _deleteTerrainType(row.dataset.id, panel); return;
    }
    if (e.target.closest(".cm-edit-type")) {
      _editTerrainType(row.dataset.id, panel); return;
    }
    MM.activeTerrainId = MM.activeTerrainId === row.dataset.id ? null : row.dataset.id;
    MM.erasing = false;
    if (MM.activeTerrainId) {
      _ensureVisible(panel);
      // Deselect region and fog status when a terrain is selected
      MM.activeRegionId    = null;
      MM.activeFogStatusId = null;
      _resetFogStatusDropdown(panel);
      _refreshRegionList(panel);
    }
    _refreshModeButtons(panel);
    _refreshTerrainList(panel);
    _refreshActiveLabel(panel);
  });

  // Region list — click to select, edit, or trash
  panel.querySelector("#cm-region-list").addEventListener("click", (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    if (e.target.closest(".cm-delete-type")) {
      _deleteRegion(row.dataset.id, panel); return;
    }
    if (e.target.closest(".cm-edit-type")) {
      _editRegion(row.dataset.id, panel); return;
    }
    MM.activeRegionId = MM.activeRegionId === row.dataset.id ? null : row.dataset.id;
    MM.erasing = false;
    if (MM.activeRegionId) {
      _ensureVisible(panel);
      // Deselect terrain and fog status when a region is selected
      MM.activeTerrainId   = null;
      MM.activeFogStatusId = null;
      _resetFogStatusDropdown(panel);
      _refreshTerrainList(panel);
    }
    _refreshModeButtons(panel);
    _refreshRegionList(panel);
    _refreshActiveLabel(panel);
  });

  // Clear All
  panel.querySelector("#cm-clear-all").addEventListener("click", async () => {
    const confirmed = await Dialog.confirm({
      title: game.i18n.localize("CM.MapManager.ClearAllTitle"),
      content: `<p>${game.i18n.localize("CM.MapManager.ClearAllConfirm")}</p>
        <p><label><input type="checkbox" id="dlg-clear-terrain" checked> ${game.i18n.localize("CM.MapManager.ClearAllTerrainFills")}</label><br>
        <label><input type="checkbox" id="dlg-clear-region" checked> ${game.i18n.localize("CM.MapManager.ClearAllRegionBorders")}</label><br>
        <label><input type="checkbox" id="dlg-clear-hexconfig" checked> ${game.i18n.localize("CM.MapManager.ClearAllHexConfigs")}</label></p>`,
      yes: (html) => ({
        terrain:   html.find("#dlg-clear-terrain")[0].checked,
        region:    html.find("#dlg-clear-region")[0].checked,
        hexConfig: html.find("#dlg-clear-hexconfig")[0].checked,
      }),
      no: () => null,
    });
    if (!confirmed) return;
    MM._pendingTerrain   = null;
    MM._pendingRegion    = null;
    MM._pendingHexConfig = null;
    if (confirmed.terrain)   MM._sentTerrain   = {};
    if (confirmed.region)    MM._sentRegion    = {};
    if (confirmed.hexConfig) MM._sentHexConfig = {};
    MM._isPainting = false;
    const clears = [];
    if (confirmed.terrain)   { clears.push(setSceneFlag("terrainCells", {})); renderTerrainOverlay({}); }
    if (confirmed.region)    { clears.push(setSceneFlag("regionCells",  {})); renderRegionOverlay({});  }
    if (confirmed.hexConfig) { clears.push(setSceneFlag("hexConfigs",   {})); renderHexConfigOverlay({}); }
    await Promise.all(clears);
  });

  // ── Import / Export ──────────────────────────────────────────────────────────

  // Section-level "select all" checkboxes
  panel.querySelectorAll(".cm-ie-section-all").forEach(master => {
    // Keep master in sync when children change
    const _syncMaster = () => {
      const children = [...panel.querySelectorAll(`.cm-ie-check[data-section="${master.dataset.section}"]`)];
      const allChecked = children.every(c => c.checked);
      const someChecked = children.some(c => c.checked);
      master.checked = allChecked;
      master.indeterminate = !allChecked && someChecked;
    };
    panel.querySelectorAll(`.cm-ie-check[data-section="${master.dataset.section}"]`).forEach(child => {
      child.addEventListener("change", _syncMaster);
    });
    // Master toggles all children
    master.addEventListener("change", () => {
      panel.querySelectorAll(`.cm-ie-check[data-section="${master.dataset.section}"]`)
        .forEach(child => { child.checked = master.checked; });
    });
  });

  panel.querySelector("#cm-ie-import-scene").addEventListener("click", () => _ieImportFromScene(panel));
  panel.querySelector("#cm-ie-import-file").addEventListener("click", () => {
    new Dialog({
      title: "Import from File",
      content: `<p style="margin:8px 0"><i class="fa-solid fa-triangle-exclamation" style="color:#c8a84b"></i> <b>Warning:</b> Importing a file will import all data contained in the export.</p>`,
      buttons: {
        confirm: { label: "Continue", callback: () => panel.querySelector("#cm-ie-file-input").click() },
        cancel:  { label: "Cancel" },
      },
      default: "confirm",
    }).render(true);
  });
  panel.querySelector("#cm-ie-file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target.result);
        e.target.value = "";
        await _ieApplyImport(data, panel);
      } catch (err) {
        ui.notifications.error("Campaign Manager | Invalid import file.");
        console.error(err);
      }
    };
    reader.readAsText(file);
  });
  panel.querySelector("#cm-ie-export").addEventListener("click", () => _ieExport(panel));
}

// ── Refresh helpers ───────────────────────────────────────────────────────────

function _refreshAll(panel) {
  _refreshTerrainList(panel);
  _refreshRegionList(panel);
  _refreshFogStatusDropdown(panel);
  _updateBrushDisplay(panel);
  _refreshModeButtons(panel);
  _refreshActiveLabel(panel);
}

function _refreshFogStatusDropdown(panel) {
  const sel = panel.querySelector("#cm-fog-status-paint");
  if (!sel) return;
  const opts = getMapStatusOptions();
  const current = MM.activeFogStatusId;
  sel.innerHTML = `<option value="">— None —</option>` +
    opts.map(s => `<option value="${s.id}"${s.id === current ? " selected" : ""}>${s.label}</option>`).join("");
}

function _resetFogStatusDropdown(panel) {
  const sel = panel.querySelector("#cm-fog-status-paint");
  if (sel) sel.value = "";
}

function _refreshTerrainList(panel) {
  const types = getTerrainTypes();
  panel.querySelector("#cm-terrain-type-list").innerHTML =
    Object.values(types).map(t => _typeRowHTML(t, MM.activeTerrainId)).join("") ||
    `<div class="cm-empty">${game.i18n.localize("CM.MapManager.NoTerrainTypes")}</div>`;
}

function _refreshRegionList(panel) {
  const regions = getRegions();
  panel.querySelector("#cm-region-list").innerHTML =
    Object.values(regions).map(r => _typeRowHTML(r, MM.activeRegionId)).join("") ||
    `<div class="cm-empty">${game.i18n.localize("CM.MapManager.NoRegions")}</div>`;
}

function _typeRowHTML(item, activeId) {
  const sel = item.id === activeId ? " selected" : "";
  return `
    <div class="cm-type-row${sel}" data-id="${item.id}">
      <span class="cm-type-swatch" style="background:${item.color}"></span>
      <span class="cm-type-name">${item.name}</span>
      <button class="cm-edit-type"   title="${game.i18n.localize("CM.MapManager.Edit")}"><i class="fa-solid fa-pen"></i></button>
      <button class="cm-delete-type" title="${game.i18n.localize("CM.MapManager.Delete")}"><i class="fa-solid fa-trash"></i></button>
    </div>`;
}

function _updateBrushDisplay(panel) {
  const s = MM.brushSize;
  panel.querySelector("#cm-brush-size").textContent  = s;
  panel.querySelector(".cm-brush-row .cm-brush-label").textContent = game.i18n.localize(s !== 1 ? "CM.MapManager.Cells" : "CM.MapManager.Cell");
  panel.querySelector("#cm-brush-dec").disabled = s <= 1;
  panel.querySelector("#cm-brush-inc").disabled = s >= 5;
}

function _refreshModeButtons(panel) {
  const inPaintMode = !MM.erasing && !MM.configureMode && (!!MM.activeTerrainId || !!MM.activeRegionId || !!MM.activeFogStatusId);
  panel.querySelector("#cm-paint-btn").classList.toggle("active", inPaintMode);
  panel.querySelector("#cm-erase-btn").classList.toggle("active", MM.erasing);
  panel.querySelector("#cm-configure-btn").classList.toggle("active", MM.configureMode);
  panel.querySelector("#cm-erase-options").style.display = MM.erasing ? "flex" : "none";
}

function _refreshActiveLabel(panel) {
  const types   = getTerrainTypes();
  const regions = getRegions();
  const label   = panel.querySelector("#cm-active-label");
  const t  = MM.activeTerrainId && types[MM.activeTerrainId];
  const r  = MM.activeRegionId  && regions[MM.activeRegionId];

  if (MM.configureMode) {
    label.innerHTML = `Mode: <b style="color:#aaddff">${game.i18n.localize("CM.MapManager.ConfigureModeLabel")}</b>`;
  } else if (MM.erasing) {
    const what = [MM.eraseTerrain && "terrain", MM.eraseRegion && "region", MM.eraseHexConfig && "config"].filter(Boolean).join(" + ") || "nothing";
    label.innerHTML = `Mode: <b style="color:#e07070">${game.i18n.format("CM.MapManager.ErasingLabel", {what})}</b>`;
  } else if (MM.activeFogStatusId) {
    const s = getMapStatusOptions().find(o => o.id === MM.activeFogStatusId);
    label.innerHTML = s
      ? `Mode: Painting status <b style="color:#88aaff">${s.label}</b>`
      : game.i18n.localize("CM.MapManager.SelectHint");
  } else if (t || r) {
    const parts = [];
    if (t) parts.push(`<b style="color:${t.color}">${t.name}</b>`);
    if (r) parts.push(`<span style="color:${r.color};border-bottom:2px solid ${r.color}">${r.name}</span>`);
    label.innerHTML = game.i18n.format("CM.MapManager.PaintingLabel", {items: parts.join(" &nbsp;|&nbsp; ")});
  } else {
    label.innerHTML = game.i18n.localize("CM.MapManager.SelectHint");
  }
}

function _ensureVisible(panel) {
  if (!MM.terrainVisible) {
    MM.terrainVisible = true;
    game.settings.set(MODULE_ID, "terrainVisible", true);
    if (MM.terrainGfx) MM.terrainGfx.visible = true;
    panel?.querySelector("#cm-toggle-terrain-vis")?.classList.add("active");
  }
  if (!MM.regionVisible) {
    MM.regionVisible = true;
    game.settings.set(MODULE_ID, "regionVisible", true);
    if (MM.regionGfx) MM.regionGfx.visible = true;
    panel?.querySelector("#cm-toggle-region-vis")?.classList.add("active");
  }
}

// ── Edit handlers ─────────────────────────────────────────────────────────────

function _showEditDialog(title, currentName, currentColor) {
  return new Promise((resolve) => {
    new Dialog({
      title,
      content: `<div style="display:grid;grid-template-columns:auto 1fr;gap:8px 12px;align-items:center;padding:4px 0 8px">
        <label>${game.i18n.localize("CM.Config.Name")}</label>
        <input id="dlg-edit-name" type="text" value="${currentName.replace(/"/g, "&quot;")}" style="width:100%">
        <label>${game.i18n.localize("CM.Config.Color")}</label>
        <input id="dlg-edit-color" type="color" value="${currentColor}">
      </div>`,
      buttons: {
        save: {
          icon:     '<i class="fa-solid fa-check"></i>',
          label:    game.i18n.localize("CM.Config.Save"),
          callback: (html) => resolve({
            name:  html.find("#dlg-edit-name")[0].value.trim(),
            color: html.find("#dlg-edit-color")[0].value,
          }),
        },
        cancel: {
          icon:     '<i class="fa-solid fa-times"></i>',
          label:    game.i18n.localize("CM.Config.Cancel"),
          callback: () => resolve(null),
        },
      },
      default: "save",
      close:   () => resolve(null),
    }).render(true);
  });
}

async function _editTerrainType(id, panel) {
  const type = getTerrainTypes()[id];
  if (!type) return;
  const mapCfg  = getMapConfig() ?? {};
  const parents = [{ label: "Map", config: mapCfg }];
  const result  = await _showConfigDialog(game.i18n.format("CM.Config.EditTerrainTitle", {name: type.name}), type.name, type.color, type.data ?? {}, parents, "Terrain");
  if (!result) return;
  const updated = foundry.utils.deepClone(getTerrainTypes());
  updated[id] = { ...updated[id], name: result.name, color: result.color, data: result.data };
  await setSceneFlag("terrainTypes", updated);
  _refreshTerrainList(panel);
  _refreshActiveLabel(panel);
  renderTerrainOverlay();
}

async function _editRegion(id, panel) {
  const region  = getRegions()[id];
  if (!region) return;
  const mapCfg  = getMapConfig() ?? {};
  const parents = [
    { label: "Map",     config: mapCfg },
    { label: "Terrain", config: null,   phantom: true },
  ];
  const result  = await _showConfigDialog(game.i18n.format("CM.Config.EditRegionTitle", {name: region.name}), region.name, region.color, region.data ?? {}, parents, "Region");
  if (!result) return;
  const updated = foundry.utils.deepClone(getRegions());
  updated[id] = { ...updated[id], name: result.name, color: result.color, data: result.data };
  await setSceneFlag("regions", updated);
  _refreshRegionList(panel);
  _refreshActiveLabel(panel);
  renderRegionOverlay();
}

// ── Config dialog ─────────────────────────────────────────────────────────────
// _showConfigDialog(title, name, color, data, parentChain, currentLabel)
//   name/color: string — shown for terrain/region edits; pass null for hex/map-only dialogs
//   data: { tags, encounters[] } — the current config for this level
//   parentChain: [{label, config}] — parent configs in order (Map first)
//   currentLabel: "Terrain"|"Region"|"Hex"|null — null = Map level (no override concept)
//
// Encounter inheritance:
//   Primary: override chain (Map always active; sub-levels require override:true)
//   Sub-Table: keyword matching, additive from all levels
//   Secondary: independent, additive from all levels

// Read row data out of a .cm-enc-row element
function _readRowData(row) {
  try { return JSON.parse(row.dataset.enc ?? "{}"); } catch { return {}; }
}

function _showConfigDialog(title, name, color, data = {}, parentChain = [], currentLabel = null) {
  const tags       = data.tags ?? [];
  const hasName    = name !== null && name !== undefined;
  const isMapLevel = !currentLabel;
  const isHexLevel = !hasName && !!currentLabel;

  // Migration: old type/frequency fields → new primary/eventType/tableType shape
  function _migrateEncEntry(enc) {
    if ("primary" in enc && "eventType" in enc) return enc;  // already new shape
    const isPrimary  = enc.type === "primary";
    const isSubtable = enc.type === "subtable" || enc.type === "subTable";
    return {
      primary:   isPrimary,
      tableType: "single",
      eventType: isSubtable ? "subtable" : (enc.frequency ?? "daily"),
      uuid:      enc.uuid      ?? "",
      die:       enc.die       ?? "",
      threshold: enc.threshold ?? "",
      checkHour: enc.checkHour ?? 6,
      keyword:   enc.keyword   ?? "",
      ...(enc.override !== undefined ? { override: enc.override } : {}),
    };
  }

  // Migration: old encounter:{} → encounters:[{...}], then migrate each entry
  function _localGetEncounters(cfg) {
    if (!cfg) return [];
    if (Array.isArray(cfg.encounters)) return cfg.encounters.map(_migrateEncEntry);
    const e = cfg.encounter;
    if (e && (e.uuid || e.die || e.threshold)) return [_migrateEncEntry({ type: "primary", ...e })];
    return [];
  }

  const thisEncounters = _localGetEncounters(data);

  // Does this level already have a primary with override (or map level)?
  const isOverrideInit = isMapLevel
    ? true
    : thisEncounters.some(e => e.primary === true && e.override === true && !!(e.uuid || e.die));

  // Inherited primary: most-specific parent with an active primary
  let inheritedPrimary = null;
  if (!isMapLevel) {
    for (const p of parentChain) {
      if (!p.config || p.phantom) continue;
      const isMap = p.label === "Map";
      for (const enc of _localGetEncounters(p.config)) {
        if (enc.primary !== true) continue;
        const active = isMap
          ? !!(enc.uuid || enc.die)
          : enc.override === true && !!(enc.uuid || enc.die);
        if (active) inheritedPrimary = { ...enc, inheritedFrom: p.label };
      }
    }
  }

  const inheritedTags = parentChain.flatMap(p =>
    (p.config?.tags ?? []).map(t =>
      `<span class="cm-tag-chip cm-tag-inherited" title="from ${p.label}">${escHtml(t)} <em>(${p.label})</em></span>`
    )
  ).join("");

  const nameRow = hasName ? `
    <div class="cm-config-row"><label>${game.i18n.localize("CM.Config.Name")}</label>
      <input id="dlg-cfg-name" type="text" value="${escHtml(name)}">
    </div>
    <div class="cm-config-row"><label>${game.i18n.localize("CM.Config.Color")}</label>
      <input id="dlg-cfg-color" type="color" value="${color ?? "#44aa44"}">
    </div>` : "";

  const hexLinkState = isHexLevel ? {
    name:            data.name            ?? null,
    hexNumber:       data.hexNumber       ?? null,
    journalPageUuid: data.journalPageUuid ?? null,
  } : null;

  const hexNameRow = isHexLevel ? `
    <div class="cm-config-row"><label>${game.i18n.localize("CM.Config.HexName")}</label>
      <div class="cm-hex-link-display">
        <button class="cm-hex-link-btn" id="dlg-hex-link-btn" title="Link hex journal page">
          <i class="fa-solid fa-link"></i>
        </button>
        <span id="dlg-hex-num-display" class="cm-hex-num-disp">${escHtml(data.hexNumber ?? "??")}</span>
        <span class="cm-hex-sep"> — </span>
        <span id="dlg-hex-name-display" class="cm-hex-name-disp${!(data.hexNumber || data.name) ? " cm-hex-name-unknown" : ""}">${escHtml(data.name ?? "Unknown")}</span>
      </div>
    </div>` : "";

  const tagsSection = `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.Tags")}</div>
    ${inheritedTags ? `<div class="cm-tag-list cm-inherited-tags">${inheritedTags}</div>` : ""}
    <div class="cm-tag-list" id="dlg-tag-list">
      ${tags.map(t => `<span class="cm-tag-chip" data-tag="${escHtml(t)}">${escHtml(t)}<button class="cm-tag-remove" data-tag="${escHtml(t)}">×</button></span>`).join("")}
    </div>
    <div class="cm-tag-row">
      <input id="dlg-tag-input" type="text" placeholder="${game.i18n.localize("CM.Config.TagPlaceholder")}">
      <button id="dlg-tag-add" type="button">+</button>
    </div>`;

  const basicSettingsSection = isMapLevel ? `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.BasicSettings")}</div>
  ` : "";

  const journalSection = isMapLevel ? `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.HexJournal")}</div>
    <div class="cm-config-row cm-journal-row">
      <label>${game.i18n.localize("CM.Config.HexJournalLabel")}</label>
      <div class="cm-journal-input-group">
        <div class="cm-journal-picker-row">
          <input id="dlg-hex-journal-uuid" type="text" placeholder="JournalEntry.XXXXXXXX"
            value="${escHtml(data.hexJournalId ?? '')}">
          <button id="dlg-hex-journal-browse" class="cm-journal-pick-btn"
            title="Browse journals"><i class="fa-solid fa-magnifying-glass"></i></button>
          <button id="dlg-hex-journal-new" class="cm-journal-pick-btn cm-journal-pick-btn--new"
            title="Create new journal"><i class="fa-solid fa-plus"></i></button>
        </div>
        <span id="dlg-hex-journal-name" class="cm-journal-resolve"></span>
      </div>
    </div>` : "";

  const fogSection = isMapLevel ? `
    <div class="cm-config-section-title">Fog of War</div>
    <div class="cm-config-row">
      <label>Enable Fog of War</label>
      <input type="checkbox" id="dlg-fog-enabled" ${data.fogEnabled ? "checked" : ""}>
    </div>
    <div class="cm-config-row cm-fog-opacity-row">
      <label>GM Opacity</label>
      <div class="cm-fog-opacity-group">
        <input type="range"  id="dlg-fog-gm-opacity-slider" min="0" max="100" value="${data.fogGmOpacity ?? 50}">
        <input type="number" id="dlg-fog-gm-opacity-input"  min="0" max="100" value="${data.fogGmOpacity ?? 50}" class="cm-fog-opacity-input">
        <span>%</span>
      </div>
    </div>
    <div class="cm-config-section-title">Overlay</div>
    <div class="cm-config-row">
      <label>Type</label>
      <select id="dlg-fog-overlay-type">
        <option value="color" ${(data.fogOverlayType ?? "color") === "color" ? "selected" : ""}>Color</option>
        <option value="image" ${data.fogOverlayType === "image" ? "selected" : ""}>Image</option>
      </select>
    </div>
    <div id="dlg-fog-color-row" class="cm-config-row"${data.fogOverlayType === "image" ? ' style="display:none"' : ""}>
      <label>Color</label>
      <input type="color" id="dlg-fog-color" value="${data.fogOverlayColor ?? "#000000"}">
    </div>
    <div id="dlg-fog-image-row" class="cm-config-row"${data.fogOverlayType !== "image" ? ' style="display:none"' : ""}>
      <label>Image</label>
      <div class="cm-fog-image-group">
        <input type="text" id="dlg-fog-image" value="${escHtml(data.fogOverlayImage ?? "")}" placeholder="path/to/image.png">
        <button type="button" id="dlg-fog-image-browse" title="Browse files"><i class="fa-solid fa-folder-open"></i></button>
      </div>
    </div>
  ` : "";

  const statusOptionsSection = isMapLevel ? (() => {
    const opts = data.statusOptions ?? DEFAULT_STATUS_OPTIONS;
    const rows = opts.map((s, i) =>
      `<div class="cm-status-row" data-id="${escHtml(s.id)}">
        <span class="cm-status-drag-handle" title="Drag to reorder">⠿</span>
        <span class="cm-status-tier-indicator">${i === opts.length - 1 ? "↓" : "│"}</span>
        <input class="cm-status-label" type="text" value="${escHtml(s.label)}" maxlength="32">
        <input class="cm-status-fog" type="checkbox" ${s.fog ? "checked" : ""} title="Fog of War">
        <button class="cm-status-delete" type="button" title="Remove">×</button>
      </div>`
    ).join("");
    return `
    <div class="cm-config-section-title">Location Status</div>
    <div class="cm-status-header">
      <span></span>
      <span></span>
      <span class="cm-status-col-name">Status Name</span>
      <span class="cm-status-col-fog">Fog</span>
      <span class="cm-status-col-delete"></span>
    </div>
    <div id="dlg-status-list" class="cm-status-list">${rows}</div>
    <div class="cm-status-add-row">
      <div class="cm-status-add-top">
        <input id="dlg-status-new" type="text"
          placeholder="${game.i18n.localize("CM.Config.StatusNewPlaceholder")}" maxlength="32">
        <button id="dlg-status-add" type="button" class="cm-status-add-btn">+</button>
      </div>
      <button id="dlg-status-restore" type="button" class="cm-status-restore-btn">${game.i18n.localize("CM.Config.StatusRestore")}</button>
    </div>`;
  })() : "";

  const overlandVisionSection = isMapLevel ? (() => {
    const mode         = data.visionMode ?? "manual";
    const opts         = data.statusOptions ?? DEFAULT_STATUS_OPTIONS;
    const mkOpts       = (selectedId) => opts.map(s =>
      `<option value="${escHtml(s.id)}" ${s.id === (selectedId ?? "") ? "selected" : ""}>${escHtml(s.label)}</option>`
    ).join("");
    const enteredEnabled = !!data.visionEnteredEnabled;
    const showBasic    = mode === "auto-basic";
    const showStatus   = mode === "auto-basic" || mode === "auto-terrain";
    return `
    <div class="cm-config-section-title">Overland Vision</div>
    <div class="cm-config-row">
      <label>Vision Mode</label>
      <select id="dlg-vision-mode">
        <option value="manual"       ${mode === "manual"       ? "selected" : ""}>Manual</option>
        <option value="auto-basic"   ${mode === "auto-basic"   ? "selected" : ""}>Auto: Basic</option>
        <option value="auto-terrain" ${mode === "auto-terrain" ? "selected" : ""}>Auto: Terrain</option>
      </select>
    </div>
    <div id="dlg-vision-basic-opts" class="cm-vision-basic-opts"${!showBasic ? ' style="display:none"' : ""}>
      <div class="cm-config-row">
        <label>Vision Distance</label>
        <input type="number" id="dlg-vision-distance" min="0" max="20"
               value="${data.visionDistance ?? 1}" class="cm-vision-distance-input">
      </div>
    </div>
    <div id="dlg-vision-status-opts" class="cm-vision-basic-opts"${!showStatus ? ' style="display:none"' : ""}>
      <div class="cm-config-row">
        <label>Vision Status Change</label>
        <select id="dlg-vision-status">${mkOpts(data.visionStatusId)}</select>
      </div>
      <div class="cm-config-row">
        <label>Entered Cell Status</label>
        <div class="cm-vision-entered-group">
          <input type="checkbox" id="dlg-vision-entered-enabled" ${enteredEnabled ? "checked" : ""}>
          <select id="dlg-vision-entered-status" ${enteredEnabled ? "" : "disabled"}>${mkOpts(data.visionEnteredStatusId)}</select>
        </div>
      </div>
    </div>`;
  })() : "";

  const isTerrainLevel = currentLabel === "Terrain";
  const movementCostSection = isTerrainLevel ? `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.MovementCost")}</div>
    <div class="cm-config-row"><label>${game.i18n.localize("CM.Config.MovementCost")}</label>
      <input id="dlg-movement-cost" type="number" min="0" step="0.5"
        value="${data.movementCost ?? 1}" style="width:44px"
        title="${game.i18n.localize("CM.Config.MovementCostTitle")}">
    </div>
    <div class="cm-config-section-title">Overland Vision</div>
    <div class="cm-config-row">
      <label>Vision Distance</label>
      <input type="number" id="dlg-terrain-vision-distance" min="0" max="20"
             value="${data.visionDistance ?? 1}" class="cm-vision-distance-input">
    </div>
    <div class="cm-config-row">
      <label>Obstruction Tier</label>
      <input type="number" id="dlg-terrain-obstruction-tier" min="0" max="99"
             value="${data.obstructionTier ?? 0}" class="cm-vision-distance-input">
    </div>
  ` : "";

  const chainDisplay = !isMapLevel ? `
    <div id="dlg-chain-display" class="cm-chain-display"></div>
    ${parentChain.some(p => p.phantom) ? `<div class="cm-chain-note">${game.i18n.localize("CM.Config.TerrainInheritanceUncertain")}</div>` : ""}
  ` : "";

  const inheritedPrimaryHtml = !isMapLevel
    ? `<div id="dlg-inherited-primary" class="cm-inherited-primary"></div>` : "";

  const overrideRow = !isMapLevel ? `
    <div class="cm-config-override">
      <input type="checkbox" id="dlg-enc-override" ${isOverrideInit ? "checked" : ""}>
      <label for="dlg-enc-override">${game.i18n.localize("CM.Config.OverridePrimary")}</label>
    </div>` : "";

  const content = isMapLevel
    ? `<div class="cm-config-dialog">
    <div class="cm-config-tabs">
      <button class="cm-config-tab active" data-tab="basic">Basic</button>
      <button class="cm-config-tab" data-tab="fog">Fog Overlay</button>
    </div>
    <div class="cm-config-tab-panel" data-panel="basic">
      ${basicSettingsSection}
      ${journalSection}
      ${tagsSection}
      <div class="cm-config-section-title">${game.i18n.localize("CM.Config.EncounterTables")}</div>
      <div class="cm-encounter-section">
        <div id="dlg-enc-list" class="cm-enc-list"></div>
        <button id="dlg-enc-add" type="button" class="cm-enc-add-btn">
          <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Config.AddEncounterEntry")}
        </button>
      </div>
    </div>
    <div class="cm-config-tab-panel" data-panel="fog" style="display:none">
      ${fogSection}
      ${statusOptionsSection}
      ${overlandVisionSection}
    </div>
  </div>`
    : `<div class="cm-config-dialog">
    ${nameRow}
    ${hexNameRow}
    ${movementCostSection}
    ${tagsSection}
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.EncounterTables")}</div>
    <div class="cm-encounter-section">
      ${chainDisplay}
      ${inheritedPrimaryHtml}
      ${overrideRow}
      <div id="dlg-enc-list" class="cm-enc-list"></div>
      <button id="dlg-enc-add" type="button" class="cm-enc-add-btn">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Config.AddEncounterEntry")}
      </button>
    </div>
  </div>`;

  return new Promise((resolve) => {
    const dlg = new Dialog({
      title,
      content,
      width: 728,
      height: 620,
      resizable: true,
      buttons: {
        save: {
          icon:  '<i class="fa-solid fa-check"></i>',
          label: game.i18n.localize("CM.Config.Save"),
          callback: (html) => {
            const el = html[0] ?? html;
            const tList = [...el.querySelectorAll("#dlg-tag-list .cm-tag-chip")]
              .map(c => c.dataset.tag).filter(Boolean);
            const overrideChecked = isMapLevel
              ? true : (el.querySelector("#dlg-enc-override")?.checked ?? false);
            const encounters = [...el.querySelectorAll("#dlg-enc-list .cm-enc-row")]
              .map(row => _readRowData(row))
              .filter(enc => {
                // Drop primary rows if override is off at non-map levels
                if (!isMapLevel && !overrideChecked && enc.primary === true) return false;
                if (enc.eventType === "subtable") return !!(enc.uuid && enc.keyword);
                return !!(enc.uuid || enc.die);
              })
              .map(enc => {
                if (!isMapLevel && enc.primary === true) return { ...enc, override: true };
                return enc;
              });
            const result = { data: { tags: tList, encounters } };
            if (isMapLevel) {
              const journalUuid = el.querySelector("#dlg-hex-journal-uuid")?.value.trim();
              if (journalUuid) result.data.hexJournalId = journalUuid;
              else delete result.data.hexJournalId;
              const statusRows = [...el.querySelectorAll("#dlg-status-list .cm-status-row")];
              const statusOpts = statusRows.map((r, idx) => {
                const opt = {
                  id:    r.dataset.id,
                  label: r.querySelector(".cm-status-label")?.value.trim() || "Status",
                  fog:   r.querySelector(".cm-status-fog")?.checked ?? false,
                };
                if (idx === 0) opt.default = true; // first in list is always the default
                return opt;
              }).filter(s => s.id && s.label);
              result.data.statusOptions   = statusOpts.length ? statusOpts : DEFAULT_STATUS_OPTIONS;
              result.data.fogEnabled      = el.querySelector("#dlg-fog-enabled")?.checked ?? false;
              result.data.fogGmOpacity    = Math.max(0, Math.min(100, parseInt(el.querySelector("#dlg-fog-gm-opacity-input")?.value) || 0));
              result.data.fogOverlayType  = el.querySelector("#dlg-fog-overlay-type")?.value ?? "color";
              result.data.fogOverlayColor = el.querySelector("#dlg-fog-color")?.value ?? "#000000";
              result.data.fogOverlayImage = el.querySelector("#dlg-fog-image")?.value.trim() ?? "";
              result.data.visionMode           = el.querySelector("#dlg-vision-mode")?.value ?? "manual";
              result.data.visionDistance       = Math.max(0, parseInt(el.querySelector("#dlg-vision-distance")?.value) || 1);
              result.data.visionStatusId       = el.querySelector("#dlg-vision-status")?.value ?? "";
              result.data.visionEnteredEnabled = el.querySelector("#dlg-vision-entered-enabled")?.checked ?? false;
              result.data.visionEnteredStatusId = el.querySelector("#dlg-vision-entered-status")?.value ?? "";
            }
            if (isTerrainLevel) {
              result.data.movementCost      = parseFloat(el.querySelector("#dlg-movement-cost")?.value) || 1;
              result.data.visionDistance    = Math.max(0, parseInt(el.querySelector("#dlg-terrain-vision-distance")?.value) || 0);
              result.data.obstructionTier   = Math.max(0, parseInt(el.querySelector("#dlg-terrain-obstruction-tier")?.value) || 0);
            }
            if (hasName) {
              result.name  = el.querySelector("#dlg-cfg-name")?.value.trim() || name;
              result.color = el.querySelector("#dlg-cfg-color")?.value ?? color;
            }
            if (isHexLevel) {
              result.data.name = hexLinkState.name ?? "";
              if (hexLinkState.hexNumber     !== null) result.data.hexNumber     = hexLinkState.hexNumber;
              if (hexLinkState.journalPageUuid !== null) result.data.journalPageUuid = hexLinkState.journalPageUuid;
            }
            resolve(result);
          },
        },
        cancel: {
          icon:     '<i class="fa-solid fa-times"></i>',
          label:    game.i18n.localize("CM.Config.Cancel"),
          callback: () => resolve(null),
        },
      },
      default: "save",
      close:   () => resolve(null),
      render:  (html) => {
        const el = html[0] ?? html;
        el.closest?.(".app.dialog")?.classList.add("cm-config-dialog-app");

        // ── Tab switching ────────────────────────────────────────────────────
        el.querySelectorAll(".cm-config-tab").forEach(tab => {
          tab.addEventListener("click", () => {
            el.querySelectorAll(".cm-config-tab").forEach(t => t.classList.remove("active"));
            el.querySelectorAll(".cm-config-tab-panel").forEach(p => { p.style.display = "none"; });
            tab.classList.add("active");
            el.querySelector(`.cm-config-tab-panel[data-panel="${tab.dataset.tab}"]`).style.display = "";
          });
        });

        const chainEl    = el.querySelector("#dlg-chain-display");
        const overrideCb = el.querySelector("#dlg-enc-override");
        const listEl     = el.querySelector("#dlg-enc-list");
        const addBtn     = el.querySelector("#dlg-enc-add");
        const ipEl       = el.querySelector("#dlg-inherited-primary");

        // ── Chain display ────────────────────────────────────────────────────
        function buildChainNodes(isOverrideChecked) {
          if (isMapLevel) return [];
          const nodes = [{ label: "Map", phantom: false }];
          for (let pi = 1; pi < parentChain.length; pi++) {
            const p = parentChain[pi];
            if (p.phantom) { nodes.push({ label: p.label, phantom: true }); continue; }
            const isMap = p.label === "Map";
            const hasPrimary = _localGetEncounters(p.config).some(enc => {
              if (enc.primary !== true) return false;
              return isMap ? !!(enc.uuid || enc.die) : enc.override === true && !!(enc.uuid || enc.die);
            });
            if (hasPrimary) nodes.push({ label: p.label, phantom: false });
          }
          if (isOverrideChecked) nodes.push({ label: currentLabel, phantom: false });
          const realNodes = nodes.filter(n => !n.phantom);
          const lastReal  = realNodes[realNodes.length - 1];
          return nodes.map(n => {
            if (n.phantom) return { label: n.label + "?", state: "phantom" };
            const isCurrent = n.label === currentLabel;
            const isLast    = n.label === lastReal?.label;
            return { label: n.label, state: isCurrent ? "current" : (isLast ? "active" : "past") };
          });
        }

        function renderChain(isOverrideChecked) {
          if (!chainEl || isMapLevel) return;
          const nodes = buildChainNodes(isOverrideChecked);
          chainEl.innerHTML = nodes.map((n, idx) =>
            `${idx > 0 ? '<span class="cm-chain-arrow">→</span>' : ''}<span class="cm-chain-node cm-chain-${n.state}">${n.label}</span>`
          ).join("");
        }

        // ── Inherited primary display ────────────────────────────────────────
        function renderInheritedPrimary() {
          if (!ipEl) return;
          if (inheritedPrimary) {
            const freq = inheritedPrimary.frequency ?? "daily";
            const det  = [inheritedPrimary.die, inheritedPrimary.threshold].filter(Boolean).join(" / ");
            ipEl.innerHTML = `<div class="cm-enc-inherited-row">
              <span class="cm-enc-inherited-label">${game.i18n.format("CM.Config.InheritedFrom", {from: escHtml(inheritedPrimary.inheritedFrom)})}</span>
              <span class="cm-enc-inherited-detail">${det ? `${escHtml(det)} · ` : ""}${freq}</span>
            </div>`;
          } else {
            ipEl.innerHTML = `<div class="cm-enc-inherited-row cm-enc-no-inherit">${game.i18n.localize("CM.Config.NoInheritedPrimary")}</div>`;
          }
        }

        // ── Encounter row factory ────────────────────────────────────────────
        function makeRow(enc) {
          const isPrimary  = enc.primary   === true;
          const tableType  = enc.tableType ?? "single";
          const eventType  = enc.eventType ?? "daily";
          const isSubtable = eventType === "subtable";
          const isListType = tableType === "list" && !isSubtable;

          const row = document.createElement("div");
          row.className       = "cm-enc-row";
          row.dataset.enc     = JSON.stringify(enc);
          row.dataset.primary = isPrimary ? "true" : "false";

          // Badge
          let badgeClass, badgeLabel;
          if (isSubtable)    { badgeClass = "cm-enc-badge--subtable";  badgeLabel = game.i18n.localize("CM.Config.BadgeSubTable"); }
          else if (isPrimary){ badgeClass = "cm-enc-badge--primary";   badgeLabel = game.i18n.localize("CM.Config.BadgePrimary"); }
          else               { badgeClass = "cm-enc-badge--secondary"; badgeLabel = game.i18n.localize("CM.Config.BadgeSecondary"); }

          // Name summary
          let nameSummary;
          if (isListType) {
            const uuids = Array.isArray(enc.uuids) ? enc.uuids : [];
            nameSummary = `${uuids.length} table${uuids.length !== 1 ? "s" : ""}`;
          } else {
            const d = enc.uuid
              ? (fromUuidSync?.(enc.uuid) ?? game.tables?.get(enc.uuid) ?? game.macros?.get(enc.uuid) ?? null)
              : null;
            nameSummary = d
              ? escHtml(d.name)
              : (enc.uuid ? `<span class="cm-enc-row-unknown">${escHtml(enc.uuid)}</span>` : `<span class="cm-enc-row-empty">—</span>`);
          }

          // Detail summary
          let detail;
          if (isSubtable) {
            detail = `keyword: <em class="cm-enc-row-keyword">${escHtml(enc.keyword ?? "—")}</em>`;
          } else {
            const triggerLabels = {
              daily:    game.i18n.localize("CM.Config.TriggerDaily"),
              entering: game.i18n.localize("CM.Config.TriggerEnter"),
              leaving:  game.i18n.localize("CM.Config.TriggerLeave"),
            };
            detail = triggerLabels[eventType] ?? eventType;
            if (enc.die?.trim())       detail += ` · ${escHtml(enc.die)}`;
            if (enc.threshold?.trim()) detail += ` on ${escHtml(enc.threshold)}`;
          }

          const editBtn   = `<button class="cm-enc-edit"   type="button" title="${game.i18n.localize("CM.Config.EditEncounterEntry")}"><i class="fa-solid fa-pencil"></i></button>`;
          const deleteBtn = `<button class="cm-enc-delete" type="button" title="${game.i18n.localize("CM.Config.Cancel")}">×</button>`;

          row.innerHTML = `
            <span class="cm-enc-badge ${badgeClass}">${badgeLabel}</span>
            <span class="cm-enc-row-name">${nameSummary}</span>
            <span class="cm-enc-row-detail">${detail}</span>
            ${editBtn}${deleteBtn}`;

          row.querySelector(".cm-enc-edit").addEventListener("click", () => {
            _showAddEncounterDialog({
              enc:        _readRowData(row),
              excludeRow: row,
              onSave:     (updated) => row.replaceWith(makeRow(updated)),
            });
          });
          row.querySelector(".cm-enc-delete").addEventListener("click", () => row.remove());
          return row;
        }

        // ── Add / Edit Encounter dialog ──────────────────────────────────────
        // opts: { enc, onSave, excludeRow } for edit mode; omit for add mode
        function _showAddEncounterDialog(opts = {}) {
          const editMode  = !!opts.enc;
          const initEnc   = opts.enc ?? {};
          const onSave    = opts.onSave ?? null;   // (enc) => void, edit mode only
          const excludeRow = opts.excludeRow ?? null;

          const hasPrimary = () =>
            [...(listEl?.querySelectorAll(".cm-enc-row") ?? [])]
              .filter(r => r !== excludeRow)
              .some(r => r.dataset.primary === "true");

          const initIsPrimary = initEnc.primary === true;
          const primBlocked   = !initIsPrimary && hasPrimary();
          const primDisabled  = primBlocked ? "disabled" : "";
          const primTitle     = primBlocked ? ` title="${game.i18n.localize("CM.Config.OnlyOnePrimary")}"` : "";
          const primChecked   = initIsPrimary ? "checked" : "";

          const initEv  = initEnc.eventType ?? "daily";
          const initTT  = initEnc.tableType  ?? "single";
          const evSel   = (v) => (val) => val === v ? "selected" : "";

          const initUuids = Array.isArray(initEnc.uuids) ? initEnc.uuids : [];

          const content = `
            <div class="cm-add-enc-dialog">
              <div class="cm-add-enc-row">
                <label>
                  <input type="checkbox" id="cm-add-enc-primary" ${primChecked} ${primDisabled}${primTitle}>
                  ${game.i18n.localize("CM.Config.AddEncounterPrimary")}
                </label>
              </div>
              <div class="cm-add-enc-sep"></div>
              <div class="cm-add-enc-row">
                <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTableType")}</label>
                <select id="cm-add-enc-tabletype">
                  <option value="single" ${evSel(initTT)("single")}>${game.i18n.localize("CM.Config.TableTypeSingle")}</option>
                  <option value="list"   ${evSel(initTT)("list")}>${game.i18n.localize("CM.Config.TableTypeList")}</option>
                </select>
              </div>
              <!-- Single table picker -->
              <div id="cm-add-enc-single-section" class="cm-add-enc-row">
                <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTable")}</label>
                <div class="cm-add-enc-table-group">
                  <div class="cm-add-enc-table-input-row">
                    <input id="cm-add-enc-uuid" type="text"
                      value="${escHtml(initEnc.uuid ?? "")}"
                      placeholder="${game.i18n.localize("CM.Config.UuidPlaceholder")}">
                    <button id="cm-add-enc-browse" class="cm-journal-pick-btn" type="button"
                      title="${game.i18n.localize("CM.Config.BrowseTables")}">
                      <i class="fa-solid fa-magnifying-glass"></i>
                    </button>
                  </div>
                  <span id="cm-add-enc-resolve" class="cm-journal-resolve"></span>
                </div>
              </div>
              <!-- List table picker -->
              <div id="cm-add-enc-list-section" style="display:none">
                <div class="cm-add-enc-row">
                  <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTable")}</label>
                  <button id="cm-add-enc-list-add" class="cm-journal-pick-btn" type="button"
                    title="${game.i18n.localize("CM.Config.BrowseTables")}">
                    <i class="fa-solid fa-plus"></i>
                  </button>
                </div>
                <div id="cm-add-enc-list-entries" class="cm-add-enc-list-entries"></div>
              </div>
              <div class="cm-add-enc-sep"></div>
              <div class="cm-add-enc-row">
                <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterEventType")}</label>
                <select id="cm-add-enc-eventtype">
                  <option value="daily"    ${evSel(initEv)("daily")}   >${game.i18n.localize("CM.Config.TriggerDaily")}</option>
                  <option value="entering" ${evSel(initEv)("entering")}>${game.i18n.localize("CM.Config.TriggerEnter")}</option>
                  <option value="leaving"  ${evSel(initEv)("leaving")} >${game.i18n.localize("CM.Config.TriggerLeave")}</option>
                  <option value="subtable" ${evSel(initEv)("subtable")}>${game.i18n.localize("CM.Config.EventTypeSubTable")}</option>
                </select>
              </div>
              <div class="cm-add-enc-sep"></div>
              <div id="cm-add-enc-roll-fields">
                <div class="cm-add-enc-row">
                  <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.EncounterDie")}</label>
                  <input id="cm-add-enc-die" type="text"
                    value="${escHtml(initEnc.die ?? "1d6")}" placeholder="1d6" class="cm-add-enc-short">
                </div>
                <div class="cm-add-enc-row">
                  <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.EncounterOn")}</label>
                  <input id="cm-add-enc-threshold" type="text"
                    value="${escHtml(initEnc.threshold ?? "")}" placeholder="1,2" class="cm-add-enc-short"
                    title="${game.i18n.localize("CM.Config.EncounterOnTitle")}">
                </div>
                <div class="cm-add-enc-row" id="cm-add-enc-hour-row">
                  <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.DailyHour")}</label>
                  <input id="cm-add-enc-checkhour" type="number"
                    value="${initEnc.checkHour ?? 6}" min="0" max="47" class="cm-add-enc-short"
                    title="${game.i18n.localize("CM.Config.DailyHourTitle")}">
                </div>
              </div>
              <div id="cm-add-enc-subtable-fields" style="display:none">
                <div class="cm-add-enc-row">
                  <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.Keyword")}</label>
                  <input id="cm-add-enc-keyword" type="text"
                    value="${escHtml(initEnc.keyword ?? "")}"
                    placeholder="${game.i18n.localize("CM.Config.Keyword")}"
                    title="${game.i18n.localize("CM.Config.KeywordTitle")}">
                </div>
              </div>
            </div>`;

          const dialogTitle = editMode
            ? game.i18n.localize("CM.Config.EditEncounterEntry")
            : game.i18n.localize("CM.Config.AddEncounterEntry");

          new Dialog({
            title: dialogTitle,
            content,
            width: 400,
            buttons: {
              save: {
                icon:  '<i class="fa-solid fa-check"></i>',
                label: game.i18n.localize("CM.Config.Save"),
                callback: (html) => {
                  const el          = html[0] ?? html;
                  const wantPrimary = el.querySelector("#cm-add-enc-primary")?.checked   ?? false;
                  const tableType   = el.querySelector("#cm-add-enc-tabletype")?.value   ?? "single";
                  const eventType   = el.querySelector("#cm-add-enc-eventtype")?.value   ?? "daily";

                  if (wantPrimary && hasPrimary()) {
                    ui.notifications.error(game.i18n.localize("CM.Config.OnlyOnePrimary"));
                    return;
                  }

                  const base = {
                    primary:   wantPrimary,
                    tableType,
                    eventType,
                    die:       el.querySelector("#cm-add-enc-die")?.value.trim()          ?? "1d6",
                    threshold: el.querySelector("#cm-add-enc-threshold")?.value.trim()    ?? "",
                    checkHour: parseInt(el.querySelector("#cm-add-enc-checkhour")?.value) || 6,
                    keyword:   el.querySelector("#cm-add-enc-keyword")?.value.trim()      ?? "",
                    ...(wantPrimary && !isMapLevel ? { override: true } : {}),
                  };

                  if (tableType === "list") {
                    base.uuids = [...el.querySelectorAll(".cm-add-enc-list-uuid")]
                      .map(i => i.value.trim()).filter(Boolean);
                  } else {
                    base.uuid = el.querySelector("#cm-add-enc-uuid")?.value.trim() ?? "";
                  }

                  if (editMode && onSave) {
                    onSave(base);
                  } else {
                    listEl?.appendChild(makeRow(base));
                  }
                },
              },
              cancel: {
                icon:  '<i class="fa-solid fa-times"></i>',
                label: game.i18n.localize("CM.Config.Cancel"),
              },
            },
            default: "save",
            render: (html) => {
              const el            = html[0] ?? html;
              const tableTypeSel  = el.querySelector("#cm-add-enc-tabletype");
              const eventTypeSel  = el.querySelector("#cm-add-enc-eventtype");
              const singleSection = el.querySelector("#cm-add-enc-single-section");
              const listSection   = el.querySelector("#cm-add-enc-list-section");
              const listEntries   = el.querySelector("#cm-add-enc-list-entries");
              const listAddBtn    = el.querySelector("#cm-add-enc-list-add");
              const rollFields    = el.querySelector("#cm-add-enc-roll-fields");
              const hourRow       = el.querySelector("#cm-add-enc-hour-row");
              const subFields     = el.querySelector("#cm-add-enc-subtable-fields");
              const uuidInput     = el.querySelector("#cm-add-enc-uuid");
              const resolveSpan   = el.querySelector("#cm-add-enc-resolve");
              const browseBtn     = el.querySelector("#cm-add-enc-browse");

              // ── List entry helper ─────────────────────────────────────────
              function makeListEntry(uuid = "") {
                const doc  = uuid ? (fromUuidSync?.(uuid) ?? game.tables?.get(uuid) ?? game.macros?.get(uuid) ?? null) : null;
                const name = doc ? doc.name : (uuid || "");
                const icon = doc?.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";

                const row = document.createElement("div");
                row.className = "cm-add-enc-list-entry";
                row.innerHTML = `
                  <input class="cm-add-enc-list-uuid" type="text" value="${escHtml(uuid)}"
                    placeholder="${game.i18n.localize("CM.Config.UuidPlaceholder")}">
                  <button class="cm-journal-pick-btn cm-add-enc-list-browse" type="button"
                    title="${game.i18n.localize("CM.Config.BrowseTables")}">
                    <i class="fa-solid fa-magnifying-glass"></i>
                  </button>
                  <span class="cm-add-enc-list-name cm-journal-resolve ${doc ? "cm-journal-found" : (uuid ? "cm-journal-error" : "")}">
                    ${doc ? `<i class="fa-solid ${icon}"></i> ${escHtml(name)}` : (uuid ? game.i18n.localize("CM.Config.HexJournalNotFound") : "")}
                  </span>
                  <button class="cm-add-enc-list-remove" type="button" title="Remove">×</button>`;

                const uuidEl    = row.querySelector(".cm-add-enc-list-uuid");
                const nameEl    = row.querySelector(".cm-add-enc-list-name");
                const browseEl  = row.querySelector(".cm-add-enc-list-browse");
                const removeEl  = row.querySelector(".cm-add-enc-list-remove");

                function resolveEntry() {
                  const v   = uuidEl.value.trim();
                  const d   = v ? (fromUuidSync?.(v) ?? game.tables?.get(v) ?? game.macros?.get(v) ?? null) : null;
                  const ico = d?.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";
                  if (!v)   { nameEl.innerHTML = ""; nameEl.className = "cm-add-enc-list-name cm-journal-resolve"; return; }
                  if (d)    { nameEl.innerHTML = `<i class="fa-solid ${ico}"></i> ${escHtml(d.name)}`; nameEl.className = "cm-add-enc-list-name cm-journal-resolve cm-journal-found"; }
                  else      { nameEl.textContent = game.i18n.localize("CM.Config.HexJournalNotFound"); nameEl.className = "cm-add-enc-list-name cm-journal-resolve cm-journal-error"; }
                }

                uuidEl.addEventListener("input", resolveEntry);
                browseEl.addEventListener("click", (e) => {
                  e.stopPropagation();
                  _openEncounterTablePicker(e.currentTarget, (doc) => { uuidEl.value = doc.uuid; resolveEntry(); });
                });
                uuidEl.addEventListener("drop", (e) => {
                  e.preventDefault();
                  try { const data = JSON.parse(e.dataTransfer?.getData("text/plain") ?? "{}"); if (data.uuid) { uuidEl.value = data.uuid; resolveEntry(); } } catch { /* ignore */ }
                });
                uuidEl.addEventListener("dragover", (e) => e.preventDefault());
                removeEl.addEventListener("click", () => row.remove());
                return row;
              }

              // ── Table type switching ──────────────────────────────────────
              function updateTableType() {
                const isList = tableTypeSel.value === "list";
                singleSection.style.display = isList ? "none" : "";
                listSection.style.display   = isList ? "" : "none";
                // Sub Table event type not meaningful for list; hide it
                const subOpt = eventTypeSel.querySelector("option[value='subtable']");
                if (subOpt) subOpt.disabled = isList;
                if (isList && eventTypeSel.value === "subtable") eventTypeSel.value = "daily";
                updateEventFields();
              }

              function updateEventFields() {
                const isSubtable = eventTypeSel.value === "subtable";
                rollFields.style.display = isSubtable ? "none" : "";
                subFields.style.display  = isSubtable ? "" : "none";
                hourRow.style.display    = eventTypeSel.value === "daily" ? "" : "none";
              }

              function resolveUuid() {
                const v = uuidInput.value.trim();
                if (!v) { resolveSpan.textContent = ""; resolveSpan.className = "cm-journal-resolve"; return; }
                const doc = fromUuidSync?.(v) ?? game.tables?.get(v) ?? game.macros?.get(v) ?? null;
                if (doc) {
                  const icon = doc.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";
                  resolveSpan.innerHTML = `<i class="fa-solid ${icon}"></i> ${escHtml(doc.name)}`;
                  resolveSpan.className = "cm-journal-resolve cm-journal-found";
                } else {
                  resolveSpan.textContent = game.i18n.localize("CM.Config.HexJournalNotFound");
                  resolveSpan.className   = "cm-journal-resolve cm-journal-error";
                }
              }

              tableTypeSel.addEventListener("change", updateTableType);
              eventTypeSel.addEventListener("change", updateEventFields);
              uuidInput.addEventListener("input", resolveUuid);

              browseBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                _openEncounterTablePicker(e.currentTarget, (doc) => { uuidInput.value = doc.uuid; resolveUuid(); });
              });
              uuidInput.addEventListener("drop", (e) => {
                e.preventDefault();
                try { const data = JSON.parse(e.dataTransfer?.getData("text/plain") ?? "{}"); if (data.uuid) { uuidInput.value = data.uuid; resolveUuid(); } } catch { /* ignore */ }
              });
              uuidInput.addEventListener("dragover", (e) => e.preventDefault());

              listAddBtn.addEventListener("click", () => listEntries.appendChild(makeListEntry()));

              // Populate existing list entries if editing
              for (const u of initUuids) listEntries.appendChild(makeListEntry(u));

              updateTableType();
              resolveUuid();
            },
          }).render(true);
        }

        // ── Populate initial list ────────────────────────────────────────────
        function populateList(isOverrideChecked) {
          if (!listEl) return;
          listEl.innerHTML = "";
          for (const enc of thisEncounters) {
            // Hide primary rows when override is off at non-map levels
            if (enc.primary === true && !isMapLevel && !isOverrideChecked) continue;
            listEl.appendChild(makeRow(enc));
          }
        }

        renderChain(isOverrideInit);
        renderInheritedPrimary();
        populateList(isOverrideInit);

        overrideCb?.addEventListener("change", (e) => {
          renderChain(e.target.checked);
          if (!e.target.checked) {
            // Remove primary rows when override is turned off
            listEl?.querySelectorAll(".cm-enc-row").forEach(row => {
              if (row.dataset.primary === "true") row.remove();
            });
          }
        });

        addBtn?.addEventListener("click", () => _showAddEncounterDialog());

        // ── Tag events ───────────────────────────────────────────────────────
        el.querySelector("#dlg-tag-add")?.addEventListener("click", () => {
          const inp = el.querySelector("#dlg-tag-input");
          const tag = inp?.value.trim();
          if (!tag) return;
          const list = el.querySelector("#dlg-tag-list");
          const chip = document.createElement("span");
          chip.className   = "cm-tag-chip";
          chip.dataset.tag = tag;
          chip.innerHTML   = `${escHtml(tag)}<button class="cm-tag-remove" data-tag="${escHtml(tag)}">×</button>`;
          chip.querySelector(".cm-tag-remove").addEventListener("click", () => chip.remove());
          list.appendChild(chip);
          inp.value = "";
        });
        el.querySelectorAll(".cm-tag-remove").forEach(btn =>
          btn.addEventListener("click", () => btn.closest(".cm-tag-chip").remove())
        );

        // ── Journal resolve ──────────────────────────────────────────────────
        const journalInput = el.querySelector("#dlg-hex-journal-uuid");
        const journalName  = el.querySelector("#dlg-hex-journal-name");
        function resolveJournalName() {
          if (!journalInput || !journalName) return;
          const v = journalInput.value.trim();
          if (!v) { journalName.textContent = ""; journalName.className = "cm-journal-resolve"; return; }
          const doc = safeFromUuid(v);
          journalName.textContent = doc?.name
            ? `✓ ${doc.name}`
            : game.i18n.localize("CM.Config.HexJournalNotFound");
          journalName.className = `cm-journal-resolve ${doc ? "cm-journal-found" : "cm-journal-error"}`;
        }
        journalInput?.addEventListener("input", resolveJournalName);
        resolveJournalName();

        // ── Journal browse/create buttons ────────────────────────────────────
        el.querySelector("#dlg-hex-journal-browse")?.addEventListener("click", (e) => {
          e.stopPropagation();
          _openHexJournalPicker(e.currentTarget, (journal) => {
            journalInput.value = journal.id;
            resolveJournalName();
          });
        });

        el.querySelector("#dlg-hex-journal-new")?.addEventListener("click", () => {
          new Dialog({
            title: "Create New Journal",
            content: `
              <div class="cm-em-edit-form">
                <div class="cm-em-edit-row">
                  <label>Journal Name</label>
                  <input id="dlg-new-jname" type="text" placeholder="My Journal…">
                </div>
              </div>`,
            buttons: {
              create: {
                icon: '<i class="fa-solid fa-plus"></i>', label: "Create",
                callback: async (jqHtml) => {
                  const name = (jqHtml[0] ?? jqHtml).querySelector("#dlg-new-jname").value.trim();
                  if (!name) return;
                  const journal = await JournalEntry.create({ name, ownership: { default: 0 } });
                  if (journal) { journalInput.value = journal.id; resolveJournalName(); }
                },
              },
              cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
            },
            default: "create",
          }, { width: 320, classes: ["cm-config-dialog-app"] }).render(true);
        });

        // ── Status options CRUD + drag-to-reorder ────────────────────────────
        const statusList = el.querySelector("#dlg-status-list");
        let _draggedStatusRow = null;

        function _updateStatusTierIndicators() {
          if (!statusList) return;
          const rows = [...statusList.querySelectorAll(".cm-status-row")];
          rows.forEach((row, i) => {
            const ind = row.querySelector(".cm-status-tier-indicator");
            if (ind) ind.textContent = (i === rows.length - 1) ? "↓" : "│";
          });
        }

        function _bindStatusRow(row) {
          row.querySelector(".cm-status-delete")?.addEventListener("click", () => {
            row.remove();
            _updateStatusTierIndicators();
          });

          // Drag is initiated only from the handle so text inputs still select text normally
          row.querySelector(".cm-status-drag-handle")?.addEventListener("mousedown", () => {
            row.draggable = true;
          });

          row.addEventListener("dragstart", (e) => {
            _draggedStatusRow = row;
            e.dataTransfer.effectAllowed = "move";
            setTimeout(() => row.classList.add("cm-status-dragging"), 0);
          });

          row.addEventListener("dragend", () => {
            row.draggable = false;
            row.classList.remove("cm-status-dragging");
            statusList?.querySelectorAll(".cm-status-row").forEach(r =>
              r.classList.remove("cm-status-drag-above", "cm-status-drag-below")
            );
            _draggedStatusRow = null;
            _updateStatusTierIndicators();
          });

          row.addEventListener("dragover", (e) => {
            e.preventDefault();
            statusList?.querySelectorAll(".cm-status-row").forEach(r =>
              r.classList.remove("cm-status-drag-above", "cm-status-drag-below")
            );
            const rect = row.getBoundingClientRect();
            row.classList.add(e.clientY < rect.top + rect.height / 2
              ? "cm-status-drag-above" : "cm-status-drag-below");
          });

          row.addEventListener("dragleave", () => {
            row.classList.remove("cm-status-drag-above", "cm-status-drag-below");
          });

          row.addEventListener("drop", (e) => {
            e.preventDefault();
            if (!_draggedStatusRow || _draggedStatusRow === row) return;
            const rect = row.getBoundingClientRect();
            if (e.clientY < rect.top + rect.height / 2) {
              statusList.insertBefore(_draggedStatusRow, row);
            } else {
              row.after(_draggedStatusRow);
            }
            _updateStatusTierIndicators();
          });
        }

        statusList?.querySelectorAll(".cm-status-row").forEach(_bindStatusRow);

        el.querySelector("#dlg-status-add")?.addEventListener("click", () => {
          const inp   = el.querySelector("#dlg-status-new");
          const label = inp?.value.trim();
          if (!label || !statusList) return;
          const slug = label.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
          const id   = slug || foundry.utils.randomID(6);
          const row  = document.createElement("div");
          row.className  = "cm-status-row";
          row.dataset.id = id;
          row.innerHTML  = `
            <span class="cm-status-drag-handle" title="Drag to reorder">⠿</span>
            <span class="cm-status-tier-indicator">↓</span>
            <input class="cm-status-label" type="text" value="${escHtml(label)}" maxlength="32">
            <input class="cm-status-fog" type="checkbox" title="Fog of War">
            <button class="cm-status-delete" type="button" title="Remove">×</button>`;
          _bindStatusRow(row);
          statusList.appendChild(row);
          _updateStatusTierIndicators();
          if (inp) inp.value = "";
        });

        el.querySelector("#dlg-status-restore")?.addEventListener("click", () => {
          if (!statusList) return;
          statusList.innerHTML = DEFAULT_STATUS_OPTIONS.map((s, i) =>
            `<div class="cm-status-row" data-id="${escHtml(s.id)}">
              <span class="cm-status-drag-handle" title="Drag to reorder">⠿</span>
              <span class="cm-status-tier-indicator">${i === DEFAULT_STATUS_OPTIONS.length - 1 ? "↓" : "│"}</span>
              <input class="cm-status-label" type="text" value="${escHtml(s.label)}" maxlength="32">
              <input class="cm-status-fog" type="checkbox" ${s.fog ? "checked" : ""} title="Fog of War">
              <button class="cm-status-delete" type="button" title="Remove">×</button>
            </div>`
          ).join("");
          statusList.querySelectorAll(".cm-status-row").forEach(_bindStatusRow);
        });

        // ── Fog of War controls ──────────────────────────────────────────────
        const fogTypeEl = el.querySelector("#dlg-fog-overlay-type");
        fogTypeEl?.addEventListener("change", () => {
          el.querySelector("#dlg-fog-color-row").style.display = fogTypeEl.value === "color" ? "" : "none";
          el.querySelector("#dlg-fog-image-row").style.display = fogTypeEl.value === "image" ? "" : "none";
        });

        // ── Overland Vision controls ─────────────────────────────────────────
        const visionModeEl = el.querySelector("#dlg-vision-mode");
        visionModeEl?.addEventListener("change", () => {
          const v = visionModeEl.value;
          el.querySelector("#dlg-vision-basic-opts").style.display  = v === "auto-basic"   ? "" : "none";
          el.querySelector("#dlg-vision-status-opts").style.display = (v === "auto-basic" || v === "auto-terrain") ? "" : "none";
        });

        const enteredCbEl = el.querySelector("#dlg-vision-entered-enabled");
        enteredCbEl?.addEventListener("change", () => {
          const sel = el.querySelector("#dlg-vision-entered-status");
          if (sel) sel.disabled = !enteredCbEl.checked;
        });

        // GM opacity slider ↔ number input sync
        const opacitySlider = el.querySelector("#dlg-fog-gm-opacity-slider");
        const opacityInput  = el.querySelector("#dlg-fog-gm-opacity-input");
        opacitySlider?.addEventListener("input", () => {
          if (opacityInput) opacityInput.value = opacitySlider.value;
        });
        opacityInput?.addEventListener("input", () => {
          const clamped = Math.max(0, Math.min(100, parseInt(opacityInput.value) || 0));
          opacityInput.value = clamped;
          if (opacitySlider) opacitySlider.value = clamped;
        });
        el.querySelector("#dlg-fog-image-browse")?.addEventListener("click", () => {
          new FilePicker({
            type:     "image",
            current:  el.querySelector("#dlg-fog-image")?.value ?? "",
            callback: (path) => {
              const inp = el.querySelector("#dlg-fog-image");
              if (inp) inp.value = path;
            },
          }).render(true);
        });

        // ── Hex journal link button ──────────────────────────────────────────
        if (isHexLevel) {
          const linkBtn = el.querySelector("#dlg-hex-link-btn");
          const numDisp = el.querySelector("#dlg-hex-num-display");
          const namDisp = el.querySelector("#dlg-hex-name-display");
          linkBtn?.addEventListener("click", () => {
            _showDlgHexPicker(linkBtn, (linked) => {
              hexLinkState.name            = linked.name;
              hexLinkState.hexNumber       = linked.hexNumber;
              hexLinkState.journalPageUuid = linked.journalPageUuid;
              numDisp.textContent = linked.hexNumber ?? "??";
              namDisp.textContent = linked.name ?? "Unknown";
              namDisp.className   = "cm-hex-name-disp" + (linked.name ? "" : " cm-hex-name-unknown");
            });
          });
        }
      },
    });
    dlg.render(true);
  });
}

// ── Hex page picker for config dialog ─────────────────────────────────────────

function _closeDlgPicker() {
  document.getElementById("cm-dlg-hex-picker")?.remove();
}

function _showDlgHexPicker(anchorBtn, onSelect) {
  _closeDlgPicker();

  const cfg       = getMapConfig();
  const journalId = cfg?.hexJournalId;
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
  const itemsHtml = pages.length
    ? pages.map(p =>
        `<div class="cm-lv-picker-item" data-uuid="${escHtml(p.uuid)}" data-name="${escHtml(p.name)}">
           <i class="fa-solid fa-file-lines"></i>
           <span>${escHtml(p.name)}</span>
         </div>`
      ).join("")
    : `<p class="cm-lv-picker-empty">No pages in this journal.</p>`;

  const popup = document.createElement("div");
  popup.id        = "cm-dlg-hex-picker";
  popup.className = "cm-lv-picker-popup";
  popup.innerHTML = `
    <div class="cm-lv-picker-search-row">
      <i class="fa-solid fa-magnifying-glass cm-lv-picker-search-icon"></i>
      <input class="cm-lv-picker-search" placeholder="Search hex pages…" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-btn" id="cm-dlg-picker-new-btn" title="Create new hex page">
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>
    <div class="cm-lv-picker-create-row" id="cm-dlg-picker-create-row" style="display:none">
      <input class="cm-lv-picker-new-input" id="cm-dlg-picker-new-num"  placeholder="Hex #"    type="text" autocomplete="off">
      <input class="cm-lv-picker-new-input" id="cm-dlg-picker-new-name" placeholder="Hex Name" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-confirm" id="cm-dlg-picker-new-confirm" title="Create page">
        <i class="fa-solid fa-check"></i>
      </button>
    </div>
    <div class="cm-lv-picker-list" id="cm-dlg-picker-list">${itemsHtml}</div>`;

  const rect = anchorBtn.getBoundingClientRect();
  popup.style.left = `${rect.left}px`;
  popup.style.top  = `${rect.bottom + 6}px`;
  document.body.appendChild(popup);

  const searchInput = popup.querySelector(".cm-lv-picker-search");
  const listEl      = popup.querySelector("#cm-dlg-picker-list");

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    listEl.querySelectorAll(".cm-lv-picker-item").forEach(item => {
      item.style.display = item.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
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
    if (e.key === "Escape") { _closeDlgPicker(); e.stopPropagation(); }
    if (e.key === "Enter") {
      const first = listEl.querySelector(".cm-lv-picker-item:not([style*='none'])");
      if (first) { _closeDlgPicker(); _parseDlgPage(first.dataset.uuid, first.dataset.name, onSelect); }
    }
  });
  searchInput.focus();

  const newBtn     = popup.querySelector("#cm-dlg-picker-new-btn");
  const createRow  = popup.querySelector("#cm-dlg-picker-create-row");
  const numInput   = popup.querySelector("#cm-dlg-picker-new-num");
  const nameInput  = popup.querySelector("#cm-dlg-picker-new-name");
  const confirmBtn = popup.querySelector("#cm-dlg-picker-new-confirm");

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
    _closeDlgPicker();
    const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
      name: `${num} - ${name}`, type: "text", text: { content: "" },
    }]);
    const page = created?.[0];
    if (!page) { ui.notifications?.warn("Failed to create journal page."); return; }
    onSelect({ hexNumber: num, name, journalPageUuid: page.uuid });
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

  listEl.addEventListener("click", (e) => {
    const item = e.target.closest(".cm-lv-picker-item");
    if (!item) return;
    _closeDlgPicker();
    _parseDlgPage(item.dataset.uuid, item.dataset.name, onSelect);
  });

  const onOutside = (e) => {
    if (!popup.contains(e.target) && e.target !== anchorBtn) {
      _closeDlgPicker();
      document.removeEventListener("mousedown", onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);
}

function _parseDlgPage(uuid, pageName, onSelect) {
  const dashIdx = pageName.indexOf(" - ");
  let hexNumber = null;
  let name      = pageName;
  if (dashIdx > -1) {
    hexNumber = pageName.slice(0, dashIdx).trim() || null;
    name      = pageName.slice(dashIdx + 3).trim() || pageName;
  }
  onSelect({ hexNumber, name, journalPageUuid: uuid });
}

// _esc → imported from utils.js as escHtml

function _getParentConfigs(i, j) {
  const key     = cellKey(i, j);
  const parents = [{ label: "Map", config: getMapConfig() ?? {} }];
  const terrainId = getTerrainCells()?.[key];
  if (terrainId) {
    const t = getTerrainTypes()[terrainId];
    if (t) parents.push({ label: "Terrain", config: t.data ?? {} });
  }
  const regionId = getRegionCells()?.[key];
  if (regionId) {
    const r = getRegions()[regionId];
    if (r) parents.push({ label: "Region", config: r.data ?? {} });
  }
  return parents;
}

// ── Hex Config hook ───────────────────────────────────────────────────────────

Hooks.on("cm:openHexConfig", async (i, j) => {
  const key     = cellKey(i, j);
  const cfg     = getHexConfigs()[key] ?? {};
  const parents = _getParentConfigs(i, j);
  const result  = await _showConfigDialog(game.i18n.format("CM.Config.HexConfigTitle", {i, j}), null, null, cfg, parents, "Hex");
  if (result === null) return;
  const all      = foundry.utils.deepClone(getHexConfigs());
  const d        = result.data;
  // Preserve fields not managed by the config dialog
  const existing = all[key] ?? {};
  const merged   = { ...d };
  for (const f of ["partyStatus", "notes"]) {
    if (existing[f] !== undefined) merged[f] = existing[f];
  }
  const hasEnc         = merged.encounters?.length > 0;
  const hasPartyStatus = merged.partyStatus && Object.values(merged.partyStatus).some(v => v != null);
  const isEmpty = !merged.tags?.length && !merged.name && !hasEnc
    && !merged.hexNumber && !hasPartyStatus
    && !merged.journalPageUuid && !merged.notes?.length;
  if (isEmpty) delete all[key]; else all[key] = merged;
  MM._sentHexConfig = foundry.utils.deepClone(all);
  await setSceneFlag("hexConfigs", all);
  renderHexConfigOverlay();
});

// ── Delete handlers ───────────────────────────────────────────────────────────

async function _deleteTerrainType(id, panel) {
  const types = foundry.utils.deepClone(getTerrainTypes());
  delete types[id];
  await setSceneFlag("terrainTypes", types);

  const cells = foundry.utils.deepClone(getTerrainCells());
  for (const [key, typeId] of Object.entries(cells)) {
    if (typeId === id) delete cells[key];
  }
  await setSceneFlag("terrainCells", cells);

  if (MM.activeTerrainId === id) MM.activeTerrainId = null;
  _refreshTerrainList(panel);
  _refreshActiveLabel(panel);
  renderTerrainOverlay();
}

async function _deleteRegion(id, panel) {
  const regions = foundry.utils.deepClone(getRegions());
  delete regions[id];
  await setSceneFlag("regions", regions);

  const cells = foundry.utils.deepClone(getRegionCells());
  for (const [key, regionId] of Object.entries(cells)) {
    if (regionId === id) delete cells[key];
  }
  await setSceneFlag("regionCells", cells);

  if (MM.activeRegionId === id) MM.activeRegionId = null;
  _refreshRegionList(panel);
  _refreshActiveLabel(panel);
  renderRegionOverlay();
}

// ── Drag to move panel ────────────────────────────────────────────────────────

// ── Hex Journal Picker (Map Config dialog) ────────────────────────────────────

function _openHexJournalPicker(anchorEl, onSelect) {
  const PICKER_ID = "cm-mm-journal-picker";
  const existing  = document.getElementById(PICKER_ID);
  if (existing) { existing.remove(); return; }

  const rect   = anchorEl.getBoundingClientRect();
  const picker = document.createElement("div");
  picker.id        = PICKER_ID;
  picker.className = "cm-em-journal-picker";   // reuse exploration-manager picker styles
  picker.style.left    = `${rect.left}px`;
  picker.style.top     = `${rect.bottom + 4}px`;
  picker.style.zIndex  = "10200";

  const journals = [...game.journal.contents].sort((a, b) => a.name.localeCompare(b.name));

  picker.innerHTML = `
    <div class="cm-em-picker-header"><i class="fa-solid fa-book"></i> Select Journal</div>
    <div class="cm-em-picker-filter-row">
      <input id="cm-mm-jp-filter" class="cm-em-picker-filter" type="text" placeholder="Filter…">
    </div>
    <div class="cm-em-picker-list" id="cm-mm-jp-list">
      ${journals.map(j => `
        <div class="cm-em-picker-row" data-id="${j.id}" data-name="${escHtml(j.name)}">
          <span class="cm-em-picker-name">
            <i class="fa-solid fa-book-open" style="margin-right:5px;opacity:0.5;"></i>${escHtml(j.name)}
          </span>
          <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-link"></i></button>
        </div>`).join("")}
      ${!journals.length ? `<div class="cm-em-picker-empty">No journal entries found.</div>` : ""}
    </div>`;

  document.body.appendChild(picker);

  picker.querySelector("#cm-mm-jp-filter").focus();
  picker.querySelector("#cm-mm-jp-filter").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    picker.querySelectorAll(".cm-em-picker-row").forEach(row => {
      row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
  });

  picker.querySelector("#cm-mm-jp-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-em-picker-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-em-picker-row");
    if (!row) return;
    const journal = game.journal.get(row.dataset.id);
    if (journal) onSelect(journal);
    picker.remove();
  });

  requestAnimationFrame(() => {
    if (!picker.isConnected) return;
    document.addEventListener("mousedown", function _outside(e) {
      if (!picker.contains(e.target)) {
        picker.remove();
        document.removeEventListener("mousedown", _outside, true);
      }
    }, true);
  });
}

// ── Encounter Table/Macro Picker ──────────────────────────────────────────────

function _openEncounterTablePicker(anchorEl, onSelect) {
  const PICKER_ID = "cm-mm-enc-table-picker";
  const existing  = document.getElementById(PICKER_ID);
  if (existing) existing.remove();

  const rect   = anchorEl.getBoundingClientRect();
  const picker = document.createElement("div");
  picker.id        = PICKER_ID;
  picker.className = "cm-em-journal-picker";
  picker.style.left    = `${rect.left}px`;
  picker.style.top     = `${rect.bottom + 4}px`;
  picker.style.zIndex  = "10200";
  picker.style.width   = "320px";

  const tables = [...(game.tables?.contents ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const macros = [...(game.macros?.contents ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const tableRows = tables.map(t => `
    <div class="cm-em-picker-row" data-uuid="${escHtml(t.uuid)}" data-name="${escHtml(t.name)}">
      <span class="cm-em-picker-name">
        <i class="fa-solid fa-dice-d20" style="margin-right:5px;opacity:0.5;"></i>${escHtml(t.name)}
      </span>
      <span class="cm-enc-picker-type-badge">Table</span>
      <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const macroRows = macros.map(m => `
    <div class="cm-em-picker-row" data-uuid="${escHtml(m.uuid)}" data-name="${escHtml(m.name)}">
      <span class="cm-em-picker-name">
        <i class="fa-solid fa-terminal" style="margin-right:5px;opacity:0.5;"></i>${escHtml(m.name)}
      </span>
      <span class="cm-enc-picker-type-badge cm-enc-picker-type-badge--macro">Macro</span>
      <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const allEmpty = !tables.length && !macros.length;

  picker.innerHTML = `
    <div class="cm-em-picker-header"><i class="fa-solid fa-dice-d20"></i> Select Table or Macro</div>
    <div class="cm-em-picker-filter-row">
      <input id="cm-mm-etp-filter" class="cm-em-picker-filter" type="text" placeholder="Search by name or UUID…">
    </div>
    <div class="cm-em-picker-list" id="cm-mm-etp-list">
      ${allEmpty ? `<div class="cm-em-picker-empty">No tables or macros found.</div>` : tableRows + macroRows}
    </div>`;

  document.body.appendChild(picker);

  const filterInput = picker.querySelector("#cm-mm-etp-filter");
  filterInput.focus();
  filterInput.addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    picker.querySelectorAll(".cm-em-picker-row").forEach(row => {
      const nameMatch = row.dataset.name.toLowerCase().includes(q);
      const uuidMatch = row.dataset.uuid.toLowerCase().includes(q);
      row.style.display = (nameMatch || uuidMatch) ? "" : "none";
    });
  });

  picker.querySelector("#cm-mm-etp-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-em-picker-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-em-picker-row");
    if (!row) return;
    const doc = fromUuidSync?.(row.dataset.uuid)
      ?? game.tables?.get(row.dataset.uuid)
      ?? game.macros?.get(row.dataset.uuid)
      ?? null;
    if (doc) onSelect(doc);
    picker.remove();
  });

  requestAnimationFrame(() => {
    if (!picker.isConnected) return;
    document.addEventListener("mousedown", function _outside(e) {
      if (!picker.contains(e.target)) {
        picker.remove();
        document.removeEventListener("mousedown", _outside, true);
      }
    }, true);
  });
}

// _makeDraggable → imported from utils.js as makeDraggable

// ── Import / Export helpers ───────────────────────────────────────────────────

function _ieGetSelections(panel) {
  const sel = { mapConfig: {}, terrain: {}, region: {} };
  panel.querySelectorAll(".cm-ie-check").forEach(cb => {
    if (!sel[cb.dataset.section]) sel[cb.dataset.section] = {};
    sel[cb.dataset.section][cb.dataset.field] = cb.checked;
  });
  return sel;
}

function _ieBuildExportData(sourceMapConfig, sourceTerrainTypes, sourceRegions, sel) {
  const out = { version: 1, source: "sandbox-campaign-manager" };

  // Map Config
  const mc = sourceMapConfig ?? {};
  const mcOut = {};
  if (sel.mapConfig.hexJournalId) mcOut.hexJournalId = mc.hexJournalId ?? null;
  if (sel.mapConfig.tags)         mcOut.tags         = mc.tags ?? [];
  if (sel.mapConfig.encounters)   mcOut.encounters   = mc.encounters ?? [];
  if (sel.mapConfig.statusOptions) mcOut.statusOptions = mc.statusOptions ?? [];
  if (sel.mapConfig.fog) {
    mcOut.fogEnabled      = mc.fogEnabled ?? false;
    mcOut.fogGmOpacity    = mc.fogGmOpacity ?? 0;
    mcOut.fogOverlayType  = mc.fogOverlayType ?? "color";
    mcOut.fogOverlayColor = mc.fogOverlayColor ?? "#000000";
    mcOut.fogOverlayImage = mc.fogOverlayImage ?? "";
  }
  if (sel.mapConfig.vision) {
    mcOut.visionMode            = mc.visionMode ?? "manual";
    mcOut.visionDistance        = mc.visionDistance ?? 1;
    mcOut.visionStatusId        = mc.visionStatusId ?? "";
    mcOut.visionEnteredEnabled  = mc.visionEnteredEnabled ?? false;
    mcOut.visionEnteredStatusId = mc.visionEnteredStatusId ?? "";
  }
  if (Object.keys(mcOut).length) out.mapConfig = mcOut;

  // Terrain types
  const tt = sourceTerrainTypes ?? {};
  const ttOut = {};
  for (const [id, t] of Object.entries(tt)) {
    const entry = {};
    if (sel.terrain.basic) {
      entry.name  = t.name;
      entry.color = t.color;
      entry.data  = {
        movementCost:    t.data?.movementCost ?? 1,
        visionDistance:  t.data?.visionDistance ?? 0,
        obstructionTier: t.data?.obstructionTier ?? 0,
        tags:            t.data?.tags ?? [],
      };
    }
    if (sel.terrain.encounters) {
      if (!entry.data) entry.data = {};
      entry.data.encounters = t.data?.encounters ?? [];
    }
    if (Object.keys(entry).length) ttOut[id] = { ...entry, id };
  }
  if (Object.keys(ttOut).length) out.terrainTypes = ttOut;

  // Regions
  const rg = sourceRegions ?? {};
  const rgOut = {};
  for (const [id, r] of Object.entries(rg)) {
    const entry = {};
    if (sel.region.basic) {
      entry.name  = r.name;
      entry.color = r.color;
      entry.data  = { tags: r.data?.tags ?? [] };
    }
    if (sel.region.encounters) {
      if (!entry.data) entry.data = {};
      entry.data.encounters = r.data?.encounters ?? [];
    }
    if (Object.keys(entry).length) rgOut[id] = { ...entry, id };
  }
  if (Object.keys(rgOut).length) out.regions = rgOut;

  return out;
}

async function _ieApplyImport(data, panel) {
  if (data.source !== "sandbox-campaign-manager" || data.version !== 1) {
    ui.notifications.error("Campaign Manager | File is not a valid Campaign Manager export.");
    return;
  }

  const sel        = _ieGetSelections(panel);
  const clearFirst = panel.querySelector("#cm-ie-clear")?.checked ?? false;

  // ── Map Config ───────────────────────────────────────────────────────────────
  if (data.mapConfig) {
    const current = getMapConfig() ?? {};
    const merged  = clearFirst ? {} : { ...current };

    if (sel.mapConfig.hexJournalId && "hexJournalId" in data.mapConfig)
      merged.hexJournalId = data.mapConfig.hexJournalId;
    if (sel.mapConfig.tags && data.mapConfig.tags !== undefined)
      merged.tags = data.mapConfig.tags;
    if (sel.mapConfig.encounters && data.mapConfig.encounters !== undefined)
      merged.encounters = data.mapConfig.encounters;
    if (sel.mapConfig.statusOptions && data.mapConfig.statusOptions !== undefined)
      merged.statusOptions = data.mapConfig.statusOptions;
    if (sel.mapConfig.fog) {
      if (data.mapConfig.fogEnabled     !== undefined) merged.fogEnabled     = data.mapConfig.fogEnabled;
      if (data.mapConfig.fogGmOpacity   !== undefined) merged.fogGmOpacity   = data.mapConfig.fogGmOpacity;
      if (data.mapConfig.fogOverlayType !== undefined) merged.fogOverlayType = data.mapConfig.fogOverlayType;
      if (data.mapConfig.fogOverlayColor !== undefined) merged.fogOverlayColor = data.mapConfig.fogOverlayColor;
      if (data.mapConfig.fogOverlayImage !== undefined) merged.fogOverlayImage = data.mapConfig.fogOverlayImage;
    }
    if (sel.mapConfig.vision) {
      if (data.mapConfig.visionMode            !== undefined) merged.visionMode            = data.mapConfig.visionMode;
      if (data.mapConfig.visionDistance        !== undefined) merged.visionDistance        = data.mapConfig.visionDistance;
      if (data.mapConfig.visionStatusId        !== undefined) merged.visionStatusId        = data.mapConfig.visionStatusId;
      if (data.mapConfig.visionEnteredEnabled  !== undefined) merged.visionEnteredEnabled  = data.mapConfig.visionEnteredEnabled;
      if (data.mapConfig.visionEnteredStatusId !== undefined) merged.visionEnteredStatusId = data.mapConfig.visionEnteredStatusId;
    }
    await setSceneFlag("mapConfig", merged);
  }

  // ── Terrain Types ────────────────────────────────────────────────────────────
  if (data.terrainTypes) {
    const current = getTerrainTypes();
    let merged = clearFirst ? {} : { ...current };

    for (const [, srcT] of Object.entries(data.terrainTypes)) {
      // Find existing by name, or assign a new ID
      const existingId = Object.values(merged).find(t => t.name === srcT.name)?.id;
      const targetId   = existingId ?? Math.random().toString(36).slice(2, 10);
      const existing   = merged[targetId] ?? { id: targetId, name: srcT.name, color: srcT.color ?? "#888888", data: {} };

      if (sel.terrain.basic) {
        existing.name  = srcT.name ?? existing.name;
        existing.color = srcT.color ?? existing.color;
        existing.data  = {
          ...existing.data,
          movementCost:    srcT.data?.movementCost    ?? existing.data?.movementCost ?? 1,
          visionDistance:  srcT.data?.visionDistance  ?? existing.data?.visionDistance ?? 0,
          obstructionTier: srcT.data?.obstructionTier ?? existing.data?.obstructionTier ?? 0,
          tags:            srcT.data?.tags            ?? existing.data?.tags ?? [],
        };
      }
      if (sel.terrain.encounters) {
        existing.data = { ...existing.data, encounters: srcT.data?.encounters ?? [] };
      }
      merged[targetId] = existing;
    }
    await setSceneFlag("terrainTypes", merged);
  }

  // ── Regions ──────────────────────────────────────────────────────────────────
  if (data.regions) {
    const current = getRegions();
    let merged = clearFirst ? {} : { ...current };

    for (const [, srcR] of Object.entries(data.regions)) {
      const existingId = Object.values(merged).find(r => r.name === srcR.name)?.id;
      const targetId   = existingId ?? Math.random().toString(36).slice(2, 10);
      const existing   = merged[targetId] ?? { id: targetId, name: srcR.name, color: srcR.color ?? "#888888", data: {} };

      if (sel.region.basic) {
        existing.name  = srcR.name ?? existing.name;
        existing.color = srcR.color ?? existing.color;
        existing.data  = { ...existing.data, tags: srcR.data?.tags ?? existing.data?.tags ?? [] };
      }
      if (sel.region.encounters) {
        existing.data = { ...existing.data, encounters: srcR.data?.encounters ?? [] };
      }
      merged[targetId] = existing;
    }
    await setSceneFlag("regions", merged);
  }

  renderTerrainOverlay();
  renderRegionOverlay();
  renderFogOverlay();
  _refreshAll(panel);
  ui.notifications.info("Campaign Manager | Import complete.");
}

function _ieExport(panel) {
  const sel  = _ieGetSelections(panel);
  const data = _ieBuildExportData(getMapConfig(), getTerrainTypes(), getRegions(), sel);
  const sceneName = canvas.scene?.name ?? "scene";
  const filename  = `cm-export-${sceneName.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function _ieImportFromScene(panel) {
  // Collect all overland scenes except the current one
  const scenes = game.scenes.filter(s =>
    s.id !== canvas.scene?.id &&
    s.getFlag(MODULE_ID, "sceneSettings")?.enabled === true &&
    s.getFlag(MODULE_ID, "sceneSettings")?.sceneType === "overland"
  );

  if (!scenes.length) {
    ui.notifications.warn("Campaign Manager | No other overland scenes found.");
    return;
  }

  const sel = _ieGetSelections(panel);
  const clearFirst = panel.querySelector("#cm-ie-clear")?.checked ?? false;

  // Build dialog content: list of scene buttons
  const listHtml = scenes.map(s =>
    `<button class="cm-ie-scene-btn" data-id="${s.id}" style="display:block;width:100%;margin-bottom:4px;padding:6px 10px;background:#1a1a2a;border:1px solid #3a4a70;border-radius:4px;color:#7090cc;cursor:pointer;text-align:left;font-size:13px;">
      <i class="fa-solid fa-map"></i> ${s.name}
    </button>`
  ).join("");

  const content = `<div style="padding:4px 0">${listHtml}</div>`;

  return new Promise((resolve) => {
    const dlg = new Dialog({
      title: "Import from Scene",
      content,
      buttons: {
        cancel: { label: "Cancel", callback: () => resolve(null) },
      },
      default: "cancel",
      close: () => resolve(null),
      render: (html) => {
        const el = html[0] ?? html;
        el.querySelectorAll(".cm-ie-scene-btn").forEach(btn => {
          btn.addEventListener("click", async () => {
            dlg.close();
            const scene = game.scenes.get(btn.dataset.id);
            if (!scene) return;
            const data = _ieBuildExportData(
              scene.getFlag(MODULE_ID, "mapConfig"),
              scene.getFlag(MODULE_ID, "terrainTypes"),
              scene.getFlag(MODULE_ID, "regions"),
              sel
            );
            await _ieApplyImport(data, panel);
            resolve(scene);
          });
        });
      },
    });
    dlg.render(true);
  });
}

// ── External refresh (called from updateScene hook) ───────────────────────────

export function refreshPanelLists() {
  const panel = document.getElementById("cm-map-manager");
  if (!panel) return;
  _refreshTerrainList(panel);
  _refreshRegionList(panel);
  _refreshActiveLabel(panel);
}
