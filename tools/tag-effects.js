/* ============================================================
   Campaign Master — Tag Effects
   A tag is a collection of optional mechanics ("effects"). Each
   effect has a type and its own options; a tag may hold any number
   of effects, including several of the same type.

   Storage:  tag.data.effects = [{ id, type, …type options }]

   Effect types register in TAG_EFFECT_TYPES with:
     label, icon          — shown in the edit window
     help                 — HTML for the card header's info badge
     create()             — options for a newly added effect
     html(effect)         — card body markup for the edit window
     bind(bodyEl)         — wire the card body's controls
     read(bodyEl)         — read the card body back into options

   Types
   ─────
   source   — adds an Additional Source (Journal / PDF) tab to the
              Campaign Overview Location tab wherever the tag applies.
              Holds default content (journal page / PDF pages) that a
              hex or location can override via entity.sources[effectId].
   movement — movement cost override / modifier. Overland: an optional
              route the mover is prompted for (Road / River). Exploration:
              an enforced zone for chosen movement types (Ice / Grease).
              Cost maths lives in movement-effects.js.
   encounter — one secondary encounter-table entry (never primary),
              added to the encounters wherever the tag applies. Resolved by
              getTagEncounters() in map-manager.js.
   ============================================================ */

import { getTagTypes, getSceneSettings } from "./map-manager.js";
import { parseMovementModifier, getMovementActionChoices, describeMovementEffect } from "./movement-effects.js";
import { makeEncounterRow, showAddEncounterDialog, readEncounterRows, eventTypeLabel } from "./encounter-ui.js";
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
  help: `
    <p><strong>Additional Source</strong></p>
    <p>Adds a Journal or PDF tab to the Campaign Overview <em>Location</em> tab wherever this tag applies — works like Map Config → Additional Sources, but only for tagged places.</p>
    <ul>
      <li><strong>Tab Label</strong> — Name of the tab. Defaults to the tag name.</li>
      <li><strong>Type</strong> — Journal or PDF.</li>
      <li><strong>Journal</strong> — The journal the tab reads from, plus a <strong>Default Page</strong> shown on every tagged hex / location.</li>
      <li><strong>PDF</strong> — The PDF file (and optional page offset), plus <strong>Default Pages</strong> (e.g. <code>55-56</code>).</li>
    </ul>
    <p><em>Overrides:</em> an individual hex (Configure Hex, or the Location tab's link / Pages buttons) or exploration location can show different content. Clearing the override falls back to the tag default.</p>
    <p><em>Where it applies:</em> Overland — any hex the tag reaches (painted, or via Map / Terrain / Region). Exploration — any location whose painted area overlaps the tag's field.</p>`,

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

// ── Movement effect ───────────────────────────────────────────────────────────
// One effect type for both map types; the overland-only and exploration-only
// sections are shown for the current scene's type but always saved.

const _L = (k) => game.i18n.localize(`CM.Tags.${k}`);

const MOVEMENT_EFFECT = {
  label: "Movement Override",
  icon:  "fa-shoe-prints",
  help: `
    <p><strong>Movement Override</strong></p>
    <p>Changes the movement cost wherever this tag applies. Only affects tracked movement.</p>
    <ul>
      <li><strong>Label</strong> — Shown in prompts and chat (e.g. <em>Road</em>, <em>River</em>, <em>Ice</em>).</li>
      <li><strong>Cost (replace)</strong> — Replaces the base cost with this number.</li>
      <li><strong>Modifier</strong> — Adjusts the base cost: <code>{cost}+4</code>, <code>{cost}-1</code>, <code>{cost}*2</code>, <code>{cost}/2</code>.</li>
    </ul>
    <p><strong>Overland</strong> — an optional <em>route</em>. Base cost is each tagged hex's terrain cost. When a party move qualifies, the mover chooses standard terrain or this route (each with its cost), and a chat message announces the choice.</p>
    <ul>
      <li><strong>Create Path</strong> — For roads and rivers. While painting this tag, the brush records the path you draw (hex → hex → hex), and the route is only offered when the move's start and destination are joined along that path; it's costed along the path. Separate roads that merely touch stay unconnected. Drag the eraser along a path to cut links (the tag stays); click a hex with the eraser to remove the tag. Unchecked: offered when any hex entered has the tag.</li>
    </ul>
    <p><strong>Exploration</strong> — an enforced <em>zone</em> (ice, grease, mud). Base cost is 1 per unit of distance, applied automatically to the part of a move inside the tag's field.</p>
    <ul>
      <li><strong>Movement types affected</strong> — Only moves using a ticked type (Walk, Fly, Swim…) are affected.</li>
      <li>Where two movement tags overlap, the GM picks which applies.</li>
    </ul>`,

  create() {
    return {
      label: "", mode: "cost", cost: 1, modifier: "",
      createPath: false,
      actions: getMovementActionChoices().filter(a => !a.teleport).map(a => a.key),
    };
  },

  html(effect) {
    const sceneType = getSceneSettings().sceneType;
    const isCost    = effect.mode !== "modifier";
    const actions   = Array.isArray(effect.actions) ? effect.actions : [];
    const actionBoxes = getMovementActionChoices().map(a => `
      <label class="cm-fx-mv-action">
        <input type="checkbox" class="cm-fx-mv-act" value="${escAttr(a.key)}" ${!actions.length || actions.includes(a.key) ? "checked" : ""}>
        ${escHtml(a.label)}
      </label>`).join("");
    return `
      <div class="cm-config-row">
        <label>${_L("MovementLabel")}</label>
        <input class="cm-fx-label" type="text" placeholder="${escAttr(_L("MovementLabelPlaceholder"))}"
          value="${escAttr(effect.label ?? "")}">
      </div>
      <div class="cm-config-row">
        <label>${_L("MovementMode")}</label>
        <div class="cm-fx-mv-mode">
          <select class="cm-fx-mv-mode-sel">
            <option value="cost" ${isCost ? "selected" : ""}>${_L("MovementModeCost")}</option>
            <option value="modifier" ${!isCost ? "selected" : ""}>${_L("MovementModeModifier")}</option>
          </select>
          <input class="cm-fx-mv-cost" type="number" min="0" step="0.5" value="${Number(effect.cost ?? 1)}"
            ${isCost ? "" : 'style="display:none"'}>
          <span class="cm-fx-mv-mod-wrap" ${isCost ? 'style="display:none"' : ""}>
            <span class="cm-fx-mv-mod-prefix">{cost}</span>
            <input class="cm-fx-mv-mod" type="text" placeholder="+4, *2, /2" value="${escAttr(effect.modifier ?? "")}">
          </span>
        </div>
      </div>
      <div class="cm-fx-hint">${_L(sceneType === "exploration" ? "MovementHintExploration" : "MovementHintOverland")}</div>

      <div class="cm-fx-mv-section" data-scene="overland" ${sceneType === "exploration" ? 'style="display:none"' : ""}>
        <div class="cm-config-row">
          <label>${_L("CreatePath")}</label>
          <input type="checkbox" class="cm-fx-mv-path" ${effect.createPath ? "checked" : ""}
            title="${escAttr(_L("CreatePathHint"))}">
        </div>
      </div>

      <div class="cm-fx-mv-section" data-scene="exploration" ${sceneType === "exploration" ? "" : 'style="display:none"'}>
        <div class="cm-fx-mv-actions-title">${_L("MovementTypes")}</div>
        <div class="cm-fx-mv-actions">${actionBoxes}</div>
      </div>`;
  },

  bind(body) {
    const sel  = body.querySelector(".cm-fx-mv-mode-sel");
    const cost = body.querySelector(".cm-fx-mv-cost");
    const mod  = body.querySelector(".cm-fx-mv-mod-wrap");
    sel?.addEventListener("change", () => {
      const isCost = sel.value === "cost";
      cost.style.display = isCost ? "" : "none";
      mod.style.display  = isCost ? "none" : "";
    });
    const modInp = body.querySelector(".cm-fx-mv-mod");
    modInp?.addEventListener("input", () => {
      modInp.classList.toggle("cm-fx-invalid", !!modInp.value.trim() && !parseMovementModifier(modInp.value));
    });
  },

  read(body) {
    const mode     = body.querySelector(".cm-fx-mv-mode-sel")?.value === "modifier" ? "modifier" : "cost";
    const modifier = body.querySelector(".cm-fx-mv-mod")?.value.trim() ?? "";
    const label    = body.querySelector(".cm-fx-label")?.value.trim() ?? "";
    if (mode === "modifier" && !parseMovementModifier(modifier)) {
      ui.notifications.warn(game.i18n.format("CM.Tags.MovementModifierInvalid", { label: label || "Movement Override" }));
    }
    const checked = [...body.querySelectorAll(".cm-fx-mv-act")];
    return {
      label, mode,
      cost:     Math.max(0, parseFloat(body.querySelector(".cm-fx-mv-cost")?.value) || 0),
      modifier,
      createPath: !!body.querySelector(".cm-fx-mv-path")?.checked,
      // Every box checked is stored as [] ("all actions") so actions added later are covered too.
      actions: checked.every(c => c.checked) ? [] : checked.filter(c => c.checked).map(c => c.value),
    };
  },
};

// ── Encounter Table effect ────────────────────────────────────────────────────
// Holds exactly one encounter entry, edited with the shared encounter dialog in
// secondary-only mode. Add more Encounter Table effects for more tables.

function _encounterDocName(enc) {
  const uuid = enc?.uuid || enc?.uuids?.[0];
  if (!uuid) return "";
  return (fromUuidSync?.(uuid) ?? game.tables?.get(uuid) ?? game.macros?.get(uuid))?.name ?? "";
}

const ENCOUNTER_EFFECT = {
  label: "Encounter Table",
  icon:  "fa-dice-d20",
  help: `
    <p><strong>Encounter Table</strong></p>
    <p>Adds one secondary encounter table wherever this tag applies. Add several Encounter Table effects to attach more tables.</p>
    <ul>
      <li><strong>Secondary only</strong> — Tag tables never replace the primary table; they fire <em>alongside</em> the Map / Terrain / Region / Hex (or Map / Zone / Location) encounters.</li>
      <li><strong>Event types</strong> — Manual, Daily, Enter, Leave and Sub Table work as elsewhere. <em>Per Turn</em> is available on exploration maps.</li>
      <li><strong>Sub Table</strong> — Rolled when any table result matches its keyword.</li>
    </ul>
    <p><em>Where it applies:</em> Overland — any hex the tag reaches (painted, or via Map / Terrain / Region). Exploration — while the party token stands inside the tag's field.</p>`,

  create() {
    return { label: "", encounter: null };
  },

  html(effect) {
    return `
      <div class="cm-enc-list cm-fx-enc-list" data-enc="${escHtml(effect.encounter ? JSON.stringify(effect.encounter) : "")}"></div>
      <button type="button" class="cm-enc-add-btn cm-fx-enc-set">
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Tags.SetEncounter")}
      </button>`;
  },

  bind(body) {
    const listEl = body.querySelector(".cm-fx-enc-list");
    const setBtn = body.querySelector(".cm-fx-enc-set");
    // Only one entry per effect — the Set button shows while the list is empty.
    const sync = () => {
      const has = !!listEl.querySelector(".cm-enc-row");
      setBtn.style.display = has ? "none" : "";
      const sum = body.closest(".cm-fx-card")?.querySelector(".cm-fx-summary");
      if (sum) sum.textContent = has ? _encLabel(readEncounterRows(listEl)[0]) : "";
    };
    const opts = {
      listEl,
      isMapLevel:    true,
      secondaryOnly: true,
      allowPerTurn:  getSceneSettings().sceneType === "exploration",
      onChanged:     sync,
    };
    if (listEl.dataset.enc) {
      try { listEl.appendChild(makeEncounterRow(JSON.parse(listEl.dataset.enc), opts)); } catch { /* bad blob */ }
    }
    setBtn.addEventListener("click", () => showAddEncounterDialog(opts));
    sync();
  },

  read(body) {
    const enc = readEncounterRows(body.querySelector(".cm-fx-enc-list"))[0] ?? null;
    if (!enc) return { label: "", encounter: null };
    const { override, ...rest } = enc;
    return { label: _encLabel(enc), encounter: { ...rest, primary: false } };
  },
};

function _encLabel(enc) {
  return enc?.name || _encounterDocName(enc) || "";
}

// ── Registry ──────────────────────────────────────────────────────────────────

export const TAG_EFFECT_TYPES = {
  source:    SOURCE_EFFECT,
  movement:  MOVEMENT_EFFECT,
  encounter: ENCOUNTER_EFFECT,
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
      src.pdfOffset        = parseInt(effect.pdfOffset, 10) || 0;
      src.defaultPdfPages  = effect.defaultPdfPages ?? "";
    }
    out.push(src);
  }
  return out;
}

// ── Summary (hover tooltips) ──────────────────────────────────────────────────

/** One-line detail for an effect, for compact summaries. */
function _effectDetail(effect) {
  const T = (k) => game.i18n.localize(`CM.Tags.${k}`);
  switch (effect.type) {
    case "source": {
      const kind = SOURCE_TYPES[effect.sourceType]?.label ?? effect.sourceType ?? "";
      let def = "";
      if (effect.sourceType === "pdf" && effect.defaultPdfPages) def = `pp. ${effect.defaultPdfPages}`;
      else if (effect.defaultPageUuid) def = safeFromUuid(effect.defaultPageUuid)?.name ?? "";
      return [effect.label, kind, def ? `${T("DefaultLabel")}: ${def}` : ""].filter(Boolean).join(" · ");
    }
    case "movement":
      return [effect.label, describeMovementEffect(effect),
        effect.createPath ? T("PathLabel") : ""].filter(Boolean).join(" · ");
    case "encounter": {
      const enc = effect.encounter;
      if (!enc) return "—";
      return [_encLabel(enc) || "—", eventTypeLabel(enc.eventType ?? "daily")].filter(Boolean).join(" · ");
    }
    default:
      return effect.label ?? "";
  }
}

/**
 * HTML list of a tag's effects — type icon + type name + one-line detail —
 * or "No mechanics" when it has none. Used by the Location tab's tag hover.
 */
export function describeTagEffectsHtml(tag) {
  const effects = getEffects(tag);
  if (!effects.length) {
    return `<div class="cm-tag-fx-empty">${escHtml(game.i18n.localize("CM.Tags.NoMechanics"))}</div>`;
  }
  return `<ul class="cm-tag-fx-list">${effects.map(e => {
    const def = TAG_EFFECT_TYPES[e.type];
    return `<li><i class="fa-solid ${def?.icon ?? "fa-circle"}" style="color:${escAttr(tag.color ?? "#888")}"></i>
      <span class="cm-tag-fx-type">${escHtml(def?.label ?? e.type)}</span>
      <span class="cm-tag-fx-detail">${escHtml(_effectDetail(e))}</span></li>`;
  }).join("")}</ul>`;
}
