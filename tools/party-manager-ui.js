/* ============================================================
   Campaign Master — Party Manager UI
   Panel features (initial):
     - Create / Rename / Delete parties
     - Active party (world-scoped, persists across scenes)
     - World-time save/load per party + out-of-sync indicator
     - Party Members drop zone  (drag actors in)
     - Party Token  drop zone   (single actor)
     - Config: dot-paths for HP, exploration speed, overland speed
   ============================================================ */

import {
  getParties, getActivePartyId, getActiveParty, getPartyConfig,
  saveParties, saveActivePartyId, savePartyConfig,
  newPartyId, getActorStat, formatTimeDelta,
} from "./party-manager.js";
import { MODULE_ID, getMapConfig } from "./map-manager.js";

// ── Module state ──────────────────────────────────────────────────────────────

const PM = {
  panelEl:        null,
  visible:        false,
  _timeHookId:    null,
  _actorHookId:   null,
  _settingHookId: null,
};

// ── Derived field constants ────────────────────────────────────────────────────

const RESERVED_DERIVED_IDS = new Set(["overland", "exploration"]);

const RESERVED_DERIVED_DEFAULTS = [
  { id: "overland",    label: "Overland Movement",   color: "#8899bb", path: "", derivation: "lowest" },
  { id: "exploration", label: "Exploration Movement", color: "#8899bb", path: "", derivation: "lowest" },
];

// ── Tracker toggle injection ──────────────────────────────────────────────────
// Injected by sandbox-campaign-manager.js to avoid circular imports.

let _trackerToggleFn = null;
export function setTrackerToggle(fn) { _trackerToggleFn = fn; }

// ── Public toggle ─────────────────────────────────────────────────────────────

export function togglePartyManagerUI() {
  if (PM.visible) _hidePanel(); else _showPanel();
}

// ── Show / Hide ───────────────────────────────────────────────────────────────

function _showPanel() {
  const el = _ensurePanel();
  el.style.display = "flex";
  PM.visible = true;
  _render();
  // Keep live time display + sync dot updated
  PM._timeHookId  = Hooks.on("updateWorldTime", () => _refreshTimeSection());
  // Re-render token zone when movement tracking changes
  PM._settingHookId = Hooks.on("updateSetting", (setting) => {
    if (!PM.visible) return;
    if (setting.key?.includes("parties"))    _renderToken();
    if (setting.key?.includes("partyConfig")) _refreshRestControls();
  });
  // Re-render member rows when any tracked actor updates (HP changes, etc.)
  PM._actorHookId = Hooks.on("updateActor", (actor) => {
    if (!PM.visible) return;
    const party = getActiveParty();
    if (!party) return;
    const isMember = party.members?.includes(actor.id);
    if (isMember) { _renderMembers(); _renderToken(); }  // members affect derived fields too
    else if (party.partyTokenId === actor.id) _renderToken();
  });
}

function _hidePanel() {
  if (PM.panelEl) PM.panelEl.style.display = "none";
  PM.visible = false;
  if (PM._timeHookId !== null) {
    Hooks.off("updateWorldTime", PM._timeHookId);
    PM._timeHookId = null;
  }
  if (PM._actorHookId !== null) {
    Hooks.off("updateActor", PM._actorHookId);
    PM._actorHookId = null;
  }
  if (PM._settingHookId !== null) {
    Hooks.off("updateSetting", PM._settingHookId);
    PM._settingHookId = null;
  }
}

// ── Panel scaffold ────────────────────────────────────────────────────────────

function _ensurePanel() {
  if (PM.panelEl && document.body.contains(PM.panelEl)) return PM.panelEl;

  const el = document.createElement("div");
  el.id = "cm-party-manager";
  el.innerHTML = `
    <div class="cm-panel-header" id="cm-pm-header">
      <span><i class="fa-solid fa-users" style="margin-right:6px;"></i>${game.i18n.localize("CM.PartyManager.Title")}</span>
      <div class="cm-header-actions">
        <button id="cm-pm-tracker-btn" title="${game.i18n.localize("CM.Controls.TokenTracker")}"
          class="${game.settings.get(MODULE_ID, "trackerActive") ? "active" : ""}">
          <i class="fa-solid fa-route"></i>
        </button>
        <button id="cm-pm-config-btn" title="${game.i18n.localize("CM.PartyManager.Configure")}"><i class="fa-solid fa-gear"></i></button>
        <button id="cm-pm-close-btn"  title="${game.i18n.localize("CM.PartyManager.Close")}"><i class="fa-solid fa-times"></i></button>
      </div>
    </div>

    <div class="cm-pm-body">

      <!-- ── Party selector ── -->
      <div class="cm-pm-section">
        <div class="cm-pm-row">
          <select id="cm-pm-select" class="cm-pm-select"></select>
          <button id="cm-pm-new-btn"    class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.NewParty")}"><i class="fa-solid fa-plus"></i></button>
          <button id="cm-pm-rename-btn" class="cm-pm-icon-btn" title="${game.i18n.localize("CM.PartyManager.RenameParty")}"><i class="fa-solid fa-pen"></i></button>
          <button id="cm-pm-delete-btn" class="cm-pm-icon-btn cm-pm-danger" title="${game.i18n.localize("CM.PartyManager.DeleteParty")}"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>

      <!-- ── World time ── -->
      <div class="cm-pm-section" id="cm-pm-time-section" style="display:none;">
        <div class="cm-pm-section-label">${game.i18n.localize("CM.PartyManager.PartyTime")}</div>
        <div class="cm-pm-time-row">
          <span id="cm-pm-sync-dot" class="cm-pm-sync cm-pm-sync-none" title="${game.i18n.localize("CM.PartyManager.NoTimeSaved")}">●</span>
          <span id="cm-pm-time-delta" class="cm-pm-time-delta">${game.i18n.localize("CM.PartyManager.NoTimeSaved")}</span>
          <button id="cm-pm-time-save" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.SaveTime")}</button>
          <button id="cm-pm-time-load" class="cm-pm-btn-sm">${game.i18n.localize("CM.PartyManager.LoadTime")}</button>
        </div>
      </div>

      <!-- ── Party members ── -->
      <div class="cm-pm-section" id="cm-pm-members-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyMembers")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-pm-members" class="cm-pm-drop-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>
        </div>
      </div>

      <!-- ── Party token ── -->
      <div class="cm-pm-section" id="cm-pm-token-section" style="display:none;">
        <div class="cm-pm-section-label">
          ${game.i18n.localize("CM.PartyManager.PartyToken")}
          <span class="cm-pm-drop-hint">${game.i18n.localize("CM.PartyManager.DropActorHint")}</span>
        </div>
        <div id="cm-pm-token-zone" class="cm-pm-drop-zone cm-pm-single-zone">
          <div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>
        </div>
        <div class="cm-pm-time-row" style="margin-top:4px;">
          <button id="cm-pm-rest-btn" class="cm-pm-btn-sm" title="${game.i18n.localize("CM.PartyManager.RestTitle")}">
            <i class="fa-solid fa-campground" style="margin-right:4px;"></i>${game.i18n.localize("CM.PartyManager.Rest")}
          </button>
          <label id="cm-pm-overland-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.OverlandLabel")}</span>
            <input type="number" id="cm-pm-overland-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
          <label id="cm-pm-exploration-label" class="cm-pm-override-lbl" style="display:none;">
            <span>${game.i18n.localize("CM.PartyManager.ExplorationLabel")}</span>
            <input type="number" id="cm-pm-exploration-max" class="cm-pm-override-input" min="0" step="1" placeholder="—" />
          </label>
        </div>
      </div>

    </div>`;

  document.body.appendChild(el);
  PM.panelEl = el;
  _makeDraggable(el, el.querySelector("#cm-pm-header"));
  _bindEvents(el);
  return el;
}

// ── Full render ───────────────────────────────────────────────────────────────

function _render() {
  if (!PM.panelEl) return;
  _renderSelector();
  _refreshTimeSection();
  _renderMembers();
  _renderToken();
  _refreshRestControls();
}

// ── Selector ──────────────────────────────────────────────────────────────────

function _renderSelector() {
  const sel      = PM.panelEl.querySelector("#cm-pm-select");
  const parties  = getParties();
  const activeId = getActivePartyId();

  sel.innerHTML = `<option value="">${game.i18n.localize("CM.PartyManager.NoActiveParty")}</option>` +
    Object.values(parties)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(p => `<option value="${p.id}" ${p.id === activeId ? "selected" : ""}>${p.name}</option>`)
      .join("");

  const hasParty = !!(activeId && parties[activeId]);
  PM.panelEl.querySelector("#cm-pm-rename-btn").disabled = !hasParty;
  PM.panelEl.querySelector("#cm-pm-delete-btn").disabled = !hasParty;
  PM.panelEl.querySelector("#cm-pm-time-section").style.display    = hasParty ? "" : "none";
  PM.panelEl.querySelector("#cm-pm-members-section").style.display = hasParty ? "" : "none";
  PM.panelEl.querySelector("#cm-pm-token-section").style.display   = hasParty ? "" : "none";
}

// ── Time section ──────────────────────────────────────────────────────────────

function _refreshTimeSection() {
  if (!PM.panelEl) return;
  const party = getActiveParty();
  if (!party) return;

  const deltaEl = PM.panelEl.querySelector("#cm-pm-time-delta");
  const dot     = PM.panelEl.querySelector("#cm-pm-sync-dot");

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

// ── Members ───────────────────────────────────────────────────────────────────

function _renderMembers() {
  const zone  = PM.panelEl?.querySelector("#cm-pm-members");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();
  if (!party?.members?.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoMembers")}</div>`;
    return;
  }
  zone.innerHTML = party.members.map(id => _memberRowHtml(id, cfg, "member")).join("");
}

function _renderToken() {
  const zone = PM.panelEl?.querySelector("#cm-pm-token-zone");
  if (!zone) return;
  const party = getActiveParty();
  const cfg   = getPartyConfig();

  const derived = _mergeDefaultDerived(cfg.derivedFields ?? [])
    .filter(f => {
      if (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    return true;
      if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) return true;
      return !!f.path?.trim();
    })
    .map(f => {
      let computed;
      if      (f.id === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    computed = Number(cfg.overlandMax);
      else if (f.id === "exploration" && cfg.overrideExploration && cfg.explorationMax) computed = Number(cfg.explorationMax);
      else computed = _computeDerived(f, party);
      return { ...f, computed };
    })
    .filter(f => f.computed != null);

  if (!party?.partyTokenId && !derived.length) {
    zone.innerHTML = `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyManager.NoPartyToken")}</div>`;
    return;
  }

  // Party token actor row — no tracked stats, only avatar + name + remove
  let html = party?.partyTokenId ? _memberRowHtml(party.partyTokenId, { trackedFields: [] }, "token") : "";

  if (derived.length) {
    const movementType = (getMapConfig() ?? {}).movementType ?? "untracked";
    html += `<div class="cm-pm-derived-section">
      <div class="cm-pm-derived-hdr">${game.i18n.localize("CM.PartyManager.DerivedResources")}</div>
      ${derived.map(f => {
        let valStr = String(f.computed);
        if (f.id === movementType && party?.movementRemaining != null) {
          valStr = `${party.movementRemaining} / ${f.computed}`;
        }
        return `<div class="cm-pm-derived-row" style="color:${f.color || "#8899bb"}">
          <span class="cm-pm-derived-lbl">${f.label}</span>
          <span class="cm-pm-derived-val">${valStr}</span>
          <span class="cm-pm-derived-deriv">${f.derivation}</span>
        </div>`;
      }).join("")}
    </div>`;
  }

  zone.innerHTML = html;
}

function _refreshRestControls() {
  if (!PM.panelEl) return;
  const cfg = getPartyConfig();

  const overlandLabel    = PM.panelEl.querySelector("#cm-pm-overland-label");
  const explorationLabel = PM.panelEl.querySelector("#cm-pm-exploration-label");
  const overlandInput    = PM.panelEl.querySelector("#cm-pm-overland-max");
  const explorationInput = PM.panelEl.querySelector("#cm-pm-exploration-max");

  if (overlandLabel) {
    const show = !!(cfg.overrideOverland);
    overlandLabel.style.display = show ? "" : "none";
    if (show && overlandInput && overlandInput !== document.activeElement)
      overlandInput.value = cfg.overlandMax ?? "";
  }
  if (explorationLabel) {
    const show = !!(cfg.overrideExploration);
    explorationLabel.style.display = show ? "" : "none";
    if (show && explorationInput && explorationInput !== document.activeElement)
      explorationInput.value = cfg.explorationMax ?? "";
  }
}

function _memberRowHtml(actorId, cfg, slot) {
  const actor = game.actors.get(actorId);
  if (!actor) {
    return `<div class="cm-pm-member-row cm-pm-missing">
      <span class="cm-pm-member-name" style="color:#666;font-style:italic;">Unknown actor</span>
      <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
        <i class="fa-solid fa-times"></i>
      </button>
    </div>`;
  }

  const img  = actor.img  ?? "icons/svg/mystery-man.svg";
  const name = actor.name ?? "Unknown";

  const trackedFields = cfg.trackedFields ?? [];
  const labelColor    = cfg.labelColor    ?? "#555555";
  const parts = trackedFields
    .filter(f => f.path?.trim())
    .map(f => {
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
    })
    .filter(Boolean);

  const statsHtml = parts.length
    ? `<div class="cm-pm-member-stats">${parts.join('<span class="cm-pm-stat-dot"> · </span>')}</div>`
    : "";

  return `<div class="cm-pm-member-row">
    <img class="cm-pm-avatar" src="${img}" title="${name}" data-actorid="${actorId}" />
    <div class="cm-pm-member-info">
      <div class="cm-pm-member-name">${name}</div>
      ${statsHtml}
    </div>
    <button class="cm-pm-remove-btn" data-id="${actorId}" data-slot="${slot}" title="Remove">
      <i class="fa-solid fa-times"></i>
    </button>
  </div>`;
}

// ── Event binding ─────────────────────────────────────────────────────────────

function _bindEvents(el) {
  el.querySelector("#cm-pm-close-btn").addEventListener("click", () => _hidePanel());
  el.querySelector("#cm-pm-config-btn").addEventListener("click", () => _openConfigDialog());
  el.querySelector("#cm-pm-tracker-btn").addEventListener("click", (e) => {
    const next = !game.settings.get(MODULE_ID, "trackerActive");
    _trackerToggleFn?.(next);
    e.currentTarget.classList.toggle("active", next);
  });

  el.querySelector("#cm-pm-select").addEventListener("change", async (e) => {
    await saveActivePartyId(e.target.value);
    _render();
  });

  el.querySelector("#cm-pm-new-btn").addEventListener("click",    () => _promptNewParty());
  el.querySelector("#cm-pm-rename-btn").addEventListener("click", () => _promptRenameParty());
  el.querySelector("#cm-pm-delete-btn").addEventListener("click", () => _promptDeleteParty());

  el.querySelector("#cm-pm-time-save").addEventListener("click",  () => _saveTime());
  el.querySelector("#cm-pm-time-load").addEventListener("click",  () => _loadTime());
  el.querySelector("#cm-pm-rest-btn")?.addEventListener("click",  () => _rest());

  el.querySelector("#cm-pm-overland-max")?.addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.overlandMax = e.target.value;
    await savePartyConfig(cfg);
  });
  el.querySelector("#cm-pm-exploration-max")?.addEventListener("change", async (e) => {
    const cfg = foundry.utils.deepClone(getPartyConfig());
    cfg.explorationMax = e.target.value;
    await savePartyConfig(cfg);
  });

  // Delegated remove buttons
  el.addEventListener("click", async (e) => {
    const btn = e.target.closest(".cm-pm-remove-btn");
    if (!btn) return;
    await _removeMember(btn.dataset.id, btn.dataset.slot);
  });

  // Avatar click — open actor sheet
  el.addEventListener("click", (e) => {
    const img = e.target.closest(".cm-pm-avatar[data-actorid]");
    if (!img) return;
    game.actors.get(img.dataset.actorid)?.sheet?.render(true);
  });

  _bindDropZone(el.querySelector("#cm-pm-members"),    "member");
  _bindDropZone(el.querySelector("#cm-pm-token-zone"), "token");
}

function _bindDropZone(zone, slot) {
  if (!zone) return;
  zone.addEventListener("dragover",  (e) => { e.preventDefault(); zone.classList.add("cm-pm-drag-over"); });
  zone.addEventListener("dragleave", ()  => zone.classList.remove("cm-pm-drag-over"));
  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    zone.classList.remove("cm-pm-drag-over");
    let data;
    try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
    if (data.type !== "Actor") return;
    // Resolve actor ID from UUID or direct ID
    let actorId = data.id ?? null;
    if (!actorId && data.uuid) {
      const doc = await fromUuid(data.uuid);
      actorId = doc?.id ?? null;
    }
    if (!actorId) return;
    await _addMember(actorId, slot);
  });
}

// ── Party CRUD ────────────────────────────────────────────────────────────────

function _promptNewParty() {
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.NewPartyTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.NewPartyPlaceholder")}</label>
      <input id="cm-pm-new-name" type="text" style="width:100%;box-sizing:border-box;" placeholder="My Party" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.NewParty"),
        callback: async (html) => {
          const name = html.find("#cm-pm-new-name").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          const id = newPartyId();
          parties[id] = { id, name, timestamp: null, members: [], partyTokenId: null };
          await saveParties(parties);
          await saveActivePartyId(id);
          _render();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => d.element?.find("#cm-pm-new-name")?.focus(), 80);
}

function _promptRenameParty() {
  const party = getActiveParty();
  if (!party) return;
  const d = new Dialog({
    title: game.i18n.localize("CM.PartyManager.RenameTitle"),
    content: `<form style="padding:4px 0;">
      <label style="display:block;margin-bottom:4px;font-size:12px;color:#aaa;">${game.i18n.localize("CM.PartyManager.RenameLabel")}</label>
      <input id="cm-pm-rename-val" type="text" style="width:100%;box-sizing:border-box;"
             value="${party.name.replace(/"/g, "&quot;")}" />
    </form>`,
    buttons: {
      ok: {
        label: game.i18n.localize("CM.PartyManager.RenameButton"),
        callback: async (html) => {
          const name = html.find("#cm-pm-rename-val").val().trim();
          if (!name) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NameBlank"));
          const parties = foundry.utils.deepClone(getParties());
          if (!parties[party.id]) return;
          parties[party.id].name = name;
          await saveParties(parties);
          _render();
        },
      },
      cancel: { label: game.i18n.localize("CM.Config.Cancel") },
    },
    default: "ok",
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  d.render(true);
  setTimeout(() => { const inp = d.element?.find("#cm-pm-rename-val"); inp?.focus(); inp?.[0]?.select(); }, 80);
}

function _promptDeleteParty() {
  const party = getActiveParty();
  if (!party) return;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.DeleteTitle"),
    content: game.i18n.format("CM.PartyManager.DeleteContent", {name: party.name}),
    yes: async () => {
      const parties = foundry.utils.deepClone(getParties());
      delete parties[party.id];
      await saveParties(parties);
      // Switch to first remaining party, or clear active
      const remaining = Object.keys(parties);
      await saveActivePartyId(remaining[0] ?? "");
      _render();
    },
  });
}

// ── Time ──────────────────────────────────────────────────────────────────────

async function _saveTime() {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  parties[party.id].timestamp = game.time.worldTime;
  await saveParties(parties);
  _refreshTimeSection();
}

async function _loadTime() {
  const party = getActiveParty();
  if (!party || party.timestamp == null) return ui.notifications.warn(game.i18n.localize("CM.PartyManager.NoSavedTime"));
  const target = party.timestamp;
  Dialog.confirm({
    title: game.i18n.localize("CM.PartyManager.LoadTimeTitle"),
    content: game.i18n.format("CM.PartyManager.LoadTimeContent", {timeDelta: formatTimeDelta(target, game.time.worldTime) ?? game.i18n.localize("CM.PartyManager.InSync")}),
    yes: async () => {
      const delta = target - game.time.worldTime;
      if (delta !== 0) await game.time.advance(delta);
      _refreshTimeSection();
    },
  });
}

async function _rest() {
  const party = getActiveParty();
  if (!party) return;

  const cfg = getPartyConfig();

  // Run the configured rest macro, if any
  if (cfg.restMacro?.trim()) {
    const macro = game.macros.getName(cfg.restMacro.trim()) ?? game.macros.get(cfg.restMacro.trim());
    if (macro) await macro.execute();
    else ui.notifications.warn(game.i18n.format("CM.PartyManager.RestMacroNotFound", {name: cfg.restMacro}));
  }

  // Restore movement unless the option is disabled
  if (cfg.restRestoresMovement !== false) {
    const movementType = (getMapConfig() ?? {}).movementType ?? "untracked";
    let budget = null;
    if (movementType !== "untracked") {
      // Use manual override max if configured, otherwise derive from member stats
      if      (movementType === "overland"    && cfg.overrideOverland    && cfg.overlandMax)    budget = Number(cfg.overlandMax);
      else if (movementType === "exploration" && cfg.overrideExploration && cfg.explorationMax) budget = Number(cfg.explorationMax);
      else {
        const fields = _mergeDefaultDerived(cfg.derivedFields ?? []);
        const field  = fields.find(f => f.id === movementType && f.path?.trim());
        if (field) budget = _computeDerived(field, party);
      }
    }
    const parties = foundry.utils.deepClone(getParties());
    if (!parties[party.id]) return;
    parties[party.id].movementRemaining = budget;
    await saveParties(parties);
    Hooks.call("cm:partyRest", party.id);
    _renderToken();
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccess", {party: party.name, budget: budget != null ? game.i18n.format("CM.PartyManager.RestBudget", {budget}) : ""}));
  } else {
    ui.notifications.info(game.i18n.format("CM.PartyManager.RestSuccessNoBudget", {party: party.name}));
  }
}

// ── Members ───────────────────────────────────────────────────────────────────

async function _addMember(actorId, slot) {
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
  if (slot === "token") {
    _renderToken();
  } else {
    _renderMembers();
    _renderToken();   // derived fields depend on member list
  }
}

async function _removeMember(actorId, slot) {
  const party = getActiveParty();
  if (!party) return;
  const parties = foundry.utils.deepClone(getParties());
  const p = parties[party.id];

  if (slot === "token") {
    p.partyTokenId = null;
  } else {
    p.members = (p.members ?? []).filter(id => id !== actorId);
  }
  await saveParties(parties);
  if (slot === "token") {
    _renderToken();
  } else {
    _renderMembers();
    _renderToken();   // derived fields depend on member list
  }
}

// ── Config dialog helpers ──────────────────────────────────────────────────────

function _mergeDefaultDerived(saved) {
  const result = [];
  for (const def of RESERVED_DERIVED_DEFAULTS) {
    const found = saved.find(f => f.id === def.id);
    result.push(found ? { ...def, ...found } : { ...def });
  }
  for (const f of saved) {
    if (!RESERVED_DERIVED_IDS.has(f.id)) result.push(f);
  }
  return result;
}

function _computeDerived(field, party) {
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

function _trackedFieldRowHtml(f) {
  const cm = f.type === "currmax";
  return `<div class="cm-cfg-field-row" data-id="${f.id}">
    <select class="cm-cfg-type">
      <option value="single"  ${!cm ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeSingle")}</option>
      <option value="currmax" ${cm  ? "selected" : ""}>${game.i18n.localize("CM.PartyConfig.TypeCurrMax")}</option>
    </select>
    <div class="cm-cfg-colors">
      <input type="color" class="cm-cfg-color"     value="${f.color    || "#aaaaaa"}" title="${game.i18n.localize("CM.PartyConfig.ValueColor")}" />
      <input type="color" class="cm-cfg-color-max" value="${f.colorMax || "#666666"}" title="${game.i18n.localize("CM.PartyConfig.MaxColor")}" style="visibility:${cm ? "visible" : "hidden"}" />
    </div>
    <input type="text" class="cm-cfg-label" value="${(f.label || "").replace(/"/g, "&quot;")}" placeholder="${game.i18n.localize("CM.PartyConfig.Label")}" />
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
    <button class="cm-cfg-remove" title="${game.i18n.localize("CM.PartyConfig.Remove")}">×</button>
  </div>`;
}

function _derivedFieldRowHtml(f, reserved) {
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
    <button class="cm-cfg-remove" ${reserved ? `disabled title="${game.i18n.localize("CM.PartyConfig.CannotRemoveDefault")}"` : `title="${game.i18n.localize("CM.PartyConfig.Remove")}"`}>×</button>
  </div>`;
}

function _bindTrackedRowEvents(row) {
  row.querySelector(".cm-cfg-type")?.addEventListener("change", (e) => {
    const cm = e.target.value === "currmax";
    row.querySelector(".cm-cfg-color-max").style.visibility = cm ? "visible" : "hidden";
    row.querySelectorAll(".cm-cfg-max-row").forEach(el => el.style.display = cm ? "" : "none");
  });
  row.querySelector(".cm-cfg-remove")?.addEventListener("click", () => row.remove());
}

// ── Attribute inspector ───────────────────────────────────────────────────────

function _getActorAttributes(actor) {
  if (!actor) return [];
  const flat = foundry.utils.flattenObject(actor.toObject());
  return Object.entries(flat)
    .filter(([k, v]) => {
      if (/^(items|effects)\b/.test(k))        return false;
      if (/\._id$|^_id$|^flags\./.test(k))     return false;
      const t = typeof v;
      return t === "number" || t === "string" || t === "boolean";
    })
    .map(([k, v]) => ({ path: k, value: v }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function _openAttributeInspector(targetInput) {
  const token = canvas.tokens?.controlled?.[0];
  const actor = token?.actor ?? null;
  if (!actor) {
    ui.notifications.warn(game.i18n.localize("CM.PartyManager.SelectTokenFirst"));
    return;
  }

  const attrs   = _getActorAttributes(actor);
  const rowsHtml = attrs.map(({ path, value }) =>
    `<div class="cm-attr-row" data-path="${path.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${path}</span>
      <span class="cm-attr-val">${String(value).slice(0, 30)}</span>
      <button class="cm-attr-use" type="button" title="${game.i18n.localize("CM.PartyConfig.UseThisPath")}"><i class="fa-solid fa-plus"></i></button>
    </div>`
  ).join("");

  const content = `<div class="cm-attr-inspector">
    <div class="cm-attr-search-row">
      <i class="fa-solid fa-magnifying-glass"></i>
      <input id="cm-attr-search" type="text" placeholder="${game.i18n.localize("CM.PartyConfig.FilterPlaceholder")}" />
    </div>
    <div class="cm-attr-actor-name">${game.i18n.localize("CM.PartyConfig.TokenLabel")} <b>${actor.name}</b></div>
    <div id="cm-attr-list" class="cm-attr-list">${rowsHtml || `<div class="cm-pm-empty">${game.i18n.localize("CM.PartyConfig.NoAttributes")}</div>`}</div>
  </div>`;

  const insp = new Dialog({
    title: game.i18n.localize("CM.PartyConfig.InspectTitle"),
    content,
    buttons: { close: { label: game.i18n.localize("CM.PartyManager.Close") } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 440, height: 480, resizable: true });

  insp.render(true);

  setTimeout(() => {
    const root = insp.element?.[0];
    if (!root) return;

    const searchInput = root.querySelector("#cm-attr-search");
    const list        = root.querySelector("#cm-attr-list");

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

// ── Macro picker ──────────────────────────────────────────────────────────────

function _openMacroPicker(targetInput) {
  const macros = Array.from(game.macros).sort((a, b) => a.name.localeCompare(b.name));
  if (!macros.length) {
    ui.notifications.warn("No macros found in this world.");
    return;
  }

  const rowsHtml = macros.map(m =>
    `<div class="cm-attr-row" data-name="${m.name.replace(/"/g, "&quot;")}">
      <span class="cm-attr-path">${m.name}</span>
      <span class="cm-attr-val" style="color:#666">${m.type ?? "script"}</span>
      <button class="cm-attr-use" type="button" title="Use this macro"><i class="fa-solid fa-plus"></i></button>
    </div>`
  ).join("");

  const content = `<div class="cm-attr-inspector">
    <div class="cm-attr-search-row">
      <i class="fa-solid fa-magnifying-glass"></i>
      <input id="cm-macro-search" type="text" placeholder="Filter macros…" />
    </div>
    <div id="cm-macro-list" class="cm-attr-list">${rowsHtml}</div>
  </div>`;

  const picker = new Dialog({
    title: "Pick a Macro",
    content,
    buttons: { close: { label: "Close" } },
    default: "close",
  }, { classes: ["cm-config-dialog-app"], width: 380, height: 360, resizable: true });

  picker.render(true);

  setTimeout(() => {
    const root = picker.element?.[0];
    if (!root) return;

    const searchInput = root.querySelector("#cm-macro-search");
    const list        = root.querySelector("#cm-macro-list");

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

// ── Config dialog ─────────────────────────────────────────────────────────────

function _openConfigDialog() {
  const cfg     = getPartyConfig();
  const tracked = foundry.utils.deepClone(cfg.trackedFields ?? []);
  const derived = _mergeDefaultDerived(foundry.utils.deepClone(cfg.derivedFields ?? []));

  const trackedHtml = tracked.map(_trackedFieldRowHtml).join("") ||
    `<div class="cm-pm-empty" id="cm-cfg-tracked-empty">${game.i18n.localize("CM.PartyConfig.NoFields")}</div>`;
  const derivedHtml = derived.map(f => _derivedFieldRowHtml(f, RESERVED_DERIVED_IDS.has(f.id))).join("");

  const restRestoresMovement = cfg.restRestoresMovement !== false;  // default true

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
        <span>${game.i18n.localize("CM.PartyConfig.MovementOverrides")}</span>
        <span class="cm-cfg-hint">Fixed maximums — bypasses derived calculation</span>
      </div>
      <label class="cm-cfg-label-color-row">
        <input type="checkbox" id="cm-cfg-override-overland" ${cfg.overrideOverland ? "checked" : ""} />
        <span>${game.i18n.localize("CM.PartyConfig.OverlandMax")}</span>
      </label>
      <label class="cm-cfg-label-color-row">
        <input type="checkbox" id="cm-cfg-override-exploration" ${cfg.overrideExploration ? "checked" : ""} />
        <span>${game.i18n.localize("CM.PartyConfig.ExplorationMax")}</span>
      </label>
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
      </label>
      <div id="cm-cfg-tracked-list">${trackedHtml}</div>
    </div>
    <div class="cm-cfg-section">
      <div class="cm-cfg-section-hdr">
        <span>${game.i18n.localize("CM.PartyManager.DerivedResources")}</span>
        <span class="cm-cfg-hint">Computed from all members · shown on party token</span>
        <button id="cm-cfg-add-derived" class="cm-cfg-add-btn" title="${game.i18n.localize("CM.PartyConfig.AddDerivedField")}"><i class="fa-solid fa-plus"></i></button>
      </div>
      <div id="cm-cfg-derived-list">${derivedHtml}</div>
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
          const restMacro            = root.querySelector("#cm-cfg-rest-macro")?.value.trim() ?? "";
          const restRestoresMovement = root.querySelector("#cm-cfg-rest-movement")?.checked ?? true;
          const overrideOverland     = root.querySelector("#cm-cfg-override-overland")?.checked ?? false;
          const overrideExploration  = root.querySelector("#cm-cfg-override-exploration")?.checked ?? false;
          // Preserve any stored override max values (edited live in the panel, not in config dialog)
          const existing = getPartyConfig();
          await savePartyConfig({
            trackedFields: newTracked, derivedFields: newDerived, labelColor,
            restMacro, restRestoresMovement,
            overrideOverland, overrideExploration,
            overlandMax:    existing.overlandMax    ?? "",
            explorationMax: existing.explorationMax ?? "",
          });
          _renderMembers();
          _renderToken();
          _refreshRestControls();
        },
      },
      cancel: { label: "Cancel" },
    },
    default: "save",
  }, { classes: ["cm-config-dialog-app"], width: 540 });

  d.render(true);

  setTimeout(() => {
    const root = d.element?.[0];
    if (!root) return;

    // Add tracked field button
    root.querySelector("#cm-cfg-add-tracked")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), type: "single", label: "", color: "#aaaaaa", path: "", colorMax: "#666666", pathMax: "" };
      const container = root.querySelector("#cm-cfg-tracked-list");
      container.querySelector("#cm-cfg-tracked-empty")?.remove();
      container.insertAdjacentHTML("beforeend", _trackedFieldRowHtml(f));
      _bindTrackedRowEvents(container.lastElementChild);
    });

    // Add derived field button
    root.querySelector("#cm-cfg-add-derived")?.addEventListener("click", () => {
      const f = { id: foundry.utils.randomID(6), derivation: "lowest", label: "", color: "#8899bb", path: "" };
      root.querySelector("#cm-cfg-derived-list").insertAdjacentHTML("beforeend", _derivedFieldRowHtml(f, false));
      // remove button needs delegation since it's newly added
    });

    // Remove delegation for derived (tracked rows bind directly in _bindTrackedRowEvents)
    root.querySelector("#cm-cfg-derived-list")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-remove:not([disabled])");
      if (btn) btn.closest(".cm-cfg-derived-row")?.remove();
    });

    // Bind all existing tracked rows
    root.querySelectorAll(".cm-cfg-field-row").forEach(row => _bindTrackedRowEvents(row));

    // Macro picker button
    root.querySelector("#cm-cfg-rest-macro-pick")?.addEventListener("click", (e) => {
      e.preventDefault();
      _openMacroPicker(root.querySelector("#cm-cfg-rest-macro"));
    });

    // Inspect buttons — open attribute browser for the sibling path input
    root.addEventListener("click", (e) => {
      const btn = e.target.closest(".cm-cfg-path-inspect");
      if (!btn || btn.id === "cm-cfg-rest-macro-pick") return;
      e.preventDefault();
      const inp = btn.closest(".cm-cfg-path-row")?.querySelector("input");
      if (inp) _openAttributeInspector(inp);
    });
  }, 80);
}

// ── Draggable header ──────────────────────────────────────────────────────────

function _makeDraggable(panel, handle) {
  let ox = 0, oy = 0, mx = 0, my = 0;
  handle.style.cursor = "grab";
  handle.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    handle.style.cursor = "grabbing";
    ox = panel.offsetLeft; oy = panel.offsetTop;
    mx = e.clientX;        my = e.clientY;
    const onMove = (ev) => {
      panel.style.left = `${ox + ev.clientX - mx}px`;
      panel.style.top  = `${oy + ev.clientY - my}px`;
    };
    const onUp = () => {
      handle.style.cursor = "grab";
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup",   onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup",   onUp);
  });
}
