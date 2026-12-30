/* ============================================================
   Campaign Master — Map Manager UI
   Floating panel: terrain types, regions, brush, paint/erase modes
   ============================================================ */

import {
  MM,
  MODULE_ID,
  getTerrainTypes, getRegions, getTagTypes,
  getTerrainCells, getRegionCells,
  getHexConfigs, getMapConfig,
  setSceneFlag,
  cellKey,
  startPainting, stopPainting,
  renderTerrainOverlay, renderRegionOverlay, renderTagOverlay, renderHexConfigOverlay, renderFogOverlay,
  getHexTagIds, setHexTagIds,
  flushPaint,
  destroyHoverTooltip,
  DEFAULT_STATUS_OPTIONS,
  getMapStatusOptions,
  DEFAULT_FOG_STATES,
  getFogStates,
} from "./map-manager.js";
import {
  escHtml, escAttr, makeDraggable, bindCollapsibleSections, safeFromUuid, showInfoPopup, closeInfoPopup, bringToFront, liftAbove, PANEL_SELECTORS,
  isCompendiumRef, loadJournalDoc, journalRefName, isRefLocked, sanitizeImportedData,
} from "./utils.js";
import { anchorRect } from "./ui-scale.js";
import {
  getAdditionalSources, sourcesSectionHtml, bindSourcesSection, readSources,
  entitySourcesHtml, readEntitySources, openJournalEntryPicker,
} from "./additional-sources.js";
import {
  makeEncounterRow,
  showAddEncounterDialog,
  readEncounterRows,
  migrateEncounterEntry,
  migrateEncounterArray,
  eventTypeLabel,
} from "./encounter-ui.js";
import {
  createTag, deleteTag, editTag, findTagByName, nextTagColor, saveTagTypes,
  tagChipHtml, tagPickerHtml, bindTagPicker, readTagPicker,
} from "./tags.js";
import { tagSourcesFor } from "./tag-effects.js";
import { getLayerVisible, setLayerVisible, openLayersMenu, closeLayersMenuIfDetached } from "./layer-visibility.js";

const _infoBadge = (id) =>
  `<button type="button" class="cm-info-badge" id="${id}" title="Help"><i class="fa-solid fa-circle-info"></i></button>`;

// ── Open / close ──────────────────────────────────────────────────────────────

export function toggleMapManagerUI() {
  const existing = document.getElementById("cm-map-manager");
  if (existing) { existing.remove(); _onPanelClosed(); return; }
  buildMapManagerUI();
}

export function closeMapManagerUI() {
  const existing = document.getElementById("cm-map-manager");
  if (!existing) return;
  existing.remove();
  _onPanelClosed();
}

function _onPanelClosed() {
  stopPainting();
  destroyHoverTooltip();
  closeLayersMenuIfDetached();   // only a menu opened from this panel's button
  // The tag highlight is a painting aid — drop it with the panel.
  MM.activeTagId = null;
  renderTagOverlay();
}

// ── Visibility toggle helpers (keybindings) ───────────────────────────────────
// GM-column toggles, routed through the shared Layers state (layer-visibility.js).
// Explicit keybinding actions ignore the Layers-menu column lock.

export function toggleTerrainVisibility() {
  setLayerVisible("gm", "terrain", !getLayerVisible("gm", "terrain"));
}

export function toggleRegionVisibility() {
  setLayerVisible("gm", "region", !getLayerVisible("gm", "region"));
}

export function toggleFogVisibility() {
  setLayerVisible("gm", "fog", !getLayerVisible("gm", "fog"));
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
  bindCollapsibleSections(panel);
  _bindEvents(panel);
  _refreshAll(panel);
  bringToFront(panel, PANEL_SELECTORS);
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
      <button id="cm-layers-btn" title="${game.i18n.localize("CM.Layers.Title")}">
        <i class="fa-solid fa-layer-group"></i>
      </button>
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

  <div class="cm-map-config-row">
    <button id="cm-map-config" class="cm-map-config-btn">
      <i class="fa-solid fa-gear"></i> ${game.i18n.localize("CM.MapManager.MapConfig")}
    </button>
    ${_infoBadge("cm-panel-info-btn")}
  </div>

  <div class="cm-section-label">Paint Fog Status</div>
  <div class="cm-fog-status-paint-row">
    <select id="cm-fog-status-paint">
      <option value="">— None —</option>
    </select>
  </div>

  <div class="cm-section-label cm-section-label--collapsible" data-collapse-target="cm-mm-terrain-body" role="button" tabindex="0">
    <i class="fa-solid fa-chevron-down cm-section-chevron"></i>
    <span class="cm-section-label-text">${game.i18n.localize("CM.MapManager.TerrainTypes")}</span>
    <span class="cm-section-count" id="cm-terrain-count">0</span>
  </div>
  <div class="cm-section-body" id="cm-mm-terrain-body">
    <div id="cm-terrain-type-list" class="cm-type-list"></div>
    <div class="cm-add-row">
      <input id="cm-new-terrain-name" type="text" placeholder="${game.i18n.localize("CM.MapManager.NewTerrainPlaceholder")}" maxlength="32">
      <input id="cm-new-terrain-color" type="color" value="#44aa44">
      <button id="cm-add-terrain" title="${game.i18n.localize("CM.MapManager.AddTerrain")}"><i class="fa-solid fa-plus"></i></button>
    </div>
  </div>

  <div class="cm-section-label cm-section-label--collapsible" data-collapse-target="cm-mm-region-body" role="button" tabindex="0">
    <i class="fa-solid fa-chevron-down cm-section-chevron"></i>
    <span class="cm-section-label-text">${game.i18n.localize("CM.MapManager.Regions")}</span>
    <span class="cm-section-count" id="cm-region-count">0</span>
  </div>
  <div class="cm-section-body" id="cm-mm-region-body">
    <div id="cm-region-list" class="cm-type-list"></div>
    <div class="cm-add-row">
      <input id="cm-new-region-name" type="text" placeholder="${game.i18n.localize("CM.MapManager.NewRegionPlaceholder")}" maxlength="32">
      <input id="cm-new-region-color" type="color" value="#4488cc">
      <button id="cm-add-region" title="${game.i18n.localize("CM.MapManager.AddRegion")}"><i class="fa-solid fa-plus"></i></button>
    </div>
  </div>

  <div class="cm-section-label cm-section-label--collapsible" data-collapse-target="cm-mm-tag-body" role="button" tabindex="0">
    <i class="fa-solid fa-chevron-down cm-section-chevron"></i>
    <span class="cm-section-label-text">${game.i18n.localize("CM.MapManager.Tags")}</span>
    <span class="cm-section-count" id="cm-tag-count">0</span>
  </div>
  <div class="cm-section-body" id="cm-mm-tag-body">
    <div id="cm-tag-type-list" class="cm-type-list"></div>
    <div class="cm-add-row">
      <input id="cm-new-tag-name" type="text" placeholder="${game.i18n.localize("CM.MapManager.NewTagPlaceholder")}" maxlength="32">
      <input id="cm-new-tag-color" type="color" value="${nextTagColor()}">
      <button id="cm-add-tag" title="${game.i18n.localize("CM.MapManager.AddTag")}"><i class="fa-solid fa-plus"></i></button>
    </div>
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
    <label class="cm-checkbox-row" title="${game.i18n.localize("CM.MapManager.EraseTagsHint")}">
      <input type="checkbox" id="cm-erase-tags" ${MM.eraseTags ? "checked" : ""}>
      <span>${game.i18n.localize("CM.MapManager.EraseTags")}</span>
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
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="mapConfig" data-field="hexJournalId" checked> Linked Map Journal &amp; Additional Sources</label>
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
    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="tags" checked> Tags
      </label>
      <label class="cm-ie-option"><input type="checkbox" class="cm-ie-check" data-section="tags" data-field="definitions" checked> Tag Definitions</label>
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
  // Bring to front on interaction — normal window behavior: the panel comes
  // forward when clicked, but another panel can still cover it afterward.
  panel.addEventListener("pointerdown", () => bringToFront(panel, PANEL_SELECTORS));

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
    closeInfoPopup();
    panel.remove(); _onPanelClosed();
  });

  panel.querySelector("#cm-panel-info-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    showInfoPopup(e.currentTarget, `
      <p><strong>Overland Map Manager</strong></p>
      <ul>
        <li><strong>Layers</strong> (<i class="fa-solid fa-layer-group"></i> in the header, and the button just outside the map's top-left corner) — Choose which overlays (Fog, Terrain, Region, Tags, Tag: Routes) the <strong>GM</strong> and the <strong>Players</strong> see. Lock a column to stop accidental changes; the Players column starts locked. Defaults: GM — Fog, Region, Tags, Routes on; Players — Fog only.
          <ul>
            <li><strong>Tags</strong> — Small icons in each painted tag's colour around the inside edge of the hex (from 1 o'clock, clockwise): <i class="fa-solid fa-book-open"></i> Additional Source, <i class="fa-solid fa-shoe-prints"></i> Movement Override, <i class="fa-solid fa-dice-d20"></i> Encounter Table.</li>
            <li><strong>Tag: Routes</strong> — Tags with a Movement Override set to <em>Create Path</em> (roads, rivers) draw a coloured line along the path painted with the brush (hex → hex → hex). Drag the eraser along a path to cut a link; click a hex with the eraser to remove the tag there.</li>
            <li><strong>Tiles</strong> — Foundry tiles normally sit under our fog until their hex is revealed. Ticked, tiles show above the fog; tiles hidden in Foundry stay hidden. Off by default.</li>
          </ul>
        </li>
        <li><strong>Map Config</strong> — Open for additional details. Configures basic settings for your hex crawl.</li>
        <li><strong>Paint Fog Status</strong> — Rapidly change the status of hexes (Hidden / Discovered / Revealed / Explored) using the hex paint brush.</li>
        <li><strong>Terrain Types</strong> — Create different terrain, and edit them to set movement costs and individual encounter tables.</li>
        <li><strong>Regions</strong> — Create different regions, and edit them to set movement costs. Regions are designed as informational borders.</li>
        <li><strong>Tags</strong> — Create tags and paint them onto hexes. A hex can carry any number of tags. Selecting a tag highlights the hexes that carry it; hover a hex (with nothing selected) to list its tags. Tags can also be applied through Map, Terrain and Region configs, or per hex from Configure. Edit a tag (pen icon) to give it mechanics — e.g. an <em>Additional Source</em> effect adds a Journal/PDF tab to the Campaign Overview Location tab on every hex that carries the tag; a <em>Movement Override</em> effect (e.g. Road, River) offers movers a cheaper route alongside standard terrain.</li>
        <li><strong>Brush Size</strong> — How many hexes you paint with a selected Status, Terrain, or Region.</li>
        <li><strong>Mode</strong>
          <ul>
            <li><strong>Paint</strong> — Paint a selected Status / Terrain / Region over the hex map.</li>
            <li><strong>Erase</strong> — Erase Terrain / Region / Tags / Status. With a tag selected, only that tag is erased; otherwise all tags on the hex are.</li>
            <li><strong>Configure</strong> — Click a specific hex to configure single-hex settings.</li>
          </ul>
        </li>
        <li><strong>Hard Borders</strong> — When checked, painted Terrain / Regions will not overwrite existing hexes; they paint around them.</li>
        <li><strong>Clear All</strong> — Opens a dialog to select one or more things to clear from the map (Terrain, Regions, Tags, Hex configs). Does not instantly clear your map.</li>
      </ul>`);
  });

  // Layers menu (GM / Players layer visibility)
  panel.querySelector("#cm-layers-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    openLayersMenu(e.currentTarget);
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
      // Deselect terrain, region and tag when a status is selected
      MM.activeTerrainId = null;
      MM.activeRegionId  = null;
      MM.erasing         = false;
      _deselectTag(panel);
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

  // Add tag
  const _addTag = async () => {
    const nameEl  = panel.querySelector("#cm-new-tag-name");
    const colorEl = panel.querySelector("#cm-new-tag-color");
    const name = nameEl.value.trim();
    if (!name) { nameEl.focus(); return; }
    if (findTagByName(name)) {
      ui.notifications.warn(game.i18n.format("CM.Tags.NameTaken", { name }));
      return;
    }
    await createTag(name, colorEl.value);
    nameEl.value  = "";
    colorEl.value = nextTagColor();
    _refreshTagList(panel);
  };
  panel.querySelector("#cm-add-tag").addEventListener("click", _addTag);
  panel.querySelector("#cm-new-tag-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") _addTag();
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
    _refreshActiveLabel(panel);
  });
  panel.querySelector("#cm-erase-region").addEventListener("change", (e) => {
    MM.eraseRegion = e.target.checked;
    _refreshActiveLabel(panel);
  });
  panel.querySelector("#cm-erase-tags").addEventListener("change", (e) => {
    MM.eraseTags = e.target.checked;
    _refreshActiveLabel(panel);
  });
  panel.querySelector("#cm-erase-hexconfig").addEventListener("change", (e) => {
    MM.eraseHexConfig = e.target.checked;
    _refreshActiveLabel(panel);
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
      // Deselect region, tag and fog status when a terrain is selected
      MM.activeRegionId    = null;
      MM.activeFogStatusId = null;
      _resetFogStatusDropdown(panel);
      _deselectTag(panel);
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
      // Deselect terrain, tag and fog status when a region is selected
      MM.activeTerrainId   = null;
      MM.activeFogStatusId = null;
      _resetFogStatusDropdown(panel);
      _deselectTag(panel);
      _refreshTerrainList(panel);
    }
    _refreshModeButtons(panel);
    _refreshRegionList(panel);
    _refreshActiveLabel(panel);
  });

  // Tag list — click to select (highlights that tag's hexes), edit, or trash
  panel.querySelector("#cm-tag-type-list").addEventListener("click", async (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    const id = row.dataset.id;
    if (e.target.closest(".cm-delete-type")) {
      _deleteTag(id, panel); return;
    }
    if (e.target.closest(".cm-edit-type")) {
      if (await editTag(id)) {
        _refreshTagList(panel);
        _refreshActiveLabel(panel);
        renderTagOverlay();
      }
      return;
    }
    MM.activeTagId = MM.activeTagId === id ? null : id;
    MM.erasing     = false;
    if (MM.activeTagId) {
      // Deselect terrain, region and fog status when a tag is selected
      MM.activeTerrainId   = null;
      MM.activeRegionId    = null;
      MM.activeFogStatusId = null;
      _resetFogStatusDropdown(panel);
      _refreshTerrainList(panel);
      _refreshRegionList(panel);
    }
    renderTagOverlay();
    _refreshModeButtons(panel);
    _refreshTagList(panel);
    _refreshActiveLabel(panel);
  });

  // Clear All
  panel.querySelector("#cm-clear-all").addEventListener("click", async () => {
    const confirmed = await Dialog.confirm({
      title: game.i18n.localize("CM.MapManager.ClearAllTitle"),
      content: `<p>${game.i18n.localize("CM.MapManager.ClearAllConfirm")}</p>
        <p><label><input type="checkbox" id="dlg-clear-terrain" checked> ${game.i18n.localize("CM.MapManager.ClearAllTerrainFills")}</label><br>
        <label><input type="checkbox" id="dlg-clear-region" checked> ${game.i18n.localize("CM.MapManager.ClearAllRegionBorders")}</label><br>
        <label><input type="checkbox" id="dlg-clear-tags" checked> ${game.i18n.localize("CM.MapManager.ClearAllTags")}</label><br>
        <label><input type="checkbox" id="dlg-clear-hexconfig" checked> ${game.i18n.localize("CM.MapManager.ClearAllHexConfigs")}</label></p>`,
      yes: (html) => ({
        terrain:   html.find("#dlg-clear-terrain")[0].checked,
        region:    html.find("#dlg-clear-region")[0].checked,
        tags:      html.find("#dlg-clear-tags")[0].checked,
        hexConfig: html.find("#dlg-clear-hexconfig")[0].checked,
      }),
      no: () => null,
    });
    if (!confirmed) return;
    MM._pendingTerrain   = null;
    MM._pendingRegion    = null;
    MM._pendingTags      = null;
    MM._pendingHexConfig = null;
    if (confirmed.terrain)   MM._sentTerrain   = {};
    if (confirmed.region)    MM._sentRegion    = {};
    if (confirmed.tags)      { MM._sentTags = {}; MM._sentPaths = {}; MM._pendingPaths = null; }
    if (confirmed.hexConfig) MM._sentHexConfig = {};
    MM._isPainting = false;
    const clears = [];
    if (confirmed.terrain)   { clears.push(setSceneFlag("terrainCells", {})); renderTerrainOverlay({}); }
    if (confirmed.region)    { clears.push(setSceneFlag("regionCells",  {})); renderRegionOverlay({});  }
    if (confirmed.tags)      { clears.push(setSceneFlag("tagCells", {}), setSceneFlag("tagPaths", {})); renderTagOverlay({}); }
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
    }, { classes: ["cm-config-dialog-app"], width: 340 }).render(true);
  });
  panel.querySelector("#cm-ie-file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = sanitizeImportedData(JSON.parse(ev.target.result));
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
  _refreshTagList(panel);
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
    opts.map(s => `<option value="${escAttr(s.id)}"${s.id === current ? " selected" : ""}>${escHtml(s.label)}</option>`).join("");
}

function _resetFogStatusDropdown(panel) {
  const sel = panel.querySelector("#cm-fog-status-paint");
  if (sel) sel.value = "";
}

function _refreshTerrainList(panel) {
  const types = getTerrainTypes();
  _setCount(panel, "#cm-terrain-count", Object.keys(types).length);
  panel.querySelector("#cm-terrain-type-list").innerHTML =
    Object.values(types).map(t => _typeRowHTML(t, MM.activeTerrainId)).join("") ||
    `<div class="cm-empty">${game.i18n.localize("CM.MapManager.NoTerrainTypes")}</div>`;
}

function _refreshRegionList(panel) {
  const regions = getRegions();
  _setCount(panel, "#cm-region-count", Object.keys(regions).length);
  panel.querySelector("#cm-region-list").innerHTML =
    Object.values(regions).map(r => _typeRowHTML(r, MM.activeRegionId)).join("") ||
    `<div class="cm-empty">${game.i18n.localize("CM.MapManager.NoRegions")}</div>`;
}

function _setCount(panel, sel, n) {
  const el = panel.querySelector(sel);
  if (el) el.textContent = n;
}

function _refreshTagList(panel) {
  const tags = Object.values(getTagTypes()).sort((a, b) => a.name.localeCompare(b.name));
  _setCount(panel, "#cm-tag-count", tags.length);
  panel.querySelector("#cm-tag-type-list").innerHTML =
    tags.map(t => _typeRowHTML(t, MM.activeTagId)).join("") ||
    `<div class="cm-empty">${game.i18n.localize("CM.MapManager.NoTags")}</div>`;
}

/** Clear the tag selection (and its map highlight) without touching other state. */
function _deselectTag(panel) {
  if (!MM.activeTagId) return;
  MM.activeTagId = null;
  renderTagOverlay();
  _refreshTagList(panel);
}

function _typeRowHTML(item, activeId) {
  const sel = item.id === activeId ? " selected" : "";
  return `
    <div class="cm-type-row${sel}" data-id="${escAttr(item.id)}">
      <span class="cm-type-swatch" style="background:${escAttr(item.color)}"></span>
      <span class="cm-type-name">${escHtml(item.name)}</span>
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
  const inPaintMode = !MM.erasing && !MM.configureMode && (!!MM.activeTerrainId || !!MM.activeRegionId || !!MM.activeTagId || !!MM.activeFogStatusId);
  panel.querySelector("#cm-paint-btn").classList.toggle("active", inPaintMode);
  panel.querySelector("#cm-erase-btn").classList.toggle("active", MM.erasing);
  panel.querySelector("#cm-configure-btn").classList.toggle("active", MM.configureMode);
  panel.querySelector("#cm-erase-options").style.display = MM.erasing ? "grid" : "none";
}

function _refreshActiveLabel(panel) {
  const types   = getTerrainTypes();
  const regions = getRegions();
  const label   = panel.querySelector("#cm-active-label");
  const t  = MM.activeTerrainId && types[MM.activeTerrainId];
  const r  = MM.activeRegionId  && regions[MM.activeRegionId];
  const tg = MM.activeTagId     && getTagTypes()[MM.activeTagId];

  if (MM.configureMode) {
    label.innerHTML = `Mode: <b style="color:#aaddff">${game.i18n.localize("CM.MapManager.ConfigureModeLabel")}</b>`;
  } else if (MM.erasing) {
    const tagWhat = MM.eraseTags && (tg ? `tag "${escHtml(tg.name)}"` : "tags");
    const what = [MM.eraseTerrain && "terrain", MM.eraseRegion && "region", tagWhat, MM.eraseHexConfig && "config"].filter(Boolean).join(" + ") || "nothing";
    label.innerHTML = `Mode: <b style="color:#e07070">${game.i18n.format("CM.MapManager.ErasingLabel", {what})}</b>`;
  } else if (MM.activeFogStatusId) {
    const s = getMapStatusOptions().find(o => o.id === MM.activeFogStatusId);
    label.innerHTML = s
      ? `Mode: Painting status <b style="color:#88aaff">${escHtml(s.label)}</b>`
      : game.i18n.localize("CM.MapManager.SelectHint");
  } else if (t || r || tg) {
    const parts = [];
    if (t)  parts.push(`<b style="color:${escAttr(t.color)}">${escHtml(t.name)}</b>`);
    if (r)  parts.push(`<span style="color:${escAttr(r.color)};border-bottom:2px solid ${escAttr(r.color)}">${escHtml(r.name)}</span>`);
    if (tg) parts.push(`<i class="fa-solid fa-tag" style="color:${escAttr(tg.color)}"></i> <b style="color:${escAttr(tg.color)}">${escHtml(tg.name)}</b>`);
    label.innerHTML = game.i18n.format("CM.MapManager.PaintingLabel", {items: parts.join(" &nbsp;|&nbsp; ")});
  } else {
    label.innerHTML = game.i18n.localize("CM.MapManager.SelectHint");
  }
}

/** Painting auto-shows the GM's Terrain / Region layers (shared Layers state). */
function _ensureVisible(panel) {
  if (!getLayerVisible("gm", "terrain")) setLayerVisible("gm", "terrain", true);
  if (!getLayerVisible("gm", "region"))  setLayerVisible("gm", "region",  true);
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
        <input id="dlg-edit-color" type="color" value="${escAttr(currentColor)}">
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
    }, { classes: ["cm-config-dialog-app"] }).render(true);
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

function _showConfigDialog(title, name, color, data = {}, parentChain = [], currentLabel = null) {
  const tags       = data.tags ?? [];
  const hasName    = name !== null && name !== undefined;
  const isMapLevel = !currentLabel;
  const isHexLevel = !hasName && !!currentLabel;

  // Unwrap encounters from config (handles legacy encounter:{} wrapper), then migrate each
  function _localGetEncounters(cfg) {
    if (!cfg) return [];
    if (Array.isArray(cfg.encounters)) return migrateEncounterArray(cfg.encounters);
    const e = cfg.encounter;
    if (e && (e.uuid || e.die || e.threshold)) return [migrateEncounterEntry({ type: "primary", ...e })];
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

  const tagTypes      = getTagTypes();
  const inheritedTags = parentChain.flatMap(p =>
    (p.config?.tags ?? []).map(id => tagTypes[id]).filter(Boolean)
      .map(t => tagChipHtml(t, { from: p.label }))
  ).join("");

  const nameRow = hasName ? `
    <div class="cm-config-row">
      <label>${game.i18n.localize("CM.Config.Name")} ${_infoBadge("dlg-cfg-info-btn")}</label>
      <input id="dlg-cfg-name" type="text" value="${escHtml(name)}">
    </div>
    <div class="cm-config-row"><label>${game.i18n.localize("CM.Config.Color")}</label>
      <input id="dlg-cfg-color" type="color" value="${escAttr(color ?? "#44aa44")}">
    </div>` : "";

  const hexLinkState = isHexLevel ? {
    name:            data.name            ?? null,
    journalPageUuid: data.journalPageUuid ?? null,
  } : null;

  // Additional sources (map-level config) — per-hex page links / PDF pages.
  // Map sources plus any sources contributed by the hex's tags (Map / Terrain /
  // Region / painted) — per-hex overrides of tag defaults are set here too.
  const hexTagIds  = isHexLevel
    ? [...parentChain.flatMap(p => p.config?.tags ?? []), ...(data.tags ?? [])] : [];
  const hexSources = isHexLevel
    ? [...getAdditionalSources(getMapConfig()), ...tagSourcesFor(hexTagIds)] : [];

  const _initPageLabel = isHexLevel && data.journalPageUuid
    ? (safeFromUuid(data.journalPageUuid)?.name ?? data.name ?? null)
    : null;

  const hexNameRow = isHexLevel ? `
    <div class="cm-config-row cm-config-row--auto-label"><label>${game.i18n.localize("CM.Config.HexName")}</label>
      <div class="cm-hex-link-display">
        <button type="button" class="cm-hex-link-btn" id="dlg-hex-link-btn" title="Link hex journal page">
          <i class="fa-solid fa-link"></i>
        </button>
        <div class="cm-hex-page-display${!_initPageLabel ? " cm-hex-page-unlinked" : ""}">
          <span id="dlg-hex-name-display">${escHtml(_initPageLabel ?? "No page linked")}</span>
          <button type="button" class="cm-hex-open-btn" id="dlg-hex-open-btn" title="Open journal page"${!data.journalPageUuid ? ' style="display:none"' : ''}>
            <i class="fa-solid fa-arrow-up-right-from-square"></i>
          </button>
        </div>
        ${_infoBadge("dlg-hex-info-btn")}
      </div>
    </div>` : "";

  const tagsSection = `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.Tags")}</div>
    ${inheritedTags ? `<div class="cm-tag-list cm-inherited-tags">${inheritedTags}</div>` : ""}
    <div id="dlg-tag-picker">
      ${tagPickerHtml(tags, { placeholder: game.i18n.localize("CM.Config.TagPlaceholder") })}
    </div>`;

  const basicSettingsSection = isMapLevel ? `
    <div class="cm-config-section-title">
      ${game.i18n.localize("CM.Config.BasicSettings")} ${_infoBadge("dlg-basic-info-btn")}
    </div>
    <div class="cm-config-row">
      <label>Region Outline Width</label>
      <input type="number" id="dlg-region-line-width" min="1" max="40" value="${escAttr(data.regionLineWidth ?? 12)}" style="width:60px"> px
    </div>
  ` : "";

  const journalSection = isMapLevel ? `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.HexJournal")}</div>
    <div class="cm-config-row cm-journal-row">
      <label>${game.i18n.localize("CM.Config.HexJournalLabel")}</label>
      <div class="cm-journal-input-group">
        <div class="cm-journal-picker-row">
          <input id="dlg-hex-journal-uuid" type="text" placeholder="JournalEntry.XXXXXXXX"
            value="${escHtml(data.hexJournalId ?? '')}">
          <button id="dlg-hex-journal-browse" class="cm-journal-pick-btn" type="button"
            title="Browse journals"><i class="fa-solid fa-magnifying-glass"></i></button>
          <button id="dlg-hex-journal-new" class="cm-journal-pick-btn cm-journal-pick-btn--new" type="button"
            title="Create new journal"><i class="fa-solid fa-plus"></i></button>
        </div>
        <span id="dlg-hex-journal-name" class="cm-journal-resolve"></span>
      </div>
    </div>
    ${sourcesSectionHtml(getAdditionalSources(data))}
` : "";

  // Fog States: reusable opacity/color/striping presets a Location Status
  // picks via its "Fog" dropdown. Kept as a live, mutable array for the
  // lifetime of this dialog — the edit/add/delete controls (bound in
  // render() below) mutate it directly and re-render the list + every
  // Location Status <select>'s options from it; only committed to the scene
  // flag when the outer Save button fires (result.data.fogStates below).
  let fogStatesData = foundry.utils.deepClone(data.fogStates ?? DEFAULT_FOG_STATES);

  function _fogStateOptionsHtml(selectedId) {
    return fogStatesData.map(fs =>
      `<option value="${escHtml(fs.id)}" ${fs.id === selectedId ? "selected" : ""}>${escHtml(fs.label)}</option>`
    ).join("");
  }

  const fogSection = isMapLevel ? `
    <div class="cm-config-section-title">Fog of War ${_infoBadge("dlg-fog-info-btn")}</div>
    <div class="cm-config-row">
      <label>Enable Fog of War</label>
      <input type="checkbox" id="dlg-fog-enabled" ${data.fogEnabled ? "checked" : ""}>
    </div>
    <div class="cm-config-row cm-fog-opacity-row">
      <label>GM Opacity</label>
      <div class="cm-fog-opacity-group">
        <input type="range"  id="dlg-fog-gm-opacity-slider" min="0" max="100" value="${escAttr(data.fogGmOpacity ?? 50)}">
        <input type="number" id="dlg-fog-gm-opacity-input"  min="0" max="100" value="${escAttr(data.fogGmOpacity ?? 50)}" class="cm-fog-opacity-input">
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
      <input type="color" id="dlg-fog-color" value="${escAttr(data.fogOverlayColor ?? "#000000")}">
    </div>
    <div id="dlg-fog-image-row" class="cm-config-row"${data.fogOverlayType !== "image" ? ' style="display:none"' : ""}>
      <label>Image</label>
      <div class="cm-fog-image-group">
        <input type="text" id="dlg-fog-image" value="${escHtml(data.fogOverlayImage ?? "")}" placeholder="path/to/image.png">
        <button type="button" id="dlg-fog-image-browse" title="Browse files"><i class="fa-solid fa-folder-open"></i></button>
      </div>
    </div>
  ` : "";

  const _fogStateRowHtml = (fs) => `
    <div class="cm-fogstate-row" data-id="${escHtml(fs.id)}">
      <span class="cm-status-drag-handle" title="Drag to reorder">⠿</span>
      <span class="cm-fogstate-name">${escHtml(fs.label)}</span>
      <span class="cm-fogstate-detail">${escHtml(fs.opacity)}%${fs.striped ? " · striped" : ""}${fs.color?.enabled ? " · color" : ""}</span>
      <button class="cm-fogstate-edit" type="button" title="${game.i18n.localize("CM.Config.Edit")}"><i class="fa-solid fa-pen"></i></button>
      <button class="cm-fogstate-delete" type="button" title="${game.i18n.localize("CM.Config.Delete")}"><i class="fa-solid fa-trash"></i></button>
    </div>`;

  const fogStatesSection = isMapLevel ? `
    <div class="cm-config-section-title">${game.i18n.localize("CM.Config.FogStates")} ${_infoBadge("dlg-fogstates-info-btn")}</div>
    <div id="dlg-fogstate-list" class="cm-fogstate-list">${fogStatesData.map(_fogStateRowHtml).join("")}</div>
    <div class="cm-status-add-row">
      <div class="cm-status-add-top">
        <input id="dlg-fogstate-new" type="text"
          placeholder="${game.i18n.localize("CM.Config.FogStateNewPlaceholder")}" maxlength="32">
        <button id="dlg-fogstate-add" type="button" class="cm-status-add-btn">+</button>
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
        <select class="cm-status-fogstate" title="Fog">${_fogStateOptionsHtml(s.fogStateId)}</select>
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
               value="${escAttr(data.visionDistance ?? 1)}" class="cm-vision-distance-input">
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
        value="${escAttr(data.movementCost ?? 1)}" style="width:60px"
        title="${game.i18n.localize("CM.Config.MovementCostTitle")}">
    </div>
    <div class="cm-config-section-title">Overland Vision</div>
    <div class="cm-config-row">
      <label>Vision Distance</label>
      <input type="number" id="dlg-terrain-vision-distance" min="0" max="20"
             value="${escAttr(data.visionDistance ?? 1)}" class="cm-vision-distance-input">
    </div>
    <div class="cm-config-row">
      <label>Obstruction Tier</label>
      <input type="number" id="dlg-terrain-obstruction-tier" min="0" max="99"
             value="${escAttr(data.obstructionTier ?? 0)}" class="cm-vision-distance-input">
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
      <button type="button" class="cm-config-tab active" data-tab="basic">Basic</button>
      <button type="button" class="cm-config-tab" data-tab="fog">Fog Overlay</button>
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
      ${fogStatesSection}
      ${statusOptionsSection}
      ${overlandVisionSection}
    </div>
  </div>`
    : `<div class="cm-config-dialog">
    ${nameRow}
    ${hexNameRow}
    ${isHexLevel ? entitySourcesHtml(hexSources, data.sources) : ""}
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

  return foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app"],
    window:   { title, resizable: true },
    position: { width: 728, height: 620 },
    content,
    buttons: [
      {
        action: "save",
        icon:   '<i class="fa-solid fa-check"></i>',
        label:  game.i18n.localize("CM.Config.Save"),
        default: true,
        callback: (event, button, dialog) => {
            const el = dialog.element;
            const tList = readTagPicker(el.querySelector("#dlg-tag-picker"));
            const overrideChecked = isMapLevel
              ? true : (el.querySelector("#dlg-enc-override")?.checked ?? false);
            const encounters = readEncounterRows(el.querySelector("#dlg-enc-list"))
              .filter(enc => {
                if (!isMapLevel && !overrideChecked && enc.primary === true) return false;
                return true;
              })
              .map(enc => {
                if (!isMapLevel && enc.primary === true) return { ...enc, override: true };
                return enc;
              });
            const result = { data: { tags: tList, encounters } };
            if (isMapLevel) {
              result.data.regionLineWidth = Math.max(1, Math.min(40, parseInt(el.querySelector("#dlg-region-line-width")?.value) || 12));
              const journalUuid = el.querySelector("#dlg-hex-journal-uuid")?.value.trim();
              if (journalUuid) result.data.hexJournalId = journalUuid;
              else delete result.data.hexJournalId;
              result.data.additionalSources = readSources(el);
              const statusRows = [...el.querySelectorAll("#dlg-status-list .cm-status-row")];
              const statusOpts = statusRows.map((r, idx) => {
                const opt = {
                  id:         r.dataset.id,
                  label:      r.querySelector(".cm-status-label")?.value.trim() || "Status",
                  fogStateId: r.querySelector(".cm-status-fogstate")?.value || fogStatesData[0]?.id,
                };
                if (idx === 0) opt.default = true; // first in list is always the default
                return opt;
              }).filter(s => s.id && s.label);
              result.data.statusOptions   = statusOpts.length ? statusOpts : DEFAULT_STATUS_OPTIONS;
              result.data.fogStates       = fogStatesData;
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
              if (hexLinkState.journalPageUuid !== null) result.data.journalPageUuid = hexLinkState.journalPageUuid;
              if (hexSources.length) result.data.sources = readEntitySources(el, data.sources);
              else if (data.sources) result.data.sources = data.sources;
            }
            return result;
          },
        },
        {
          action: "cancel",
          icon:     '<i class="fa-solid fa-times"></i>',
          label:    game.i18n.localize("CM.Config.Cancel"),
          callback: () => null,
        },
      ],
      rejectClose: false,
      render: (event, dialog) => {
        const el = dialog.element;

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
            const freq = eventTypeLabel(inheritedPrimary.eventType ?? inheritedPrimary.frequency ?? "daily");
            const det  = [inheritedPrimary.die, inheritedPrimary.threshold].filter(Boolean).join(" / ");
            ipEl.innerHTML = `<div class="cm-enc-inherited-row">
              <span class="cm-enc-inherited-label">${game.i18n.format("CM.Config.InheritedFrom", {from: escHtml(inheritedPrimary.inheritedFrom)})}</span>
              <span class="cm-enc-inherited-detail">${det ? `${escHtml(det)} · ` : ""}${escHtml(freq)}</span>
            </div>`;
          } else {
            ipEl.innerHTML = `<div class="cm-enc-inherited-row cm-enc-no-inherit">${game.i18n.localize("CM.Config.NoInheritedPrimary")}</div>`;
          }
        }

        // ── Encounter row factory (delegates to shared module) ────────────────
        const _rowOpts = { listEl, isMapLevel, allowPerTurn: false };


        // ── Populate initial list ────────────────────────────────────────────
        function populateList(isOverrideChecked) {
          if (!listEl) return;
          listEl.innerHTML = "";
          for (const enc of thisEncounters) {
            if (enc.primary === true && !isMapLevel && !isOverrideChecked) continue;
            listEl.appendChild(makeEncounterRow(enc, _rowOpts));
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

        addBtn?.addEventListener("click", () => showAddEncounterDialog(_rowOpts));

        // ── Tag picker ───────────────────────────────────────────────────────
        const tagPickerEl = el.querySelector("#dlg-tag-picker");
        if (tagPickerEl) bindTagPicker(tagPickerEl);

        // ── Journal resolve ──────────────────────────────────────────────────
        const journalInput = el.querySelector("#dlg-hex-journal-uuid");
        const journalName  = el.querySelector("#dlg-hex-journal-name");
        function resolveJournalName() {
          if (!journalInput || !journalName) return;
          const v = journalInput.value.trim();
          if (!v) { journalName.textContent = ""; journalName.className = "cm-journal-resolve"; return; }
          const name = journalRefName(v);   // works for not-yet-loaded compendium journals too
          journalName.textContent = name
            ? `✓ ${name}${isCompendiumRef(v) ? ` (${game.i18n.localize("CM.Journal.Compendium")})` : ""}`
            : game.i18n.localize("CM.Config.HexJournalNotFound");
          journalName.className = `cm-journal-resolve ${name ? "cm-journal-found" : "cm-journal-error"}`;
          if (name && isCompendiumRef(v)) loadJournalDoc(v);   // warm the cache for the hex page picker
        }
        journalInput?.addEventListener("input", resolveJournalName);
        // Drag a journal from the sidebar or a compendium onto the field.
        journalInput?.addEventListener("dragover", (e) => e.preventDefault());
        journalInput?.addEventListener("drop", (e) => {
          e.preventDefault();
          let dd = null;
          try { dd = JSON.parse(e.dataTransfer?.getData("text/plain") ?? "{}"); } catch { return; }
          if (dd?.type !== "JournalEntry" || !dd.uuid) return;
          journalInput.value = isCompendiumRef(dd.uuid) ? dd.uuid : dd.uuid.split(".").pop();
          resolveJournalName();
        });
        resolveJournalName();

        // ── Journal browse/create buttons ────────────────────────────────────
        el.querySelector("#dlg-hex-journal-browse")?.addEventListener("click", (e) => {
          e.stopPropagation();
          openJournalEntryPicker(e.currentTarget, ({ ref }) => {
            journalInput.value = ref;
            resolveJournalName();
          });
        });

        el.querySelector("#dlg-hex-journal-new")?.addEventListener("click", () => {
          foundry.applications.api.DialogV2.wait({
            classes: ["cm-config-dialog-app"],
            window:   { title: "Create New Journal" },
            position: { width: 320 },
            content: `
              <div class="cm-em-edit-form">
                <div class="cm-em-edit-row">
                  <label>Journal Name</label>
                  <input id="dlg-new-jname" type="text" placeholder="My Journal…">
                </div>
              </div>`,
            buttons: [
              {
                action: "create",
                icon: '<i class="fa-solid fa-plus"></i>', label: "Create",
                default: true,
                callback: async (event, button, dialog) => {
                  const name = dialog.element.querySelector("#dlg-new-jname")?.value.trim();
                  if (!name) return;
                  const journal = await JournalEntry.create({ name, ownership: { default: 0 } });
                  if (journal) { journalInput.value = journal.id; resolveJournalName(); }
                },
              },
              {
                action: "cancel",
                icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel",
                callback: () => null,
              },
            ],
            rejectClose: false,
          });
        });

        // ── Additional sources ───────────────────────────────────────────────
        if (isMapLevel) bindSourcesSection(el);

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
            <select class="cm-status-fogstate" title="Fog">${_fogStateOptionsHtml(fogStatesData[0]?.id)}</select>
            <button class="cm-status-delete" type="button" title="Remove">×</button>`;
          _bindStatusRow(row);
          statusList.appendChild(row);
          _updateStatusTierIndicators();
          if (inp) inp.value = "";
        });

        el.querySelector("#dlg-status-restore")?.addEventListener("click", () => {
          if (!statusList) return;
          // Restoring built-in default statuses only makes sense if the fog
          // states they reference ("hidden"/"revealed") also exist, so reset
          // Fog States back to defaults at the same time.
          fogStatesData = foundry.utils.deepClone(DEFAULT_FOG_STATES);
          _renderFogStateList();
          statusList.innerHTML = DEFAULT_STATUS_OPTIONS.map((s, i) =>
            `<div class="cm-status-row" data-id="${escHtml(s.id)}">
              <span class="cm-status-drag-handle" title="Drag to reorder">⠿</span>
              <span class="cm-status-tier-indicator">${i === DEFAULT_STATUS_OPTIONS.length - 1 ? "↓" : "│"}</span>
              <input class="cm-status-label" type="text" value="${escHtml(s.label)}" maxlength="32">
              <select class="cm-status-fogstate" title="Fog">${_fogStateOptionsHtml(s.fogStateId)}</select>
              <button class="cm-status-delete" type="button" title="Remove">×</button>
            </div>`
          ).join("");
          statusList.querySelectorAll(".cm-status-row").forEach(_bindStatusRow);
        });

        // ── Fog States CRUD ───────────────────────────────────────────────────
        const fogStateList = el.querySelector("#dlg-fogstate-list");

        function _refreshStatusFogSelects() {
          statusList?.querySelectorAll(".cm-status-fogstate").forEach(sel => {
            const prev = sel.value;
            const keep = fogStatesData.some(fs => fs.id === prev) ? prev : fogStatesData[0]?.id;
            sel.innerHTML = _fogStateOptionsHtml(keep);
          });
        }

        function _renderFogStateList() {
          if (!fogStateList) return;
          fogStateList.innerHTML = fogStatesData.map(_fogStateRowHtml).join("");
          fogStateList.querySelectorAll(".cm-fogstate-row").forEach(_bindFogStateRow);
        }

        // Fog States have no functional ordering (they're referenced by id,
        // not position) — this is purely so the GM can arrange the list/
        // dropdown order to their preference, same drag mechanics as the
        // Location Status list above.
        let _draggedFogStateRow = null;

        function _reorderFogStatesFromDom() {
          if (!fogStateList) return;
          const order = [...fogStateList.querySelectorAll(".cm-fogstate-row")].map(r => r.dataset.id);
          fogStatesData.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        }

        function _bindFogStateRow(row) {
          const id = row.dataset.id;

          row.querySelector(".cm-status-drag-handle")?.addEventListener("mousedown", () => {
            row.draggable = true;
          });

          row.addEventListener("dragstart", (e) => {
            _draggedFogStateRow = row;
            e.dataTransfer.effectAllowed = "move";
            setTimeout(() => row.classList.add("cm-status-dragging"), 0);
          });

          row.addEventListener("dragend", () => {
            row.draggable = false;
            row.classList.remove("cm-status-dragging");
            fogStateList?.querySelectorAll(".cm-fogstate-row").forEach(r =>
              r.classList.remove("cm-status-drag-above", "cm-status-drag-below")
            );
            _draggedFogStateRow = null;
          });

          row.addEventListener("dragover", (e) => {
            e.preventDefault();
            fogStateList?.querySelectorAll(".cm-fogstate-row").forEach(r =>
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
            if (!_draggedFogStateRow || _draggedFogStateRow === row) return;
            const rect = row.getBoundingClientRect();
            if (e.clientY < rect.top + rect.height / 2) {
              fogStateList.insertBefore(_draggedFogStateRow, row);
            } else {
              row.after(_draggedFogStateRow);
            }
            _reorderFogStatesFromDom();
          });

          row.querySelector(".cm-fogstate-edit")?.addEventListener("click", () => {
            const fs = fogStatesData.find(f => f.id === id);
            if (fs) _openFogStateEditDialog(fs);
          });
          row.querySelector(".cm-fogstate-delete")?.addEventListener("click", () => {
            if (fogStatesData.length <= 1) {
              ui.notifications.warn(game.i18n.localize("CM.Config.FogStateDeleteLast"));
              return;
            }
            let reassigned = 0;
            statusList?.querySelectorAll(".cm-status-fogstate").forEach(sel => {
              if (sel.value === id) reassigned++;
            });
            fogStatesData = fogStatesData.filter(f => f.id !== id);
            _renderFogStateList();
            // Rebuilds every Location Status select's options; any row that
            // was pointing at the just-deleted state falls back to the new
            // first remaining Fog State (see _refreshStatusFogSelects above).
            _refreshStatusFogSelects();
            if (reassigned) {
              ui.notifications.warn(game.i18n.format("CM.Config.FogStateReassigned", { n: reassigned }));
            }
          });
        }

        _renderFogStateList();

        el.querySelector("#dlg-fogstate-add")?.addEventListener("click", () => {
          const inp   = el.querySelector("#dlg-fogstate-new");
          const label = inp?.value.trim();
          if (!label) return;
          const slug = label.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
          const id   = (slug && !fogStatesData.some(f => f.id === slug)) ? slug : foundry.utils.randomID(6);
          fogStatesData.push({
            id, label, opacity: 100, striped: false,
            color: { enabled: false, hex: "#000000", opacity: 50 },
          });
          _renderFogStateList();
          _refreshStatusFogSelects();
          if (inp) inp.value = "";
        });

        function _openFogStateEditDialog(fogState) {
          const colorShown = fogState.color?.enabled ? "" : ' style="display:none"';
          const fsContent = `
            <div class="cm-config-row">
              <label>${game.i18n.localize("CM.Config.Name")}</label>
              <input id="dlg-fs-name" type="text" value="${escHtml(fogState.label)}" maxlength="32">
            </div>
            <div class="cm-config-row cm-fog-opacity-row">
              <label>${game.i18n.localize("CM.Config.FogStateOpacity")}</label>
              <div class="cm-fog-opacity-group">
                <input type="range"  id="dlg-fs-opacity-slider" min="0" max="100" value="${escAttr(fogState.opacity)}">
                <input type="number" id="dlg-fs-opacity-input"  min="0" max="100" value="${escAttr(fogState.opacity)}" class="cm-fog-opacity-input">
                <span>%</span>
              </div>
            </div>
            <div class="cm-config-row">
              <label>${game.i18n.localize("CM.Config.FogStateStriped")}</label>
              <input id="dlg-fs-striped" type="checkbox" ${fogState.striped ? "checked" : ""}>
            </div>
            <div class="cm-config-row">
              <label>${game.i18n.localize("CM.Config.FogStateColorEnable")}</label>
              <input id="dlg-fs-color-enabled" type="checkbox" ${fogState.color?.enabled ? "checked" : ""}>
            </div>
            <div id="dlg-fs-color-row" class="cm-config-row"${colorShown}>
              <label>${game.i18n.localize("CM.Config.Color")}</label>
              <input type="color" id="dlg-fs-color" value="${escAttr(fogState.color?.hex ?? "#000000")}">
            </div>
            <div id="dlg-fs-color-opacity-row" class="cm-config-row cm-fog-opacity-row"${colorShown}>
              <label>${game.i18n.localize("CM.Config.FogStateColorOpacity")}</label>
              <div class="cm-fog-opacity-group">
                <input type="range"  id="dlg-fs-color-opacity-slider" min="0" max="100" value="${escAttr(fogState.color?.opacity ?? 50)}">
                <input type="number" id="dlg-fs-color-opacity-input"  min="0" max="100" value="${escAttr(fogState.color?.opacity ?? 50)}" class="cm-fog-opacity-input">
                <span>%</span>
              </div>
            </div>`;

          foundry.applications.api.DialogV2.wait({
            classes: ["cm-config-dialog-app"],
            window:   { title: fogState.label },
            position: { width: 360 },
            content:  fsContent,
            buttons: [
              {
                action: "save",
                icon:   '<i class="fa-solid fa-check"></i>',
                label:  game.i18n.localize("CM.Config.Save"),
                default: true,
                callback: (event, button, dialog) => {
                  const dEl = dialog.element;
                  fogState.label   = dEl.querySelector("#dlg-fs-name")?.value.trim() || fogState.label;
                  fogState.opacity = Math.max(0, Math.min(100, parseInt(dEl.querySelector("#dlg-fs-opacity-input")?.value) || 0));
                  fogState.striped = dEl.querySelector("#dlg-fs-striped")?.checked ?? false;
                  fogState.color = {
                    enabled: dEl.querySelector("#dlg-fs-color-enabled")?.checked ?? false,
                    hex:     dEl.querySelector("#dlg-fs-color")?.value ?? "#000000",
                    opacity: Math.max(0, Math.min(100, parseInt(dEl.querySelector("#dlg-fs-color-opacity-input")?.value) || 0)),
                  };
                  _renderFogStateList();
                  _refreshStatusFogSelects();
                },
              },
              {
                action: "cancel",
                icon:   '<i class="fa-solid fa-times"></i>',
                label:  game.i18n.localize("CM.Config.Cancel"),
                callback: () => null,
              },
            ],
            rejectClose: false,
            render: (ev, dialog) => {
              const dEl = dialog.element;
              const sync = (sliderSel, inputSel) => {
                const s = dEl.querySelector(sliderSel), i = dEl.querySelector(inputSel);
                s?.addEventListener("input", () => { if (i) i.value = s.value; });
                i?.addEventListener("input", () => {
                  const clamped = Math.max(0, Math.min(100, parseInt(i.value) || 0));
                  i.value = clamped;
                  if (s) s.value = clamped;
                });
              };
              sync("#dlg-fs-opacity-slider", "#dlg-fs-opacity-input");
              sync("#dlg-fs-color-opacity-slider", "#dlg-fs-color-opacity-input");
              const colorEnabledCb = dEl.querySelector("#dlg-fs-color-enabled");
              colorEnabledCb?.addEventListener("change", () => {
                dEl.querySelector("#dlg-fs-color-row").style.display         = colorEnabledCb.checked ? "" : "none";
                dEl.querySelector("#dlg-fs-color-opacity-row").style.display = colorEnabledCb.checked ? "" : "none";
              });
            },
          });
        }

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
          const fp = new FilePicker({
            type:     "image",
            current:  el.querySelector("#dlg-fog-image")?.value ?? "",
            callback: (path) => {
              const inp = el.querySelector("#dlg-fog-image");
              if (inp) inp.value = path;
            },
          });
          // Lift above the parent Map Config / Hex Config DialogV2.
          Hooks.once("renderFilePicker", (app, html) => {
            if (app !== fp) return;
            const root = (html instanceof HTMLElement ? html : html[0])?.closest?.(".app, .application");
            if (root) liftAbove(root, 10);
          });
          fp.render(true);
        });

        // ── Hex journal link button ──────────────────────────────────────────
        if (isHexLevel) {
          const linkBtn  = el.querySelector("#dlg-hex-link-btn");
          const namSpan  = el.querySelector("#dlg-hex-name-display");
          const dispDiv  = namSpan?.closest(".cm-hex-page-display");
          const openBtn  = el.querySelector("#dlg-hex-open-btn");

          openBtn?.addEventListener("click", () => {
            const page = hexLinkState.journalPageUuid
              ? safeFromUuid(hexLinkState.journalPageUuid) : null;
            if (page) page.parent?.sheet?.render(true);
          });

          linkBtn?.addEventListener("click", () => {
            _showDlgHexPicker(linkBtn, (linked) => {
              hexLinkState.name            = linked.name;
              hexLinkState.journalPageUuid = linked.journalPageUuid;
              const page  = linked.journalPageUuid ? safeFromUuid(linked.journalPageUuid) : null;
              const label = page?.name ?? linked.name ?? null;
              if (namSpan) namSpan.textContent = label ?? "No page linked";
              dispDiv?.classList.toggle("cm-hex-page-unlinked", !label);
              if (openBtn) openBtn.style.display = linked.journalPageUuid ? "" : "none";
            });
          });
        }

        // ── Info badge bindings ────────────────────────────────────────────────
        const _INFO = {
          "dlg-basic-info-btn": `
            <p><strong>Basic Settings</strong></p>
            <ul>
              <li><strong>Journal UUID</strong> — Select a journal to act as the information source for the various hex locations on this map.</li>
              <li><strong>Additional Sources</strong> — Extra Journal or PDF sources. Each one adds its own tab to the Campaign Overview Location tab; link pages (Journal) or set page ranges (PDF) per hex from that tab or the Hex Config.</li>
              <li><strong>Tags</strong> — Tags applied to every hex on the map. Pick an existing tag or type a new name to create one. A tag's mechanics (edit it from the Tags list) apply to every hex it reaches.</li>
              <li><strong>Encounter Tables</strong> — Define encounter tables at the Map level. These can be overridden at more specific levels (Map → Terrain → Region → Hex).</li>
            </ul>`,
          "dlg-fog-info-btn": `
            <p><strong>Fog Overlay</strong></p>
            <ul>
              <li><strong>Enable Fog of War</strong> — Whether an overlay hides the map from the players.</li>
              <li><strong>GM Opacity</strong> — How much of the overlay is visible to the GM and how much is transparent.</li>
              <li><strong>Overlay Type</strong> — Color / Image.
                <ul>
                  <li>Determines whether the fog overlay is a flat color or an image selected by the GM (usually a blank copy of the map).</li>
                </ul>
              </li>
              <li><strong>Location Status</strong> — A list of statuses individual hexes might have, and their order of priority.
                <ul>
                  <li><em>Note:</em> the order of the status types is important. Automatic state changes will not override a status that is further down the list. So Hidden → Discovered → Visited → Explored (or a custom variation) is important in determining how statuses are applied from the vision mode.</li>
                  <li><strong>Fog</strong> — Which Fog State (see below) hexes with this status use.</li>
                </ul>
              </li>
              <li><strong>Vision Mode</strong> — Manual / Auto: Basic / Auto: Terrain.
                <ul>
                  <li><strong>Manual</strong> — All Location statuses must be set by the GM. Moving the token around the map does not modify Location Status.</li>
                  <li><strong>Auto: Basic</strong> — Simple vision.
                    <ul>
                      <li><strong>Vision Distance</strong> — How many hexes are revealed as the token moves around the map.</li>
                      <li><strong>Vision Status Change</strong> — Which status to set hexes revealed by the token's vision to.</li>
                      <li><strong>Entered Cell Status</strong> — What status to set a hex to when a token enters it for the first time.</li>
                    </ul>
                  </li>
                  <li><strong>Auto: Terrain</strong> — A more advanced vision mode. Vision and restrictions are set by the specific terrain the token enters.</li>
                </ul>
              </li>
            </ul>`,
          "dlg-fogstates-info-btn": `
            <p><strong>Fog States</strong></p>
            <ul>
              <li>Reusable fog presets that Location Statuses pick via their "Fog" dropdown.</li>
              <li><strong>Fog Opacity</strong> — How opaque the fog overlay is for players on hexes using this state. 100% fully hides the map; 0% is fully revealed. The GM's own "GM Opacity" slider above further dims the GM's view on top of this, so relative differences between states stay visible to the GM.</li>
              <li><strong>Striped</strong> — Renders the fog as an alternating pattern instead of a solid fill.</li>
              <li><strong>Color Overlay</strong> — An optional secondary tint with its own independent opacity, applied even on a state with 0% Fog Opacity (e.g. a fully-revealed hex can still carry a color tint).</li>
              <li>Render order for every hex is fixed: Fog Overlay → Striping → Color.</li>
            </ul>`,
          "dlg-cfg-info-btn": currentLabel === "Terrain" ? `
            <p><strong>Configure Terrain Information</strong></p>
            <ul>
              <li><strong>Name</strong> — Name of the terrain (Grass, Hills, Meadow…).</li>
              <li><strong>Color</strong> — Color used as an overlay on the map when the terrain overlay is enabled.</li>
              <li><strong>Movement Cost</strong> — How much of the party's movement is consumed to <strong>ENTER</strong> the hex.</li>
              <li><strong>Overland Vision</strong> — These settings only matter when Vision Mode "Auto: Terrain" is selected in Map Config → Fog.
                <ul>
                  <li><strong>Vision Distance</strong> — How many hexes are revealed when a party token enters a new hex.</li>
                  <li><strong>Obstruction Tier</strong> — Catch-all vision blocker. When a token enters a new hex, they reveal additional hexes up to their vision distance, but any hexes with a higher obstruction tier than the current one block vision. <em>E.g.</em> Plains (vision 6, obstruction 0) cannot see past Forest (obstruction 1), but a Mountain (vision 6, obstruction 6) can see over that same forest.</li>
                </ul>
              </li>
              <li><strong>Tags</strong> — Tags applied to every hex of this terrain. Pick an existing tag or type a new name to create one.</li>
              <li><strong>Encounter Tables</strong> — See the "Add Encounter Entry" badge for details.</li>
            </ul>` : `
            <p><strong>Configure Region Information</strong></p>
            <p>Regions are primarily organisational in nature and can be used for drawing political borders (The Great Kingdom), creating named areas (The Southern Forest), or any other grouped idea that might not be specifically tied to a terrain type.</p>
            <ul>
              <li><strong>Name</strong> — Name of the region (The Great Wood, The Kingdom of Elk, Camelot…).</li>
              <li><strong>Color</strong> — Color used as an outline of the hexes within the region, when the region overlay is enabled.</li>
              <li><strong>Encounter Tables</strong> — See the "Add Encounter Entry" badge for details.</li>
            </ul>`,
          "dlg-hex-info-btn": `
            <p><strong>Hex Configuration</strong></p>
            <ul>
              <li><strong>Hex Name / Link</strong> — Click to search your Hex Journal for a location page. (The Hex Journal is set in the Map Config section of the manager.)</li>
              <li><strong>Tags</strong> — Tags on this hex. This is the same tag set painted with the Tags brush.</li>
              <li><strong>Encounter Tables</strong> — See the "Add Encounter Entry" badge for details.</li>
            </ul>`,
        };
        for (const [id, html] of Object.entries(_INFO)) {
          el.querySelector(`#${id}`)?.addEventListener("click", (e) => {
            e.stopPropagation();
            showInfoPopup(e.currentTarget, html);
          });
        }
      },
  });
}

// ── Hex page picker for config dialog ─────────────────────────────────────────

function _closeDlgPicker() {
  document.getElementById("cm-dlg-hex-picker")?.remove();
}

async function _showDlgHexPicker(anchorBtn, onSelect) {
  _closeDlgPicker();

  const cfg       = getMapConfig();
  const journalId = cfg?.hexJournalId;
  if (!journalId) {
    ui.notifications?.warn("No Map Config Journal configured. Set one in Map Config.");
    return;
  }

  // Compendium journals load on demand; world journals resolve immediately.
  const journal = await loadJournalDoc(journalId);
  const locked  = isRefLocked(journalId);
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
      <button class="cm-lv-picker-new-btn" id="cm-dlg-picker-new-btn"
        title="${escAttr(locked ? game.i18n.localize("CM.Journal.CreateLocked") : "Create new hex page")}" ${locked ? "disabled" : ""}>
        <i class="fa-solid ${locked ? "fa-lock" : "fa-plus"}"></i>
      </button>
    </div>
    <div class="cm-lv-picker-create-row" id="cm-dlg-picker-create-row" style="display:none">
      <input class="cm-lv-picker-new-input cm-lv-picker-new-num" id="cm-dlg-picker-new-num" placeholder="Hex #" type="text" autocomplete="off">
      <input class="cm-lv-picker-new-input" id="cm-dlg-picker-new-name" placeholder="Hex Name" type="text" autocomplete="off">
      <button class="cm-lv-picker-new-confirm" id="cm-dlg-picker-new-confirm" title="Create page">
        <i class="fa-solid fa-check"></i>
      </button>
    </div>
    <div class="cm-lv-picker-list" id="cm-dlg-picker-list">${itemsHtml}</div>`;

  const rect = anchorRect(anchorBtn);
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
    if (newBtn.disabled) return;   // locked compendium — no new pages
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
  // Hex-level tags are the painted tag layer, not part of the hex record.
  const cfg     = { ...(getHexConfigs()[key] ?? {}), tags: getHexTagIds(i, j) };
  const parents = _getParentConfigs(i, j);
  const result  = await _showConfigDialog(game.i18n.format("CM.Config.HexConfigTitle", {i, j}), null, null, cfg, parents, "Hex");
  if (result === null) return;
  const all      = foundry.utils.deepClone(getHexConfigs());
  const { tags: hexTags, ...d } = result.data;
  await setHexTagIds(i, j, hexTags ?? []);
  // Preserve fields not managed by the config dialog
  const existing = all[key] ?? {};
  const merged   = { ...d };
  for (const f of ["partyStatus", "notes"]) {
    if (existing[f] !== undefined) merged[f] = existing[f];
  }
  const hasEnc         = merged.encounters?.length > 0;
  const hasPartyStatus = merged.partyStatus && Object.values(merged.partyStatus).some(v => v != null);
  const isEmpty = !merged.name && !hasEnc
    && !merged.hexNumber && !hasPartyStatus
    && !merged.journalPageUuid && !merged.notes?.length
    && !Object.values(merged.sources ?? {}).some(v => v?.pageUuid || v?.pdfPages);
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

async function _deleteTag(id, panel) {
  const tag = getTagTypes()[id];
  if (!tag) return;
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window:  { title: game.i18n.localize("CM.Tags.DeleteTitle") },
    content: `<p>${game.i18n.format("CM.Tags.DeleteConfirm", { name: escHtml(tag.name) })}</p>`,
    rejectClose: false,
  });
  if (!confirmed) return;
  await deleteTag(id);
  _refreshTagList(panel);
  _refreshModeButtons(panel);
  _refreshActiveLabel(panel);
  renderTagOverlay();
}

// ── Drag to move panel ────────────────────────────────────────────────────────

// _makeDraggable → imported from utils.js as makeDraggable

// ── Import / Export helpers ───────────────────────────────────────────────────

function _ieGetSelections(panel) {
  const sel = { mapConfig: {}, terrain: {}, region: {}, tags: {} };
  panel.querySelectorAll(".cm-ie-check").forEach(cb => {
    if (!sel[cb.dataset.section]) sel[cb.dataset.section] = {};
    sel[cb.dataset.section][cb.dataset.field] = cb.checked;
  });
  return sel;
}

// Tag references are exported as tag *names* (not scene-local ids) so a file
// can be imported into any scene; import maps names back to ids, creating
// definitions as needed. Pre-tag-definition exports already hold names.
function _ieBuildExportData(sourceMapConfig, sourceTerrainTypes, sourceRegions, sel, sourceTagTypes = {}) {
  const out = { version: 1, source: "sandbox-campaign-manager" };
  const tagTypes = sourceTagTypes ?? {};
  const _tagNames = (ids) => (ids ?? []).map(id => tagTypes[id]?.name).filter(Boolean);

  // Tag definitions
  if (sel.tags?.definitions) {
    out.tagTypes = Object.values(tagTypes).map(t => ({ name: t.name, color: t.color, data: t.data ?? {} }));
  }

  // Map Config
  const mc = sourceMapConfig ?? {};
  const mcOut = {};
  if (sel.mapConfig.hexJournalId) mcOut.hexJournalId = mc.hexJournalId ?? null;
  if (sel.mapConfig.hexJournalId && mc.additionalSources) mcOut.additionalSources = mc.additionalSources;
  if (sel.mapConfig.tags)         mcOut.tags         = _tagNames(mc.tags);
  if (sel.mapConfig.encounters)   mcOut.encounters   = mc.encounters ?? [];
  if (sel.mapConfig.statusOptions) mcOut.statusOptions = mc.statusOptions ?? [];
  if (sel.mapConfig.fog) {
    mcOut.fogEnabled      = mc.fogEnabled ?? false;
    mcOut.fogGmOpacity    = mc.fogGmOpacity ?? 0;
    mcOut.fogOverlayType  = mc.fogOverlayType ?? "color";
    mcOut.fogOverlayColor = mc.fogOverlayColor ?? "#000000";
    mcOut.fogOverlayImage = mc.fogOverlayImage ?? "";
    mcOut.fogStates       = mc.fogStates ?? DEFAULT_FOG_STATES;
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
        tags:            _tagNames(t.data?.tags),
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
      entry.data  = { tags: _tagNames(r.data?.tags) };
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

  // ── Tags ─────────────────────────────────────────────────────────────────────
  // Definitions merge by name (never cleared — painted cells reference them).
  // Tag names referenced by configs resolve to ids here, creating missing tags.
  const tagTypes    = { ...getTagTypes() };
  let   tagsChanged = false;
  const srcTagByName = new Map((data.tagTypes ?? []).map(t => [t.name?.toLowerCase(), t]));
  const _tagIdFor = (name) => {
    const n = String(name ?? "").trim();
    if (!n) return null;
    const existing = findTagByName(n, tagTypes);
    if (existing) return existing.id;
    const src = srcTagByName.get(n.toLowerCase());
    const id  = foundry.utils.randomID(8);
    tagTypes[id] = { id, name: n, color: src?.color ?? nextTagColor(tagTypes), data: src?.data ?? {} };
    tagsChanged  = true;
    return id;
  };
  const _tagIds = (names) => [...new Set((names ?? []).map(_tagIdFor).filter(Boolean))];

  if (sel.tags.definitions && Array.isArray(data.tagTypes)) {
    for (const src of data.tagTypes) {
      const id = _tagIdFor(src.name);
      if (!id) continue;
      // Existing definitions take the imported color/data too.
      tagTypes[id] = { ...tagTypes[id], color: src.color ?? tagTypes[id].color, data: src.data ?? tagTypes[id].data ?? {} };
      tagsChanged  = true;
    }
  }

  // ── Map Config ───────────────────────────────────────────────────────────────
  if (data.mapConfig) {
    const current = getMapConfig() ?? {};
    const merged  = clearFirst ? {} : { ...current };

    if (sel.mapConfig.hexJournalId && "hexJournalId" in data.mapConfig)
      merged.hexJournalId = data.mapConfig.hexJournalId;
    if (sel.mapConfig.hexJournalId && data.mapConfig.additionalSources !== undefined)
      merged.additionalSources = data.mapConfig.additionalSources;
    if (sel.mapConfig.tags && data.mapConfig.tags !== undefined)
      merged.tags = _tagIds(data.mapConfig.tags);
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
      if (data.mapConfig.fogStates      !== undefined) merged.fogStates      = data.mapConfig.fogStates;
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
          tags:            srcT.data?.tags ? _tagIds(srcT.data.tags) : (existing.data?.tags ?? []),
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
        existing.data  = { ...existing.data, tags: srcR.data?.tags ? _tagIds(srcR.data.tags) : (existing.data?.tags ?? []) };
      }
      if (sel.region.encounters) {
        existing.data = { ...existing.data, encounters: srcR.data?.encounters ?? [] };
      }
      merged[targetId] = existing;
    }
    await setSceneFlag("regions", merged);
  }

  if (tagsChanged) await saveTagTypes(tagTypes);

  renderTerrainOverlay();
  renderRegionOverlay();
  renderTagOverlay();
  renderFogOverlay();
  _refreshAll(panel);
  ui.notifications.info("Campaign Manager | Import complete.");
}

function _ieExport(panel) {
  const sel  = _ieGetSelections(panel);
  const data = _ieBuildExportData(getMapConfig(), getTerrainTypes(), getRegions(), sel, getTagTypes());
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
      <i class="fa-solid fa-map"></i> ${escHtml(s.name)}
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
              sel,
              scene.getFlag(MODULE_ID, "tagTypes") ?? {},
            );
            await _ieApplyImport(data, panel);
            resolve(scene);
          });
        });
      },
    }, { classes: ["cm-config-dialog-app"], width: 340 });
    dlg.render(true);
  });
}

// ── External refresh (called from updateScene hook) ───────────────────────────

export function refreshPanelLists() {
  const panel = document.getElementById("cm-map-manager");
  if (!panel) return;
  _refreshTerrainList(panel);
  _refreshRegionList(panel);
  _refreshTagList(panel);
  _refreshActiveLabel(panel);
}
