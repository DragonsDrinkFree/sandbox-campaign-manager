/* ============================================================
   Campaign Master — Tags
   Scene-level tag definitions shared by the Overland Map Manager
   and the Exploration Manager.

   Data model (scene flags):
     tagTypes             { [id]: { id, name, color, data } }
     tagCells             { "i,j": [tagId, …] }          (overland paint;
                          this is the hex-level tag set)
     explorationTagCells  JSON string of
                          { [levelKey]: { "cx,cy": [tagId, …] } }
                          (exploration paint; tags may overlap)
   Map / Terrain / Region configs reference tags by id in data.tags.

   `data.effects` holds the tag's mechanics — see tag-effects.js.
   ============================================================ */

import {
  MODULE_ID, MM,
  getTagTypes, getTagCells, getMapConfig, getTerrainTypes, getRegions,
  setSceneFlag,
} from "./map-manager.js";
import { escHtml, escAttr, uid, showInfoPopup } from "./utils.js";
import { TAG_EFFECT_TYPES, newTagEffect, getEffects } from "./tag-effects.js";

// Cycled through when a tag is created without an explicit color
// (migration, config-dialog quick-add).
const TAG_COLORS = [
  "#cc88ff", "#ff8866", "#66ccaa", "#ffcc44", "#66aaff",
  "#ff66aa", "#aacc44", "#44cccc", "#dd9966", "#9999ff",
];

export function nextTagColor(types = getTagTypes()) {
  return TAG_COLORS[Object.keys(types).length % TAG_COLORS.length];
}

/** Case-insensitive lookup of a tag definition by name. */
export function findTagByName(name, types = getTagTypes()) {
  const n = String(name ?? "").trim().toLowerCase();
  if (!n) return null;
  return Object.values(types).find(t => t.name?.toLowerCase() === n) ?? null;
}

export async function saveTagTypes(types) {
  return setSceneFlag("tagTypes", types);
}

/** Create a tag definition (or return the existing one with the same name). */
export async function createTag(name, color = null) {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) return null;
  const types    = { ...getTagTypes() };
  const existing = findTagByName(trimmed, types);
  if (existing) return existing;
  const id  = uid();
  types[id] = { id, name: trimmed, color: color || nextTagColor(types), data: {} };
  await saveTagTypes(types);
  return types[id];
}

export async function updateTag(id, patch) {
  const types = { ...getTagTypes() };
  if (!types[id]) return;
  types[id] = { ...types[id], ...patch, id };
  await saveTagTypes(types);
}

/**
 * Delete a tag definition and strip every reference to it on the current
 * scene: overland paint, Map/Terrain/Region configs, and exploration paint on
 * every level. Callers holding live paint state (the exploration painter)
 * should clear their local copy first.
 */
export async function deleteTag(id) {
  const scene = canvas.scene;
  if (!scene) return;
  const F      = `flags.${MODULE_ID}`;
  const update = { [`${F}.tagTypes.-=${id}`]: null };
  // Painted path links of this tag ("Create Path" movement effect).
  if (scene.getFlag(MODULE_ID, "tagPaths")?.[id]) update[`${F}.tagPaths.-=${id}`] = null;
  if (MM._pendingPaths?.[id]) delete MM._pendingPaths[id];
  if (MM._sentPaths?.[id])    { MM._sentPaths = { ...MM._sentPaths }; delete MM._sentPaths[id]; }
  const strip  = (ids) => (Array.isArray(ids) ? ids.filter(x => x !== id) : ids);

  // Overland paint
  for (const [key, ids] of Object.entries(getTagCells())) {
    if (!Array.isArray(ids) || !ids.includes(id)) continue;
    const kept = strip(ids);
    if (kept.length) update[`${F}.tagCells.${key}`] = kept;
    else             update[`${F}.tagCells.-=${key}`] = null;
  }

  // Config references (arrays replace wholesale under mergeObject)
  const mapCfg = getMapConfig();
  if (mapCfg.tags?.includes(id)) update[`${F}.mapConfig.tags`] = strip(mapCfg.tags);
  for (const [tid, t] of Object.entries(getTerrainTypes())) {
    if (t.data?.tags?.includes(id)) update[`${F}.terrainTypes.${tid}.data.tags`] = strip(t.data.tags);
  }
  for (const [rid, r] of Object.entries(getRegions())) {
    if (r.data?.tags?.includes(id)) update[`${F}.regions.${rid}.data.tags`] = strip(r.data.tags);
  }

  // Exploration paint (all levels). Stored as a JSON string — see exploration-painter.js.
  const raw = scene.getFlag(MODULE_ID, "explorationTagCells");
  if (raw) {
    let full = {};
    try { full = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { full = {}; }
    let changed = false;
    for (const level of Object.keys(full)) {
      const cells = full[level] ?? {};
      for (const [key, ids] of Object.entries(cells)) {
        if (!Array.isArray(ids) || !ids.includes(id)) continue;
        const kept = strip(ids);
        if (kept.length) cells[key] = kept; else delete cells[key];
        changed = true;
      }
      if (!Object.keys(cells).length) delete full[level];
    }
    if (changed) update[`${F}.explorationTagCells`] = JSON.stringify(full);
  }

  // Keep an active overland paint session from re-sending the stripped tag.
  const _stripBuffer = (buf) => {
    if (!buf) return;
    for (const [key, ids] of Object.entries(buf)) {
      if (!Array.isArray(ids) || !ids.includes(id)) continue;
      const kept = strip(ids);
      if (kept.length) buf[key] = kept; else delete buf[key];
    }
  };
  _stripBuffer(MM._pendingTags);
  if (MM._sentTags) { MM._sentTags = { ...MM._sentTags }; _stripBuffer(MM._sentTags); }
  if (MM.activeTagId === id) MM.activeTagId = null;

  await scene.update(update);
}

// ── Row / chip HTML ───────────────────────────────────────────────────────────

/** A single tag chip. `removable` adds the × button; `from` marks it inherited. */
export function tagChipHtml(tag, { removable = false, from = null } = {}) {
  const cls   = from ? "cm-tag-chip cm-tag-inherited" : "cm-tag-chip";
  const title = from ? ` title="from ${escAttr(from)}"` : "";
  return `<span class="${cls}" data-id="${escAttr(tag.id)}"${title}>`
    + `<span class="cm-tag-swatch" style="background:${escAttr(tag.color ?? "#888")}"></span>`
    + `${escHtml(tag.name)}${from ? ` <em>(${escHtml(from)})</em>` : ""}`
    + (removable ? `<button type="button" class="cm-tag-remove" title="Remove">×</button>` : "")
    + `</span>`;
}

// ── Tag picker (config dialogs) ───────────────────────────────────────────────
// Chips for the tags applied at this level, plus an input with autocomplete of
// defined tag names. Adding an unknown name creates a new tag definition.

export function tagPickerHtml(ids, { placeholder = "Add tag…" } = {}) {
  const types   = getTagTypes();
  const chips   = (ids ?? []).map(id => types[id]).filter(Boolean)
    .map(t => tagChipHtml(t, { removable: true })).join("");
  const listId  = `cm-tag-datalist-${uid()}`;
  const options = Object.values(types)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(t => `<option value="${escAttr(t.name)}"></option>`).join("");
  return `
    <div class="cm-tag-list cm-tag-picker-list">${chips}</div>
    <div class="cm-tag-row">
      <input class="cm-tag-picker-input" type="text" list="${listId}" placeholder="${escAttr(placeholder)}">
      <datalist id="${listId}">${options}</datalist>
      <button class="cm-tag-picker-add" type="button" title="Add tag">+</button>
    </div>`;
}

/** Wires add/remove on a picker rendered by tagPickerHtml inside `root`. */
export function bindTagPicker(root) {
  const list  = root.querySelector(".cm-tag-picker-list");
  const input = root.querySelector(".cm-tag-picker-input");
  const add   = root.querySelector(".cm-tag-picker-add");
  if (!list || !input) return;

  list.addEventListener("click", (e) => {
    if (e.target.closest(".cm-tag-remove")) e.target.closest(".cm-tag-chip")?.remove();
  });

  const doAdd = async () => {
    const name = input.value.trim();
    if (!name) return;
    const tag = findTagByName(name) ?? await createTag(name);
    input.value = "";
    if (!tag || list.querySelector(`.cm-tag-chip[data-id="${CSS.escape(tag.id)}"]`)) return;
    list.insertAdjacentHTML("beforeend", tagChipHtml(tag, { removable: true }));
  };
  add?.addEventListener("click", doAdd);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); doAdd(); }
  });
}

/** Tag ids currently chosen in a picker inside `root`. */
export function readTagPicker(root) {
  return [...root.querySelectorAll(".cm-tag-picker-list .cm-tag-chip")]
    .map(c => c.dataset.id).filter(Boolean);
}

// ── Edit window ───────────────────────────────────────────────────────────────

/** Overview for the Mechanics section's info badge — lists every effect type. */
function _mechanicsHelpHtml() {
  const items = Object.values(TAG_EFFECT_TYPES).map(d => {
    // First paragraph after the title is the one-line summary of each type.
    const summary = (d.help ?? "").match(/<\/p>\s*<p>([\s\S]*?)<\/p>/)?.[1] ?? "";
    return `<li><i class="fa-solid ${d.icon}"></i> <strong>${escHtml(d.label)}</strong> — ${summary}</li>`;
  }).join("");
  return `
    <p><strong>Tag Mechanics</strong></p>
    <p>A tag is a collection of optional <em>effects</em>. Add as many as you like — including several of the same type (e.g. two Additional Sources). Every effect applies wherever the tag reaches: painted hexes / fields, or through Map, Terrain and Region configs.</p>
    <ul>${items}</ul>
    <p>Use each effect's <i class="fa-solid fa-circle-info"></i> badge for its options.</p>`;
}

/** One collapsible effect card: header (type, summary, delete) + the type's body. */
function _effectCardHtml(effect) {
  const def = TAG_EFFECT_TYPES[effect.type];
  if (!def) return "";
  return `
    <div class="cm-fx-card" data-effect-id="${escAttr(effect.id)}" data-effect-type="${escAttr(effect.type)}">
      <div class="cm-fx-card-head">
        <i class="fa-solid fa-chevron-down cm-fx-chevron"></i>
        <i class="fa-solid ${def.icon} cm-fx-icon"></i>
        <span class="cm-fx-type">${escHtml(def.label)}</span>
        <span class="cm-fx-summary">${escHtml(effect.label ?? "")}</span>
        ${def.help ? `<button type="button" class="cm-info-badge cm-fx-info" title="Help"><i class="fa-solid fa-circle-info"></i></button>` : ""}
        <button type="button" class="cm-fx-delete" title="${escAttr(game.i18n.localize("CM.Tags.RemoveEffect"))}">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
      <div class="cm-fx-card-body">${def.html(effect)}</div>
    </div>`;
}

function _bindEffectCard(card) {
  const def  = TAG_EFFECT_TYPES[card.dataset.effectType];
  const body = card.querySelector(".cm-fx-card-body");
  card.querySelector(".cm-fx-card-head")?.addEventListener("click", (e) => {
    if (e.target.closest(".cm-fx-info")) {
      e.stopPropagation();
      showInfoPopup(e.target.closest(".cm-fx-info"), def?.help ?? "");
      return;
    }
    if (e.target.closest(".cm-fx-delete")) { card.remove(); return; }
    card.classList.toggle("cm-collapsed");
  });
  // Keep the header summary in step with the effect's label field.
  const labelInp = body.querySelector(".cm-fx-label");
  labelInp?.addEventListener("input", () => {
    const sum = card.querySelector(".cm-fx-summary");
    if (sum) sum.textContent = labelInp.value;
  });
  def?.bind(body);
}

function _readEffects(root) {
  return [...root.querySelectorAll(".cm-fx-list .cm-fx-card")].map(card => {
    const def = TAG_EFFECT_TYPES[card.dataset.effectType];
    if (!def) return null;
    return { id: card.dataset.effectId || uid(), type: card.dataset.effectType, ...def.read(card.querySelector(".cm-fx-card-body")) };
  }).filter(Boolean);
}

/**
 * Edit a tag definition: name, color and its mechanics (effects).
 * Resolves to { name, color, data } or null on cancel. Keys in `data` other
 * than `effects` are passed through untouched.
 */
export function showTagEditDialog(tag) {
  const typeOpts = Object.entries(TAG_EFFECT_TYPES)
    .map(([k, d]) => `<option value="${escAttr(k)}">${escHtml(d.label)}</option>`).join("");
  const content = `
    <div class="cm-config-dialog">
      <div class="cm-config-row">
        <label>${game.i18n.localize("CM.Config.Name")}</label>
        <input id="dlg-tag-name" type="text" value="${escAttr(tag.name)}" maxlength="32">
      </div>
      <div class="cm-config-row">
        <label>${game.i18n.localize("CM.Config.Color")}</label>
        <input id="dlg-tag-color" type="color" value="${escAttr(tag.color ?? "#cc88ff")}">
      </div>
      <div class="cm-config-section-title">
        ${game.i18n.localize("CM.Tags.Mechanics")}
        <button type="button" class="cm-info-badge" id="dlg-tag-mechanics-info" title="Help"><i class="fa-solid fa-circle-info"></i></button>
      </div>
      <div class="cm-fx-list">${getEffects(tag).map(_effectCardHtml).join("")}</div>
      <div class="cm-fx-empty">${game.i18n.localize("CM.Tags.NoEffects")}</div>
      <div class="cm-fx-add-row">
        <select class="cm-fx-add-type">${typeOpts}</select>
        <button type="button" class="cm-enc-add-btn cm-fx-add">
          <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Tags.AddEffect")}
        </button>
      </div>
    </div>`;

  return foundry.applications.api.DialogV2.wait({
    classes:  ["cm-config-dialog-app"],
    window:   { title: game.i18n.format("CM.Tags.EditTitle", { name: tag.name }), resizable: true },
    position: { width: 560, height: 560 },
    content,
    buttons: [
      {
        action: "save",
        icon:   '<i class="fa-solid fa-check"></i>',
        label:  game.i18n.localize("CM.Config.Save"),
        default: true,
        callback: (event, button, dialog) => {
          const el = dialog.element;
          return {
            name:  el.querySelector("#dlg-tag-name")?.value.trim() || tag.name,
            color: el.querySelector("#dlg-tag-color")?.value ?? tag.color,
            data:  { ...(tag.data ?? {}), effects: _readEffects(el) },
          };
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
    render: (event, dialog) => {
      const el   = dialog.element;
      const list = el.querySelector(".cm-fx-list");
      el.querySelector("#dlg-tag-mechanics-info")?.addEventListener("click", (e) => {
        e.stopPropagation();
        showInfoPopup(e.currentTarget, _mechanicsHelpHtml());
      });
      list.querySelectorAll(".cm-fx-card").forEach(_bindEffectCard);
      el.querySelector(".cm-fx-add")?.addEventListener("click", () => {
        const effect = newTagEffect(el.querySelector(".cm-fx-add-type")?.value);
        if (!effect) return;
        list.insertAdjacentHTML("beforeend", _effectCardHtml(effect));
        const card = list.lastElementChild;
        _bindEffectCard(card);
        card.querySelector("input, select")?.focus();
      });
    },
  });
}

/** Open the edit window for `id` and persist the result. Returns true if saved. */
export async function editTag(id) {
  const tag = getTagTypes()[id];
  if (!tag) return false;
  const result = await showTagEditDialog(tag);
  if (!result) return false;
  const clash = findTagByName(result.name);
  if (clash && clash.id !== id) {
    ui.notifications.warn(game.i18n.format("CM.Tags.NameTaken", { name: result.name }));
    result.name = tag.name;
  }
  await updateTag(id, result);
  return true;
}
