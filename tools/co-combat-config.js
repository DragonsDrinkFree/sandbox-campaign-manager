/* ============================================================
   Combat Mode Configuration
   Per-actor-type field tracking config for combat mode.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { escHtml } from "./utils.js";

// ── Public API ────────────────────────────────────────────────────────────────

export function getCombatModeConfig() {
  return game.settings.get(MODULE_ID, "combatModeConfig") ?? {};
}

export async function saveCombatModeConfig(cfg) {
  return game.settings.set(MODULE_ID, "combatModeConfig", cfg);
}

// ── FormApplication stub (required by registerMenu) ───────────────────────────

export class CombatModeConfigApp extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { title: "Combat Mode Configuration" });
  }
  render() { _openCombatConfig(); return this; }
  async _updateObject() {}
  getData() { return {}; }
}

// ── Default fields ────────────────────────────────────────────────────────────

function _defaultCombatFields() {
  return [
    {
      id: foundry.utils.randomID(6), type: "currmax",
      label: "HP", path: "", pathMax: "",
      modifiable: false, modifiableCurr: true, modifiableMax: false,
    },
    {
      id: foundry.utils.randomID(6), type: "single",
      label: "Movement per Round", path: "", pathMax: "",
      modifiable: false, modifiableCurr: false, modifiableMax: false,
    },
  ];
}

// ── Field row HTML ────────────────────────────────────────────────────────────

function _combatFieldRowHtml(f) {
  const cm         = f.type === "currmax";
  const row        = f.row ?? 1;
  const escLabel   = (f.label   || "").replace(/"/g, "&quot;");
  const escPath    = (f.path    || "").replace(/"/g, "&quot;");
  const escPathMax = (f.pathMax || "").replace(/"/g, "&quot;");
  return `
    <div class="cm-combat-cfg-field-row" data-id="${f.id}" draggable="true">
      <div class="cm-combat-field-top">
        <span class="cm-combat-field-drag" title="Drag to reorder">
          <i class="fa-solid fa-grip-vertical"></i>
        </span>
        <select class="cm-combat-field-type">
          <option value="single"  ${!cm ? "selected" : ""}>${game.i18n.localize("CM.CombatConfig.TypeSingle")}</option>
          <option value="currmax" ${ cm ? "selected" : ""}>${game.i18n.localize("CM.CombatConfig.TypeCurrMax")}</option>
        </select>
        <input type="text" class="cm-combat-field-label" value="${escLabel}"
          placeholder="${game.i18n.localize("CM.CombatConfig.LabelPlaceholder")}">
        <label class="cm-cfg-row-label" title="Display row — fields with the same number share a line">
          <span>Row</span>
          <input type="number" class="cm-cfg-row-num cm-combat-row-num" min="1" max="9" step="1" value="${row}">
        </label>
        <button class="cm-combat-field-remove" type="button"
          title="${game.i18n.localize("CM.CombatConfig.Remove")}">×</button>
      </div>
      <div class="cm-combat-field-paths">
        <div class="cm-combat-field-path-row">
          <input type="text" class="cm-combat-field-path" value="${escPath}"
            placeholder="${game.i18n.localize("CM.CombatConfig.PathPlaceholder")}">
          <button class="cm-combat-field-browse" type="button"
            title="${game.i18n.localize("CM.CombatConfig.Browse")}">
            <i class="fa-solid fa-eye"></i>
          </button>
        </div>
        <div class="cm-combat-field-path-row cm-combat-field-max-row" style="display:${cm ? "" : "none"}">
          <input type="text" class="cm-combat-field-path-max" value="${escPathMax}"
            placeholder="${game.i18n.localize("CM.CombatConfig.MaxPathPlaceholder")}">
          <button class="cm-combat-field-browse" type="button"
            title="${game.i18n.localize("CM.CombatConfig.Browse")}">
            <i class="fa-solid fa-eye"></i>
          </button>
        </div>
      </div>
      <div class="cm-combat-modifiable-row">
        <label class="cm-combat-mod-single" style="display:${!cm ? "flex" : "none"}">
          <input type="checkbox" class="cm-combat-field-modifiable" ${f.modifiable ? "checked" : ""}>
          <span>${game.i18n.localize("CM.CombatConfig.Modifiable")}</span>
        </label>
        <label class="cm-combat-mod-curr" style="display:${cm ? "flex" : "none"}">
          <input type="checkbox" class="cm-combat-field-mod-curr" ${f.modifiableCurr ? "checked" : ""}>
          <span>${game.i18n.localize("CM.CombatConfig.ModifyCurr")}</span>
        </label>
        <label class="cm-combat-mod-max" style="display:${cm ? "flex" : "none"}">
          <input type="checkbox" class="cm-combat-field-mod-max" ${f.modifiableMax ? "checked" : ""}>
          <span>${game.i18n.localize("CM.CombatConfig.ModifyMax")}</span>
        </label>
      </div>
    </div>`;
}

// ── Type toggle (show/hide max-row and modifiable variants) ───────────────────

function _bindTypeToggle(row) {
  row.querySelector(".cm-combat-field-type")?.addEventListener("change", (e) => {
    const cm = e.target.value === "currmax";
    row.querySelector(".cm-combat-field-max-row").style.display  = cm ? "" : "none";
    row.querySelector(".cm-combat-mod-single").style.display     = cm ? "none" : "flex";
    row.querySelector(".cm-combat-mod-curr").style.display       = cm ? "flex" : "none";
    row.querySelector(".cm-combat-mod-max").style.display        = cm ? "flex" : "none";
  });
}

// ── Attribute inspector ────────────────────────────────────────────────────────

function _openCombatAttributeInspector(targetInput) {
  const token = canvas.tokens?.controlled?.[0];
  const actor = token?.actor ?? null;
  if (!actor) {
    ui.notifications.warn(game.i18n.localize("CM.CombatConfig.NoToken"));
    return;
  }

  const attrs    = foundry.utils.flattenObject(actor.toObject());
  const filtered = Object.entries(attrs)
    .filter(([k, v]) =>
      !/^(items|effects)\b/.test(k) &&
      !/\._id$|^_id$|^flags\./.test(k) &&
      ["number", "string", "boolean"].includes(typeof v)
    )
    .sort(([a], [b]) => a.localeCompare(b));

  const rowsHtml = filtered.map(([path, value]) =>
    `<div class="cm-attr-row" data-path="${path.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${path}</span>
      <span class="cm-attr-val">${String(value).slice(0, 30)}</span>
      <button class="cm-attr-use" type="button"
        title="${game.i18n.localize("CM.CombatConfig.UseThisPath")}">
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>`
  ).join("");

  const insp = new Dialog({
    title: game.i18n.localize("CM.CombatConfig.InspectorTitle"),
    content: `<div class="cm-attr-inspector">
      <div class="cm-attr-search-row"><i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-cmb-attr-search" type="text"
          placeholder="${game.i18n.localize("CM.CombatConfig.InspectorFilter")}">
      </div>
      <div class="cm-attr-actor-name">
        ${game.i18n.localize("CM.PartyConfig.TokenLabel")} <b>${escHtml(actor.name)}</b>
      </div>
      <div id="cm-cmb-attr-list" class="cm-attr-list">
        ${rowsHtml || `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyConfig.NoAttributes")}</div>`}
      </div>
    </div>`,
    buttons: { close: { label: game.i18n.localize("CM.PartyManager.Close") } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 440, height: 480, resizable: true });
  insp.render(true);

  setTimeout(() => {
    const root = insp.element?.[0];
    if (!root) return;
    const searchInput = root.querySelector("#cm-cmb-attr-search");
    const list        = root.querySelector("#cm-cmb-attr-list");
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

// ── Main dialog ───────────────────────────────────────────────────────────────

function _openCombatConfig() {
  const saved      = getCombatModeConfig();
  const actorTypes = Object.keys(game.system.documentTypes?.Actor ?? {}).filter(t => t !== "base");

  if (actorTypes.length === 0) {
    ui.notifications.warn("No actor types found in the current game system.");
    return;
  }

  const _typeLabel = type =>
    game.i18n.localize(CONFIG.Actor?.typeLabels?.[type] ?? `TYPES.Actor.${type}`);

  const sidebarHtml = actorTypes.map((type, i) =>
    `<button class="cm-combat-cfg-actor-tab${i === 0 ? " active" : ""}" type="button" data-type="${type}"
      data-label="${escHtml(_typeLabel(type))}">${escHtml(_typeLabel(type))}</button>`
  ).join("");

  const panelsHtml = actorTypes.map((type, i) => {
    const typeConfig = saved[type] ?? {};
    const fields     = typeConfig.fields?.length ? typeConfig.fields : _defaultCombatFields();
    const rowsHtml   = fields.map(f => _combatFieldRowHtml(f)).join("");
    return `
      <div class="cm-combat-cfg-type-panel" data-type="${type}" style="display:${i === 0 ? "" : "none"}">
        <div class="cm-combat-cfg-panel-toolbar">
          <button class="cm-combat-cfg-add-field" type="button" data-type="${type}">
            <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.CombatConfig.AddField")}
          </button>
        </div>
        <div class="cm-combat-cfg-field-list">${rowsHtml}</div>
      </div>`;
  }).join("");

  const dlg = new Dialog({
    title: game.i18n.localize("CM.CombatConfig.Title"),
    content: `
      <div class="cm-combat-cfg-dialog">
        <div class="cm-combat-cfg-sidebar">${sidebarHtml}</div>
        <div class="cm-combat-cfg-main">
          <div class="cm-combat-cfg-type-header" id="cm-combat-type-header">
            ${escHtml(_typeLabel(actorTypes[0]))}
          </div>
          <div class="cm-combat-cfg-panels">${panelsHtml}</div>
        </div>
      </div>`,
    buttons: {
      save: {
        label: game.i18n.localize("CM.Config.Save"),
        icon: '<i class="fa-solid fa-save"></i>',
        callback: async (jqHtml) => {
          const root      = jqHtml[0];
          const newConfig = {};
          root.querySelectorAll(".cm-combat-cfg-type-panel").forEach(panel => {
            const type   = panel.dataset.type;
            const fields = [];
            panel.querySelectorAll(".cm-combat-cfg-field-row").forEach(row => {
              const cm = row.querySelector(".cm-combat-field-type").value === "currmax";
              fields.push({
                id:             row.dataset.id,
                type:           cm ? "currmax" : "single",
                label:          row.querySelector(".cm-combat-field-label").value.trim(),
                path:           row.querySelector(".cm-combat-field-path").value.trim(),
                pathMax:        cm  ? (row.querySelector(".cm-combat-field-path-max")?.value.trim() ?? "") : "",
                modifiable:     !cm ? (row.querySelector(".cm-combat-field-modifiable")?.checked ?? false)  : false,
                modifiableCurr: cm  ? (row.querySelector(".cm-combat-field-mod-curr")?.checked  ?? false)  : false,
                modifiableMax:  cm  ? (row.querySelector(".cm-combat-field-mod-max")?.checked   ?? false)  : false,
                row:            Number(row.querySelector(".cm-combat-row-num")?.value ?? 1) || 1,
              });
            });
            newConfig[type] = { fields };
          });
          await saveCombatModeConfig(newConfig);
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel"), icon: '<i class="fa-solid fa-times"></i>' },
    },
    default: "save",
  }, { classes: ["cm-config-dialog-app", "cm-combat-cfg-app"], width: 780, height: 500, resizable: true });

  dlg.render(true);

  setTimeout(() => {
    const root = dlg.element?.[0];
    if (!root) return;

    // Tab switching
    const header = root.querySelector("#cm-combat-type-header");
    root.querySelectorAll(".cm-combat-cfg-actor-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        root.querySelectorAll(".cm-combat-cfg-actor-tab").forEach(t => t.classList.remove("active"));
        root.querySelectorAll(".cm-combat-cfg-type-panel").forEach(p => p.style.display = "none");
        tab.classList.add("active");
        root.querySelector(`.cm-combat-cfg-type-panel[data-type="${tab.dataset.type}"]`).style.display = "";
        if (header) header.textContent = tab.dataset.label ?? tab.textContent.trim();
      });
    });

    // Delegated: add, remove, browse
    root.addEventListener("click", (e) => {
      const addBtn = e.target.closest(".cm-combat-cfg-add-field");
      if (addBtn) {
        const type  = addBtn.dataset.type;
        const list  = root.querySelector(`.cm-combat-cfg-type-panel[data-type="${type}"] .cm-combat-cfg-field-list`);
        if (!list) return;
        const f = { id: foundry.utils.randomID(6), type: "single", label: "", path: "", pathMax: "",
                    modifiable: false, modifiableCurr: false, modifiableMax: false, row: 1 };
        list.insertAdjacentHTML("beforeend", _combatFieldRowHtml(f));
        _bindTypeToggle(list.lastElementChild);
        return;
      }

      const removeBtn = e.target.closest(".cm-combat-field-remove");
      if (removeBtn) { removeBtn.closest(".cm-combat-cfg-field-row")?.remove(); return; }

      const browseBtn = e.target.closest(".cm-combat-field-browse");
      if (browseBtn) {
        const pathRow = browseBtn.closest(".cm-combat-field-path-row");
        const input   = pathRow?.querySelector("input[type='text']");
        if (input) _openCombatAttributeInspector(input);
        return;
      }
    });

    // Type toggles on pre-existing rows
    root.querySelectorAll(".cm-combat-cfg-field-row").forEach(_bindTypeToggle);

    // Drag-to-reorder within each field list
    root.querySelectorAll(".cm-combat-cfg-field-list").forEach(list => {
      let dragSrc = null;
      list.addEventListener("dragstart", (e) => {
        dragSrc = e.target.closest(".cm-combat-cfg-field-row");
        if (dragSrc) e.dataTransfer.effectAllowed = "move";
      });
      list.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const target = e.target.closest(".cm-combat-cfg-field-row");
        if (target && target !== dragSrc) {
          const rect  = target.getBoundingClientRect();
          const after = e.clientY > rect.top + rect.height / 2;
          list.insertBefore(dragSrc, after ? target.nextSibling : target);
        }
      });
      list.addEventListener("dragend", () => { dragSrc = null; });
    });
  }, 80);
}
