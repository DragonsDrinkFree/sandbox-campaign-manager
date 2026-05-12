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
let _statusPickerDlg      = null;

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
  _statusPickerDlg?.close();
  _statusPickerDlg = null;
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
    html += _buildStatusHtml(actor);
    const cfg        = getCombatModeConfig();
    const typeFields = cfg[actor.type]?.fields ?? [];
    html += _buildDetailFieldsHtml(actor, typeFields);
  }

  pane.innerHTML = html;

  if (actor) {
    _bindDetailInteractivity(pane, actor, panel);
    _bindStatusInteractivity(pane, actor, panel);
  }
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

// ── Status effects row ────────────────────────────────────────────────────────

function _buildStatusHtml(actor) {
  const activeIds = actor.statuses ?? new Set();
  const icons = [...activeIds].map(id => {
    const cfg = CONFIG.statusEffects.find(s => s.id === id);
    if (!cfg) return "";
    const label = game.i18n.localize(cfg.name ?? id);
    return `<img class="cm-co-status-icon" src="${escHtml(cfg.img ?? "")}"
      title="${escHtml(label)}" data-status-id="${id}">`;
  }).join("");

  const pickerOpen = _statusPickerDlg?.rendered ?? false;
  return `<div class="cm-co-status-effects-row">
    <button class="cm-co-status-add-btn" type="button" title="Add/remove status effects">${pickerOpen ? "−" : "+"}</button>
    <div class="cm-co-status-icons">${icons}</div>
  </div>`;
}

function _bindStatusInteractivity(pane, actor, panel) {
  pane.querySelector(".cm-co-status-add-btn")?.addEventListener("click", (e) => {
    if (_statusPickerDlg?.rendered) { _statusPickerDlg.close(); return; }
    const btn = e.currentTarget;
    setTimeout(() => _openStatusPicker(actor, panel, btn), 0);
  });
  pane.querySelectorAll(".cm-co-status-icon").forEach(img => {
    img.addEventListener("click", async () => {
      await actor.toggleStatusEffect(img.dataset.statusId);
      _renderCombatDetail(panel);
    });
  });
}

function _openStatusPicker(actor, panel, anchorEl) {
  const actorType = actor.type;
  const choices = CONFIG.statusEffects.filter(s => {
    if (s.hud === false) return false;
    if (s.hud?.actorTypes && !s.hud.actorTypes.includes(actorType)) return false;
    return true;
  });

  const iconsHtml = choices.map(s => {
    const label = game.i18n.localize(s.name ?? s.id);
    const active = (actor.statuses ?? new Set()).has(s.id);
    return `<img class="cm-co-status-picker-icon${active ? " active" : ""}"
      src="${escHtml(s.img ?? "")}" title="${escHtml(label)}" data-status-id="${s.id}">`;
  }).join("");

  // Compute anchor position before constructing the dialog so it renders in
  // the right place immediately — avoids the flash-in-centre problem.
  const rect   = anchorEl?.getBoundingClientRect();
  const posOpts = rect
    ? { left: Math.min(rect.left, window.innerWidth - 328), top: rect.bottom + 4 }
    : {};

  const dlg = new Dialog({
    title: "Status Effects",
    content: `<div class="cm-co-status-picker-wrap">
      <div class="cm-co-status-picker-search-row">
        <i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-co-status-search" type="text" placeholder="Filter…" autocomplete="off">
      </div>
      <div class="cm-co-status-picker">${iconsHtml}</div>
    </div>`,
    buttons: { close: { label: "Close" } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 320, ...posOpts });

  _statusPickerDlg = dlg;
  dlg.render(true);

  // Flip button label and restore it when the dialog closes for any reason
  const addBtn = panel.querySelector(".cm-co-status-add-btn");
  if (addBtn) addBtn.textContent = "−";
  const closeHookId = Hooks.on("closeDialog", (closedApp) => {
    if (closedApp !== dlg) return;
    Hooks.off("closeDialog", closeHookId);
    if (_statusPickerDlg === dlg) _statusPickerDlg = null;
    const b = panel.querySelector(".cm-co-status-add-btn");
    if (b) b.textContent = "+";
  });

  setTimeout(() => {
    const root = dlg.element?.[0];
    if (!root) return;
    dlg.bringToTop();
    if (root) root.style.zIndex = "10200";

    const searchInput = root.querySelector("#cm-co-status-search");
    searchInput?.addEventListener("input", () => {
      const q = searchInput.value.toLowerCase();
      root.querySelectorAll(".cm-co-status-picker-icon").forEach(img => {
        img.style.display = img.title.toLowerCase().includes(q) ? "" : "none";
      });
    });
    searchInput?.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const visible = [...root.querySelectorAll(".cm-co-status-picker-icon")]
        .filter(img => img.style.display !== "none");
      if (visible.length === 1) visible[0].click();
    });
    searchInput?.focus();

    root.querySelectorAll(".cm-co-status-picker-icon").forEach(img => {
      img.addEventListener("click", async () => {
        await actor.toggleStatusEffect(img.dataset.statusId);
        img.classList.toggle("active", (actor.statuses ?? new Set()).has(img.dataset.statusId));
        _renderCombatDetail(panel);
      });
    });

    // Keep dialog anchored to the + button when the overview window is dragged
    const overview = document.querySelector("#cm-campaign-overview");
    if (overview) {
      const obs = new MutationObserver(() => {
        if (!_statusPickerDlg?.rendered) { obs.disconnect(); return; }
        const btn = panel.querySelector(".cm-co-status-add-btn");
        if (!btn) return;
        const r = btn.getBoundingClientRect();
        _statusPickerDlg.setPosition({
          left: Math.min(r.left, window.innerWidth - 328),
          top:  r.bottom + 4,
        });
      });
      obs.observe(overview, { attributes: true, attributeFilter: ["style"] });
    }
  }, 80);
}

// ── Modifiable input interactivity ────────────────────────────────────────────

function _bindDetailInteractivity(pane, actor, panel) {
  pane.querySelectorAll(".cm-co-detail-field-input").forEach(input => {
    const commit = async () => {
      const raw   = input.value.trim();
      const path  = input.dataset.path ?? input.dataset.pathMax;
      const base  = Number(input.dataset.base ?? 0);
      const isDelta = /^[+-]\d/.test(raw);
      const newVal  = isDelta ? base + Number(raw) : Number(raw);

      if (!path || isNaN(newVal)) { input.value = input.dataset.base; return; }

      await actor.update({ [path]: newVal });
      _renderCombatDetail(panel);
    };

    input.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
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
