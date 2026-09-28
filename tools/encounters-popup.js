/* ============================================================
   Manual Encounter-Roll Popup
   Body-mounted popup anchored to a scene-control button. Lists
   every encounter in scope for the party's current location and
   provides two action paths per entry:
     - Roll the encounter check (die vs threshold, existing logic).
     - Roll a specific table directly (skips the die).
   ============================================================ */

import { MODULE_ID, getSceneSettings, getResolvedConfig, getTagTypes, getTagEncounters } from "./map-manager.js";
import {
  getResolvedExplorationConfig, getZones, getRooms, getExplorationConfig,
} from "./exploration-manager.js";
import { getEntityAtPoint } from "./exploration-painter.js";
import { getActiveParty } from "./party-manager.js";
import { rollEncounterCheck, rollEncounterTable } from "./encounter-manager.js";
import { migrateEncounterArray } from "./encounter-ui.js";
import { escHtml, escAttr, bringToFront, PANEL_SELECTORS, showInfoPopup, closeInfoPopup } from "./utils.js";
import { getUiScale } from "./ui-scale.js";

const POPUP_ID = "cm-enc-popup";

let _popupEl         = null;
let _outsideHandler  = null;
let _escapeHandler   = null;

// ── Public API ────────────────────────────────────────────────────────────────

export function toggleEncountersPopup(anchorEl) {
  if (_popupEl) { closeEncountersPopup(); return; }
  const ctx = _resolveContext();
  if (!ctx) {
    ui.notifications.warn(game.i18n.localize("CM.Encounter.Popup.NoToken"));
    return;
  }
  if (ctx.mode === "disabled") _openDisabled(anchorEl);
  else if (ctx.mode === "raw") _openRaw(anchorEl, ctx);
  else                         _open(anchorEl, ctx);
}

export function closeEncountersPopup() {
  closeInfoPopup();
  if (!_popupEl) return;
  _popupEl.remove();
  _popupEl = null;
  if (_outsideHandler) {
    document.removeEventListener("mousedown", _outsideHandler, true);
    _outsideHandler = null;
  }
  if (_escapeHandler) {
    document.removeEventListener("keydown", _escapeHandler, true);
    _escapeHandler = null;
  }
}

// ── Context resolution ───────────────────────────────────────────────────────

/**
 * Find the most appropriate token for encounter context: the designated party
 * token, then a player-owned visible token, then any visible token, then the
 * GM's first controlled token.
 */
function _findContextToken() {
  const partyTokenId = getActiveParty()?.partyTokenId ?? null;
  const placeable = canvas.tokens?.placeables ?? [];

  if (partyTokenId) {
    const t = placeable.find(t => t.id === partyTokenId);
    if (t) return t.document;
  }
  const pc = placeable.find(t => !t.document.hidden && t.document.hasPlayerOwner);
  if (pc) return pc.document;
  const any = placeable.find(t => !t.document.hidden);
  if (any) return any.document;
  return canvas.tokens?.controlled?.[0]?.document ?? null;
}

function _tokenCenter(doc) {
  return {
    x: doc.x + (doc.width  * canvas.grid.sizeX) / 2,
    y: doc.y + (doc.height * canvas.grid.sizeY) / 2,
  };
}

/** Resolve full scoped context (location + applicable encounters) for a specific
 *  token, independent of how that token was chosen — reused by both the initial
 *  auto-pick (_resolveContext) and the header dropdown's manual override. */
function _resolveScopedContextForToken(tokenDoc, sceneType) {
  if (sceneType === "exploration") {
    const c = _tokenCenter(tokenDoc);
    const { zoneId, roomId, tagIds } = getEntityAtPoint(c.x, c.y) ?? {};
    const resolved = getResolvedExplorationConfig(zoneId, roomId, tagIds ?? []);
    const zones = getZones() ?? {};
    const rooms = getRooms() ?? {};
    const roomName = roomId ? (rooms[roomId]?.name ?? null) : null;
    const zoneName = zoneId ? (zones[zoneId]?.name ?? null) : null;
    const locationLabel = roomName ?? zoneName ?? "Unknown";
    return {
      mode: "scoped", tokenDoc, resolved, sceneType: "exploration",
      ctx: { tokenName: tokenDoc.name, locationLabel },
    };
  }

  // Overland (default)
  const c   = _tokenCenter(tokenDoc);
  const off = canvas.grid.getOffset(c);
  const resolved = getResolvedConfig(off.i, off.j);
  return {
    mode: "scoped", tokenDoc, resolved, sceneType: "overland",
    ctx: {
      tokenName: tokenDoc.name,
      locationLabel: resolved?.hexName || `[${off.i},${off.j}]`,
    },
  };
}

function _resolveContext() {
  const sceneSettings = getSceneSettings();
  const sceneType     = sceneSettings?.sceneType;

  // Map Manager not enabled on this scene — there is nothing to scope to. Point
  // the GM at the scene-config checkbox that turns the feature on.
  if (!sceneSettings?.enabled) return { mode: "disabled" };

  // Raw catalogue mode — exploration scenes with untracked movement don't have
  // a single "current location" to scope to. List every primary/secondary at
  // every level instead, grouped by Map / Zone / Location.
  if (sceneType === "exploration" && sceneSettings?.explorationMovementLimits === "untracked") {
    return { mode: "raw", ...(_buildRawContext()) };
  }

  const tokenDoc = _findContextToken();
  return tokenDoc ? _resolveScopedContextForToken(tokenDoc, sceneType) : null;
}

// ── Header dropdown (present party members + All Encounters) ────────────────────

/**
 * Party members with a live token on the current scene, resolved by actor id
 * (matching the convention used throughout co-party.js/co-location.js). The
 * party's designated token is included first if set. `ensureToken`, if given, is
 * appended when not already present, so the currently active token — even a
 * fallback outside the official roster — is always a selectable option.
 */
function _presentPartyMembers(ensureToken) {
  const party = getActiveParty();
  const seen = new Set();
  const tokens = [];
  const add = (t) => { if (t && !seen.has(t.id)) { seen.add(t.id); tokens.push(t); } };
  if (party?.partyTokenId) add(canvas.scene?.tokens?.find(t => t.actorId === party.partyTokenId));
  for (const actorId of party?.members ?? []) add(canvas.scene?.tokens?.find(t => t.actorId === actorId));
  add(ensureToken);
  return tokens;
}

/** Header dropdown: present party members, plus "All Encounters" for exploration
 *  scenes. `tokenDoc` null means no specific token is active (All Encounters mode). */
function _tokenSelectHtml(tokenDoc, sceneType) {
  const present    = _presentPartyMembers(tokenDoc);
  const selectedId = tokenDoc?.id ?? null;
  const optionsHtml = present.map(t =>
    `<option value="${escAttr(t.id)}" ${t.id === selectedId ? "selected" : ""}>${escHtml(t.name)}</option>`
  ).join("");
  const allOption = sceneType === "exploration"
    ? `<option value="__all__" ${selectedId ? "" : "selected"}>${escHtml(game.i18n.localize("CM.Encounter.Popup.RawTitle"))}</option>`
    : "";
  return `<select class="cm-enc-popup-token-select">${allOption}${optionsHtml}</select>`;
}

const _infoBadge = (id) =>
  `<button type="button" class="cm-info-badge" id="${id}" title="Help"><i class="fa-solid fa-circle-info"></i></button>`;

const _CONTEXT_INFO_HTML = `
  <p><strong>Which character?</strong></p>
  <p>By default this uses the party's designated token if one is set, otherwise the
  first player-owned token found on the scene, otherwise any visible token, otherwise
  your own selected token. Use the dropdown above to check a different present party
  member's location instead, or choose "All Encounters" to see everything configured
  across the whole scene.</p>`;

// ── Empty-state note ───────────────────────────────────────────────────────────

/**
 * Empty-list note shown when nothing is in scope. Beyond the short heading it
 * points the GM at where encounters are configured — with map-type-specific
 * terminology (Terrain/Regions for overland, Zones/Locations for exploration).
 */
function _emptyHtml(isExploration) {
  const hintKey = isExploration
    ? "CM.Encounter.Popup.NoEncountersHintExploration"
    : "CM.Encounter.Popup.NoEncountersHintOverland";
  return `<div class="cm-enc-popup-empty">
    <div class="cm-enc-popup-empty-title">${escHtml(game.i18n.localize("CM.Encounter.Popup.NoEncounters"))}</div>
    <div class="cm-enc-popup-empty-hint">${escHtml(game.i18n.localize(hintKey))}</div>
  </div>`;
}

// ── Raw-mode context (untracked exploration) ─────────────────────────────────

/**
 * Build the catalogue shown when the scene is untracked exploration: every
 * primary/secondary on the Map, on each Zone, and at each Location, with all
 * subtables (across every level) aggregated so keyword matching still fires.
 */
function _buildRawContext() {
  const mapCfg = getExplorationConfig() ?? {};
  const zones  = getZones() ?? {};
  const rooms  = getRooms() ?? {};

  const primariesAndSecondaries = (cfg, level) =>
    migrateEncounterArray(cfg?.encounters ?? [])
      .filter(e => e.eventType !== "subtable")
      .map(e => ({ ...e, inheritedFrom: e.inheritedFrom ?? level }))
      // Sorted per group, not on allEntries — the flat array below is built from
      // these same arrays, so the data-entry indices stay aligned with the render.
      .sort(_manualFirst);

  const subtablesFrom = (cfg, level) =>
    migrateEncounterArray(cfg?.encounters ?? [])
      .filter(e => e.eventType === "subtable")
      .map(e => ({ ...e, inheritedFrom: e.inheritedFrom ?? level }));

  const mapEntries  = primariesAndSecondaries(mapCfg, "Map");
  const zoneEntries = Object.entries(zones).map(([id, z]) => ({
    id, label: z.name ?? "Zone",
    entries: primariesAndSecondaries(z, z.name ?? "Zone"),
  })).filter(z => z.entries.length)
     .sort((a, b) => a.label.localeCompare(b.label));
  const roomEntries = Object.entries(rooms).map(([id, r]) => ({
    id, label: r.name ?? "Location",
    via:     r.zoneId ? (zones[r.zoneId]?.name ?? null) : null,
    entries: primariesAndSecondaries(r, r.name ?? "Location"),
  })).filter(r => r.entries.length)
     .sort((a, b) => a.label.localeCompare(b.label));

  // Tag Encounter Table effects — one subgroup per tag that has any.
  const tagTypes   = getTagTypes();
  const tagEncs    = Object.values(tagTypes).map(t => ({ t, encs: getTagEncounters([t.id], tagTypes) }));
  const tagEntries = tagEncs.map(({ t, encs }) => ({
    id: t.id, label: t.name,
    entries: encs.filter(e => e.eventType !== "subtable").sort(_manualFirst),
  })).filter(t => t.entries.length)
     .sort((a, b) => a.label.localeCompare(b.label));

  const subtables = [
    ...subtablesFrom(mapCfg, "Map"),
    ...Object.values(zones).flatMap(z => subtablesFrom(z, z.name ?? "Zone")),
    ...Object.values(rooms).flatMap(r => subtablesFrom(r, r.name ?? "Location")),
    ...tagEncs.flatMap(({ encs }) => encs.filter(e => e.eventType === "subtable")),
  ];

  const sections = [
    { id: "map",       label: game.i18n.localize("CM.Encounter.Popup.SectionMap"),
      entries: mapEntries },
    { id: "zones",     label: game.i18n.localize("CM.Encounter.Popup.SectionZones"),
      subgroups: zoneEntries },
    { id: "locations", label: game.i18n.localize("CM.Encounter.Popup.SectionLocations"),
      subgroups: roomEntries },
    { id: "tags",      label: game.i18n.localize("CM.Encounter.Popup.SectionTags"),
      subgroups: tagEntries },
  ].filter(s => (s.entries?.length ?? 0) > 0 || (s.subgroups?.length ?? 0) > 0);

  // Flat array for stable indexing — preserves the existing _rowHtml/_onListClick
  // contract where each row carries data-entry="<idx>" into this array.
  const allEntries = [
    ...mapEntries,
    ...zoneEntries.flatMap(z => z.entries),
    ...roomEntries.flatMap(r => r.entries),
    ...tagEntries.flatMap(t => t.entries),
  ];

  return {
    sceneName: canvas.scene?.name ?? "",
    sections, subtables, allEntries,
  };
}

// ── Rendering ────────────────────────────────────────────────────────────────

// Manual entries exist only for this tool, so they lead the list. Stable —
// everything else keeps the order the resolver produced it in.
const _manualFirst = (a, b) => (b.eventType === "manual") - (a.eventType === "manual");

function _resolveTableName(uuid) {
  if (!uuid) return "(unset)";
  const sync = typeof fromUuidSync === "function" ? fromUuidSync : foundry.utils.fromUuidSync;
  const doc  = sync?.(uuid);
  return doc?.name ?? uuid;
}

function _rowHtml(enc, idx) {
  const isList = enc.tableType === "list";
  const via    = enc.inheritedFrom
    ? `<span class="cm-enc-popup-via">via ${escHtml(enc.inheritedFrom)}</span>`
    : "";
  // Flags entries that never fire automatically — this tool is their only trigger.
  const manualTag = enc.eventType === "manual"
    ? `<span class="cm-enc-popup-manual">${escHtml(game.i18n.localize("CM.Config.TriggerManual"))}</span>`
    : "";
  const checkTitle = escAttr(game.i18n.localize("CM.Encounter.Popup.RollCheck"));

  if (isList) {
    const tableBtns = (enc.uuids ?? []).map(uuid => {
      const name = _resolveTableName(uuid);
      return `<button class="cm-enc-popup-table" data-entry="${idx}" data-uuid="${escAttr(uuid)}" title="${escAttr(game.i18n.localize("CM.Encounter.Popup.RollTable"))}">
        ${escHtml(name)}
      </button>`;
    }).join("");
    return `
      <div class="cm-enc-popup-row cm-enc-popup-row--list" data-entry="${idx}">
        <button class="cm-enc-popup-check" data-entry="${idx}" title="${checkTitle}">
          <i class="fa-solid fa-dice-d6"></i>
        </button>
        <div class="cm-enc-popup-list-tables">
          ${tableBtns}
          ${(manualTag || via) ? `<div class="cm-enc-popup-via-row">${manualTag}${via}</div>` : ""}
        </div>
      </div>`;
  }

  const name = _resolveTableName(enc.uuid);
  return `
    <div class="cm-enc-popup-row" data-entry="${idx}">
      <button class="cm-enc-popup-check" data-entry="${idx}" title="${checkTitle}">
        <i class="fa-solid fa-dice-d6"></i>
      </button>
      <button class="cm-enc-popup-table" data-entry="${idx}" data-uuid="${escAttr(enc.uuid ?? "")}" title="${escAttr(game.i18n.localize("CM.Encounter.Popup.RollTable"))}">
        <span class="cm-enc-popup-table-name">${escHtml(name)}</span>
        ${manualTag}${via}
      </button>
    </div>`;
}

/**
 * Popup shown when the scene has no Map Manager configuration at all (the
 * "Enable Map Manager" scene-config checkbox is unticked). No token/location
 * scope applies — just explain how to turn the feature on.
 */
function _openDisabled(anchorEl) {
  const el = document.createElement("div");
  el.id = POPUP_ID;
  el.className = "cm-enc-popup";
  el.innerHTML = `
    <div class="cm-enc-popup-header">
      <span class="cm-enc-popup-loc">
        <i class="fa-solid fa-eye"></i>
        <b>${escHtml(game.i18n.localize("CM.Encounter.Popup.Title"))}</b>
      </span>
      <button class="cm-enc-popup-close" title="${escAttr(game.i18n.localize("CM.CampaignOverview.Close") || "Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-enc-popup-list">
      <div class="cm-enc-popup-empty">
        <div class="cm-enc-popup-empty-hint">${escHtml(game.i18n.localize("CM.Encounter.Popup.NotEnabled"))}</div>
      </div>
    </div>`;

  _mountPopup(el, anchorEl);
  el.querySelector(".cm-enc-popup-close")?.addEventListener("click", closeEncountersPopup);
}

function _open(anchorEl, { resolved, ctx, sceneType, tokenDoc }) {
  const entries = [resolved?.primary, ...(resolved?.secondaries ?? [])]
    .filter(Boolean)
    .sort(_manualFirst);
  const subtables = resolved?.subtables ?? [];

  const el = document.createElement("div");
  el.id = POPUP_ID;
  el.className = "cm-enc-popup";
  el.innerHTML = `
    <div class="cm-enc-popup-header">
      <span class="cm-enc-popup-loc">
        <i class="fa-solid fa-location-dot"></i>
        ${_tokenSelectHtml(tokenDoc, sceneType)}
        ${_infoBadge("cm-enc-popup-info-btn")}
        <span class="cm-enc-popup-arrow">→</span> <b>${escHtml(ctx.locationLabel)}</b>
      </span>
      <button class="cm-enc-popup-close" title="${escAttr(game.i18n.localize("CM.CampaignOverview.Close") || "Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-enc-popup-list">
      ${entries.length
        ? entries.map(_rowHtml).join("")
        : _emptyHtml(sceneType === "exploration")}
    </div>`;

  _mountPopup(el, anchorEl);

  el.querySelector(".cm-enc-popup-close")?.addEventListener("click", closeEncountersPopup);
  el.querySelector(".cm-enc-popup-list")?.addEventListener("click",
    (e) => _onListClick(e, entries, subtables, ctx));
}

/**
 * Append the popup to the body, anchor it to the button, and wire the close
 * handlers (X, click-outside, Escape). Shared by scoped and raw modes.
 */
function _mountPopup(el, anchorEl) {
  document.body.appendChild(el);
  bringToFront(el, PANEL_SELECTORS);

  // Header dropdown override — re-resolve context for the chosen token (or the
  // whole-scene "All Encounters" catalogue) and rebuild the popup in place.
  el.querySelector(".cm-enc-popup-token-select")?.addEventListener("change", (e) => {
    const val = e.target.value;
    closeEncountersPopup();
    if (val === "__all__") { _openRaw(anchorEl, _buildRawContext()); return; }
    const chosen = canvas.scene?.tokens?.get(val);
    if (!chosen) return;
    _open(anchorEl, _resolveScopedContextForToken(chosen, getSceneSettings()?.sceneType));
  });

  el.querySelector(".cm-info-badge")?.addEventListener("click", (e) => {
    e.stopPropagation();
    showInfoPopup(e.currentTarget, _CONTEXT_INFO_HTML);
  });

  // Position anchored to the button: prefer right, flip below if it would clip.
  // The popup carries `zoom`, so the anchor rect and viewport bounds (both real
  // viewport pixels) are converted into the popup's own space first.
  const z    = getUiScale();
  const r    = anchorEl?.getBoundingClientRect();
  const rect = r ? { right: r.right / z, top: r.top / z } : null;
  const vw   = window.innerWidth  / z;
  const vh   = window.innerHeight / z;
  const box  = el.getBoundingClientRect();
  const w = (box.width  / z) || 360;
  const h = (box.height / z) || 200;
  let left = (rect?.right ?? 80) + 8;
  let top  = rect?.top ?? 80;
  if (left + w > vw - 8) left = Math.max(8, vw - w - 8);
  if (top  + h > vh - 8) top  = Math.max(8, vh - h - 8);
  el.style.left = `${left}px`;
  el.style.top  = `${top}px`;

  _popupEl = el;

  // Click-outside-to-close. Defer one frame so the triggering click doesn't fire it.
  requestAnimationFrame(() => {
    if (!_popupEl) return;
    _outsideHandler = (e) => {
      if (!_popupEl) return;
      if (_popupEl.contains(e.target)) return;
      if (anchorEl && anchorEl.contains(e.target)) return;
      closeEncountersPopup();
    };
    document.addEventListener("mousedown", _outsideHandler, true);
  });

  _escapeHandler = (e) => { if (e.key === "Escape") closeEncountersPopup(); };
  document.addEventListener("keydown", _escapeHandler, true);
}

// ── Raw-mode rendering ───────────────────────────────────────────────────────

/**
 * Render one top-level section. Returns { html, count } where count is how many
 * entries from raw.allEntries this section consumed (used to keep data-entry
 * indices contiguous across sections).
 */
function _sectionHtml(section, startIdx) {
  let idx = startIdx;

  // Map case: rows live directly in section.entries.
  if (section.entries) {
    const rows = section.entries.map(enc => _rowHtml(enc, idx++)).join("");
    return {
      html: `
        <details open class="cm-enc-popup-section" data-section="${escAttr(section.id)}">
          <summary>${escHtml(section.label)}</summary>
          <div class="cm-enc-popup-section-rows">${rows}</div>
        </details>`,
      count: idx - startIdx,
    };
  }

  // Zones / Locations: rows live inside subgroups.
  const subHtml = (section.subgroups ?? []).map(sub => {
    const rows = sub.entries.map(enc => _rowHtml(enc, idx++)).join("");
    const viaTag = sub.via
      ? `<span class="cm-enc-popup-subgroup-via">via ${escHtml(sub.via)}</span>`
      : "";
    return `
      <details open class="cm-enc-popup-subgroup" data-subgroup="${escAttr(sub.id)}">
        <summary>${escHtml(sub.label)}${viaTag}</summary>
        <div class="cm-enc-popup-section-rows">${rows}</div>
      </details>`;
  }).join("");

  return {
    html: `
      <details open class="cm-enc-popup-section" data-section="${escAttr(section.id)}">
        <summary>${escHtml(section.label)}</summary>
        ${subHtml}
      </details>`,
    count: idx - startIdx,
  };
}

function _openRaw(anchorEl, raw) {
  const { sections, subtables, allEntries, sceneName } = raw;

  let idx = 0;
  const sectionsHtml = sections.map(s => {
    const { html, count } = _sectionHtml(s, idx);
    idx += count;
    return html;
  }).join("");

  const el = document.createElement("div");
  el.id = POPUP_ID;
  el.className = "cm-enc-popup cm-enc-popup--raw";
  el.innerHTML = `
    <div class="cm-enc-popup-header">
      <span class="cm-enc-popup-loc">
        <i class="fa-solid fa-list"></i>
        ${_tokenSelectHtml(null, "exploration")}
        ${_infoBadge("cm-enc-popup-info-btn")}
      </span>
      <button class="cm-enc-popup-close" title="${escAttr(game.i18n.localize("CM.CampaignOverview.Close") || "Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-enc-popup-filter-row">
      <i class="fa-solid fa-magnifying-glass"></i>
      <input class="cm-enc-popup-filter" type="text" placeholder="${escAttr(game.i18n.localize("CM.Encounter.Popup.Filter"))}">
    </div>
    <div class="cm-enc-popup-list">
      ${sectionsHtml || _emptyHtml(true)}
    </div>`;

  _mountPopup(el, anchorEl);

  // Raw-mode ctx for chat output: scene name stands in for "location".
  const ctx = { tokenName: "GM", locationLabel: sceneName || game.i18n.localize("CM.Encounter.Popup.RawTitle") };
  el.querySelector(".cm-enc-popup-close")?.addEventListener("click", closeEncountersPopup);
  el.querySelector(".cm-enc-popup-list")?.addEventListener("click",
    (e) => _onListClick(e, allEntries, subtables, ctx));

  const filterInput = el.querySelector(".cm-enc-popup-filter");
  filterInput?.addEventListener("input", () => _applyFilter(el, filterInput.value));
}

/**
 * Hide rows whose text + ancestor summaries don't contain the query, then
 * hide any subgroup/section whose visible-row count drops to 0. Empty query
 * restores everything.
 */
function _applyFilter(rootEl, raw) {
  const q = (raw || "").trim().toLowerCase();
  const rows      = rootEl.querySelectorAll(".cm-enc-popup-row");
  const subgroups = rootEl.querySelectorAll(".cm-enc-popup-subgroup");
  const sections  = rootEl.querySelectorAll(".cm-enc-popup-section");

  if (!q) {
    rows.forEach(r => r.style.display = "");
    subgroups.forEach(s => s.style.display = "");
    sections.forEach(s => s.style.display = "");
    return;
  }
  rows.forEach(r => {
    const sub = r.closest(".cm-enc-popup-subgroup")?.querySelector("summary")?.textContent || "";
    const sec = r.closest(".cm-enc-popup-section")?.querySelector("summary")?.textContent || "";
    const hay = ((r.textContent || "") + " " + sub + " " + sec).toLowerCase();
    r.style.display = hay.includes(q) ? "" : "none";
  });
  subgroups.forEach(s => {
    const anyVisible = [...s.querySelectorAll(".cm-enc-popup-row")]
      .some(r => r.style.display !== "none");
    s.style.display = anyVisible ? "" : "none";
  });
  sections.forEach(s => {
    const anyRows = [...s.querySelectorAll(".cm-enc-popup-row")]
      .some(r => r.style.display !== "none");
    const anySubs = [...s.querySelectorAll(".cm-enc-popup-subgroup")]
      .some(g => g.style.display !== "none");
    s.style.display = (anyRows || anySubs) ? "" : "none";
  });
}

function _onListClick(e, entries, subtables, ctx) {
  const checkBtn = e.target.closest(".cm-enc-popup-check");
  const tableBtn = e.target.closest(".cm-enc-popup-table");
  if (checkBtn) {
    const enc = entries[+checkBtn.dataset.entry];
    if (enc) rollEncounterCheck(enc, ctx, subtables);
    return;
  }
  if (tableBtn) {
    const enc = entries[+tableBtn.dataset.entry];
    if (enc) rollEncounterTable(enc, ctx, subtables, { tableUuid: tableBtn.dataset.uuid });
  }
}
