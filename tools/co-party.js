/* ============================================================
   Campaign Overview — Party Tab
   ============================================================ */

import { CO } from "./co-state.js";
import { MODULE_ID, getMapConfig } from "./map-manager.js";
import { escHtml } from "./utils.js";
import {
  getParties, getActiveParty, getActivePartyId, saveActivePartyId,
  getPartyConfig, savePartyConfig, saveParties, newPartyId,
  getActorStat, formatTimeDelta, isWalkingMode,
} from "./party-manager.js";
import {
  getPartyExplorationStats, getExplorationMovementType, isInCombatMode, invalidateExplMax,
  getExplMovementEntry, setExplMovementEntry, fmtExplDist,
} from "./exploration-manager.js";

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
  // _bindPartyTabEvents delegates listeners onto this persistent container
  // (it survives tab switches and CO show/hide — only its innerHTML is
  // replaced above), so it must only be bound once per panel element or
  // listeners stack up across every re-render, each click firing once per
  // accumulated listener (visibly: toggles cancel out on an even count).
  if (!panel.dataset.pmBound) {
    _bindPartyTabEvents(panel);
    panel.dataset.pmBound = "1";
  }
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
            <i class="fa-solid fa-rotate" style="margin-right:4px;"></i>${game.i18n.localize("CM.PartyManager.Rest")}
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

// All listeners below are delegated onto `panel` itself rather than bound to
// specific child elements. `panel` is a persistent container (survives tab
// switches and Campaign Overview show/hide — only its innerHTML is replaced
// on each render), so delegation is what makes it safe for renderPartyTab()
// to call this function exactly once per panel element (see its pmBound
// guard). Binding directly to queried children instead would silently stop
// working after the first re-render (those nodes get destroyed by the next
// innerHTML replace); binding repeatedly straight to `panel` would instead
// stack duplicate listeners forever, since `panel` itself is never replaced.
function _bindPartyTabEvents(panel) {
  panel.addEventListener("click", async (e) => {
    if (e.target.closest("#cm-co-pm-new-btn"))     { _pmPromptNewParty(); return; }
    if (e.target.closest("#cm-co-pm-rename-btn"))  { _pmPromptRenameParty(); return; }
    if (e.target.closest("#cm-co-pm-delete-btn"))  { _pmPromptDeleteParty(); return; }
    if (e.target.closest("#cm-co-pm-config-btn"))  { _pmOpenConfigDialog(); return; }
    if (e.target.closest("#cm-co-pm-tracker-btn")) {
      const next = !game.settings.get(MODULE_ID, "trackerActive");
      window.CampaignMaster?.setTrackerActive?.(next);
      return;
    }
    if (e.target.closest("#cm-co-pm-time-save")) { _pmSaveTime(); return; }
    if (e.target.closest("#cm-co-pm-time-load")) { _pmLoadTime(); return; }
    if (e.target.closest("#cm-co-pm-rest-btn"))  { _pmRefreshMovement(); return; }
    if (e.target.closest("#cm-co-pm-merge-btn")) { _pmMergeToggle(); return; }

    // Remove buttons (party member or party token row only — retainer/mount
    // chips are removed via their kebab menu below)
    const removeBtn = e.target.closest(".cm-pm-remove-btn");
    if (removeBtn) {
      await _pmRemoveMember(removeBtn.dataset.id, removeBtn.dataset.slot, removeBtn.dataset.member);
      return;
    }

    // Retainer/mount chip kebab menu
    const chipMenuBtn = e.target.closest(".cm-pm-chip-menu-btn");
    if (chipMenuBtn) {
      e.stopPropagation();
      _pmOpenChipMenu(chipMenuBtn);
      return;
    }

    // Avatar click — open actor sheet (matches both member and retainer chips)
    const avatarImg = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (avatarImg) { game.actors.get(avatarImg.dataset.actorid)?.sheet?.render(true); return; }

    // Retainer row expand/collapse toggle
    const toggleBtn = e.target.closest(".cm-pm-retainer-toggle");
    if (toggleBtn) {
      const memberId = toggleBtn.dataset.member;
      const row = panel.querySelector(`.cm-pm-retainer-row[data-member="${memberId}"]`);
      if (row) {
        const nowCollapsed = row.classList.toggle("cm-pm-collapsed");
        toggleBtn.classList.toggle("cm-pm-expanded", !nowCollapsed);
        if (nowCollapsed) _pmExpandedRetainers.delete(memberId);
        else              _pmExpandedRetainers.add(memberId);
      }
      return;
    }

    // Deploy retainers — the "Group" square in the expanded strip, and the
    // main-row deploy button (usable without expanding the retainer row).
    const deployBtn = e.target.closest(".cm-pm-retainer-group[data-member], .cm-pm-deploy-btn[data-member]");
    if (deployBtn) { await _pmDeployRetainers(deployBtn.dataset.member); return; }

    // Overland bonus-movement +/- stepper buttons.
    const adjustBtn = e.target.closest(".cm-pm-adjust-btn[data-delta]");
    if (adjustBtn) { await _pmAdjustOverlandMovement(Number(adjustBtn.dataset.delta)); return; }
  });

  panel.addEventListener("change", async (e) => {
    if (e.target.id === "cm-co-pm-overland-max") {
      const cfg = foundry.utils.deepClone(getPartyConfig());
      cfg.overlandMax = e.target.value;
      await savePartyConfig(cfg);
      return;
    }
    if (e.target.id === "cm-co-pm-exploration-max") {
      const cfg = foundry.utils.deepClone(getPartyConfig());
      cfg.explorationMax = e.target.value;
      await savePartyConfig(cfg);
      return;
    }
    if (e.target.id === "cm-co-pm-combat-max") {
      const cfg = foundry.utils.deepClone(getPartyConfig());
      cfg.combatMax = e.target.value;
      await savePartyConfig(cfg);
      return;
    }
    // Movement Mode dropdown — member rows and the party token row.
    const sel = e.target.closest(".cm-pm-movement-mode[data-actorid]");
    if (sel) { await _pmSetMovementMode(sel.dataset.actorid, sel.value); return; }

    // "Toggle Explored" terrain-bonus checkbox — party token row only.
    if (e.target.closest(".cm-pm-explored-toggle")) await _pmToggleExploredBonus();
  });

  // Drag avatars FROM party panel onto the canvas (creates token) — matches
  // both member and retainer chips.
  panel.addEventListener("dragstart", (e) => {
    const img = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (!img) return;
    e.dataTransfer.setData("text/plain",
      JSON.stringify({ type: "Actor", uuid: `Actor.${img.dataset.actorid}` }));
  });

  // Drop zones: party-members list, party-token slot, and (nested inside a
  // member row) the mounts strip / general retainer strip. The nested
  // selectors are checked first since they're more specific than the outer
  // #cm-co-pm-members container they live inside.
  const DROP_ZONE_SEL = "#cm-co-pm-members, #cm-co-pm-token-zone, .cm-pm-mounts-strip[data-member], .cm-pm-retainer-row[data-member]";
  panel.addEventListener("dragover", (e) => {
    const zone = e.target.closest(DROP_ZONE_SEL);
    if (!zone) return;
    e.preventDefault();
    zone.classList.add("cm-pm-drag-over");
  });
  panel.addEventListener("dragleave", (e) => {
    const zone = e.target.closest(DROP_ZONE_SEL);
    if (zone) zone.classList.remove("cm-pm-drag-over");
  });
  panel.addEventListener("drop", async (e) => {
    const mountsStrip  = e.target.closest(".cm-pm-mounts-strip[data-member]");
    const retainerRow  = e.target.closest(".cm-pm-retainer-row[data-member]");
    const tokenZone    = e.target.closest("#cm-co-pm-token-zone");
    const membersZone  = e.target.closest("#cm-co-pm-members");
    const zone = mountsStrip ?? retainerRow ?? tokenZone ?? membersZone;
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove("cm-pm-drag-over");
    let data;
    try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
    if (data.type !== "Actor") return;
    let actorId = data.id ?? null;
    if (!actorId && data.uuid) { const doc = await fromUuid(data.uuid); actorId = doc?.id ?? null; }
    if (!actorId) return;
    if      (mountsStrip)  await _pmSetAsMount(mountsStrip.dataset.member, actorId, false);
    else if (retainerRow)  await _pmAddRetainer(retainerRow.dataset.member, actorId);
    else if (tokenZone)    await _pmAddMember(actorId, "token");
    else                   await _pmAddMember(actorId, "member");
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
    .map(id => {
      const rawMounts = _pmMemberMounts(party, id);
      const primary   = party.primaryMounts?.[id] ?? null;
      const mountIds  = primary && rawMounts.includes(primary)
        ? [primary, ...rawMounts.filter(m => m !== primary)]
        : rawMounts;
      return _pmMemberRowHtml(
        id, cfg, "member",
        party.retainers?.[id] ?? [],
        party.movementModes?.[id] ?? "walking",
        mountIds,
        primary
      );
    })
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
      if (f.id === "overland")    return _pmComputeOverlandMax(party, cfg) != null;
      if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) return true;
      if (f.id === "combat"      && cfg.overrideCombat      && cfg.combatMax)      return true;
      return !!f.path?.trim();
    })
    .map(f => {
      let computed;
      if      (f.id === "overland")    computed = _pmComputeOverlandMax(party, cfg);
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

  let html = party?.partyTokenId
    ? _pmMemberRowHtml(party.partyTokenId, { trackedFields: [] }, "token", [], party.movementModes?.[party.partyTokenId] ?? "walking", null, null, party.exploredBonusActive ?? false)
    : "";

  if (derived.length) {
    const isTrackedExploration = getExplorationMovementType() === "tracked";
    const explStats         = isTrackedExploration ? getPartyExplorationStats(party) : null;

    html += `<div class="cm-pm-derived-section">
      <div class="cm-pm-derived-hdr">${game.i18n.localize("CM.PartyManager.DerivedResources")}</div>
      ${derived.map(f => {
        let valStr  = String(f.computed);
        let dotTip  = "";

        if (f.id === "overland") {
          // movementRemaining is a persistent party-level resource, not tied
          // to whichever scene is currently loaded — show it (and the adjust
          // buttons below) whenever it's been initialized, regardless of the
          // current scene's movement type.
          if (party?.movementRemaining != null)
            valStr = `${party.movementRemaining} / ${f.computed}`;
          const tokenMode = party?.movementModes?.[party?.partyTokenId] ?? "walking";
          if (!isWalkingMode(tokenMode) && party?.partyTokenId) {
            const mountActor = game.actors.get(party.partyTokenId);
            const mountField = _pmMergeDefaultDerived(cfg.derivedFieldsMount ?? []).find(f2 => f2.id === "overland");
            const spd = mountActor && mountField?.path?.trim() ? (getActorStat(mountActor, mountField.path) ?? "?") : "?";
            dotTip = mountActor ? `${mountActor.name}: ${spd}` : "";
          } else {
            dotTip = (party?.members ?? []).map(id => {
              const a = game.actors.get(id);
              if (!a) return null;
              const spd = f.path?.trim() ? (getActorStat(a, f.path) ?? "?") : "?";
              return `${a.name}: ${spd}`;
            }).filter(Boolean).join("\n");
          }
        } else if (f.id === "exploration") {
          if (isTrackedExploration && explStats) valStr = `${fmtExplDist(explStats.remaining)} / ${fmtExplDist(explStats.max)}`;
          if (explStats?.members?.length)
            dotTip = explStats.members.map(m => `${m.name}: ${fmtExplDist(Math.max(0, m.max - m.used))}/${fmtExplDist(m.max)}`).join("\n");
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

        // Bonus-movement adjust stepper — only meaningful while this row is
        // actively showing a remaining/max pair (independent of which scene
        // is currently loaded; see the note above).
        const showAdjust = f.id === "overland" && party?.movementRemaining != null;
        const adjustHtml = showAdjust ? `<span class="cm-pm-adjust-group">
          <button class="cm-pm-adjust-btn cm-pm-adjust-minus" data-delta="-1" title="${game.i18n.localize("CM.PartyManager.SubtractMovement")}"><i class="fa-solid fa-minus"></i></button>
          <button class="cm-pm-adjust-btn cm-pm-adjust-plus"  data-delta="1"  title="${game.i18n.localize("CM.PartyManager.AddMovement")}"><i class="fa-solid fa-plus"></i></button>
        </span>` : "";

        return `<div class="cm-pm-derived-row" style="color:${f.color || "#8899bb"}">
          ${dotHtml}
          <span class="cm-pm-derived-lbl">${f.label}</span>
          <span class="cm-pm-derived-val">${valStr}</span>
          ${adjustHtml}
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

// ── "Deploy All" living respawn-conflict dialog ─────────────────────────────
// While _pmRespawnDialogEl is set, further Deploy All clicks (for any member)
// fold into the same pending queue/dialog instead of deploying separately or
// opening a second dialog — see _pmDeployRetainers.
let _pmRespawnDialogEl  = null;                // rendered dialog's root element, or null when closed
let _pmRespawnQueue     = [];                  // [{ memberId, memberTokenDoc, ids }], deduped by memberId
let _pmRespawnConflicts = new Map();           // actorId -> { tokens: TokenDocument[], memberId }

/** Every mount actor ID for memberId, tolerant of parties saved before `mounts` existed (a legacy single `primaryMounts` value). */
function _pmMemberMounts(party, memberId) {
  return party.mounts?.[memberId] ?? (party.primaryMounts?.[memberId] ? [party.primaryMounts[memberId]] : []);
}

function _pmRetainerChipHtml(actorId, memberId, slotType = "retainer", isPrimary = false) {
  const actor = game.actors.get(actorId);
  if (!actor) {
    return `<div class="cm-pm-retainer-chip cm-pm-missing">
      <button class="cm-pm-chip-menu-btn" data-id="${actorId}" data-member="${memberId}" data-slot="${slotType}" data-primary="${isPrimary ? "1" : ""}" title="${game.i18n.localize("CM.PartyManager.ChipMenu")}">
        <i class="fa-solid fa-ellipsis-vertical"></i>
      </button>
    </div>`;
  }
  const img  = actor.img  ?? "icons/svg/mystery-man.svg";
  const name = actor.name ?? "Unknown";
  return `<div class="cm-pm-retainer-chip${isPrimary ? " cm-pm-chip-primary" : ""}">
    ${isPrimary ? `<i class="fa-solid fa-star cm-pm-chip-primary-badge" title="${game.i18n.localize("CM.PartyManager.PrimaryMountBadge")}"></i>` : ""}
    <img class="cm-pm-avatar cm-pm-retainer-avatar" src="${img}" title="${escHtml(name)}" data-actorid="${actorId}" draggable="true" />
    <div class="cm-pm-retainer-chip-name">${escHtml(name)}</div>
    <button class="cm-pm-chip-menu-btn" data-id="${actorId}" data-member="${memberId}" data-slot="${slotType}" data-primary="${isPrimary ? "1" : ""}" title="${game.i18n.localize("CM.PartyManager.ChipMenu")}">
      <i class="fa-solid fa-ellipsis-vertical"></i>
    </button>
  </div>`;
}

/**
 * Movement Mode <select>. `mounts` is null for the party token (binary
 * Walking/Mounted — a token has no mounts list of its own), or a member's
 * mount actor IDs (primary first) to list one option per mount.
 */
function _pmMovementModeSelectHtml(actorId, movementMode, mounts) {
  const title = game.i18n.localize("CM.PartyManager.MovementMode");
  const walkingLabel = game.i18n.localize("CM.PartyManager.MovementModeWalking");
  if (!mounts) {
    const mounted = !isWalkingMode(movementMode);
    return `<select class="cm-pm-movement-mode" data-actorid="${actorId}" title="${title}">
      <option value="walking" ${!mounted ? "selected" : ""}>${walkingLabel}</option>
      <option value="mounted" ${mounted ? "selected" : ""}>${game.i18n.localize("CM.PartyManager.MovementModeMounted")}</option>
    </select>`;
  }
  const isWalking = isWalkingMode(movementMode) || !mounts.includes(movementMode);
  const options = mounts.map(id => {
    const name = game.actors.get(id)?.name ?? "?";
    return `<option value="${id}" ${movementMode === id ? "selected" : ""}>${escHtml(name)}</option>`;
  }).join("");
  return `<select class="cm-pm-movement-mode" data-actorid="${actorId}" title="${title}">
    <option value="walking" ${isWalking ? "selected" : ""}>${walkingLabel}</option>
    ${options}
  </select>`;
}

function _pmMemberRowHtml(actorId, cfg, slot, retainerIds = [], movementMode = "walking", mountIds = null, primaryMountId = null, exploredBonusActive = false) {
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

  // The party token slot has no retainers of its own — skip the toggle/strip,
  // but it still gets the Movement Mode dropdown and (token only) the
  // party-wide "Toggle Explored" terrain-bonus switch.
  if (slot !== "member") {
    const exploredToggleHtml = slot === "token" ? `
      <label class="cm-pm-explored-toggle-wrap" title="${game.i18n.localize("CM.PartyManager.ToggleExploredHint")}">
        <span class="cm-pm-explored-toggle-switch">
          <input type="checkbox" class="cm-pm-explored-toggle" ${exploredBonusActive ? "checked" : ""} />
          <span class="cm-pm-explored-toggle-slider"></span>
        </span>
        <span class="cm-pm-explored-toggle-label">${game.i18n.localize("CM.PartyManager.ToggleExplored")}</span>
      </label>` : "";
    return `<div class="cm-pm-member-row">
      <img class="cm-pm-avatar" src="${img}" title="${name}" data-actorid="${actorId}" draggable="true" />
      <div class="cm-pm-member-info">
        <div class="cm-pm-member-name">${name}</div>
        ${statsHtml}
      </div>
      ${exploredToggleHtml}
      ${_pmMovementModeSelectHtml(actorId, movementMode, null)}
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }

  const expanded = _pmExpandedRetainers.has(actorId);
  const retainerChipsHtml = retainerIds.length
    ? retainerIds.map(id => _pmRetainerChipHtml(id, actorId, "retainer")).join("")
    : `<span class="cm-pm-retainer-hint">${game.i18n.localize("CM.PartyManager.DropRetainerHint")}</span>`;
  const mountIdList = mountIds ?? [];
  const mountsChipsHtml = mountIdList.length
    ? mountIdList.map(id => _pmRetainerChipHtml(id, actorId, "mount", id === primaryMountId)).join("")
    : `<span class="cm-pm-retainer-hint">${game.i18n.localize("CM.PartyManager.DropMountsHint")}</span>`;
  const deployEmpty = retainerIds.length === 0 && mountIdList.length === 0;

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
      ${_pmMovementModeSelectHtml(actorId, movementMode, mountIdList)}
      <button class="cm-pm-deploy-btn${deployEmpty ? " cm-pm-deploy-btn--empty" : ""}" data-member="${actorId}" title="${game.i18n.localize("CM.PartyManager.DeployGroup")}">
        <i class="fa-solid fa-layer-group"></i>
      </button>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>
    <div class="cm-pm-retainer-row${expanded ? "" : " cm-pm-collapsed"}" data-member="${actorId}">
      <div class="cm-pm-mounts-strip" data-member="${actorId}">
        <div class="cm-pm-mounts-label">${game.i18n.localize("CM.PartyManager.MountsLabel")}</div>
        <div class="cm-pm-mounts-strip-chips">${mountsChipsHtml}</div>
      </div>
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

// ── Party movement refresh (formerly "Rest") ──────────────────────────────────

async function _pmRefreshMovement() {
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
    if (movementType === "overland") {
      budget = _pmComputeOverlandMax(party, cfg);
    } else if (movementType === "exploration" && cfg.overrideExploration && cfg.explorationMax) {
      budget = Number(cfg.explorationMax);
    } else if (movementType !== "untracked") {
      const fields = _pmMergeDefaultDerived(cfg.derivedFields ?? []);
      const field  = fields.find(f => f.id === movementType && f.path?.trim());
      if (field) budget = _pmComputeDerived(field, party);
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

/**
 * Nudge the party's overland movementRemaining by ±1 (bonus-movement grants).
 * Guards against adjusting from a null (never-refreshed) state — that would
 * silently start movement-limit enforcement from a partial value.
 */
async function _pmAdjustOverlandMovement(delta) {
  const party = getActiveParty();
  if (!party) return;
  if (party.movementRemaining == null) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.RefreshMovementFirst"));
    return;
  }
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  if (!p) return;
  p.movementRemaining = Math.max(0, p.movementRemaining + delta);
  await saveParties(parties);
  Hooks.call("cm:partyMovementAdjusted", party.id);
  _pmRenderToken();
}

// ── Party members ─────────────────────────────────────────────────────────────

async function _pmAddMember(actorId, slot) {
  const party = getActiveParty();
  if (!party) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoActivePartyWarning"));
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  let joinedAsMember = false;
  if (slot === "token") {
    p.partyTokenId = actorId;
  } else {
    if (!Array.isArray(p.members)) p.members = [];
    if (p.members.includes(actorId)) return;
    p.members.push(actorId);
    joinedAsMember = true;
  }
  await saveParties(parties);

  // A member joining while the "Previously Explored" bonus is already active
  // needs the same one-time `used` scaling everyone else got at toggle time,
  // otherwise their used/max end up on mismatched scales (see _pmToggleExploredBonus).
  if (joinedAsMember && p.exploredBonusActive) {
    const cfg        = getPartyConfig();
    const mode       = p.movementModes?.[actorId] ?? "walking";
    const multiplier = Number(!isWalkingMode(mode) ? cfg.explorationMultiplierMount : cfg.explorationMultiplier) || 1;
    if (multiplier !== 1) {
      const entry = getExplMovementEntry(actorId);
      await setExplMovementEntry(actorId, { used: entry.used * multiplier, warned: entry.warned });
      invalidateExplMax(actorId);
    }
  }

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
  } else if (slot === "mount") {
    const current = _pmMemberMounts(p, memberId);
    p.mounts ??= {};
    p.mounts[memberId] = current.filter(id => id !== actorId);
    if (p.primaryMounts?.[memberId] === actorId) p.primaryMounts[memberId] = null;
    if (p.movementModes?.[memberId] === actorId) p.movementModes[memberId] = "walking";
  } else {
    p.members = (p.members ?? []).filter(id => id !== actorId);
    // Orphan cleanup — a removed member's retainer/mount data is otherwise
    // unreachable (no row left to expand) but still persisted forever.
    if (p.retainers?.[actorId])     delete p.retainers[actorId];
    if (p.mounts?.[actorId])        delete p.mounts[actorId];
    if (p.primaryMounts?.[actorId]) delete p.primaryMounts[actorId];
    if (p.movementModes?.[actorId]) delete p.movementModes[actorId];
  }
  await saveParties(parties);
  if (slot === "token") { _pmRenderToken(); }
  else { _pmRenderMembers(); _pmRenderToken(); }
}

/** Attach retainer actorId to memberId, exclusively (removed from any other member's retainer list, and from any mounts list — a companion is either a mount or a general retainer, never both). */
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
  p.mounts ??= {};
  for (const mid of Object.keys(p.mounts)) p.mounts[mid] = (p.mounts[mid] ?? []).filter(id => id !== actorId);
  if (p.primaryMounts) {
    for (const mid of Object.keys(p.primaryMounts)) {
      if (p.primaryMounts[mid] === actorId) p.primaryMounts[mid] = null;
    }
  }
  const list = (p.retainers[memberId] ??= []);
  if (!list.includes(actorId)) list.push(actorId);
  await saveParties(parties);
  _pmRenderMembers();
}

/**
 * Attach actorId to memberId's mounts list, exclusively (removed from any
 * other member's retainer/mounts lists). Auto-primary if this is the
 * member's first mount, or if makePrimary is true — a new primary just
 * moves the pointer, the previous primary (if any) stays a mount.
 */
async function _pmSetAsMount(memberId, actorId, makePrimary) {
  const party = getActiveParty();
  if (!party) return;
  if (party.members?.includes(actorId) || party.partyTokenId === actorId) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.RetainerIsPartyMember"));
    return;
  }
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  const currentMounts = _pmMemberMounts(p, memberId);
  p.retainers ??= {};
  for (const mid of Object.keys(p.retainers)) p.retainers[mid] = (p.retainers[mid] ?? []).filter(id => id !== actorId);
  p.mounts ??= {};
  for (const mid of Object.keys(p.mounts)) p.mounts[mid] = (p.mounts[mid] ?? []).filter(id => id !== actorId);

  const list = (p.mounts[memberId] ??= currentMounts.filter(id => id !== actorId));
  if (!list.includes(actorId)) list.push(actorId);

  p.primaryMounts ??= {};
  if (makePrimary || !p.primaryMounts[memberId]) p.primaryMounts[memberId] = actorId;
  await saveParties(parties);
  _pmRenderMembers();
}

/** Demote a mount back to a general retainer. Clears the primary pointer and any stale Movement Mode reference if this was the selected mount. */
async function _pmRemoveAsMount(memberId, actorId) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  const currentMounts = _pmMemberMounts(p, memberId);
  p.mounts ??= {};
  p.mounts[memberId] = currentMounts.filter(id => id !== actorId);
  if (p.primaryMounts?.[memberId] === actorId) p.primaryMounts[memberId] = null;
  if (p.movementModes?.[memberId] === actorId) p.movementModes[memberId] = "walking";
  p.retainers ??= {};
  const list = (p.retainers[memberId] ??= []);
  if (!list.includes(actorId)) list.push(actorId);
  await saveParties(parties);
  _pmRenderMembers();
}

/** Move memberId's primary-mount pointer to actorId (must already be one of their mounts). Doesn't change mounts-list membership — the old primary stays a mount, it just stops being primary. */
async function _pmMakePrimaryMount(memberId, actorId) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  p.primaryMounts ??= {};
  p.primaryMounts[memberId] = actorId;
  await saveParties(parties);
  _pmRenderMembers();
}

// ── Retainer/mount chip kebab menu — a small floating popover, first of its
// kind in this file. Built the same way everything else here is (template
// strings + delegated events), appended to document.body so it isn't
// clipped by the retainer strip's overflow-x:auto. Closed via a capture-
// phase document click listener registered synchronously on open — capture
// for document has already fired earlier in the SAME click event that opened
// it, so it won't immediately self-close; no setTimeout needed.
let _pmChipMenuEl = null;
let _pmChipMenuOutsideHandler = null;
let _pmChipMenuKeyHandler = null;

function _pmCloseChipMenu() {
  if (_pmChipMenuEl) { _pmChipMenuEl.remove(); _pmChipMenuEl = null; }
  if (_pmChipMenuOutsideHandler) { document.removeEventListener("click", _pmChipMenuOutsideHandler, true); _pmChipMenuOutsideHandler = null; }
  if (_pmChipMenuKeyHandler)     { document.removeEventListener("keydown", _pmChipMenuKeyHandler, true);   _pmChipMenuKeyHandler = null; }
}

function _pmChipMenuItemsHtml(slot, isPrimary) {
  const removeHtml = `<button type="button" class="cm-pm-chip-menu-item cm-pm-chip-menu-danger" data-action="remove">
    <i class="fa-solid fa-times"></i> ${game.i18n.localize("CM.PartyManager.ChipMenuRemove")}
  </button>`;
  if (slot === "mount") {
    const primaryHtml = isPrimary ? "" : `<button type="button" class="cm-pm-chip-menu-item" data-action="make-primary">
      <i class="fa-solid fa-star"></i> ${game.i18n.localize("CM.PartyManager.ChipMenuMakePrimary")}
    </button>`;
    return `${primaryHtml}
      <button type="button" class="cm-pm-chip-menu-item" data-action="unset-mount">
        <i class="fa-solid fa-person-walking"></i> ${game.i18n.localize("CM.PartyManager.ChipMenuRemoveAsMount")}
      </button>
      ${removeHtml}`;
  }
  return `<button type="button" class="cm-pm-chip-menu-item" data-action="set-mount">
      <i class="fa-solid fa-horse"></i> ${game.i18n.localize("CM.PartyManager.ChipMenuSetAsMount")}
    </button>
    <label class="cm-pm-chip-menu-checkbox">
      <input type="checkbox" class="cm-pm-chip-menu-primary-cb" />
      ${game.i18n.localize("CM.PartyManager.ChipMenuPrimaryCheckbox")}
    </label>
    ${removeHtml}`;
}

/** Opens the kebab menu for a chip's button, closing any other one first. Clicking the same button again just closes it. */
function _pmOpenChipMenu(btn) {
  const key = `${btn.dataset.id}:${btn.dataset.slot}`;
  const wasOpenForThisBtn = _pmChipMenuEl?.dataset.forKey === key;
  _pmCloseChipMenu();
  if (wasOpenForThisBtn) return;

  const { id: actorId, member: memberId, slot } = btn.dataset;
  const isPrimary = btn.dataset.primary === "1";

  const menu = document.createElement("div");
  menu.className = "cm-pm-chip-menu";
  menu.dataset.forKey = key;
  menu.innerHTML = _pmChipMenuItemsHtml(slot, isPrimary);
  document.body.appendChild(menu);

  const rect = btn.getBoundingClientRect();
  menu.style.top  = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 4))}px`;

  menu.addEventListener("click", async (e) => {
    const item = e.target.closest("[data-action]");
    if (!item) return;
    const action      = item.dataset.action;
    const makePrimary = menu.querySelector(".cm-pm-chip-menu-primary-cb")?.checked ?? false;
    _pmCloseChipMenu();
    if      (action === "set-mount")    await _pmSetAsMount(memberId, actorId, makePrimary);
    else if (action === "unset-mount")  await _pmRemoveAsMount(memberId, actorId);
    else if (action === "make-primary") await _pmMakePrimaryMount(memberId, actorId);
    else if (action === "remove")       await _pmRemoveMember(actorId, slot, memberId);
  });

  _pmChipMenuOutsideHandler = (e) => {
    if (_pmChipMenuEl && !_pmChipMenuEl.contains(e.target)) _pmCloseChipMenu();
  };
  _pmChipMenuKeyHandler = (e) => { if (e.key === "Escape") _pmCloseChipMenu(); };
  document.addEventListener("click", _pmChipMenuOutsideHandler, true);
  document.addEventListener("keydown", _pmChipMenuKeyHandler, true);

  _pmChipMenuEl = menu;
}

/**
 * Set an actor's (member or party token) Movement Mode. Takes effect
 * immediately: overland is always computed fresh at render time, so a
 * re-render is enough; exploration's per-actor max is cached (compute-once),
 * so that actor's cached max is explicitly invalidated first.
 */
async function _pmSetMovementMode(actorId, mode) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];
  p.movementModes ??= {};
  p.movementModes[actorId] = mode;
  await saveParties(parties);

  if (actorId !== party.partyTokenId) {
    invalidateExplMax(actorId);
    Hooks.callAll("cm:explorationMovementChanged");
  }
  _pmRenderMembers();
  _pmRenderToken();
}

/**
 * Toggle the party-wide "Previously Explored" terrain bonus. Multiplies (or
 * divides, on toggle-off) every member's persisted exploration `used` value
 * by their own mode's multiplier — this is what makes `remaining` (= max -
 * used) come out correctly scaled in both directions, since max is always
 * re-derived fresh (see _getExplMax in exploration-manager.js) rather than
 * stored. A multiplier of 0/unset is treated as 1 (no-op, avoids divide-by-zero).
 */
async function _pmToggleExploredBonus() {
  const party = getActiveParty();
  if (!party) return;
  const cfg = getPartyConfig();
  const turningOn = !party.exploredBonusActive;

  const parties = foundry.utils.deepClone(getParties());
  parties[party.id].exploredBonusActive = turningOn;
  await saveParties(parties);

  for (const actorId of party.members ?? []) {
    const mode       = party.movementModes?.[actorId] ?? "walking";
    const multiplier = Number(!isWalkingMode(mode) ? cfg.explorationMultiplierMount : cfg.explorationMultiplier) || 1;
    if (multiplier === 1) continue;
    const entry   = getExplMovementEntry(actorId);
    const newUsed = turningOn ? entry.used * multiplier : entry.used / multiplier;
    await setExplMovementEntry(actorId, { used: newUsed, warned: entry.warned });
    invalidateExplMax(actorId);
  }

  Hooks.callAll("cm:explorationMovementChanged");
  _pmRenderMembers();
  _pmRenderToken();
}

/** Deploy memberId's mounts + general retainers as tokens spread around the member's current token. */
async function _pmDeployRetainers(memberId) {
  const party = getActiveParty();
  const ids   = [...(party?.retainers?.[memberId] ?? []), ...(party ? _pmMemberMounts(party, memberId) : [])];
  if (!ids.length) return;

  const memberTokenDoc = canvas.scene?.tokens.find(t => t.actorId === memberId);
  if (!memberTokenDoc) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoMemberTokenOnScene"));
    return;
  }

  const batch = { memberId, memberTokenDoc, ids };

  // Group any already-on-scene tokens by actorId, for the actors about to deploy.
  const conflicts = new Map();
  for (const id of ids) {
    const existing = canvas.scene.tokens.filter(t => t.actorId === id);
    if (existing.length) conflicts.set(id, { tokens: existing, memberId });
  }

  // A respawn dialog is already open (from a previous Deploy All click, for
  // this member or another) — fold this batch into it instead of deploying
  // separately or opening a second dialog. Every click while the dialog is
  // up funnels through it, even members with zero conflicts, so nothing
  // deploys underneath a decision the GM hasn't confirmed yet.
  if (_pmRespawnDialogEl) {
    const existingIdx = _pmRespawnQueue.findIndex(b => b.memberId === memberId);
    if (existingIdx !== -1) _pmRespawnQueue[existingIdx] = batch;
    else _pmRespawnQueue.push(batch);

    const newRows = [];
    for (const [actorId, entry] of conflicts) {
      if (_pmRespawnConflicts.has(actorId)) continue; // already listed
      _pmRespawnConflicts.set(actorId, entry);
      newRows.push(_pmRespawnRowHtml(actorId, entry));
    }
    if (newRows.length) {
      _pmRespawnDialogEl.querySelector(".cm-pm-respawn-list")?.insertAdjacentHTML("beforeend", newRows.join(""));
    }
    return;
  }

  if (!conflicts.size) {
    await _pmExecuteDeployBatches([batch], new Set());
    return;
  }

  // First conflicting batch — open the living dialog.
  _pmRespawnQueue     = [batch];
  _pmRespawnConflicts = conflicts;
  const respawnIds = await _pmConfirmRespawn();

  const queue = _pmRespawnQueue;
  _pmRespawnQueue     = [];
  _pmRespawnConflicts = new Map();

  if (respawnIds === null) return; // cancelled — nothing queued deploys
  await _pmExecuteDeployBatches(queue, respawnIds);
}

/**
 * Deletes every scene token belonging to an actor in `respawnIds` (deduped,
 * one bulk delete), then deploys each queued batch independently — actors
 * that still have a token after the delete pass (i.e. conflicting but not
 * selected for respawn) are skipped, and each member's non-skipped actors
 * are spread around that member's own token via _computeSpreadPositions.
 */
async function _pmExecuteDeployBatches(batches, respawnIds) {
  if (respawnIds.size) {
    const idsToDelete = [];
    for (const actorId of respawnIds) {
      idsToDelete.push(...canvas.scene.tokens.filter(t => t.actorId === actorId).map(t => t.id));
    }
    if (idsToDelete.length) await canvas.scene.deleteEmbeddedDocuments("Token", [...new Set(idsToDelete)]);
  }

  const gs = canvas.grid.size;
  const allTokenDatas = [];
  for (const { memberTokenDoc, ids } of batches) {
    const deployIds = ids.filter(id => {
      const stillExists = canvas.scene.tokens.some(t => t.actorId === id);
      return !stillExists || respawnIds.has(id);
    });
    if (!deployIds.length) continue;

    const cx = memberTokenDoc.x + memberTokenDoc.width  * gs / 2;
    const cy = memberTokenDoc.y + memberTokenDoc.height * gs / 2;
    const centerOffset = canvas.grid.getOffset({ x: cx, y: cy });
    const positions     = _computeSpreadPositions(centerOffset, deployIds.length);

    for (let idx = 0; idx < deployIds.length; idx++) {
      const actor = game.actors.get(deployIds[idx]);
      if (!actor) continue;
      const td     = actor.prototypeToken.toObject();
      td.actorId   = actor.id;
      const center = canvas.grid.getCenterPoint(positions[idx]);
      td.x = center.x - (td.width  * gs / 2);
      td.y = center.y - (td.height * gs / 2);
      allTokenDatas.push(td);
    }
  }
  if (allTokenDatas.length) await canvas.scene.createEmbeddedDocuments("Token", allTokenDatas);
}

/** One respawn-list row. Shared by the dialog's initial render and later DOM-append merges. */
function _pmRespawnRowHtml(actorId, entry) {
  const actor      = game.actors.get(actorId);
  const img        = actor?.img ?? "icons/svg/mystery-man.svg";
  const name       = actor?.name ?? "Unknown";
  const memberName = game.actors.get(entry.memberId)?.name ?? "?";
  return `<label class="cm-pm-respawn-row">
    <input type="checkbox" class="cm-pm-respawn-cb" data-actorid="${actorId}" />
    <img class="cm-pm-respawn-avatar" src="${img}" />
    <span class="cm-pm-respawn-name">${escHtml(name)}</span>
    ${entry.tokens.length > 1 ? `<span class="cm-pm-respawn-count">×${entry.tokens.length}</span>` : ""}
    <span class="cm-pm-respawn-via">${game.i18n.format("CM.PartyManager.RespawnVia", { name: memberName })}</span>
  </label>`;
}

/**
 * Opens the living respawn dialog seeded from the current `_pmRespawnConflicts`.
 * Resolves to `null` on cancel/close, or a Set<actorId> of the checked rows at
 * the moment the Respawn button is clicked — which may include rows merged in
 * after the dialog first opened (see _pmDeployRetainers's DOM-append branch).
 */
function _pmConfirmRespawn() {
  const rows = [..._pmRespawnConflicts.entries()].map(([actorId, entry]) => _pmRespawnRowHtml(actorId, entry)).join("");

  const content = `<div class="cm-pm-respawn-dialog">
    <p class="cm-pm-respawn-hint">${game.i18n.localize("CM.PartyManager.RespawnHint")}</p>
    <label class="cm-pm-respawn-select-all">
      <input type="checkbox" class="cm-pm-respawn-select-all-cb" />
      <span>${game.i18n.localize("CM.PartyManager.RespawnSelectAll")}</span>
    </label>
    <div class="cm-pm-respawn-list">${rows}</div>
  </div>`;

  return foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app"],
    window: { title: game.i18n.localize("CM.PartyManager.RespawnTitle") },
    position: { width: 380 },
    content,
    rejectClose: false, // closing without a button click resolves null
    render: (event, dialog) => {
      _pmRespawnDialogEl = dialog.element;
      _pmRespawnDialogEl.querySelector(".cm-pm-respawn-select-all-cb")?.addEventListener("change", (e) => {
        _pmRespawnDialogEl.querySelectorAll(".cm-pm-respawn-cb").forEach(cb => { cb.checked = e.target.checked; });
      });
    },
    close: () => { _pmRespawnDialogEl = null; },
    buttons: [
      {
        action: "respawn",
        icon: '<i class="fa-solid fa-rotate"></i>',
        label: game.i18n.localize("CM.PartyManager.RespawnSelected"),
        default: true,
        callback: (event, button, dialog) => {
          const checked = dialog.element.querySelectorAll(".cm-pm-respawn-cb:checked");
          return new Set([...checked].map(cb => cb.dataset.actorid));
        },
      },
      {
        action: "cancel",
        icon: '<i class="fa-solid fa-times"></i>',
        label: "Cancel",
        callback: () => null,
      },
    ],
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

/**
 * Overland movement has exactly one mode-driving actor (the party token), so
 * — unlike exploration/combat, which are inherently per-member — its mode
 * fork replaces the whole party-aggregate calculation with a single mount
 * actor's stat when the token is in Mount mode.
 */
function _pmComputeOverlandMax(party, cfg) {
  const tokenMode = party?.movementModes?.[party?.partyTokenId] ?? "walking";
  if (!isWalkingMode(tokenMode)) {
    if (cfg.overrideOverlandMount && cfg.overlandMaxMount) return Number(cfg.overlandMaxMount);
    const field = _pmMergeDefaultDerived(cfg.derivedFieldsMount ?? []).find(f => f.id === "overland");
    const actor = party?.partyTokenId ? game.actors.get(party.partyTokenId) : null;
    if (!actor || !field?.path?.trim()) return null;
    const v = getActorStat(actor, field.path);
    return v != null ? Number(v) : null;
  }
  if (cfg.overrideOverland && cfg.overlandMax) return Number(cfg.overlandMax);
  const field = _pmMergeDefaultDerived(cfg.derivedFields ?? []).find(f => f.id === "overland");
  return field ? _pmComputeDerived(field, party) : null;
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
        <button type="button" class="cm-cfg-remove" title="${game.i18n.localize("CM.PartyConfig.Remove")}">×</button>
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

function _pmDerivedFieldRowHtml(f, reserved, appendHtml = "", mode = null) {
  const dv = f.derivation ?? "lowest";
  return `<div class="cm-cfg-derived-row" data-id="${f.id}"${mode ? ` data-mode="${mode}"` : ""}>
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
    <button type="button" class="cm-cfg-remove" ${reserved ? `disabled title="${game.i18n.localize("CM.PartyConfig.CannotRemoveDefault")}"` : `title="${game.i18n.localize("CM.PartyConfig.Remove")}"`}>×</button>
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
  const derived      = _pmMergeDefaultDerived(foundry.utils.deepClone(cfg.derivedFields ?? []));
  const derivedMount = _pmMergeDefaultDerived(foundry.utils.deepClone(cfg.derivedFieldsMount ?? []));

  const trackedHtml = tracked.map(_pmTrackedFieldRowHtml).join("") ||
    `<div class="cm-pm-empty" id="cm-cfg-tracked-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`;
  const overlandDerived    = derived.find(f => f.id === "overland")    ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "overland");
  const explorationDerived = derived.find(f => f.id === "exploration") ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "exploration");
  const combatDerived      = derived.find(f => f.id === "combat")      ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "combat");
  const overlandDerivedMount    = derivedMount.find(f => f.id === "overland")    ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "overland");
  const explorationDerivedMount = derivedMount.find(f => f.id === "exploration") ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "exploration");
  const combatDerivedMount      = derivedMount.find(f => f.id === "combat")      ?? _CO_PM_RESERVED_DERIVED_DEFAULTS.find(f => f.id === "combat");
  const nonReservedDerived = derived.filter(f => !_CO_PM_RESERVED_DERIVED_IDS.has(f.id));
  const derivedHtml = nonReservedDerived.map(f => _pmDerivedFieldRowHtml(f, false)).join("");
  const restRestoresMovement = cfg.restRestoresMovement !== false;

  // Standard tab: override checkbox only — the numeric max is edited via the
  // always-visible quick-edit inputs on the Party tab itself.
  const _overrideCb = (id, checked) =>
    `<input type="checkbox" id="cm-cfg-override-${id}" class="cm-cfg-override-cb" ${checked ? "checked" : ""} title="Fixed Maximum — overrides derived calculation" />`;
  // Mount tab has no quick-edit surface elsewhere, so its override row carries
  // both the checkbox AND the numeric max value inline.
  const _overrideCbMount = (id, checked, maxVal) => `<span class="cm-cfg-override-mount-group">
    <input type="checkbox" id="cm-cfg-override-${id}-mount" class="cm-cfg-override-cb" ${checked ? "checked" : ""} title="Fixed Maximum — overrides derived calculation" />
    <input type="number" id="cm-cfg-override-${id}-mount-val" class="cm-cfg-override-mount-val" placeholder="max" value="${maxVal ?? ""}" />
  </span>`;
  // "Previously Explored" terrain-bonus multiplier — its own full-width row
  // below the three movement rows, on both tabs (a mounted party may get a
  // different bonus than one on foot).
  const _multiplierRow = (id, value) => `<div class="cm-cfg-multiplier-row">
    <span class="cm-cfg-multiplier-label">${game.i18n.localize("CM.PartyConfig.ExploredMultiplierLabel")}</span>
    <input type="number" id="${id}" class="cm-cfg-multiplier-val" placeholder="×10" min="0" step="0.1"
           value="${value ?? ""}" title="${game.i18n.localize("CM.PartyConfig.ExploredMultiplier")}" />
  </div>`;

  const content = `<div class="cm-cfg-dialog">
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.PartyRest")}</span>
        <span class="cm-cfg-hint">Actions triggered by the Refresh Movement button</span>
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
      <div class="cm-config-tabs cm-cfg-movement-tabs">
        <button type="button" class="cm-config-tab active" data-movement-tab="standard">${game.i18n.localize("CM.PartyConfig.MovementStandard")}</button>
        <button type="button" class="cm-config-tab" data-movement-tab="mount">${game.i18n.localize("CM.PartyConfig.MovementMount")}</button>
      </div>
      <div class="cm-config-tab-panel" data-movement-panel="standard">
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
          ${_pmDerivedFieldRowHtml(overlandDerived,    true, _overrideCb("overland",    cfg.overrideOverland),    "standard")}
          ${_pmDerivedFieldRowHtml(explorationDerived, true, _overrideCb("exploration", cfg.overrideExploration), "standard")}
          ${_pmDerivedFieldRowHtml(combatDerived,      true, _overrideCb("combat",      cfg.overrideCombat),      "standard")}
        </div>
        ${_multiplierRow("cm-cfg-explored-multiplier", cfg.explorationMultiplier)}
      </div>
      <div class="cm-config-tab-panel" data-movement-panel="mount" style="display:none">
        <span class="cm-cfg-hint">${game.i18n.localize("CM.PartyConfig.MovementMountHint")}</span>
        <div class="cm-cfg-movement-table">
          ${_pmDerivedFieldRowHtml(overlandDerivedMount,    true, _overrideCbMount("overland",    cfg.overrideOverlandMount,    cfg.overlandMaxMount),    "mount")}
          ${_pmDerivedFieldRowHtml(explorationDerivedMount, true, _overrideCbMount("exploration", cfg.overrideExplorationMount, cfg.explorationMaxMount), "mount")}
          ${_pmDerivedFieldRowHtml(combatDerivedMount,      true, _overrideCbMount("combat",      cfg.overrideCombatMount,      cfg.combatMaxMount),      "mount")}
        </div>
        ${_multiplierRow("cm-cfg-explored-multiplier-mount", cfg.explorationMultiplierMount)}
      </div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyConfig.TrackedFields")}</span>
        <span class="cm-cfg-hint">Shown on each party member</span>
        <button type="button" id="cm-cfg-add-tracked" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddField")}"><i class="fa-solid fa-plus"></i></button>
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
        <button type="button" id="cm-cfg-add-derived" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddDerivedField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <div id="cm-cfg-derived-list">${derivedHtml || `<div class="cm-pm-empty" id="cm-cfg-derived-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`}</div>
    </div>
  </div>`;

  foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app"],
    window: { title: game.i18n.localize("CM.PartyConfig.Title"), resizable: true },
    position: { width: 540 },
    content,
    rejectClose: false,
    buttons: [
      {
        action: "save",
        icon: '<i class="fa-solid fa-check"></i>',
        label: game.i18n.localize("CM.Config.Save"),
        default: true,
        callback: async (event, button, dialog) => {
          const root = dialog.element;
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
          // Movement-config rows are tagged data-mode="standard"/"mount"; the
          // custom (non-movement) Derived Resources rows carry no data-mode
          // and fall into newDerived alongside the Standard-tab rows, exactly
          // as before this feature existed.
          const newDerived = [], newDerivedMount = [];
          root.querySelectorAll(".cm-cfg-derived-row").forEach(row => {
            const entry = {
              id:         row.dataset.id,
              derivation: row.querySelector(".cm-cfg-deriv").value,
              label:      row.querySelector(".cm-cfg-label").value.trim(),
              color:      row.querySelector(".cm-cfg-color").value,
              path:       row.querySelector(".cm-cfg-path").value.trim(),
            };
            if (row.dataset.mode === "mount") newDerivedMount.push(entry);
            else newDerived.push(entry);
          });
          const labelColor              = root.querySelector("#cm-cfg-label-color")?.value ?? "#555555";
          const statFontSize            = parseInt(root.querySelector("#cm-cfg-stat-font-size")?.value) || 16;
          const restMacro               = root.querySelector("#cm-cfg-rest-macro")?.value.trim() ?? "";
          const restRestoresMovement    = root.querySelector("#cm-cfg-rest-movement")?.checked ?? true;
          const overrideOverland        = root.querySelector("#cm-cfg-override-overland")?.checked ?? false;
          const overrideExploration     = root.querySelector("#cm-cfg-override-exploration")?.checked ?? false;
          const overrideCombat          = root.querySelector("#cm-cfg-override-combat")?.checked ?? false;
          const overrideOverlandMount    = root.querySelector("#cm-cfg-override-overland-mount")?.checked ?? false;
          const overrideExplorationMount = root.querySelector("#cm-cfg-override-exploration-mount")?.checked ?? false;
          const overrideCombatMount      = root.querySelector("#cm-cfg-override-combat-mount")?.checked ?? false;
          const overlandMaxMount    = root.querySelector("#cm-cfg-override-overland-mount-val")?.value.trim() ?? "";
          const explorationMaxMount = root.querySelector("#cm-cfg-override-exploration-mount-val")?.value.trim() ?? "";
          const combatMaxMount      = root.querySelector("#cm-cfg-override-combat-mount-val")?.value.trim() ?? "";
          const explorationMultiplier     = root.querySelector("#cm-cfg-explored-multiplier")?.value.trim() ?? "";
          const explorationMultiplierMount = root.querySelector("#cm-cfg-explored-multiplier-mount")?.value.trim() ?? "";
          const existing = getPartyConfig();
          await savePartyConfig({
            trackedFields: newTracked, derivedFields: newDerived, derivedFieldsMount: newDerivedMount,
            labelColor, statFontSize,
            restMacro, restRestoresMovement,
            overrideOverland, overrideExploration, overrideCombat,
            overrideOverlandMount, overrideExplorationMount, overrideCombatMount,
            overlandMax:    existing.overlandMax    ?? "",
            explorationMax: existing.explorationMax ?? "",
            combatMax:      existing.combatMax      ?? "",
            overlandMaxMount, explorationMaxMount, combatMaxMount,
            explorationMultiplier, explorationMultiplierMount,
          });
          _pmRenderMembers();
          _pmRenderToken();
          _pmRefreshRestControls();
        },
      },
      {
        action: "cancel",
        icon: '<i class="fa-solid fa-times"></i>',
        label: "Cancel",
        callback: () => null,
      },
    ],
    render: (event, dialog) => {
      const root = dialog.element;

      // Movement Configuration tab switch (Standard / Mount).
      root.querySelectorAll(".cm-cfg-movement-tabs .cm-config-tab").forEach(tab => {
        tab.addEventListener("click", () => {
          root.querySelectorAll(".cm-cfg-movement-tabs .cm-config-tab").forEach(t => t.classList.remove("active"));
          root.querySelectorAll("[data-movement-panel]").forEach(p => { p.style.display = "none"; });
          tab.classList.add("active");
          root.querySelector(`[data-movement-panel="${tab.dataset.movementTab}"]`).style.display = "";
        });
      });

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
    },
  });
}
