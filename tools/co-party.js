/* ============================================================
   Campaign Overview — Party Tab
   ============================================================ */

import { CO } from "./co-state.js";
import { MODULE_ID, getMapConfig } from "./map-manager.js";
import { escHtml } from "./utils.js";
import {
  getParties, getActiveParty, getActivePartyId, saveActivePartyId,
  getPartyConfig, savePartyConfig, saveParties, newPartyId,
  getActorStat, formatTimeDelta,
} from "./party-manager.js";
import { getPartyExplorationStats, getExplorationMovementType, isInCombatMode } from "./exploration-manager.js";

// ── Party tab ─────────────────────────────────────────────────────────────────

const _CO_PM_RESERVED_DERIVED_IDS = new Set(["overland", "exploration", "combat"]);
const _CO_PM_RESERVED_DERIVED_DEFAULTS = [
  { id: "overland",    label: "Overland Movement",   color: "#8899bb", path: "", derivation: "lowest" },
  { id: "exploration", label: "Exploration Movement", color: "#8899bb", path: "", derivation: "lowest" },
  { id: "combat",      label: "Combat Movement",      color: "#8899bb", path: "", derivation: "lowest" },
];

function _pmPanel() {
  return CO.panelEl?.querySelector("#cm-co-panel-party");
}

export function renderPartyTab(panel) {
  if (!panel) return;
  panel.innerHTML = _partyTabHTML();
  _bindPartyTabEvents(panel);
  _pmRender();
}

function _partyTabHTML() {
  return `
    <div class="cm-pm-body">
      <!-- Party CRUD -->
      <div class="cm-pm-section">
        <div class="cm-pm-row">
          <button id="cm-co-pm-new-btn"    class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.NewParty")}"><i class="fa-solid fa-plus"></i></button>
          <button id="cm-co-pm-rename-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.RenameParty")}"><i class="fa-solid fa-pen"></i></button>
          <button id="cm-co-pm-delete-btn" class="cm-pm-icon-btn cm-pm-danger" title="${game.i18n.localize("CM.PartyManager.DeleteParty")}"><i class="fa-solid fa-trash"></i></button>
          <button id="cm-co-pm-config-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.Configure")}"><i class="fa-solid fa-gear"></i></button>
          <button id="cm-co-pm-tracker-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.Controls.TokenTracker")}"><i class="fa-solid fa-route"></i></button>
        </div>
      </div>

      <!-- World time -->
      <div class="cm-pm-section" id="cm-co-pm-time-section" style="display:none;">
        <div class="cm-pm-section-label">${game.i18n.localize("CM.PartyManager.PartyTime")}</div>
        <div class="cm-pm-time-row">
          <span id="cm-co-pm-sync-dot" class="cm-pm-sync cm-pm-sync-none" title="${game.i18n.localize("CM.PartyManager.NoTimeSaved")}">●</span>
          <span id="cm-co-pm-time-delta" class="cm-pm-time-delta">${game.i18n.localize("CM.PartyManager.NoTimeSaved")}</span>
          <button id="cm-co-pm-time-save" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.SaveTime")}</button>
          <button id="cm-co-pm-time-load" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.LoadTime")}</button>
        </div>
      </div>

      <!-- Party members -->
      <div class="cm-pm-section" id="cm-co-pm-members-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyMembers")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-co-pm-members" class="cm-pm-drop-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>
        </div>
      </div>

      <!-- Party token + derived resources -->
      <div class="cm-pm-section" id="cm-co-pm-token-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyToken")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-co-pm-token-zone" class="cm-pm-drop-zone cm-pm-single-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>
        </div>
        <div class="cm-pm-time-row" style="margin-top:4px;">
          <button id="cm-co-pm-rest-btn" class="cm-pm-btn-sm" title="${game.i18n.localize("CM.PartyManager.RestTitle")}">
            <i class="fa-solid fa-campground" style="margin-right:4px;"></i>${game.i18n.localize("CM.PartyManager.Rest")}
          </button>
          <button id="cm-co-pm-merge-btn" class="cm-pm-btn-sm" style="display:none;">
            <i id="cm-co-pm-merge-icon" class="fa-solid fa-compress" style="margin-right:4px;"></i>
            <span id="cm-co-pm-merge-label">Merge</span>
          </button>
          <label id="cm-co-pm-overland-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.OverlandLabel")}</span>
            <input type="number" id="cm-co-pm-overland-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
          <label id="cm-co-pm-exploration-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.ExplorationLabel")}</span>
            <input type="number" id="cm-co-pm-exploration-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
          <label id="cm-co-pm-combat-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.CombatLabel")}</span>
            <input type="number" id="cm-co-pm-combat-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
        </div>
      </div>
    </div>`;
}

function _bindPartyTabEvents(panel) {
  panel.querySelector("#cm-co-pm-new-btn").addEventListener("click",    () => _pmPromptNewParty());
  panel.querySelector("#cm-co-pm-rename-btn").addEventListener("click", () => _pmPromptRenameParty());
  panel.querySelector("#cm-co-pm-delete-btn").addEventListener("click", () => _pmPromptDeleteParty());
  panel.querySelector("#cm-co-pm-config-btn").addEventListener("click", () => _pmOpenConfigDialog());

  panel.querySelector("#cm-co-pm-tracker-btn").addEventListener("click", () => {
    const next = !game.settings.get(MODULE_ID, "trackerActive");
    window.CampaignMaster?.setTrackerActive?.(next);
  });

  panel.querySelector("#cm-co-pm-time-save").addEventListener("click", () => _pmSaveTime());
  panel.querySelector("#cm-co-pm-time-load").addEventListener("click", () => _pmLoadTime());
  panel.querySelector("#cm-co-pm-rest-btn").addEventListener("click",  () => _pmRest());
  panel.querySelector("#cm-co-pm-merge-btn").addEventListener("click", () => _pmMergeToggle());

  panel.querySelector("#cm-co-pm-overland-max").addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.overlandMax = e.target.value;
    await savePartyConfig(cfg);
  });
  panel.querySelector("#cm-co-pm-exploration-max").addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.explorationMax = e.target.value;
    await savePartyConfig(cfg);
  });
  panel.querySelector("#cm-co-pm-combat-max")?.addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.combatMax = e.target.value;
    await savePartyConfig(cfg);
  });

  // Delegated remove buttons (party member, party token, or retainer)
  panel.addEventListener("click", async (e) => {
    const btn = e.target.closest(".cm-pm-remove-btn");
    if (!btn) return;
    await _pmRemoveMember(btn.dataset.id, btn.dataset.slot, btn.dataset.member);
  });

  // Avatar click — open actor sheet (matches both member and retainer chips)
  panel.addEventListener("click", (e) => {
    const img = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (!img) return;
    game.actors.get(img.dataset.actorid)?.sheet?.render(true);
  });

  // Drag avatars FROM party panel onto the canvas (creates token) — matches
  // both member and retainer chips.
  panel.addEventListener("dragstart", (e) => {
    const img = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (!img) return;
    e.dataTransfer.setData("text/plain",
      JSON.stringify({ type: "Actor", uuid: `Actor.${img.dataset.actorid}` }));
  });

  // Retainer row expand/collapse toggle
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-pm-retainer-toggle");
    if (!btn) return;
    const memberId = btn.dataset.member;
    const row = panel.querySelector(`.cm-pm-retainer-row[data-member="${memberId}"]`);
    if (!row) return;
    const nowCollapsed = row.classList.toggle("cm-pm-collapsed");
    btn.classList.toggle("cm-pm-expanded", !nowCollapsed);
    if (nowCollapsed) _pmExpandedRetainers.delete(memberId);
    else              _pmExpandedRetainers.add(memberId);
  });

  // Deploy retainers — the "Group" square in the expanded strip, and the
  // main-row deploy button (usable without expanding the retainer row).
  panel.addEventListener("click", async (e) => {
    const btn = e.target.closest(".cm-pm-retainer-group[data-member], .cm-pm-deploy-btn[data-member]");
    if (!btn) return;
    await _pmDeployRetainers(btn.dataset.member);
  });

  _pmBindDropZone(panel.querySelector("#cm-co-pm-members"),    "member");
  _pmBindDropZone(panel.querySelector("#cm-co-pm-token-zone"), "token");

  // Retainer drop zones — one per expanded member row. Delegated on the
  // shared #cm-co-pm-members container (rows are recreated on every render,
  // so per-row binding would need to be redone after each _pmRenderMembers()).
  const membersZone = panel.querySelector("#cm-co-pm-members");
  membersZone?.addEventListener("dragover", (e) => {
    const row = e.target.closest(".cm-pm-retainer-row[data-member]");
    if (!row) return;
    e.preventDefault();
    row.classList.add("cm-pm-drag-over");
  });
  membersZone?.addEventListener("dragleave", (e) => {
    const row = e.target.closest(".cm-pm-retainer-row[data-member]");
    if (row) row.classList.remove("cm-pm-drag-over");
  });
  membersZone?.addEventListener("drop", async (e) => {
    const row = e.target.closest(".cm-pm-retainer-row[data-member]");
    if (!row) return;
    e.preventDefault();
    row.classList.remove("cm-pm-drag-over");
    let data;
    try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
    if (data.type !== "Actor") return;
    let actorId = data.id ?? null;
    if (!actorId && data.uuid) { const doc = await fromUuid(data.uuid); actorId = doc?.id ?? null; }
    if (!actorId) return;
    await _pmAddRetainer(row.dataset.member, actorId);
  });
}

// ── Party render functions ─────────────────────────────────────────────────────

export function pmRender() {
  _pmRender();
}

function _pmRender() {
  const panel = _pmPanel();
  if (!panel) return;
  _pmRenderSelector();
  _pmRefreshTimeSection();
  _pmRenderMembers();
  _pmRenderToken();
  _pmRefreshRestControls();
  _pmRefreshMergeButton();
}

function _pmRenderSelector() {
  const panel  = _pmPanel();
  if (!panel) return;
  const parties  = getParties();
  const activeId = getActivePartyId();
  const hasParty = !!(activeId && parties[activeId]);
  panel.querySelector("#cm-co-pm-rename-btn").disabled = !hasParty;
  panel.querySelector("#cm-co-pm-delete-btn").disabled = !hasParty;
  panel.querySelector("#cm-co-pm-time-section").style.display    = hasParty ? "" : "none";
  panel.querySelector("#cm-co-pm-members-section").style.display = hasParty ? "" : "none";
  panel.querySelector("#cm-co-pm-token-section").style.display   = hasParty ? "" : "none";

  // Sync tracker toggle button state
  const trackerBtn = panel.querySelector("#cm-co-pm-tracker-btn");
  if (trackerBtn) trackerBtn.classList.toggle("active", !!game.settings.get(MODULE_ID, "trackerActive"));
}

function _pmRefreshTimeSection() {
  const panel = _pmPanel();
  if (!panel) return;
  const party = getActiveParty();
  if (!party) return;

  const deltaEl = panel.querySelector("#cm-co-pm-time-delta");
  const dot     = panel.querySelector("#cm-co-pm-sync-dot");

  if (party.timestamp == null) {
    if (deltaEl) { deltaEl.textContent = game.i18n.localize("CM.PartyManager.NoTimeSaved"); deltaEl.className = "cm-pm-time-delta"; }
    if (dot)     { dot.className = "cm-pm-sync cm-pm-sync-none"; dot.title = game.i18n.localize("CM.PartyManager.NoSavedTime"); }
    return;
  }

  const inSync = Math.abs(game.time.worldTime - party.timestamp) < 2;
  if (deltaEl) {
    deltaEl.textContent = inSync ? game.i18n.localize("CM.PartyManager.InSync") : formatTimeDelta(party.timestamp, game.time.worldTime);
    deltaEl.className   = `cm-pm-time-delta${inSync ? " cm-pm-time-insync" : ""}`;
  }
  if (dot) {
    dot.className = `cm-pm-sync ${inSync ? "cm-pm-sync-ok" : "cm-pm-sync-off"}`;
    dot.title     = inSync ? game.i18n.localize("CM.PartyManager.InSync") : game.i18n.localize("CM.PartyManager.TimeDiffers");
  }
}

function _pmRenderMembers() {
  const panel = _pmPanel();
  const zone  = panel?.querySelector("#cm-co-pm-members");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();
  if (!party?.members?.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>`;
    return;
  }
  zone.innerHTML = party.members
    .map(id => _pmMemberRowHtml(id, cfg, "member", party.retainers?.[id] ?? []))
    .join("");
}

function _pmRenderToken() {
  const panel = _pmPanel();
  const zone  = panel?.querySelector("#cm-co-pm-token-zone");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();

  const derived = _pmMergeDefaultDerived(cfg.derivedFields ?? [])
    .filter(f => {
      if (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    return true;
      if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) return true;
      if (f.id === "combat"      && cfg.overrideCombat      && cfg.combatMax)      return true;
      return !!f.path?.trim();
    })
    .map(f => {
      let computed;
      if      (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    computed = Number(cfg.overlandMax);
      else if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) computed = Number(cfg.explorationMax);
      else if (f.id === "combat"      && cfg.overrideCombat      && cfg.combatMax)      computed = Number(cfg.combatMax);
      else computed = _pmComputeDerived(f, party);
      return { ...f, computed };
    })
    .filter(f => f.computed != null);

  if (!party?.partyTokenId && !derived.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>`;
    return;
  }

  let html = party?.partyTokenId ? _pmMemberRowHtml(party.partyTokenId, { trackedFields: [] }, "token") : "";

  if (derived.length) {
    const movementType      = (getMapConfig() ?? {}).movementType ?? "untracked";
    const isTrackedExploration = getExplorationMovementType() === "tracked";
    const explStats         = isTrackedExploration ? getPartyExplorationStats(party) : null;

    html += `<div class="cm-pm-derived-section">
      <div class="cm-pm-derived-hdr">${game.i18n.localize("CM.PartyManager.DerivedResources")}</div>
      ${derived.map(f => {
        let valStr  = String(f.computed);
        let dotTip  = "";

        if (f.id === "overland") {
          if (f.id === movementType && party?.movementRemaining != null)
            valStr = `${party.movementRemaining} / ${f.computed}`;
          dotTip = (party?.members ?? []).map(id => {
            const a = game.actors.get(id);
            if (!a) return null;
            const spd = f.path?.trim() ? (getActorStat(a, f.path) ?? "?") : "?";
            return `${a.name}: ${spd}`;
          }).filter(Boolean).join("\n");
        } else if (f.id === "exploration") {
          if (isTrackedExploration && explStats) valStr = `${explStats.remaining} / ${explStats.max}`;
          if (explStats?.members?.length)
            dotTip = explStats.members.map(m => `${m.name}: ${Math.max(0, m.max - m.used)}/${m.max}`).join("\n");
        } else if (f.id === "combat") {
          dotTip = (party?.members ?? []).map(id => {
            const a = game.actors.get(id);
            if (!a) return null;
            const spd = f.path?.trim() ? (getActorStat(a, f.path) ?? "?") : "?";
            return `${a.name}: ${spd}`;
          }).filter(Boolean).join("\n");
        }

        const dotHtml = dotTip
          ? `<i class="fa-solid fa-circle-info cm-pm-derived-dot" title="${escHtml(dotTip)}"></i>`
          : `<i class="fa-solid fa-circle-info cm-pm-derived-dot cm-pm-derived-dot--empty"></i>`;

        return `<div class="cm-pm-derived-row" style="color:${f.color || "#8899bb"}">
          ${dotHtml}
          <span class="cm-pm-derived-lbl">${f.label}</span>
          <span class="cm-pm-derived-val">${valStr}</span>
          <span class="cm-pm-derived-deriv">${f.derivation}</span>
        </div>`;
      }).join("")}
    </div>`;
  }

  if (isInCombatMode()) {
    html += `<div class="cm-combat-mode-indicator">${game.i18n.localize("CM.CombatMode.Label")}</div>`;
  }

  zone.innerHTML = html;
}

function _pmRefreshRestControls() {
  const panel = _pmPanel();
  if (!panel) return;
  const cfg = getPartyConfig();

  const overlandLabel    = panel.querySelector("#cm-co-pm-overland-label");
  const explorationLabel = panel.querySelector("#cm-co-pm-exploration-label");
  const combatLabel      = panel.querySelector("#cm-co-pm-combat-label");
  const overlandInput    = panel.querySelector("#cm-co-pm-overland-max");
  const explorationInput = panel.querySelector("#cm-co-pm-exploration-max");
  const combatInput      = panel.querySelector("#cm-co-pm-combat-max");

  if (overlandLabel) {
    overlandLabel.style.display = cfg.overrideOverland ? "" : "none";
    if (cfg.overrideOverland && overlandInput && overlandInput !== document.activeElement)
      overlandInput.value = cfg.overlandMax ?? "";
  }
  if (explorationLabel) {
    explorationLabel.style.display = cfg.overrideExploration ? "" : "none";
    if (cfg.overrideExploration && explorationInput && explorationInput !== document.activeElement)
      explorationInput.value = cfg.explorationMax ?? "";
  }
  if (combatLabel) {
    combatLabel.style.display = cfg.overrideCombat ? "" : "none";
    if (cfg.overrideCombat && combatInput && combatInput !== document.activeElement)
      combatInput.value = cfg.combatMax ?? "";
  }
}

// Transient (not persisted) set of member actor IDs whose retainer row is
// currently expanded. Resets on module reload — that's fine, this is purely
// a display convenience, not campaign state.
const _pmExpandedRetainers = new Set();

function _pmRetainerChipHtml(actorId, memberId) {
  const actor = game.actors.get(actorId);
  if (!actor) {
    return `<div class="cm-pm-retainer-chip cm-pm-missing">
      <button class="cm-pm-remove-btn cm-pm-retainer-remove-btn" data-id="${actorId}" data-slot="retainer" data-member="${memberId}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }
  const img  = actor.img  ?? "icons/svg/mystery-man.svg";
  const name = actor.name ?? "Unknown";
  return `<div class="cm-pm-retainer-chip">
    <img class="cm-pm-avatar cm-pm-retainer-avatar" src="${img}" title="${escHtml(name)}" data-actorid="${actorId}" draggable="true" />
    <div class="cm-pm-retainer-chip-name">${escHtml(name)}</div>
    <button class="cm-pm-remove-btn cm-pm-retainer-remove-btn" data-id="${actorId}" data-slot="retainer" data-member="${memberId}" title="Remove">
      <i class="fa-solid fa-times"></i>
    </button>
  </div>`;
}

function _pmMemberRowHtml(actorId, cfg, slot, retainerIds = []) {
  const actor = game.actors.get(actorId);
  if (!actor) {
    return `<div class="cm-pm-member-row cm-pm-missing">
      <span class="cm-pm-member-name" style="color:#666;font-style:italic;">Unknown actor</span>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }

  const img        = actor.img  ?? "icons/svg/mystery-man.svg";
  const name       = actor.name ?? "Unknown";
  const labelColor  = cfg.labelColor  ?? "#555555";
  const statFontSize = cfg.statFontSize ?? 16;

  function _renderTrackedField(f) {
    if (f.type === "currmax") {
      const val    = getActorStat(actor, f.path);
      const valMax = f.pathMax?.trim() ? getActorStat(actor, f.pathMax) : null;
      if (val == null && valMax == null) return null;
      const maxColor = f.colorMax || "#aa3030";
      const lbl = f.label ? `<span style="color:${labelColor}">${f.label}: </span>` : "";
      let s = lbl;
      if (val    != null) s += `<span style="color:${f.color || "#e04040"};font-weight:600">${val}</span>`;
      if (val    != null && valMax != null) s += `<span class="cm-pm-stat-sep" style="color:${labelColor}"> / </span>`;
      if (valMax != null) s += `<span style="color:${maxColor}">${valMax}</span>`;
      if (f.showPct && val != null && valMax != null && Number(valMax) !== 0) {
        const pct = Math.round(Number(val) / Number(valMax) * 100);
        s += ` <span style="color:${maxColor};font-size:9px">(${pct}%)</span>`;
      }
      return s;
    } else {
      const val = getActorStat(actor, f.path);
      if (val == null) return null;
      const lbl = f.label ? `<span style="color:${labelColor}">${f.label}: </span>` : "";
      return `${lbl}<span style="color:${f.color || "#aaa"}">${val}</span>`;
    }
  }

  // Group fields by row number (preserving order), render each group on its own line
  const rowMap = new Map();
  (cfg.trackedFields ?? []).filter(f => f.path?.trim()).forEach(f => {
    const r = f.row ?? 1;
    if (!rowMap.has(r)) rowMap.set(r, []);
    rowMap.get(r).push(f);
  });

  const statsHtml = [...rowMap.values()]
    .map(fields => {
      const parts = fields.map(_renderTrackedField).filter(Boolean);
      return parts.length
        ? `<div class="cm-pm-member-stats" style="font-size:${statFontSize}px">${parts.join('<span class="cm-pm-stat-dot"> · </span>')}</div>`
        : "";
    })
    .filter(Boolean)
    .join("");

  // The party token slot has no retainers of its own — skip the toggle/strip.
  if (slot !== "member") {
    return `<div class="cm-pm-member-row">
      <img class="cm-pm-avatar" src="${img}" title="${name}" data-actorid="${actorId}" draggable="true" />
      <div class="cm-pm-member-info">
        <div class="cm-pm-member-name">${name}</div>
        ${statsHtml}
      </div>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }

  const expanded = _pmExpandedRetainers.has(actorId);
  const retainerChipsHtml = retainerIds.length
    ? retainerIds.map(id => _pmRetainerChipHtml(id, actorId)).join("")
    : `<span class="cm-pm-retainer-hint">${game.i18n.localize("CM.PartyManager.DropRetainerHint")}</span>`;

  return `<div class="cm-pm-member-row-wrap">
    <div class="cm-pm-member-row">
      <button class="cm-pm-retainer-toggle${expanded ? " cm-pm-expanded" : ""}" data-member="${actorId}" title="${game.i18n.localize("CM.PartyManager.ToggleRetainers")}">
        <i class="fa-solid fa-chevron-right"></i>
      </button>
      <img class="cm-pm-avatar" src="${img}" title="${name}" data-actorid="${actorId}" draggable="true" />
      <div class="cm-pm-member-info">
        <div class="cm-pm-member-name">${name}</div>
        ${statsHtml}
      </div>
      <button class="cm-pm-deploy-btn${retainerIds.length ? "" : " cm-pm-deploy-btn--empty"}" data-member="${actorId}" title="${game.i18n.localize("CM.PartyManager.DeployGroup")}">
        <i class="fa-solid fa-layer-group"></i>
      </button>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>
    <div class="cm-pm-retainer-row${expanded ? "" : " cm-pm-collapsed"}" data-member="${actorId}">
      <div class="cm-pm-retainer-strip">${retainerChipsHtml}</div>
      <div class="cm-pm-retainer-group" data-member="${actorId}" title="${game.i18n.localize("CM.PartyManager.DeployGroup")}">
        <i class="fa-solid fa-layer-group"></i>
      </div>
    </div>
  </div>`;
}

// ── Wall / grid utilities (for merge/unmerge spread) ─────────────────────────
// Line-segment intersection logic mirrors exploration-painter.js (_segmentsIntersect)

function _getWallSegments() {
  if (!canvas.walls?.placeables) return [];
  return canvas.walls.placeables.flatMap(w => {
    const c = w.document?.c ?? [];
    if (c.length < 4) return [];
    return [{ x1: c[0], y1: c[1], x2: c[2], y2: c[3] }];
  });
}

function _linesIntersect(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) {
  const d1x = ax2 - ax1, d1y = ay2 - ay1;
  const d2x = bx2 - bx1, d2y = by2 - by1;
  const cross = d1x * d2y - d1y * d2x;
  if (Math.abs(cross) < 1e-8) return false;
  const dx = bx1 - ax1, dy = by1 - ay1;
  const t = (dx * d2y - dy * d2x) / cross;
  const u = (dx * d1y - dy * d1x) / cross;
  return t > 0.05 && t < 0.95 && u >= 0 && u <= 1;
}

function _wallBlocksMovement(from, to, walls) {
  for (const w of walls) {
    if (_linesIntersect(from.x, from.y, to.x, to.y, w.x1, w.y1, w.x2, w.y2)) return true;
  }
  return false;
}

// ── Merge / Unmerge ──────────────────────────────────────────────────────────

function _pmRefreshMergeButton() {
  const panel = _pmPanel();
  const btn   = panel?.querySelector("#cm-co-pm-merge-btn");
  const label = panel?.querySelector("#cm-co-pm-merge-label");
  const icon  = panel?.querySelector("#cm-co-pm-merge-icon");
  if (!btn) return;

  const party = getActiveParty();
  if (!party?.partyTokenId || !party.members?.length) {
    btn.style.display = "none";
    return;
  }

  const partyTokenOnCanvas = !!canvas.scene?.tokens.find(t => t.actorId === party.partyTokenId);
  const memberTokensOnCanvas = party.members.some(id => canvas.scene?.tokens.find(t => t.actorId === id));

  if (partyTokenOnCanvas) {
    btn.style.display = "";
    label.textContent = game.i18n.localize("CM.PartyManager.Unmerge");
    icon.className    = "fa-solid fa-expand";
    btn.title         = game.i18n.localize("CM.PartyManager.Unmerge");
  } else if (memberTokensOnCanvas) {
    btn.style.display = "";
    label.textContent = game.i18n.localize("CM.PartyManager.Merge");
    icon.className    = "fa-solid fa-compress";
    btn.title         = game.i18n.localize("CM.PartyManager.Merge");
  } else {
    btn.style.display = "none";
  }
}

async function _pmMergeToggle() {
  const party = getActiveParty();
  if (!party?.partyTokenId) return;
  const partyTokenOnCanvas = !!canvas.scene?.tokens.find(t => t.actorId === party.partyTokenId);
  if (partyTokenOnCanvas) await _pmUnmerge();
  else                     await _pmMerge();
}

// ── Unmerge (party token → individual member tokens) ─────────────────────────

function _computeSpreadPositions(centerOffset, count) {
  const adjacent = canvas.grid.getAdjacentOffsets(centerOffset);
  const walls    = _getWallSegments();
  const centerPx = canvas.grid.getCenterPoint(centerOffset);

  // Filter to cells not blocked by a wall from center
  const valid = adjacent.filter(adj => {
    const adjPx = canvas.grid.getCenterPoint(adj);
    return !_wallBlocksMovement(centerPx, adjPx, walls);
  });

  // Fisher-Yates shuffle
  for (let i = valid.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [valid[i], valid[j]] = [valid[j], valid[i]];
  }

  const positions = [];
  for (let i = 0; i < count; i++) {
    positions.push(i < valid.length ? valid[i] : centerOffset);
  }
  return positions;
}

async function _pmUnmerge() {
  const party = getActiveParty();
  if (!party?.partyTokenId || !party.members?.length) return;

  const partyTokenDoc = canvas.scene.tokens.find(t => t.actorId === party.partyTokenId);
  if (!partyTokenDoc) return;

  // Record position before deleting
  const gs = canvas.grid.size;
  const cx = partyTokenDoc.x + partyTokenDoc.width  * gs / 2;
  const cy = partyTokenDoc.y + partyTokenDoc.height * gs / 2;
  const centerOffset = canvas.grid.getOffset({ x: cx, y: cy });

  await partyTokenDoc.delete();

  // Compute spread positions and create member tokens
  const positions  = _computeSpreadPositions(centerOffset, party.members.length);
  const tokenDatas = [];
  for (let idx = 0; idx < party.members.length; idx++) {
    const actor = game.actors.get(party.members[idx]);
    if (!actor) continue;
    const td    = actor.prototypeToken.toObject();
    td.actorId  = actor.id;
    const center = canvas.grid.getCenterPoint(positions[idx]);
    td.x = center.x - (td.width  * gs / 2);
    td.y = center.y - (td.height * gs / 2);
    tokenDatas.push(td);
  }
  if (tokenDatas.length) {
    await canvas.scene.createEmbeddedDocuments("Token", tokenDatas);
  }
}

// ── Merge (individual member tokens → party token) ───────────────────────────

function _computeMergePlacement(party, allMemberTokenDocs) {
  const gs = canvas.grid.size;

  function tokenOffset(td) {
    return canvas.grid.getOffset({
      x: td.x + td.width  * gs / 2,
      y: td.y + td.height * gs / 2,
    });
  }

  function tokenCenter(td) {
    return {
      x: td.x + td.width  * gs / 2,
      y: td.y + td.height * gs / 2,
    };
  }

  // Case A: User has party member tokens selected on canvas
  const controlled = canvas.tokens.controlled.filter(
    t => party.members.includes(t.document.actorId)
  );

  if (controlled.length === 1) {
    return tokenOffset(controlled[0].document);
  }

  if (controlled.length > 1) {
    // Multiple selected → pick the one closest to the centroid of ALL members
    const allCenters = allMemberTokenDocs.map(tokenCenter);
    const centroid = {
      x: allCenters.reduce((s, c) => s + c.x, 0) / allCenters.length,
      y: allCenters.reduce((s, c) => s + c.y, 0) / allCenters.length,
    };
    let bestDoc  = controlled[0].document;
    let bestDist = Infinity;
    for (const tok of controlled) {
      const c = tokenCenter(tok.document);
      const d = Math.hypot(c.x - centroid.x, c.y - centroid.y);
      if (d < bestDist) { bestDist = d; bestDoc = tok.document; }
    }
    return tokenOffset(bestDoc);
  }

  // Case B: No selection — find the two closest members (cluster)
  if (allMemberTokenDocs.length === 1) {
    return tokenOffset(allMemberTokenDocs[0]);
  }

  let bestPairDist = Infinity;
  let bestA = allMemberTokenDocs[0], bestB = allMemberTokenDocs[1];
  for (let i = 0; i < allMemberTokenDocs.length; i++) {
    for (let j = i + 1; j < allMemberTokenDocs.length; j++) {
      const ca = tokenCenter(allMemberTokenDocs[i]);
      const cb = tokenCenter(allMemberTokenDocs[j]);
      const d  = Math.hypot(ca.x - cb.x, ca.y - cb.y);
      if (d < bestPairDist) {
        bestPairDist = d;
        bestA = allMemberTokenDocs[i];
        bestB = allMemberTokenDocs[j];
      }
    }
  }

  // Midpoint of closest pair, snapped to grid
  const ca  = tokenCenter(bestA);
  const cb  = tokenCenter(bestB);
  const mid = { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 };
  return canvas.grid.getOffset(mid);
}

async function _pmMerge() {
  const party = getActiveParty();
  if (!party?.partyTokenId || !party.members?.length) return;

  // Find all member tokens on canvas
  const memberTokenDocs = party.members
    .map(id => canvas.scene.tokens.find(t => t.actorId === id))
    .filter(Boolean);
  if (!memberTokenDocs.length) return;

  // Determine where to place the party token
  const placeOffset = _computeMergePlacement(party, memberTokenDocs);

  // Delete all member tokens
  await canvas.scene.deleteEmbeddedDocuments("Token", memberTokenDocs.map(t => t.id));

  // Create party token (skip if somehow already on canvas)
  if (canvas.scene.tokens.find(t => t.actorId === party.partyTokenId)) return;
  const actor = game.actors.get(party.partyTokenId);
  if (!actor) return;

  const gs     = canvas.grid.size;
  const td     = actor.prototypeToken.toObject();
  td.actorId   = actor.id;
  const center = canvas.grid.getCenterPoint(placeOffset);
  td.x = center.x - (td.width  * gs / 2);
  td.y = center.y - (td.height * gs / 2);
  await canvas.scene.createEmbeddedDocuments("Token", [td]);
}

// ── Party CRUD ────────────────────────────────────────────────────────────────

function _pmPromptNewParty() {
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.NewPartyTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.NewPartyPlaceholder")}</label>
      <input id="cm-co-pm-new-name" type="text" style="width:100%;box-sizing:border-box;" placeholder="My Party" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.NewParty"),
        callback: async (html) => {
          const name = html.find("#cm-co-pm-new-name").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          const id = newPartyId();
          parties[id] = { id, name, timestamp: null, members: [], partyTokenId: null };
          await saveParties(parties);
          await saveActivePartyId(id);
          _pmRender();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => d.element?.find("#cm-co-pm-new-name")?.focus(), 80);
}

function _pmPromptRenameParty() {
  const party = getActiveParty();
  if (!party) return;
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.RenameTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.RenameLabel")}</label>
      <input id="cm-co-pm-rename-val" type="text" style="width:100%;box-sizing:border-box;"
             value="${party.name.replace(/"/g, "&quot;")}" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.RenameButton"),
        callback: async (html) => {
          const name = html.find("#cm-co-pm-rename-val").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          if (!parties[party.id]) return;
          parties[party.id].name = name;
          await saveParties(parties);
          _pmRender();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => { const inp = d.element?.find("#cm-co-pm-rename-val"); inp?.focus(); inp?.[0]?.select(); }, 80);
}

function _pmPromptDeleteParty() {
  const party = getActiveParty();
  if (!party) return;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.DeleteTitle"),
    content: game.i18n.format("CM.PartyManager.DeleteContent", { name: party.name }),
    yes: async () => {
      const parties = foundry.utils.deepClone(getParties());
      delete parties[party.id];
      await saveParties(parties);
      const remaining = Object.keys(parties);
      await saveActivePartyId(remaining[0] ?? "");
      _pmRender();
    },
  });
}

// ── Party time ────────────────────────────────────────────────────────────────

async function _pmSaveTime() {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  parties[party.id].timestamp = game.time.worldTime;
  await saveParties(parties);
  _pmRefreshTimeSection();
}

async function _pmLoadTime() {
  const party = getActiveParty();
  if (!party || party.timestamp == null) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoSavedTime"));
  const target = party.timestamp;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.LoadTimeTitle"),
    content: game.i18n.format("CM.PartyManager.LoadTimeContent", {
      timeDelta: formatTimeDelta(target, game.time.worldTime) ?? game.i18n.localize("CM.PartyManager.InSync"),
    }),
    yes: async () => {
      const delta = target - game.time.worldTime;
      if (delta !== 0) await game.time.advance(delta);
      _pmRefreshTimeSection();
    },
  });
}

// ── Party rest ────────────────────────────────────────────────────────────────

async function _pmRest() {
  const party = getActiveParty();
  if (!party) return;
  const cfg = getPartyConfig();

  if (cfg.restMacro?.trim()) {
    const macro = game.macros.getName(cfg.restMacro.trim()) ?? game.macros.get(cfg.restMacro.trim());
    if (macro) await macro.execute();
    else ui.notifications.warn(game.i18n.format("CM.PartyManager.RestMacroNotFound", { name: cfg.restMacro }));
  }

  if (cfg.restRestoresMovement !== false) {
    const movementType = (getMapConfig() ?? {}).movementType ?? "untracked";
    let budget = null;
    if (movementType !== "untracked") {
      if      (movementType === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    budget = Number(cfg.overlandMax);
      else if (movementType === "exploration" && cfg.overrideExploration && cfg.explorationMax) budget = Number(cfg.explorationMax);
      else {
        const fields = _pmMergeDefaultDerived(cfg.derivedFields ?? []);
        const field  = fields.find(f => f.id === movementType && f.path?.trim());
        if (field) budget = _pmComputeDerived(field, party);
      }
    }
    const parties = foundry.utils.deepClone(getParties());
    if (!parties[party.id]) return;
    parties[party.id].movementRemaining = budget;
    await saveParties(parties);
    Hooks.call("cm:partyRest", party.id);
    _pmRenderToken();
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccess", {
      party: party.name,
      budget: budget != null ? game.i18n.format("CM.PartyManager.RestBudget", { budget }) : "",
    }));
  } else {
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccessNoBudget", { party: party.name }));
  }
}

// ── Party members ─────────────────────────────────────────────────────────────

async function _pmAddMember(actorId, slot) {
  const party = getActiveParty();
  if (!party) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoActivePartyWarning"));
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  if (slot === "token") {
    p.partyTokenId = actorId;
  } else {
    if (!Array.isArray(p.members)) p.members = [];
    if (p.members.includes(actorId)) return;
    p.members.push(actorId);
  }
  await saveParties(parties);
  if (slot === "token") { _pmRenderToken(); }
  else { _pmRenderMembers(); _pmRenderToken(); }
}

async function _pmRemoveMember(actorId, slot, memberId) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  if (slot === "token") {
    p.partyTokenId = null;
  } else if (slot === "retainer") {
    if (p.retainers?.[memberId]) {
      p.retainers[memberId] = p.retainers[memberId].filter(id => id !== actorId);
    }
  } else {
    p.members = (p.members ?? []).filter(id => id !== actorId);
    // Orphan cleanup — a removed member's retainer list is otherwise
    // unreachable (no row left to expand) but still persisted forever.
    if (p.retainers?.[actorId]) delete p.retainers[actorId];
  }
  await saveParties(parties);
  if (slot === "token") { _pmRenderToken(); }
  else { _pmRenderMembers(); _pmRenderToken(); }
}

/** Attach mount/retainer actorId to memberId, exclusively (removed from any other member's list). */
async function _pmAddRetainer(memberId, actorId) {
  const party = getActiveParty();
  if (!party) return;
  if (party.members?.includes(actorId) || party.partyTokenId === actorId) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.RetainerIsPartyMember"));
    return;
  }
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  p.retainers ??= {};
  for (const [mid, arr] of Object.entries(p.retainers)) {
    if (mid !== memberId) p.retainers[mid] = (arr ?? []).filter(id => id !== actorId);
  }
  const list = (p.retainers[memberId] ??= []);
  if (!list.includes(actorId)) list.push(actorId);
  await saveParties(parties);
  _pmRenderMembers();
}

/** Deploy all of memberId's retainers as tokens spread around the member's current token. */
async function _pmDeployRetainers(memberId) {
  const party = getActiveParty();
  const ids   = party?.retainers?.[memberId] ?? [];
  if (!ids.length) return;

  const memberTokenDoc = canvas.scene?.tokens.find(t => t.actorId === memberId);
  if (!memberTokenDoc) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoMemberTokenOnScene"));
    return;
  }

  const gs = canvas.grid.size;
  const cx = memberTokenDoc.x + memberTokenDoc.width  * gs / 2;
  const cy = memberTokenDoc.y + memberTokenDoc.height * gs / 2;
  const centerOffset = canvas.grid.getOffset({ x: cx, y: cy });
  const positions     = _computeSpreadPositions(centerOffset, ids.length);

  const tokenDatas = [];
  for (let idx = 0; idx < ids.length; idx++) {
    const actor = game.actors.get(ids[idx]);
    if (!actor) continue;
    const td     = actor.prototypeToken.toObject();
    td.actorId   = actor.id;
    const center = canvas.grid.getCenterPoint(positions[idx]);
    td.x = center.x - (td.width  * gs / 2);
    td.y = center.y - (td.height * gs / 2);
    tokenDatas.push(td);
  }
  if (tokenDatas.length) await canvas.scene.createEmbeddedDocuments("Token", tokenDatas);
}

function _pmBindDropZone(zone, slot) {
  if (!zone) return;
  zone.addEventListener("dragover",  (e) => { e.preventDefault(); zone.classList.add("cm-pm-drag-over"); });
  zone.addEventListener("dragleave", ()  => zone.classList.remove("cm-pm-drag-over"));
  zone.addEventListener("drop", async (e) => {
    // Retainer rows nested inside this same drop zone handle their own drop
    // (see _bindPartyTabEvents) — don't also add the actor as a full member.
    if (slot === "member" && e.target.closest(".cm-pm-retainer-row")) return;
    e.preventDefault();
    zone.classList.remove("cm-pm-drag-over");
    let data;
    try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
    if (data.type !== "Actor") return;
    let actorId = data.id ?? null;
    if (!actorId && data.uuid) { const doc = await fromUuid(data.uuid); actorId = doc?.id ?? null; }
    if (!actorId) return;
    await _pmAddMember(actorId, slot);
  });
}

// ── Party hooks ────────────────────────────────────────────────────────────────

export function setupPartyHooks() {
  if (CO.party.timeHookId) return; // already active
  CO.party.timeHookId = Hooks.on("updateWorldTime", () => _pmRefreshTimeSection());
  CO.party.actorHookId = Hooks.on("updateActor", (actor) => {
    if (!CO.visible || CO.activeTab !== "party") return;
    const party = getActiveParty();
    if (!party) return;
    if (party.members?.includes(actor.id)) { _pmRenderMembers(); _pmRenderToken(); }
    else if (party.partyTokenId === actor.id) _pmRenderToken();
  });
  CO.party.settingHookId = Hooks.on("updateSetting", (setting) => {
    if (!CO.visible || CO.activeTab !== "party") return;
    if (setting.key?.includes("activePartyId")) _pmRender();
    if (setting.key?.includes("parties") && !setting.key?.includes("activePartyId")) { _pmRenderSelector(); _pmRenderToken(); }
    if (setting.key?.includes("partyConfig")) { _pmRefreshRestControls(); _pmRenderMembers(); _pmRenderToken(); }
    if (setting.key === `${MODULE_ID}.trackerActive`) {
      const btn = _pmPanel()?.querySelector("#cm-co-pm-tracker-btn");
      if (btn) btn.classList.toggle("active", !!setting.value);
    }
  });
  // Token create/delete hooks — refresh merge button when canvas tokens change
  CO.party.tokenHookId = Hooks.on("createToken", () => {
    if (CO.visible && CO.activeTab === "party") _pmRefreshMergeButton();
  });
  CO.party.tokenDeleteHookId = Hooks.on("deleteToken", () => {
    if (CO.visible && CO.activeTab === "party") _pmRefreshMergeButton();
  });
  // Exploration movement changes — re-render derived resources section
  CO.party.explMovementHookId = Hooks.on("cm:explorationMovementChanged", () => {
    if (CO.visible && CO.activeTab === "party") _pmRenderToken();
  });
  // Combat mode toggle — re-render to show/hide indicator
  CO.party.combatModeHookId = Hooks.on("cm:combatModeChanged", () => {
    if (CO.visible && CO.activeTab === "party") _pmRenderToken();
  });
}

export function teardownPartyHooks() {
  if (CO.party.timeHookId)          { Hooks.off("updateWorldTime",              CO.party.timeHookId);          CO.party.timeHookId = null; }
  if (CO.party.actorHookId)         { Hooks.off("updateActor",                  CO.party.actorHookId);         CO.party.actorHookId = null; }
  if (CO.party.settingHookId)       { Hooks.off("updateSetting",                CO.party.settingHookId);       CO.party.settingHookId = null; }
  if (CO.party.tokenHookId)         { Hooks.off("createToken",                  CO.party.tokenHookId);         CO.party.tokenHookId = null; }
  if (CO.party.tokenDeleteHookId)   { Hooks.off("deleteToken",                  CO.party.tokenDeleteHookId);   CO.party.tokenDeleteHookId = null; }
  if (CO.party.explMovementHookId)  { Hooks.off("cm:explorationMovementChanged", CO.party.explMovementHookId); CO.party.explMovementHookId = null; }
  if (CO.party.combatModeHookId)    { Hooks.off("cm:combatModeChanged",           CO.party.combatModeHookId);   CO.party.combatModeHookId = null; }
}

// ── Party derived field helpers ────────────────────────────────────────────────

function _pmMergeDefaultDerived(saved) {
  const result = [];
  for (const def of _CO_PM_RESERVED_DERIVED_DEFAULTS) {
    const found = saved.find(f => f.id === def.id);
    result.push(found ? { ...def, ...found } : { ...def });
  }
  for (const f of saved) {
    if (!_CO_PM_RESERVED_DERIVED_IDS.has(f.id)) result.push(f);
  }
  return result;
}

function _pmComputeDerived(field, party) {
  if (!field.path?.trim() || !party?.members?.length) return null;
  const values = party.members
    .map(id => game.actors.get(id))
    .filter(Boolean)
    .map(a => { const v = getActorStat(a, field.path); return v != null ? Number(v) : null; })
    .filter(v => v != null && !isNaN(v));
  if (!values.length) return null;
  switch (field.derivation) {
    case "max":     return Math.max(...values);
    case "lowest":  return Math.min(...values);
    case "total":   return values.reduce((a, b) => a + b, 0);
    case "average": return Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10;
    default:        return null;
  }
}

// ── Party config dialog ────────────────────────────────────────────────────────

function _pmTrackedFieldRowHtml(f) {
  const cm  = f.type === "currmax";
  const row = f.row ?? 1;
  return `<div class="cm-cfg-field-row" data-id="${f.id}" draggable="true">
    <span class="cm-cfg-field-drag" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></span>
    <div class="cm-cfg-field-main">
      <div class="cm-cfg-field-top">
        <select class="cm-cfg-type">
          <option value="single"  ${!cm ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeSingle")}</option>
          <option value="currmax" ${ cm ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeCurrMax")}</option>
        </select>
        <div class="cm-cfg-colors">
          <input type="color" class="cm-cfg-color"     value="${f.color    || "#aaaaaa"}" title="${game.i18n.localize("CM.PartyConfig.ValueColor")}" />
          <input type="color" class="cm-cfg-color-max" value="${f.colorMax || "#666666"}" title="${game.i18n.localize("CM.PartyConfig.MaxColor")}" style="visibility:${cm ? "visible" : "hidden"}" />
        </div>
        <input type="text" class="cm-cfg-label" value="${(f.label || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.Label")}" />
        <label class="cm-cfg-row-label" title="Display row — fields with the same number share a line">
          <span>Row</span>
          <input type="number" class="cm-cfg-row-num" min="1" max="9" step="1" value="${row}" />
        </label>
        <button class="cm-cfg-remove" title="${game.i18n.localize("CM.PartyConfig.Remove")}">×</button>
      </div>
      <div class="cm-cfg-paths">
        <div class="cm-cfg-path-row">
          <input type="text" class="cm-cfg-path" value="${(f.path || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.DotPath")}" />
          <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
        </div>
        <div class="cm-cfg-path-row cm-cfg-max-row" style="display:${cm ? "" : "none"}">
          <input type="text" class="cm-cfg-path-max" value="${(f.pathMax || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.MaxPath")}" />
          <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
        </div>
        <label class="cm-cfg-max-row cm-cfg-pct-label" style="display:${cm ? "flex" : "none"}">
          <input type="checkbox" class="cm-cfg-show-pct" ${f.showPct ? "checked" : ""} />
          <span>${game.i18n.localize("CM.PartyConfig.ShowPercent")}</span>
        </label>
      </div>
    </div>
  </div>`;
}

function _pmDerivedFieldRowHtml(f, reserved, appendHtml = "") {
  const dv = f.derivation ?? "lowest";
  return `<div class="cm-cfg-derived-row" data-id="${f.id}">
    <select class="cm-cfg-deriv">
      <option value="lowest"  ${dv === "lowest"  ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Lowest")}</option>
      <option value="max"     ${dv === "max"      ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Highest")}</option>
      <option value="average" ${dv === "average"  ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Average")}</option>
      <option value="total"   ${dv === "total"    ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.Total")}</option>
    </select>
    <input type="color" class="cm-cfg-color" value="${f.color || "#8899bb"}" />
    <input type="text" class="cm-cfg-label" value="${(f.label || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.Label")}" />
    <div class="cm-cfg-paths">
      <div class="cm-cfg-path-row">
        <input type="text" class="cm-cfg-path" value="${(f.path || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.DotPath")}" />
        <button class="cm-cfg-path-inspect" type="button" title="${game.i18n.localize("CM.PartyConfig.BrowseAttributes")}"><i class="fa-solid fa-eye"></i></button>
      </div>
    </div>
    ${appendHtml}
    <button class="cm-cfg-remove" ${reserved ? `disabled title="${game.i18n.localize("CM.PartyConfig.CannotRemoveDefault")}"` : `title="${game.i18n.localize("CM.PartyConfig.Remove")}"`}>×</button>
  </div>`;
}

function _pmBindTrackedRowEvents(row) {
  row.querySelector(".cm-cfg-type")?.addEventListener("change", (e) => {
    const cm = e.target.value === "currmax";
    row.querySelector(".cm-cfg-color-max").style.visibility = cm ? "visible" : "hidden";
    row.querySelectorAll(".cm-cfg-max-row").forEach(el => el.style.display = cm ? "" : "none");
  });
  row.querySelector(".cm-cfg-remove")?.addEventListener("click", () => row.remove());
}

function _pmOpenAttributeInspector(targetInput) {
  const token = canvas.tokens?.controlled?.[0];
  const actor = token?.actor ?? null;
  if (!actor) { ui.notifications.warn(game.i18n.localize("CM.PartyManager.SelectTokenFirst")); return; }

  const attrs    = foundry.utils.flattenObject(actor.toObject());
  const filtered = Object.entries(attrs)
    .filter(([k, v]) => !/^(items|effects)\b/.test(k) && !/\._id$|^_id$|^flags\./.test(k) && ["number","string","boolean"].includes(typeof v))
    .sort(([a], [b]) => a.localeCompare(b));

  const rowsHtml = filtered.map(([path, value]) =>
    `<div class="cm-attr-row" data-path="${path.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${path}</span>
      <span class="cm-attr-val">${String(value).slice(0, 30)}</span>
      <button class="cm-attr-use" type="button" title="${game.i18n.localize("CM.PartyConfig.UseThisPath")}"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const insp = new Dialog({
    title: game.i18n.localize("CM.PartyConfig.InspectTitle"),
    content: `<div class="cm-attr-inspector">
      <div class="cm-attr-search-row"><i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-co-attr-search" type="text" placeholder="${game.i18n.localize("CM.PartyConfig.FilterPlaceholder")}" />
      </div>
      <div class="cm-attr-actor-name">${game.i18n.localize("CM.PartyConfig.TokenLabel")} <b>${actor.name}</b></div>
      <div id="cm-co-attr-list" class="cm-attr-list">${rowsHtml || `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyConfig.NoAttributes")}</div>`}</div>
    </div>`,
    buttons: { close: { label: game.i18n.localize("CM.PartyManager.Close") } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 440, height: 480, resizable: true });
  insp.render(true);

  setTimeout(() => {
    const root = insp.element?.[0];
    if (!root) return;
    const searchInput = root.querySelector("#cm-co-attr-search");
    const list        = root.querySelector("#cm-co-attr-list");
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

function _pmOpenMacroPicker(targetInput) {
  const macros = Array.from(game.macros).sort((a, b) => a.name.localeCompare(b.name));
  if (!macros.length) { ui.notifications.warn("No macros found in this world."); return; }

  const rowsHtml = macros.map(m =>
    `<div class="cm-attr-row" data-name="${m.name.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${m.name}</span>
      <span class="cm-attr-val" style="color:#666">${m.type ?? "script"}</span>
      <button class="cm-attr-use" type="button" title="Use this macro"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const picker = new Dialog({
    title: "Pick a Macro",
    content: `<div class="cm-attr-inspector">
      <div class="cm-attr-search-row"><i class="fa-solid fa-magnifying-glass"></i>
        <input id="cm-co-macro-search" type="text" placeholder="Filter macros…" />
      </div>
      <div id="cm-co-macro-list" class="cm-attr-list">${rowsHtml}</div>
    </div>`,
    buttons: { close: { label: "Close" } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 380, height: 360, resizable: true });
  picker.render(true);

  setTimeout(() => {
    const root = picker.element?.[0];
    if (!root) return;
    const searchInput = root.querySelector("#cm-co-macro-search");
    const list        = root.querySelector("#cm-co-macro-list");
    searchInput?.addEventListener("input", () => {
      const q = searchInput.value.toLowerCase();
      list.querySelectorAll(".cm-attr-row").forEach(row => {
        row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
      });
    });
    searchInput?.focus();
    list?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-attr-use");
      if (!btn) return;
      const name = btn.closest(".cm-attr-row")?.dataset.name;
      if (!name) return;
      targetInput.value = name;
      picker.close();
    });
  }, 80);
}

function _pmOpenConfigDialog() {
  const cfg     = getPartyConfig();
  const tracked = foundry.utils.deepClone(cfg.trackedFields ?? []);
  const derived = _pmMergeDefaultDerived(foundry.utils.deepClone(cfg.derivedFields ?? []));

  const trackedHtml = tracked.map(_pmTrackedFieldRowHtml).join("") ||
    `<div class="cm-pm-empty" id="cm-cfg-tracked-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`;
  const overlandDerived    = derived.find(f => f.id === "overland")    ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "overland");
  const explorationDerived = derived.find(f => f.id === "exploration") ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "exploration");
  const combatDerived      = derived.find(f => f.id === "combat")      ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "combat");
  const nonReservedDerived = derived.filter(f => !_CO_PM_RESERVED_DERIVED_IDS.has(f.id));
  const derivedHtml = nonReservedDerived.map(f => _pmDerivedFieldRowHtml(f, false)).join("");
  const restRestoresMovement = cfg.restRestoresMovement !== false;

  const content = `<div class="cm-cfg-dialog">
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.PartyRest")}</span>
        <span class="cm-cfg-hint">Actions triggered by the Rest button</span>
      </div>
      <label class="cm-cfg-label-color-row">
        <input type="checkbox" id="cm-cfg-rest-movement" ${restRestoresMovement ? "checked" : ""} />
        <span>${game.i18n.localize("CM.PartyConfig.RestRestoresMovement")}</span>
      </label>
      <div class="cm-cfg-rest-macro-row">
        <div class="cm-cfg-path-row">
          <span class="cm-cfg-field-label">${game.i18n.localize("CM.PartyConfig.RunOnRest")}</span>
          <input type="text" id="cm-cfg-rest-macro" class="cm-cfg-path"
                 value="${(cfg.restMacro || "").replace(/"/g, "&quot;")}"
                 placeholder="Macro name or ID (optional)" />
          <button id="cm-cfg-rest-macro-pick" class="cm-cfg-path-inspect" type="button" title="Pick a macro">
            <i class="fa-solid fa-scroll"></i>
          </button>
        </div>
      </div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>Movement Configuration</span>
        <span class="cm-cfg-hint">Derived calculation and optional fixed maximum override</span>
      </div>
      <div class="cm-cfg-movement-table">
        <div class="cm-cfg-movement-col-hdrs">
          <span class="cm-cfg-col-hdr-cell cm-cfg-col-hdr-deriv">Value Type</span>
          <i class="fa-solid fa-circle-info cm-cfg-col-info cm-cfg-col-hdr-color" title="Color — accent colour shown in the party panel"></i>
          <span class="cm-cfg-col-hdr-cell cm-cfg-col-hdr-label">Movement Type</span>
          <div class="cm-cfg-col-hdr-paths">
            <span class="cm-cfg-col-hdr-cell cm-cfg-col-hdr-path">Movement Attribute</span>
            <i class="fa-solid fa-circle-info cm-cfg-col-info cm-cfg-col-hdr-inspect" title="Attribute Selector — browse and pick an attribute path from a live token on the canvas"></i>
          </div>
          <i class="fa-solid fa-circle-info cm-cfg-col-info cm-cfg-col-hdr-override" title="Override — tick to use a fixed maximum value instead of the derived calculation"></i>
        </div>
        ${_pmDerivedFieldRowHtml(overlandDerived,    true, `<input type="checkbox" id="cm-cfg-override-overland"    class="cm-cfg-override-cb" ${cfg.overrideOverland    ? "checked" : ""} title="Fixed Maximum — overrides derived calculation" />`)}
        ${_pmDerivedFieldRowHtml(explorationDerived, true, `<input type="checkbox" id="cm-cfg-override-exploration" class="cm-cfg-override-cb" ${cfg.overrideExploration ? "checked" : ""} title="Fixed Maximum — overrides derived calculation" />`)}
        ${_pmDerivedFieldRowHtml(combatDerived,      true, `<input type="checkbox" id="cm-cfg-override-combat"      class="cm-cfg-override-cb" ${cfg.overrideCombat      ? "checked" : ""} title="Fixed Maximum — overrides derived calculation" />`)}
      </div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.TrackedFields")}</span>
        <span class="cm-cfg-hint">Shown on each party member</span>
        <button id="cm-cfg-add-tracked" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <label class="cm-cfg-label-color-row">
        <input type="color" id="cm-cfg-label-color" value="${cfg.labelColor || "#555555"}" title="${game.i18n.localize("CM.PartyConfig.LabelColor")}" />
        <span>${game.i18n.localize("CM.PartyConfig.LabelColor")}</span>
        <select id="cm-cfg-stat-font-size" class="cm-cfg-stat-font-size-sel" title="Stat font size">
          <option value="12" ${(cfg.statFontSize ?? 16) === 12 ? "selected" : ""}>Small</option>
          <option value="15" ${(cfg.statFontSize ?? 16) === 15 ? "selected" : ""}>Medium</option>
          <option value="19" ${(cfg.statFontSize ?? 16) === 19 ? "selected" : ""}>Large</option>
        </select>
        <span style="font-size:10px;color:#666">Font Size</span>
      </label>
      <div id="cm-cfg-tracked-list">${trackedHtml}</div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyManager.DerivedResources")}</span>
        <span class="cm-cfg-hint">Computed from all members · shown on party token</span>
        <button id="cm-cfg-add-derived" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddDerivedField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <div id="cm-cfg-derived-list">${derivedHtml || `<div class="cm-pm-empty" id="cm-cfg-derived-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`}</div>
    </div>
  </div>`;

  const d = new Dialog({
    title: game.i18n.localize("CM.PartyConfig.Title"),
    content,
    buttons: {
      save: {
        label: game.i18n.localize("CM.Config.Save"),
        callback: async (jqHtml) => {
          const root = jqHtml[0];
          const newTracked = [];
          root.querySelectorAll(".cm-cfg-field-row").forEach(row => {
            newTracked.push({
              id:       row.dataset.id,
              type:     row.querySelector(".cm-cfg-type").value,
              label:    row.querySelector(".cm-cfg-label").value.trim(),
              color:    row.querySelector(".cm-cfg-color").value,
              path:     row.querySelector(".cm-cfg-path").value.trim(),
              colorMax: row.querySelector(".cm-cfg-color-max").value,
              pathMax:  row.querySelector(".cm-cfg-path-max").value.trim(),
              showPct:  row.querySelector(".cm-cfg-show-pct")?.checked ?? false,
              row:      Number(row.querySelector(".cm-cfg-row-num")?.value ?? 1) || 1,
            });
          });
          const newDerived = [];
          root.querySelectorAll(".cm-cfg-derived-row").forEach(row => {
            newDerived.push({
              id:         row.dataset.id,
              derivation: row.querySelector(".cm-cfg-deriv").value,
              label:      row.querySelector(".cm-cfg-label").value.trim(),
              color:      row.querySelector(".cm-cfg-color").value,
              path:       row.querySelector(".cm-cfg-path").value.trim(),
            });
          });
          const labelColor           = root.querySelector("#cm-cfg-label-color")?.value ?? "#555555";
          const statFontSize         = parseInt(root.querySelector("#cm-cfg-stat-font-size")?.value) || 16;
          const restMacro            = root.querySelector("#cm-cfg-rest-macro")?.value.trim() ?? "";
          const restRestoresMovement = root.querySelector("#cm-cfg-rest-movement")?.checked ?? true;
          const overrideOverland     = root.querySelector("#cm-cfg-override-overland")?.checked ?? false;
          const overrideExploration  = root.querySelector("#cm-cfg-override-exploration")?.checked ?? false;
          const overrideCombat       = root.querySelector("#cm-cfg-override-combat")?.checked ?? false;
          const existing = getPartyConfig();
          await savePartyConfig({
            trackedFields: newTracked, derivedFields: newDerived, labelColor, statFontSize,
            restMacro, restRestoresMovement, overrideOverland, overrideExploration, overrideCombat,
            overlandMax:    existing.overlandMax    ?? "",
            explorationMax: existing.explorationMax ?? "",
            combatMax:      existing.combatMax      ?? "",
          });
          _pmRenderMembers();
          _pmRenderToken();
          _pmRefreshRestControls();
        },
      },
      cancel: { label: "Cancel" },
    },
    default: "save",
  }, { classes: ["cm-config-dialog-app"], width: 540 });

  // Lower Campaign Overview behind the dialog while it's open
  const coEl = CO.panelEl;
  if (coEl) coEl.style.zIndex = "50";
  const _restoreCOZ = (app) => {
    if (app !== d) return;
    if (coEl) coEl.style.zIndex = "";
    Hooks.off("closeDialog", _restoreCOZ);
  };
  Hooks.on("closeDialog", _restoreCOZ);

  d.render(true);

  setTimeout(() => {
    const root = d.element?.[0];
    if (!root) return;

    root.querySelector("#cm-cfg-add-tracked")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), type: "single", label: "", color: "#aaaaaa", path: "", colorMax: "#666666", pathMax: "", row: 1 };
      const container = root.querySelector("#cm-cfg-tracked-list");
      container.querySelector("#cm-cfg-tracked-empty")?.remove();
      container.insertAdjacentHTML("beforeend", _pmTrackedFieldRowHtml(f));
      _pmBindTrackedRowEvents(container.lastElementChild);
    });

    root.querySelector("#cm-cfg-add-derived")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), derivation: "lowest", label: "", color: "#8899bb", path: "" };
      const container = root.querySelector("#cm-cfg-derived-list");
      container.querySelector("#cm-cfg-derived-empty")?.remove();
      container.insertAdjacentHTML("beforeend", _pmDerivedFieldRowHtml(f, false));
    });

    root.querySelector("#cm-cfg-derived-list")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-remove:not([disabled])");
      if (btn) btn.closest(".cm-cfg-derived-row")?.remove();
    });

    root.querySelectorAll(".cm-cfg-field-row").forEach(row => _pmBindTrackedRowEvents(row));

    // Drag-to-reorder tracked fields
    const trackedList = root.querySelector("#cm-cfg-tracked-list");
    let _tfDragSrc = null;
    trackedList?.addEventListener("dragstart", (e) => {
      const row = e.target.closest(".cm-cfg-field-row");
      if (!row) return;
      _tfDragSrc = row;
      row.classList.add("cm-cfg-dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    trackedList?.addEventListener("dragover", (e) => {
      e.preventDefault();
      const row = e.target.closest(".cm-cfg-field-row");
      if (!row || row === _tfDragSrc) return;
      const rect = row.getBoundingClientRect();
      if (e.clientY < rect.top + rect.height / 2) trackedList.insertBefore(_tfDragSrc, row);
      else row.after(_tfDragSrc);
    });
    trackedList?.addEventListener("dragend", () => {
      _tfDragSrc?.classList.remove("cm-cfg-dragging");
      _tfDragSrc = null;
    });

    root.querySelector("#cm-cfg-rest-macro-pick")?.addEventListener("click", (e) => {
      e.preventDefault();
      _pmOpenMacroPicker(root.querySelector("#cm-cfg-rest-macro"));
    });

    root.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-path-inspect");
      if (!btn || btn.id === "cm-cfg-rest-macro-pick") return;
      e.preventDefault();
      const inp = btn.closest(".cm-cfg-path-row")?.querySelector("input");
      if (inp) _pmOpenAttributeInspector(inp);
    });
  }, 80);
}
