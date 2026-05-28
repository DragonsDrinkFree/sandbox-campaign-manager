/* ============================================================
   Manual Encounter-Roll Popup
   Body-mounted popup anchored to a scene-control button. Lists
   every encounter in scope for the party's current location and
   provides two action paths per entry:
     - Roll the encounter check (die vs threshold, existing logic).
     - Roll a specific table directly (skips the die).
   ============================================================ */

import { MODULE_ID, getSceneSettings, getResolvedConfig } from "./map-manager.js";
import { getResolvedExplorationConfig, getZones, getRooms } from "./exploration-manager.js";
import { getEntityAtPoint } from "./exploration-painter.js";
import { getActiveParty } from "./party-manager.js";
import { rollEncounterCheck, rollEncounterTable } from "./encounter-manager.js";
import { escHtml, escAttr } from "./utils.js";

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
  _open(anchorEl, ctx);
}

export function closeEncountersPopup() {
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

function _resolveContext() {
  const tokenDoc = _findContextToken();
  if (!tokenDoc) return null;
  const sceneSettings = getSceneSettings();
  const sceneType     = sceneSettings?.sceneType;

  if (sceneType === "exploration") {
    const c = _tokenCenter(tokenDoc);
    const { zoneId, roomId } = getEntityAtPoint(c.x, c.y) ?? {};
    const resolved = getResolvedExplorationConfig(zoneId, roomId);
    const zones = getZones() ?? {};
    const rooms = getRooms() ?? {};
    const roomName = roomId ? (rooms[roomId]?.name ?? null) : null;
    const zoneName = zoneId ? (zones[zoneId]?.name ?? null) : null;
    const locationLabel = roomName ?? zoneName ?? "Unknown";
    return {
      tokenDoc, resolved,
      ctx: { tokenName: tokenDoc.name, locationLabel },
    };
  }

  // Overland (default)
  const c   = _tokenCenter(tokenDoc);
  const off = canvas.grid.getOffset(c);
  const resolved = getResolvedConfig(off.i, off.j);
  return {
    tokenDoc, resolved,
    ctx: {
      tokenName: tokenDoc.name,
      locationLabel: resolved?.hexName || `[${off.i},${off.j}]`,
    },
  };
}

// ── Rendering ────────────────────────────────────────────────────────────────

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
          ${via ? `<div class="cm-enc-popup-via-row">${via}</div>` : ""}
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
        ${via}
      </button>
    </div>`;
}

function _open(anchorEl, { resolved, ctx }) {
  const entries = [resolved?.primary, ...(resolved?.secondaries ?? [])].filter(Boolean);
  const subtables = resolved?.subtables ?? [];

  const el = document.createElement("div");
  el.id = POPUP_ID;
  el.className = "cm-enc-popup";
  el.innerHTML = `
    <div class="cm-enc-popup-header">
      <span class="cm-enc-popup-loc">
        <i class="fa-solid fa-location-dot"></i>
        ${escHtml(ctx.tokenName)} <span class="cm-enc-popup-arrow">→</span> <b>${escHtml(ctx.locationLabel)}</b>
      </span>
      <button class="cm-enc-popup-close" title="${escAttr(game.i18n.localize("CM.CampaignOverview.Close") || "Close")}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="cm-enc-popup-list">
      ${entries.length
        ? entries.map(_rowHtml).join("")
        : `<div class="cm-enc-popup-empty">${escHtml(game.i18n.localize("CM.Encounter.Popup.NoEncounters"))}</div>`}
    </div>`;

  document.body.appendChild(el);

  // Position anchored to the button: prefer right, flip below if it would clip.
  const rect = anchorEl?.getBoundingClientRect();
  const w = el.offsetWidth || 360;
  const h = el.offsetHeight || 200;
  let left = (rect?.right ?? 80) + 8;
  let top  = rect?.top ?? 80;
  if (left + w > window.innerWidth - 8)  left = Math.max(8, window.innerWidth - w - 8);
  if (top  + h > window.innerHeight - 8) top  = Math.max(8, window.innerHeight - h - 8);
  el.style.left = `${left}px`;
  el.style.top  = `${top}px`;

  el.querySelector(".cm-enc-popup-close")?.addEventListener("click", closeEncountersPopup);
  el.querySelector(".cm-enc-popup-list")?.addEventListener("click",
    (e) => _onListClick(e, entries, subtables, ctx));

  _popupEl = el;

  // Click-outside-to-close. Defer one frame so the triggering click doesn't fire it.
  requestAnimationFrame(() => {
    if (!_popupEl) return;
    _outsideHandler = (e) => {
      if (!_popupEl) return;
      if (_popupEl.contains(e.target)) return;
      // Also ignore clicks that hit the anchor (button toggle handles those).
      if (anchorEl && anchorEl.contains(e.target)) return;
      closeEncountersPopup();
    };
    document.addEventListener("mousedown", _outsideHandler, true);
  });

  // Escape closes.
  _escapeHandler = (e) => { if (e.key === "Escape") closeEncountersPopup(); };
  document.addEventListener("keydown", _escapeHandler, true);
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
