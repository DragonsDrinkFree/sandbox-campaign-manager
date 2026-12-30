/* ============================================================
   Campaign Master — Shared Encounter UI
   Unified row builders, add/edit dialog, and table picker used
   by both Overland (map-manager-ui.js) and Exploration
   (exploration-manager.js) config dialogs.
   ============================================================ */

import { escHtml, escAttr, showInfoPopup, liftAbove } from "./utils.js";
import { anchorRect } from "./ui-scale.js";

const _infoBadge = (id) =>
  `<button type="button" class="cm-info-badge" id="${id}" title="Help"><i class="fa-solid fa-circle-info"></i></button>`;

// ── Migration ─────────────────────────────────────────────────────────────────
// Accepts any historical shape and returns the current schema.
//
// Current shape:
//   { primary, tableType, eventType, uuid|uuids, die, threshold,
//     checkHour, keyword, override?, inheritedFrom? }
//
// Handles:
//   • Overland v1:      { type, frequency, ... }
//   • Exploration v1:   { type, trigger, ... }  (trigger: enter|leave|turn|daily)
//   • Current:          passed through unchanged

export function migrateEncounterEntry(enc) {
  if (!enc) return enc;
  if ("primary" in enc && "eventType" in enc) return enc;

  const isPrimary  = enc.type === "primary";
  const isSubtable = enc.type === "subtable" || enc.type === "subTable";

  // Translate legacy trigger/frequency to eventType
  const legacyTrigger = enc.frequency ?? enc.trigger ?? "daily";
  const triggerMap = { enter: "entering", leave: "leaving", entering: "entering", leaving: "leaving", daily: "daily", turn: "turn", manual: "manual" };
  const eventType = isSubtable ? "subtable" : (triggerMap[legacyTrigger] ?? "daily");

  return {
    primary:   isPrimary,
    tableType: enc.tableType ?? "single",
    eventType,
    uuid:      enc.uuid      ?? "",
    ...(Array.isArray(enc.uuids) ? { uuids: enc.uuids } : {}),
    die:       enc.die       ?? "",
    threshold: enc.threshold ?? "",
    checkHour: enc.checkHour ?? 6,
    keyword:   enc.keyword   ?? "",
    ...(enc.override      !== undefined ? { override:      enc.override }      : {}),
    ...(enc.inheritedFrom !== undefined ? { inheritedFrom: enc.inheritedFrom } : {}),
    // `frequency` is the numeric "every N turns" multiplier. In legacy blobs the
    // same key held the string trigger ("daily"/"turn"/…), which is what
    // eventType is derived from above — so only carry it forward when it is a
    // usable number, otherwise the roller's `currentTurn % freq` goes NaN.
    ...(_numericFrequency(enc.frequency) !== null
          ? { frequency: _numericFrequency(enc.frequency) } : {}),
  };
}

/** Returns enc.frequency as a positive number, or null if it isn't one. */
function _numericFrequency(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function migrateEncounterArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(migrateEncounterEntry);
}

// ── Row data access ───────────────────────────────────────────────────────────

export function readEncounterRow(row) {
  try { return JSON.parse(row.dataset.enc ?? "{}"); } catch { return {}; }
}

export function readEncounterRows(listEl) {
  if (!listEl) return [];
  return [...listEl.querySelectorAll(".cm-enc-row")]
    .map(readEncounterRow)
    .filter(enc => {
      if (enc.eventType === "subtable") return !!(enc.uuid && enc.keyword);
      if (enc.tableType === "list")     return Array.isArray(enc.uuids) && enc.uuids.length > 0;
      // A name-only entry is valid — it acts as a turn marker the GM handles manually.
      return !!(enc.uuid || enc.die || enc.name);
    });
}

// ── Event-type label helpers ──────────────────────────────────────────────────

export function eventTypeLabel(eventType) {
  const L = game.i18n;
  switch (eventType) {
    case "manual":   return L.localize("CM.Config.TriggerManual");
    case "daily":    return L.localize("CM.Config.TriggerDaily");
    case "entering": return L.localize("CM.Config.TriggerEnter");
    case "leaving":  return L.localize("CM.Config.TriggerLeave");
    case "turn":     return L.localize("CM.Config.TriggerPerTurn");
    default:         return eventType;
  }
}

// ── Row factory ───────────────────────────────────────────────────────────────
// opts:
//   listEl       — the encounter list DOM node (required for edit-mode dialog)
//   isMapLevel   — true at map-config level; primary rows here don't get override
//   allowPerTurn — show "Per Turn" in eventType dropdown
//   onChanged    — optional callback fired after add/edit/delete

export function makeEncounterRow(enc, opts = {}) {
  const isPrimary  = enc.primary   === true;
  const tableType  = enc.tableType ?? "single";
  const eventType  = enc.eventType ?? "daily";
  const isSubtable = eventType === "subtable";
  const isListType = tableType === "list" && !isSubtable;

  const row = document.createElement("div");
  row.className       = "cm-enc-row";
  row.dataset.enc     = JSON.stringify(enc);
  row.dataset.primary = isPrimary ? "true" : "false";

  // Badge
  let badgeClass, badgeLabel;
  if (isSubtable)     { badgeClass = "cm-enc-badge--subtable";  badgeLabel = game.i18n.localize("CM.Config.BadgeSubTable"); }
  else if (isPrimary) { badgeClass = "cm-enc-badge--primary";   badgeLabel = game.i18n.localize("CM.Config.BadgePrimary"); }
  else                { badgeClass = "cm-enc-badge--secondary"; badgeLabel = game.i18n.localize("CM.Config.BadgeSecondary"); }

  // Name summary
  let nameSummary;
  if (isListType) {
    const uuids = Array.isArray(enc.uuids) ? enc.uuids : [];
    nameSummary = `${uuids.length} table${uuids.length !== 1 ? "s" : ""}`;
  } else {
    const d = enc.uuid
      ? (fromUuidSync?.(enc.uuid) ?? game.tables?.get(enc.uuid) ?? game.macros?.get(enc.uuid) ?? null)
      : null;
    nameSummary = d
      ? escHtml(d.name)
      : (enc.uuid ? `<span class="cm-enc-row-unknown">${escHtml(enc.uuid)}</span>` : `<span class="cm-enc-row-empty">—</span>`);
  }

  // Detail summary
  let detail;
  if (isSubtable) {
    detail = `keyword: <em class="cm-enc-row-keyword">${escHtml(enc.keyword ?? "—")}</em>`;
  } else {
    detail = escHtml(eventTypeLabel(eventType));
    if (enc.die?.trim())       detail += ` · ${escHtml(enc.die)}`;
    if (enc.threshold?.trim()) detail += ` on ${escHtml(enc.threshold)}`;
    if (eventType === "turn" && (enc.frequency ?? 1) > 1) detail += ` (×${escHtml(enc.frequency)})`;
  }

  const editBtn   = `<button class="cm-enc-edit"   type="button" title="${game.i18n.localize("CM.Config.EditEncounterEntry")}"><i class="fa-solid fa-pencil"></i></button>`;
  const deleteBtn = `<button class="cm-enc-delete" type="button" title="${game.i18n.localize("CM.Config.Cancel")}">×</button>`;

  row.innerHTML = `
    <span class="cm-enc-badge ${badgeClass}">${badgeLabel}</span>
    <span class="cm-enc-row-name">${nameSummary}</span>
    <span class="cm-enc-row-detail">${detail}</span>
    ${editBtn}${deleteBtn}`;

  row.querySelector(".cm-enc-edit").addEventListener("click", () => {
    showAddEncounterDialog({
      ...opts,
      enc:        readEncounterRow(row),
      excludeRow: row,
      onSave:     (updated) => {
        row.replaceWith(makeEncounterRow(updated, opts));
        opts.onChanged?.();
      },
    });
  });
  row.querySelector(".cm-enc-delete").addEventListener("click", () => {
    row.remove();
    opts.onChanged?.();
  });
  return row;
}

// ── Add / Edit dialog ─────────────────────────────────────────────────────────
// opts (all optional unless noted):
//   listEl       — required for add mode (where new row is appended)
//   enc          — initial encounter (edit mode)
//   onSave       — callback fired with updated encounter (edit mode)
//   excludeRow   — row being edited; excluded from "only one primary" check
//   isMapLevel   — true at map-config level; primary rows here don't get override
//   allowPerTurn — include "Per Turn" in eventType dropdown
//   onChanged    — called after successful add
//   secondaryOnly — Primary checkbox disabled; entry always saved as secondary
//                   (tag Encounter Table effects)

export function showAddEncounterDialog(opts = {}) {
  const {
    listEl     = null,
    enc        = null,
    onSave     = null,
    excludeRow = null,
    isMapLevel = false,
    allowPerTurn = false,
    onChanged  = null,
    secondaryOnly = false,
  } = opts;

  const editMode = !!enc;
  const initEnc  = enc ?? {};

  const hasPrimary = () =>
    [...(listEl?.querySelectorAll(".cm-enc-row") ?? [])]
      .filter(r => r !== excludeRow)
      .some(r => r.dataset.primary === "true");

  const initIsPrimary = !secondaryOnly && initEnc.primary === true;
  const primBlocked   = secondaryOnly || (!initIsPrimary && hasPrimary());
  const primDisabled  = primBlocked ? "disabled" : "";
  const primTitle     = primBlocked
    ? ` title="${game.i18n.localize(secondaryOnly ? "CM.Config.PrimaryDisabledTag" : "CM.Config.OnlyOnePrimary")}"`
    : "";
  const primChecked   = initIsPrimary ? "checked" : "";

  const initEv  = initEnc.eventType ?? "daily";
  const initTT  = initEnc.tableType ?? "single";
  const selIf   = (v) => (val) => val === v ? "selected" : "";

  const initUuids = Array.isArray(initEnc.uuids) ? initEnc.uuids : [];

  const perTurnOption = allowPerTurn
    ? `<option value="turn" ${selIf(initEv)("turn")}>${game.i18n.localize("CM.Config.TriggerPerTurn")}</option>`
    : "";

  const content = `
    <div class="cm-add-enc-dialog">
      <div class="cm-add-enc-row" style="display:flex;align-items:center;gap:6px">
        <label>
          <input type="checkbox" id="cm-add-enc-primary" ${primChecked} ${primDisabled}${primTitle}>
          ${game.i18n.localize("CM.Config.AddEncounterPrimary")}
        </label>
        ${_infoBadge("cm-add-enc-info-btn")}
      </div>
      <div class="cm-add-enc-row" style="display:flex;align-items:center;gap:6px">
        <label>
          <input type="checkbox" id="cm-add-enc-private" ${initEnc.privateResults !== false ? "checked" : ""}>
          ${game.i18n.localize("CM.Config.AddEncounterPrivate")}
        </label>
      </div>
      <div class="cm-add-enc-sep"></div>
      <div class="cm-add-enc-row">
        <label class="cm-add-enc-label">Name</label>
        <input id="cm-add-enc-name" type="text" class="cm-add-enc-name-input"
          value="${escAttr(initEnc.name ?? "")}"
          placeholder="(optional) shown on hover & in lists">
      </div>
      <div class="cm-add-enc-row">
        <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTableType")}</label>
        <select id="cm-add-enc-tabletype">
          <option value="single" ${selIf(initTT)("single")}>${game.i18n.localize("CM.Config.TableTypeSingle")}</option>
          <option value="list"   ${selIf(initTT)("list")}>${game.i18n.localize("CM.Config.TableTypeList")}</option>
        </select>
      </div>
      <!-- Single table picker -->
      <div id="cm-add-enc-single-section" class="cm-add-enc-row">
        <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTable")}</label>
        <div class="cm-add-enc-table-group">
          <div class="cm-add-enc-table-input-row">
            <input id="cm-add-enc-uuid" type="text"
              value="${escHtml(initEnc.uuid ?? "")}"
              placeholder="${game.i18n.localize("CM.Config.UuidPlaceholder")}">
            <button id="cm-add-enc-browse" class="cm-journal-pick-btn" type="button"
              title="${game.i18n.localize("CM.Config.BrowseTables")}">
              <i class="fa-solid fa-magnifying-glass"></i>
            </button>
          </div>
          <span id="cm-add-enc-resolve" class="cm-journal-resolve"></span>
        </div>
      </div>
      <!-- List table picker -->
      <div id="cm-add-enc-list-section" style="display:none">
        <div class="cm-add-enc-row">
          <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterTable")}</label>
          <button id="cm-add-enc-list-add" class="cm-journal-pick-btn" type="button"
            title="${game.i18n.localize("CM.Config.BrowseTables")}">
            <i class="fa-solid fa-plus"></i>
          </button>
        </div>
        <div id="cm-add-enc-list-entries" class="cm-add-enc-list-entries"></div>
      </div>
      <div class="cm-add-enc-sep"></div>
      <div class="cm-add-enc-row">
        <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.AddEncounterEventType")}</label>
        <select id="cm-add-enc-eventtype">
          <option value="manual"   ${selIf(initEv)("manual")}  >${game.i18n.localize("CM.Config.TriggerManual")}</option>
          <option value="daily"    ${selIf(initEv)("daily")}   >${game.i18n.localize("CM.Config.TriggerDaily")}</option>
          ${perTurnOption}
          <option value="entering" ${selIf(initEv)("entering")}>${game.i18n.localize("CM.Config.TriggerEnter")}</option>
          <option value="leaving"  ${selIf(initEv)("leaving")} >${game.i18n.localize("CM.Config.TriggerLeave")}</option>
          <option value="subtable" ${selIf(initEv)("subtable")}>${game.i18n.localize("CM.Config.EventTypeSubTable")}</option>
        </select>
      </div>
      <div class="cm-add-enc-sep"></div>
      <div id="cm-add-enc-roll-fields">
        <div class="cm-add-enc-row">
          <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.EncounterDie")}</label>
          <input id="cm-add-enc-die" type="text"
            value="${escHtml(initEnc.die ?? "1d6")}" placeholder="1d6" class="cm-add-enc-short">
        </div>
        <div class="cm-add-enc-row">
          <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.EncounterOn")}</label>
          <input id="cm-add-enc-threshold" type="text"
            value="${escHtml(initEnc.threshold ?? "")}" placeholder="1,2" class="cm-add-enc-short"
            title="${game.i18n.localize("CM.Config.EncounterOnTitle")}">
        </div>
        <div class="cm-add-enc-row" id="cm-add-enc-hour-row">
          <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.DailyHour")}</label>
          <input id="cm-add-enc-checkhour" type="number"
            value="${escAttr(initEnc.checkHour ?? 6)}" min="0" max="47" class="cm-add-enc-short"
            title="${game.i18n.localize("CM.Config.DailyHourTitle")}">
        </div>
        <div class="cm-add-enc-row" id="cm-add-enc-freq-row" style="display:none">
          <label class="cm-add-enc-label">Every N turns</label>
          <input id="cm-add-enc-frequency" type="number"
            value="${escAttr(initEnc.frequency ?? 1)}" min="1" class="cm-add-enc-short"
            title="Roll every Nth turn (1 = every turn, 2 = every 2nd turn, etc.)">
          <label class="cm-add-enc-color-label" title="Color used to highlight matching cells on the turn tracker.">
            <input id="cm-add-enc-color" type="color"
              value="${escAttr(initEnc.color ?? "#8a7a2a")}">
          </label>
        </div>
      </div>
      <div id="cm-add-enc-subtable-fields" style="display:none">
        <div class="cm-add-enc-row">
          <label class="cm-add-enc-label">${game.i18n.localize("CM.Config.Keyword")}</label>
          <input id="cm-add-enc-keyword" type="text"
            value="${escHtml(initEnc.keyword ?? "")}"
            placeholder="${game.i18n.localize("CM.Config.Keyword")}"
            title="${game.i18n.localize("CM.Config.KeywordTitle")}">
        </div>
      </div>
    </div>`;

  const dialogTitle = editMode
    ? game.i18n.localize("CM.Config.EditEncounterEntry")
    : game.i18n.localize("CM.Config.AddEncounterEntry");

  new Dialog({
    title: dialogTitle,
    content,
    buttons: {
      save: {
        icon:  '<i class="fa-solid fa-check"></i>',
        label: game.i18n.localize("CM.Config.Save"),
        callback: (html) => {
          const el          = html[0] ?? html;
          const wantPrimary = !secondaryOnly && (el.querySelector("#cm-add-enc-primary")?.checked ?? false);
          const tableType   = el.querySelector("#cm-add-enc-tabletype")?.value   ?? "single";
          const eventType   = el.querySelector("#cm-add-enc-eventtype")?.value   ?? "daily";

          if (wantPrimary && hasPrimary()) {
            ui.notifications.error(game.i18n.localize("CM.Config.OnlyOnePrimary"));
            return;
          }

          const colorVal = el.querySelector("#cm-add-enc-color")?.value;
          const nameVal  = el.querySelector("#cm-add-enc-name")?.value.trim() ?? "";
          const wantPrivate = el.querySelector("#cm-add-enc-private")?.checked ?? true;
          const base = {
            primary:   wantPrimary,
            privateResults: wantPrivate,
            tableType,
            eventType,
            die:       el.querySelector("#cm-add-enc-die")?.value.trim()          ?? "1d6",
            threshold: el.querySelector("#cm-add-enc-threshold")?.value.trim()    ?? "",
            checkHour: parseInt(el.querySelector("#cm-add-enc-checkhour")?.value) || 6,
            keyword:   el.querySelector("#cm-add-enc-keyword")?.value.trim()      ?? "",
            frequency: parseInt(el.querySelector("#cm-add-enc-frequency")?.value) || 1,
            // Optional human-readable label; surfaced in the tracker tooltip
            // and (when present) the encounter row summary.
            ...(nameVal ? { name: nameVal } : {}),
            // Only persist color for turn-frequency encounters; for other event
            // types it's meaningless and would just bloat the saved blob.
            ...(eventType === "turn" && colorVal ? { color: colorVal } : {}),
            ...(wantPrimary && !isMapLevel ? { override: true } : {}),
          };

          if (tableType === "list") {
            base.uuids = [...el.querySelectorAll(".cm-add-enc-list-uuid")]
              .map(i => i.value.trim()).filter(Boolean);
          } else {
            base.uuid = el.querySelector("#cm-add-enc-uuid")?.value.trim() ?? "";
          }

          if (editMode && onSave) {
            onSave(base);
          } else if (listEl) {
            listEl.appendChild(makeEncounterRow(base, opts));
            onChanged?.();
          }
        },
      },
      cancel: {
        icon:  '<i class="fa-solid fa-times"></i>',
        label: game.i18n.localize("CM.Config.Cancel"),
      },
    },
    default: "save",
    render: (html) => {
      const el            = html[0] ?? html;
      // Lift above the parent Map Config / Zone / Location dialog (dynamic —
      // see liftAbove in utils.js). Walk up to the outer Foundry app wrapper.
      const appRoot = el.closest?.(".app");
      if (appRoot) liftAbove(appRoot, 10);
      const tableTypeSel  = el.querySelector("#cm-add-enc-tabletype");
      const eventTypeSel  = el.querySelector("#cm-add-enc-eventtype");
      const singleSection = el.querySelector("#cm-add-enc-single-section");
      const listSection   = el.querySelector("#cm-add-enc-list-section");
      const listEntries   = el.querySelector("#cm-add-enc-list-entries");
      const listAddBtn    = el.querySelector("#cm-add-enc-list-add");
      const rollFields    = el.querySelector("#cm-add-enc-roll-fields");
      const hourRow       = el.querySelector("#cm-add-enc-hour-row");
      const freqRow       = el.querySelector("#cm-add-enc-freq-row");
      const subFields     = el.querySelector("#cm-add-enc-subtable-fields");
      const uuidInput     = el.querySelector("#cm-add-enc-uuid");
      const resolveSpan   = el.querySelector("#cm-add-enc-resolve");
      const browseBtn     = el.querySelector("#cm-add-enc-browse");

      function makeListEntry(uuid = "") {
        const doc  = uuid ? (fromUuidSync?.(uuid) ?? game.tables?.get(uuid) ?? game.macros?.get(uuid) ?? null) : null;
        const name = doc ? doc.name : (uuid || "");
        const icon = doc?.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";

        const row = document.createElement("div");
        row.className = "cm-add-enc-list-entry";
        row.innerHTML = `
          <input class="cm-add-enc-list-uuid" type="text" value="${escHtml(uuid)}"
            placeholder="${game.i18n.localize("CM.Config.UuidPlaceholder")}">
          <button class="cm-journal-pick-btn cm-add-enc-list-browse" type="button"
            title="${game.i18n.localize("CM.Config.BrowseTables")}">
            <i class="fa-solid fa-magnifying-glass"></i>
          </button>
          <span class="cm-add-enc-list-name cm-journal-resolve ${doc ? "cm-journal-found" : (uuid ? "cm-journal-error" : "")}">
            ${doc ? `<i class="fa-solid ${icon}"></i> ${escHtml(name)}` : (uuid ? game.i18n.localize("CM.Config.HexJournalNotFound") : "")}
          </span>
          <button class="cm-add-enc-list-remove" type="button" title="Remove">×</button>`;

        const uuidEl    = row.querySelector(".cm-add-enc-list-uuid");
        const nameEl    = row.querySelector(".cm-add-enc-list-name");
        const browseEl  = row.querySelector(".cm-add-enc-list-browse");
        const removeEl  = row.querySelector(".cm-add-enc-list-remove");

        function resolveEntry() {
          const v   = uuidEl.value.trim();
          const d   = v ? (fromUuidSync?.(v) ?? game.tables?.get(v) ?? game.macros?.get(v) ?? null) : null;
          const ico = d?.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";
          if (!v)   { nameEl.innerHTML = ""; nameEl.className = "cm-add-enc-list-name cm-journal-resolve"; return; }
          if (d)    { nameEl.innerHTML = `<i class="fa-solid ${ico}"></i> ${escHtml(d.name)}`; nameEl.className = "cm-add-enc-list-name cm-journal-resolve cm-journal-found"; }
          else      { nameEl.textContent = game.i18n.localize("CM.Config.HexJournalNotFound"); nameEl.className = "cm-add-enc-list-name cm-journal-resolve cm-journal-error"; }
        }

        uuidEl.addEventListener("input", resolveEntry);
        browseEl.addEventListener("click", (e) => {
          e.stopPropagation();
          openEncounterTablePicker(e.currentTarget, (doc) => { uuidEl.value = doc.uuid; resolveEntry(); });
        });
        uuidEl.addEventListener("drop", (e) => {
          e.preventDefault();
          try { const data = JSON.parse(e.dataTransfer?.getData("text/plain") ?? "{}"); if (data.uuid) { uuidEl.value = data.uuid; resolveEntry(); } } catch { /* ignore */ }
        });
        uuidEl.addEventListener("dragover", (e) => e.preventDefault());
        removeEl.addEventListener("click", () => row.remove());
        return row;
      }

      function updateTableType() {
        const isList = tableTypeSel.value === "list";
        singleSection.style.display = isList ? "none" : "";
        listSection.style.display   = isList ? "" : "none";
        const subOpt = eventTypeSel.querySelector("option[value='subtable']");
        if (subOpt) subOpt.disabled = isList;
        if (isList && eventTypeSel.value === "subtable") eventTypeSel.value = "daily";
        updateEventFields();
      }

      function updateEventFields() {
        const isSubtable = eventTypeSel.value === "subtable";
        const isTurn     = eventTypeSel.value === "turn";
        rollFields.style.display = isSubtable ? "none" : "";
        subFields.style.display  = isSubtable ? "" : "none";
        hourRow.style.display    = eventTypeSel.value === "daily" ? "" : "none";
        freqRow.style.display    = isTurn ? "" : "none";
      }

      function resolveUuid() {
        const v = uuidInput.value.trim();
        if (!v) { resolveSpan.textContent = ""; resolveSpan.className = "cm-journal-resolve"; return; }
        const doc = fromUuidSync?.(v) ?? game.tables?.get(v) ?? game.macros?.get(v) ?? null;
        if (doc) {
          const icon = doc.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";
          resolveSpan.innerHTML = `<i class="fa-solid ${icon}"></i> ${escHtml(doc.name)}`;
          resolveSpan.className = "cm-journal-resolve cm-journal-found";
        } else {
          resolveSpan.textContent = game.i18n.localize("CM.Config.HexJournalNotFound");
          resolveSpan.className   = "cm-journal-resolve cm-journal-error";
        }
      }

      tableTypeSel.addEventListener("change", updateTableType);
      eventTypeSel.addEventListener("change", updateEventFields);
      uuidInput.addEventListener("input", resolveUuid);

      browseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openEncounterTablePicker(e.currentTarget, (doc) => { uuidInput.value = doc.uuid; resolveUuid(); });
      });
      uuidInput.addEventListener("drop", (e) => {
        e.preventDefault();
        try { const data = JSON.parse(e.dataTransfer?.getData("text/plain") ?? "{}"); if (data.uuid) { uuidInput.value = data.uuid; resolveUuid(); } } catch { /* ignore */ }
      });
      uuidInput.addEventListener("dragover", (e) => e.preventDefault());

      listAddBtn.addEventListener("click", () => listEntries.appendChild(makeListEntry()));

      for (const u of initUuids) listEntries.appendChild(makeListEntry(u));

      updateTableType();
      resolveUuid();

      el.querySelector("#cm-add-enc-info-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        showInfoPopup(e.currentTarget, `
          <p><strong>Add Encounter Entry</strong></p>
          <ul>
            <li><strong>Primary Table</strong> — Marks whether this table acts as a primary table. Only one primary table will be rolled, but it can be overridden at each sub-level. Use a primary table as your main encounter table that may get changed at a more specific point (Map → Terrain → Region → Hex). If a primary is defined at each level, only the most specific one will trigger.</li>
            <li><strong>Secondary Tables</strong> — All tables not marked Primary are considered secondary. <strong>ALL</strong> secondary tables will trigger when their events happen. Use secondary tables when you need multiple different events to happen: getting lost, special encounters, food spoiling.</li>
            <li><strong>Encounter Results always private</strong> — Checked by default: this entry's table/macro roll always posts as a GM-only whisper. Uncheck to have that roll instead follow whatever chat roll mode you currently have selected (Public Roll, Private GM Roll, Blind GM Roll, Self Roll), read fresh each time it fires. This only affects the actual table/macro result — the "rolled / triggered" bookkeeping messages always stay GM-only.</li>
          </ul>
          <div class="cm-info-sep"></div>
          <ul>
            <li><strong>Table Type</strong> — Single / List.
              <ul>
                <li><strong>Single</strong> — Designate a single table or Macro to be triggered when an event occurs.</li>
                <li><strong>List</strong> — Designate multiple tables / macros to be triggered when an event occurs. The GM will be prompted to select which table / macro to trigger when the event happens. Useful when a different table is rolled depending on circumstance, such as whether the party is travelling on a road or through the wild.</li>
              </ul>
            </li>
            <li><strong>Event Type</strong> — Determines when an encounter check will be rolled.
              <ul>
                <li><strong>Manual</strong> — Never fires on its own. The entry only appears in the <strong>Encounters</strong> tool on the scene controls, where the GM rolls it on demand. Encounter Die and Encounter On still apply when the check is rolled from there. Use for tables that belong to a place but only come up when you say so: rumours, searching a location, one-off situational tables.</li>
                <li><strong>Daily</strong> — Every day at the "Daily Check Hour".</li>
                <li><strong>Enter Hex</strong> — Whenever the party token enters a hex.</li>
                <li><strong>Leave Hex</strong> — Whenever the party token leaves a hex.</li>
                <li><strong>Sub Table</strong> — A special table. Sub tables only trigger when another table has a text entry that matches their <em>Keyword</em>. E.g. an encounter table with an entry called "rare" plus a sub table with the "rare" keyword: when "rare" is rolled, the encounter check registers the keyword and automatically rolls the sub table for "rare". Helpful for location-based sub tables — set up a primary with a generic terrain/region entry, then set up sub tables tied to specific terrain or region, so "forest" rolls a forest encounter and "mountains" rolls a mountain encounter.</li>
              </ul>
            </li>
          </ul>
          <div class="cm-info-sep"></div>
          <ul>
            <li><strong>Encounter Die</strong> — The dice (1d6, 1d10, 1d20…) rolled to check for an encounter. Pairs with "Encounter On".</li>
            <li><strong>Encounter On</strong> — The result(s) that signify when to roll the listed table / macro.</li>
          </ul>
          <p><em>Example:</em> Event Type Daily, Encounter Die 1d6, Encounter On 1,2, Daily Check Hour 6 — every morning when the world clock hits 06:00 a d6 is rolled; on a 1 or 2, the table / macro fires.</p>`);
      });
    },
  }, { classes: ["cm-config-dialog-app"], width: 400 }).render(true);
}

// ── Table / macro picker popup ────────────────────────────────────────────────

export function openEncounterTablePicker(anchorEl, onSelect) {
  const PICKER_ID = "cm-enc-table-picker";
  const existing  = document.getElementById(PICKER_ID);
  if (existing) existing.remove();

  const rect   = anchorRect(anchorEl);
  const picker = document.createElement("div");
  picker.id            = PICKER_ID;
  picker.className     = "cm-em-journal-picker";
  picker.style.left    = `${rect.left}px`;
  picker.style.top     = `${rect.bottom + 4}px`;
  // Must sit above the Add Encounter dialog (dynamic — see liftAbove in utils.js).
  liftAbove(picker, 10);
  picker.style.width   = "320px";

  const tables = [...(game.tables?.contents ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const macros = [...(game.macros?.contents ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const tableRows = tables.map(t => `
    <div class="cm-em-picker-row" data-uuid="${escHtml(t.uuid)}" data-name="${escHtml(t.name)}">
      <span class="cm-em-picker-name">
        <i class="fa-solid fa-dice-d20" style="margin-right:5px;opacity:0.5;"></i>${escHtml(t.name)}
      </span>
      <span class="cm-enc-picker-type-badge">Table</span>
      <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const macroRows = macros.map(m => `
    <div class="cm-em-picker-row" data-uuid="${escHtml(m.uuid)}" data-name="${escHtml(m.name)}">
      <span class="cm-em-picker-name">
        <i class="fa-solid fa-terminal" style="margin-right:5px;opacity:0.5;"></i>${escHtml(m.name)}
      </span>
      <span class="cm-enc-picker-type-badge cm-enc-picker-type-badge--macro">Macro</span>
      <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-plus"></i></button>
    </div>`).join("");

  const allEmpty = !tables.length && !macros.length;

  picker.innerHTML = `
    <div class="cm-em-picker-header"><i class="fa-solid fa-dice-d20"></i> Select Table or Macro</div>
    <div class="cm-em-picker-filter-row">
      <input id="cm-enc-etp-filter" class="cm-em-picker-filter" type="text" placeholder="Search by name or UUID…">
    </div>
    <div class="cm-em-picker-list" id="cm-enc-etp-list">
      ${allEmpty ? `<div class="cm-em-picker-empty">No tables or macros found.</div>` : tableRows + macroRows}
    </div>`;

  document.body.appendChild(picker);

  const filterInput = picker.querySelector("#cm-enc-etp-filter");
  filterInput.focus();
  filterInput.addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    picker.querySelectorAll(".cm-em-picker-row").forEach(row => {
      const nameMatch = row.dataset.name.toLowerCase().includes(q);
      const uuidMatch = row.dataset.uuid.toLowerCase().includes(q);
      row.style.display = (nameMatch || uuidMatch) ? "" : "none";
    });
  });

  picker.querySelector("#cm-enc-etp-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-em-picker-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-em-picker-row");
    if (!row) return;
    const doc = fromUuidSync?.(row.dataset.uuid)
      ?? game.tables?.get(row.dataset.uuid)
      ?? game.macros?.get(row.dataset.uuid)
      ?? null;
    if (doc) onSelect(doc);
    picker.remove();
  });

  requestAnimationFrame(() => {
    if (!picker.isConnected) return;
    document.addEventListener("mousedown", function _outside(e) {
      if (!picker.contains(e.target)) {
        picker.remove();
        document.removeEventListener("mousedown", _outside, true);
      }
    }, true);
  });
}
