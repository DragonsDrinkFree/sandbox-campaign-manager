/* ============================================================
   Campaign Overview — Combat Tab
   Left pane: live combatant list (individual or grouped initiative).
   Right pane: detail view for the selected combatant.
   ============================================================ */

import { escHtml } from "./utils.js";
import { getActorStat } from "./party-manager.js";
import { getCombatModeConfig } from "./co-combat-config.js";

// ── Module-level state ────────────────────────────────────────────────────────

const _hooks = [];              // { event, id } pairs
let _selectedCombatantId = null;

// ── Hook lifecycle ────────────────────────────────────────────────────────────

export function setupCombatHooks(panel) {
  const refresh = () => _refreshCombatList(panel);
  for (const ev of ["updateCombat", "createCombatant", "updateCombatant", "deleteCombatant"]) {
    _hooks.push({ event: ev, id: Hooks.on(ev, refresh) });
  }
  // Refresh detail pane when actor data changes externally (skip if an input has focus)
  _hooks.push({ event: "updateActor", id: Hooks.on("updateActor", () => {
    const pane = panel?.querySelector("#cm-co-combat-detail-pane");
    if (!pane || pane.querySelector("input:focus")) return;
    _renderCombatDetail(panel);
  })});
}

export function teardownCombatHooks() {
  for (const { event, id } of _hooks) Hooks.off(event, id);
  _hooks.length = 0;
  _selectedCombatantId = null;
}

// ── Render entry point ────────────────────────────────────────────────────────

export function renderCombatTab(panel) {
  if (!panel) return;
  panel.innerHTML = `
    <div class="cm-co-combat-layout">
      <div class="cm-co-combat-left" id="cm-co-combat-list-pane"></div>
      <div class="cm-co-combat-right" id="cm-co-combat-detail-pane"></div>
    </div>`;
  _refreshCombatList(panel);

  // Single delegated listener on the left pane — persists across innerHTML refreshes
  panel.querySelector(".cm-co-combat-left").addEventListener("click", e => {
    const row = e.target.closest("[data-combatant-id]");
    if (!row) return;
    const id = row.dataset.combatantId;
    _selectedCombatantId = (_selectedCombatantId === id) ? null : id;
    _applySelection(panel);
    _renderCombatDetail(panel);
  });
}

// ── List refresh ──────────────────────────────────────────────────────────────

function _refreshCombatList(panel) {
  const pane = panel?.querySelector("#cm-co-combat-list-pane");
  if (!pane) return;
  const combat = game.combat;
  if (!combat) {
    pane.innerHTML = `<div class="cm-co-combat-empty">No active combat.</div>`;
    _renderCombatDetail(panel);
    return;
  }
  const isGrouped = (combat.groups?.size ?? 0) > 0;
  pane.innerHTML = isGrouped ? _buildGroupedHTML(combat) : _buildIndividualHTML(combat);
  _applySelection(panel);
  _renderCombatDetail(panel);
}

// ── Selection helpers ─────────────────────────────────────────────────────────

function _applySelection(panel) {
  panel?.querySelectorAll("[data-combatant-id]").forEach(row => {
    row.classList.toggle("cm-co-combatant-selected", row.dataset.combatantId === _selectedCombatantId);
  });
}

// ── Detail pane ───────────────────────────────────────────────────────────────

function _renderCombatDetail(panel) {
  const pane = panel?.querySelector("#cm-co-combat-detail-pane");
  if (!pane) return;

  if (!_selectedCombatantId) {
    pane.innerHTML = `<div class="cm-co-combat-detail-empty">Select a combatant</div>`;
    return;
  }

  const combatant = game.combat?.combatants?.get(_selectedCombatantId);
  if (!combatant) {
    _selectedCombatantId = null;
    pane.innerHTML = `<div class="cm-co-combat-detail-empty">Select a combatant</div>`;
    return;
  }

  // combatant.actor is the synthetic actor for unlinked tokens; base actor for linked
  const actor = combatant.actor;

  let html = `
    <div class="cm-co-combat-detail-header">
      <img class="cm-co-combat-detail-portrait" src="${escHtml(combatant.img ?? "")}" alt="">
      <div class="cm-co-combat-detail-name">${escHtml(combatant.name)}</div>
    </div>`;

  if (actor) {
    const cfg        = getCombatModeConfig();
    const typeFields = cfg[actor.type]?.fields ?? [];
    html += _buildDetailFieldsHtml(actor, typeFields);
  }

  pane.innerHTML = html;

  if (actor) _bindDetailInteractivity(pane, actor);
}

// ── Field rendering ───────────────────────────────────────────────────────────

function _buildDetailFieldsHtml(actor, fields) {
  if (!fields.length) return "";

  const rowMap = new Map();
  for (const f of fields) {
    const r = f.row ?? 1;
    if (!rowMap.has(r)) rowMap.set(r, []);
    rowMap.get(r).push(f);
  }

  const rowsHtml = [...rowMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, rowFields]) =>
      `<div class="cm-co-detail-field-row">${rowFields.map(f => _renderDetailField(actor, f)).join("")}</div>`
    ).join("");

  return `<div class="cm-co-combat-detail-fields">${rowsHtml}</div>`;
}

function _renderDetailField(actor, f) {
  const isFormula = p => /[+\-*/()]/.test(p ?? "");
  const fmt       = v => v === null ? "—" : (Number.isInteger(v) ? v : +v.toFixed(2));

  const rawVal = getActorStat(actor, f.path) ?? null;
  const rawMax = f.type === "currmax" ? (getActorStat(actor, f.pathMax) ?? null) : null;

  const inputOrSpan = (val, path, editable, dataAttr) => {
    if (!editable || isFormula(path)) {
      return `<span class="cm-co-detail-field-val">${fmt(val)}</span>`;
    }
    const v = fmt(val);
    return `<input class="cm-co-detail-field-input" type="text"
      value="${v}" ${dataAttr}="${escHtml(path)}"
      data-base="${v}" autocomplete="off">`;
  };

  let valueHtml;
  if (f.type === "currmax") {
    const currHtml = inputOrSpan(rawVal, f.path,    f.modifiableCurr, "data-path");
    const maxHtml  = inputOrSpan(rawMax, f.pathMax, f.modifiableMax,  "data-path-max");
    valueHtml = `<div class="cm-co-detail-field-currmax">${currHtml}<span class="cm-co-detail-field-sep">/</span>${maxHtml}</div>`;
  } else {
    valueHtml = inputOrSpan(rawVal, f.path, f.modifiable, "data-path");
  }

  return `
    <div class="cm-co-detail-field-cell">
      <div class="cm-co-detail-field-label">${escHtml(f.label || "")}</div>
      ${valueHtml}
    </div>`;
}

// ── Modifiable input interactivity ────────────────────────────────────────────

function _bindDetailInteractivity(pane, actor) {
  pane.querySelectorAll(".cm-co-detail-field-input").forEach(input => {
    const commit = async () => {
      const raw   = input.value.trim();
      const path  = input.dataset.path ?? input.dataset.pathMax;
      const base  = Number(input.dataset.base ?? 0);
      const isDelta = /^[+-]\d/.test(raw);
      const newVal  = isDelta ? base + Number(raw) : Number(raw);

      if (!path || isNaN(newVal)) { input.value = input.dataset.base; return; }

      await actor.update({ [path]: newVal });
      input.dataset.base = String(newVal);
      input.value = String(newVal);
    };

    input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
    input.addEventListener("blur", commit);
  });
}

// ── Individual initiative ─────────────────────────────────────────────────────

function _buildIndividualHTML(combat) {
  const currentId = (combat.turn != null ? combat.turns[combat.turn] : null)?.id ?? null;
  const rows = combat.turns.map(c => _combatantRowHtml(c, c.id === currentId)).join("");
  return `<div class="cm-co-combatant-list">${rows || '<div class="cm-co-combat-empty">No combatants.</div>'}</div>`;
}

// ── Grouped initiative ────────────────────────────────────────────────────────

function _buildGroupedHTML(combat) {
  const html = combat.groups.contents.map(group => {
    const memberRows = [...group.members].map(c => _combatantRowHtml(c, false)).join("");
    return `
      <div class="cm-co-combat-group">
        <div class="cm-co-combat-group-header">
          <span class="cm-co-combat-group-init">${group.initiative ?? "—"}</span>
          <span class="cm-co-combat-group-name">${escHtml(group.name)}</span>
        </div>
        <div class="cm-co-combat-group-members">${memberRows}</div>
      </div>`;
  }).join("");
  return html || `<div class="cm-co-combat-empty">No groups.</div>`;
}

// ── Shared combatant row ──────────────────────────────────────────────────────

function _combatantRowHtml(c, isActive) {
  const disp      = c.token?.disposition ?? 0;
  const dispClass = disp ===  1 ? "cm-friendly"
                  : disp === -1 ? "cm-hostile"
                  : "cm-neutral";
  const classes   = ["cm-co-combatant-row", dispClass,
    isActive     ? "cm-co-combatant-active"   : "",
    c.isDefeated ? "cm-co-combatant-defeated" : "",
  ].filter(Boolean).join(" ");
  const hiddenAttr = c.hidden ? ` title="Hidden"` : "";
  const initLabel  = c.initiative != null ? c.initiative : "—";
  return `
    <div class="${classes}" data-combatant-id="${c.id}"${hiddenAttr}>
      <span class="cm-co-combatant-init">${initLabel}</span>
      <img class="cm-co-combatant-img" src="${escHtml(c.img ?? "")}" alt="">
      <span class="cm-co-combatant-name">${escHtml(c.name)}</span>
    </div>`;
}
