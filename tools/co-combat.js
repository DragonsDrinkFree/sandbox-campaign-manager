/* ============================================================
   Campaign Overview — Combat Tab
   Left pane: live combatant list (individual or grouped initiative).
   Right pane: detail view for the selected combatant.
   ============================================================ */

import { escHtml } from "./utils.js";

// ── Module-level state ────────────────────────────────────────────────────────

const _hooks = [];              // { event, id } pairs
let _selectedCombatantId = null;

// ── Hook lifecycle ────────────────────────────────────────────────────────────

export function setupCombatHooks(panel) {
  const refresh = () => _refreshCombatList(panel);
  for (const ev of ["updateCombat", "createCombatant", "updateCombatant", "deleteCombatant"]) {
    _hooks.push({ event: ev, id: Hooks.on(ev, refresh) });
  }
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

  pane.innerHTML = `
    <div class="cm-co-combat-detail-header">
      <img class="cm-co-combat-detail-portrait" src="${escHtml(combatant.img ?? "")}" alt="">
      <div class="cm-co-combat-detail-name">${escHtml(combatant.name)}</div>
    </div>`;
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
