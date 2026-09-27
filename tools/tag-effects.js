/* ============================================================
   Campaign Master — Tag Effects
   A tag is a collection of optional mechanics ("effects"). Each
   effect has a type and its own options; a tag may hold any number
   of effects, including several of the same type.

   Storage:  tag.data.effects = [{ id, type, …type options }]

   Effect types register in TAG_EFFECT_TYPES with:
     label, icon          — shown in the edit window
     create()             — options for a newly added effect
     html(effect)         — card body markup for the edit window
     bind(bodyEl)         — wire the card body's controls
     read(bodyEl)         — read the card body back into options

   Types
   ─────
   source — adds an Additional Source (Journal / PDF) tab to the
            Campaign Overview Location tab wherever the tag applies.
            Holds default content (journal page / PDF pages) that a
            hex or location can override via entity.sources[effectId].
   ============================================================ */

import { getTagTypes } from "./map-manager.js";
import { escHtml, escAttr, uid, safeFromUuid } from "./utils.js";
import {
  SOURCE_TYPES, sourceTypeControlsHtml, bindSourceTypeControls, readSourceTypeControls,
} from "./additional-sources.js";

// ── Source effect ─────────────────────────────────────────────────────────────

function _journalPageOptions(journalDoc, selectedUuid) {
  const pages = journalDoc?.pages?.contents ?? [];
  const known = pages.some(p => p.uuid === selectedUuid);
  return [
    `<option value="">— none —</option>`,
    ...(selectedUuid && !known ? [`<option value="${escAttr(selectedUuid)}" selected>(missing page)</option>`] : []),
    ...pages.map(p =>
      `<option value="${escAttr(p.uuid)}" ${p.uuid === selectedUuid ? "selected" : ""}>${escHtml(p.name)}</option>`),
  ].join("");
}

function _sourceDefaultHtml(effect) {
  if (effect.sourceType === "pdf") {
    return `
      <div class="cm-config-row">
        <label>${game.i18n.localize("CM.Tags.DefaultPages")}</label>
        <input class="cm-fx-default-pdf" type="text" placeholder="e.g. 55-56"
          value="${escAttr(effect.defaultPdfPages ?? "")}">
      </div>`;
  }
  const journal = effect.journalId ? safeFromUuid(effect.journalId) : null;
  return `
    <div class="cm-config-row">
      <label>${game.i18n.localize("CM.Tags.DefaultPage")}</label>
      <select class="cm-fx-default-page">${_journalPageOptions(journal, effect.defaultPageUuid)}</select>
    </div>`;
}

function _sourceControlsHtml(effect) {
  return `
    <div class="cm-fx-src-controls">${sourceTypeControlsHtml({ ...effect, type: effect.sourceType })}</div>
    <div class="cm-fx-src-default">${_sourceDefaultHtml(effect)}</div>`;
}

function _bindSourceControls(body) {
  const controls = body.querySelector(".cm-fx-src-controls");
  bindSourceTypeControls(controls, {
    // Re-list the default-page options whenever the chosen journal changes.
    onJournalChange: (doc) => {
      const sel = body.querySelector(".cm-fx-default-page");
      if (!sel) return;
      const keep = sel.value;
      sel.innerHTML = _journalPageOptions(doc, keep);
      if (![...sel.options].some(o => o.value === keep)) sel.value = "";
    },
  });
}

const SOURCE_EFFECT = {
  label: "Additional Source",
  icon:  "fa-book-open",

  create() {
    return { label: "", sourceType: "journal", journalId: "", defaultPageUuid: "" };
  },

  html(effect) {
    const typeOpts = Object.entries(SOURCE_TYPES).map(([k, t]) =>
      `<option value="${k}" ${effect.sourceType === k ? "selected" : ""}>${t.label}</option>`).join("");
    return `
      <div class="cm-config-row">
        <label>${game.i18n.localize("CM.Tags.TabLabel")}</label>
        <div class="cm-fx-src-head">
          <input class="cm-fx-label" type="text" placeholder="${escAttr(game.i18n.localize("CM.Tags.TabLabelPlaceholder"))}"
            value="${escAttr(effect.label ?? "")}">
          <select class="cm-fx-src-type">${typeOpts}</select>
        </div>
      </div>
      <div class="cm-fx-src-body">${_sourceControlsHtml(effect)}</div>`;
  },

  bind(body) {
    const typeSel = body.querySelector(".cm-fx-src-type");
    const inner   = body.querySelector(".cm-fx-src-body");
    typeSel?.addEventListener("change", () => {
      inner.innerHTML = _sourceControlsHtml({ sourceType: typeSel.value });
      _bindSourceControls(inner);
    });
    _bindSourceControls(inner);
  },

  read(body) {
    const sourceType = body.querySelector(".cm-fx-src-type")?.value === "pdf" ? "pdf" : "journal";
    const out = {
      label: body.querySelector(".cm-fx-label")?.value.trim() ?? "",
      sourceType,
      ...readSourceTypeControls(body.querySelector(".cm-fx-src-controls"), sourceType),
    };
    if (sourceType === "pdf") out.defaultPdfPages = body.querySelector(".cm-fx-default-pdf")?.value.trim() ?? "";
    else                      out.defaultPageUuid = body.querySelector(".cm-fx-default-page")?.value ?? "";
    return out;
  },
};

// ── Registry ──────────────────────────────────────────────────────────────────

export const TAG_EFFECT_TYPES = {
  source: SOURCE_EFFECT,
};

export function newTagEffect(type) {
  const def = TAG_EFFECT_TYPES[type];
  return def ? { id: uid(), type, ...def.create() } : null;
}

export function getEffects(tag) {
  return Array.isArray(tag?.data?.effects) ? tag.data.effects : [];
}

/** [{ tag, effect }] for the given tag ids (in order), optionally filtered by effect type. */
export function getTagEffects(tagIds, type = null) {
  const types = getTagTypes();
  const out   = [];
  for (const id of new Set(tagIds ?? [])) {
    const tag = types[id];
    if (!tag) continue;
    for (const effect of getEffects(tag)) {
      if (!type || effect.type === type) out.push({ tag, effect });
    }
  }
  return out;
}

/**
 * Additional-source objects contributed by `tagIds`, shaped like map-config
 * sources (so every source consumer works unchanged) plus tag defaults:
 *   { id, label, type, journalId | pdfSrc/pdfOffsetEnabled/pdfOffset,
 *     defaultPageUuid, defaultPdfPages, fromTag: { id, name } }
 * `id` is the effect id — per-entity overrides live at entity.sources[id].
 */
export function tagSourcesFor(tagIds) {
  const seen = new Set();
  const out  = [];
  for (const { tag, effect } of getTagEffects(tagIds, "source")) {
    if (seen.has(effect.id)) continue;
    seen.add(effect.id);
    const type = effect.sourceType === "pdf" ? "pdf" : "journal";
    const src  = {
      id:      effect.id,
      label:   effect.label || tag.name,
      type,
      fromTag: { id: tag.id, name: tag.name },
    };
    if (type === "journal") {
      src.journalId       = effect.journalId ?? "";
      src.defaultPageUuid = effect.defaultPageUuid || null;
    } else {
      src.pdfSrc           = effect.pdfSrc ?? "";
      src.pdfOffsetEnabled = !!effect.pdfOffsetEnabled;
      src.pdfOffset        = effect.pdfOffset ?? 0;
      src.defaultPdfPages  = effect.defaultPdfPages ?? "";
    }
    out.push(src);
  }
  return out;
}
