/* ============================================================
   Campaign Master — Additional Sources
   Shared helpers for a map's "Additional Sources" list: extra
   Journal / PDF sources beyond the built-in map journal. Each
   source becomes its own tab in the Campaign Overview Location
   tab. Used by both the Overland Map Config and the Exploration
   Map Config, plus the per-entity (hex / zone / location) dialogs.

   Config shape:  cfg.additionalSources = [{ id, label, type, journalId?,
                    pdfSrc?, pdfOffsetEnabled?, pdfOffset? }]
   Entity shape:  entity.sources = { [srcId]: { pageUuid?, pdfPages? } }
   ============================================================ */

import { escHtml, escAttr, uid, safeFromUuid, liftAbove, pdfViewerUrl } from "./utils.js";
import { anchorRect } from "./ui-scale.js";

export const SOURCE_TYPES = {
  journal: { label: "Journal", icon: "fa-book-open" },
  pdf:     { label: "PDF",     icon: "fa-file-pdf"  },
};

export function getAdditionalSources(cfg) {
  return Array.isArray(cfg?.additionalSources) ? cfg.additionalSources : [];
}

/** Stable signature of the parts of the source list that affect tab layout. */
export function sourcesSignature(sources) {
  return sources.map(s => `${s.id}|${s.type}|${s.label}`).join(";");
}

// ── Journal picker (body-mounted popup) ───────────────────────────────────────

/** Popup listing all world JournalEntries; calls onSelect(journal). Toggles if already open. */
export function openJournalEntryPicker(anchorEl, onSelect) {
  const PICKER_ID = "cm-mm-journal-picker";
  const existing  = document.getElementById(PICKER_ID);
  if (existing) { existing.remove(); return; }

  const rect   = anchorRect(anchorEl);
  const picker = document.createElement("div");
  picker.id        = PICKER_ID;
  picker.className = "cm-em-journal-picker";   // reuse exploration-manager picker styles
  picker.style.left    = `${rect.left}px`;
  picker.style.top     = `${rect.bottom + 4}px`;
  liftAbove(picker, 10);

  const journals = [...game.journal.contents].sort((a, b) => a.name.localeCompare(b.name));

  picker.innerHTML = `
    <div class="cm-em-picker-header"><i class="fa-solid fa-book"></i> Select Journal</div>
    <div class="cm-em-picker-filter-row">
      <input id="cm-mm-jp-filter" class="cm-em-picker-filter" type="text" placeholder="Filter…">
    </div>
    <div class="cm-em-picker-list" id="cm-mm-jp-list">
      ${journals.map(j => `
        <div class="cm-em-picker-row" data-id="${j.id}" data-name="${escHtml(j.name)}">
          <span class="cm-em-picker-name">
            <i class="fa-solid fa-book-open" style="margin-right:5px;opacity:0.5;"></i>${escHtml(j.name)}
          </span>
          <button class="cm-em-picker-link-btn" title="Select"><i class="fa-solid fa-link"></i></button>
        </div>`).join("")}
      ${!journals.length ? `<div class="cm-em-picker-empty">No journal entries found.</div>` : ""}
    </div>`;

  document.body.appendChild(picker);

  picker.querySelector("#cm-mm-jp-filter").focus();
  picker.querySelector("#cm-mm-jp-filter").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    picker.querySelectorAll(".cm-em-picker-row").forEach(row => {
      row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
  });

  picker.querySelector("#cm-mm-jp-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-em-picker-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-em-picker-row");
    if (!row) return;
    const journal = game.journal.get(row.dataset.id);
    if (journal) onSelect(journal);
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

// ── Map Config section ────────────────────────────────────────────────────────

/** Type-specific controls (journal picker / PDF file + offset). Shared with tag source effects. */
export function sourceTypeControlsHtml(src) {
  if (src.type === "journal") {
    return `
      <div class="cm-config-row cm-journal-row">
        <label>Journal</label>
        <div class="cm-journal-input-group">
          <div class="cm-journal-picker-row">
            <input class="cm-src-journal" type="text" placeholder="JournalEntry.XXXXXXXX"
              value="${escHtml(src.journalId ?? "")}">
            <button class="cm-journal-pick-btn cm-src-journal-browse" type="button"
              title="Browse journals"><i class="fa-solid fa-magnifying-glass"></i></button>
            <button class="cm-journal-pick-btn cm-journal-pick-btn--new cm-src-journal-new" type="button"
              title="Create new journal"><i class="fa-solid fa-plus"></i></button>
          </div>
          <span class="cm-journal-resolve cm-src-journal-name"></span>
        </div>
      </div>`;
  }
  return `
    <div class="cm-config-row">
      <label>PDF File</label>
      <div class="cm-pdf-src-group">
        <input class="cm-src-pdf" type="text" placeholder="path/to/sourcebook.pdf"
          value="${escHtml(src.pdfSrc ?? "")}">
        <button class="cm-journal-pick-btn cm-src-pdf-browse" type="button" title="Browse files">
          <i class="fa-solid fa-folder-open"></i>
        </button>
        <button class="cm-journal-pick-btn cm-src-pdf-preview" type="button" title="Preview page 1">
          <i class="fa-solid fa-eye"></i>
        </button>
      </div>
    </div>
    <div class="cm-config-row">
      <label>
        <input type="checkbox" class="cm-src-pdf-offset-enabled" ${src.pdfOffsetEnabled ? "checked" : ""}>
        Page Offset
      </label>
      <input class="cm-src-pdf-offset cm-pdf-offset-input" type="number" value="${src.pdfOffset ?? 0}"
        ${src.pdfOffsetEnabled ? "" : "disabled"}
        title="Added to logical page numbers to get the PDF page. E.g. if PDF page 5 = book page 1, set offset to 4.">
    </div>`;
}

function _sourceRowHtml(src) {
  const typeOpts = Object.entries(SOURCE_TYPES).map(([k, t]) =>
    `<option value="${k}" ${src.type === k ? "selected" : ""}>${t.label}</option>`).join("");
  return `
    <div class="cm-src-row" data-src-id="${escAttr(src.id)}">
      <div class="cm-src-row-head">
        <input class="cm-src-label" type="text" placeholder="Tab label" value="${escHtml(src.label ?? "")}">
        <select class="cm-src-type">${typeOpts}</select>
        <button type="button" class="cm-src-delete" title="Remove source"><i class="fa-solid fa-trash"></i></button>
      </div>
      <div class="cm-src-row-body">${sourceTypeControlsHtml(src)}</div>
    </div>`;
}

/** Map Config "Additional Sources" section markup. */
export function sourcesSectionHtml(sources) {
  return `
    <div class="cm-config-section-title">Additional Sources</div>
    <div class="cm-src-section">
      <div class="cm-src-list">${sources.map(_sourceRowHtml).join("")}</div>
      <button type="button" class="cm-enc-add-btn cm-src-add">
        <i class="fa-solid fa-plus"></i> Add Source
      </button>
    </div>`;
}

/**
 * Wire the controls rendered by sourceTypeControlsHtml inside `body`.
 * `onJournalChange(journalDoc|null)` fires whenever the journal field resolves.
 */
export function bindSourceTypeControls(body, { onJournalChange = null } = {}) {
  // Journal controls
  const jInput = body.querySelector(".cm-src-journal");
  const jName  = body.querySelector(".cm-src-journal-name");
  const resolve = () => {
    if (!jInput || !jName) return;
    const v = jInput.value.trim();
    if (!v) {
      jName.textContent = ""; jName.className = "cm-journal-resolve cm-src-journal-name";
      onJournalChange?.(null);
      return;
    }
    const doc = safeFromUuid(v);
    jName.textContent = doc?.name ? `✓ ${doc.name}` : "Journal not found";
    jName.className   = `cm-journal-resolve cm-src-journal-name ${doc ? "cm-journal-found" : "cm-journal-error"}`;
    onJournalChange?.(doc);
  };
  if (jInput) {
    jInput.addEventListener("input", resolve);
    resolve();
    body.querySelector(".cm-src-journal-browse")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openJournalEntryPicker(e.currentTarget, (journal) => { jInput.value = journal.id; resolve(); });
    });
    body.querySelector(".cm-src-journal-new")?.addEventListener("click", () => {
      foundry.applications.api.DialogV2.wait({
        classes: ["cm-config-dialog-app"],
        window:   { title: "Create New Journal" },
        position: { width: 320 },
        content: `
          <div class="cm-em-edit-form">
            <div class="cm-em-edit-row">
              <label>Journal Name</label>
              <input class="cm-src-new-jname" type="text" placeholder="My Journal…">
            </div>
          </div>`,
        buttons: [
          {
            action: "create", icon: '<i class="fa-solid fa-plus"></i>', label: "Create", default: true,
            callback: async (event, button, dialog) => {
              const name = dialog.element.querySelector(".cm-src-new-jname")?.value.trim();
              if (!name) return;
              const journal = await JournalEntry.create({ name, ownership: { default: 0 } });
              if (journal) { jInput.value = journal.id; resolve(); }
            },
          },
          { action: "cancel", icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel", callback: () => null },
        ],
        rejectClose: false,
      }).catch(() => {});
    });
  }

  // PDF controls
  const pInput    = body.querySelector(".cm-src-pdf");
  const offsetCb  = body.querySelector(".cm-src-pdf-offset-enabled");
  const offsetInp = body.querySelector(".cm-src-pdf-offset");
  body.querySelector(".cm-src-pdf-browse")?.addEventListener("click", () => {
    const fp = new FilePicker({ type: "any", callback: (path) => { if (pInput) pInput.value = path; } });
    // Lift above the parent config dialog.
    Hooks.once("renderFilePicker", (app, html) => {
      if (app !== fp) return;
      const root = (html instanceof HTMLElement ? html : html[0])?.closest?.(".app, .application");
      if (root) liftAbove(root, 10);
    });
    fp.render(true);
  });
  body.querySelector(".cm-src-pdf-preview")?.addEventListener("click", () => {
    const src = pInput?.value.trim();
    if (!src) { ui.notifications.warn("No PDF file set."); return; }
    const offset = offsetCb?.checked ? (parseInt(offsetInp?.value) || 0) : 0;
    window.open(pdfViewerUrl(src, 1, offset), "_blank");
  });
  offsetCb?.addEventListener("change", () => { if (offsetInp) offsetInp.disabled = !offsetCb.checked; });
}

/** Read the controls rendered by sourceTypeControlsHtml back into source fields. */
export function readSourceTypeControls(body, type) {
  if (type === "journal") {
    return { journalId: body.querySelector(".cm-src-journal")?.value.trim() ?? "" };
  }
  return {
    pdfSrc:           body.querySelector(".cm-src-pdf")?.value.trim() ?? "",
    pdfOffsetEnabled: body.querySelector(".cm-src-pdf-offset-enabled")?.checked ?? false,
    pdfOffset:        parseInt(body.querySelector(".cm-src-pdf-offset")?.value) || 0,
  };
}

function _bindRow(row) {
  const body = row.querySelector(".cm-src-row-body");
  row.querySelector(".cm-src-delete")?.addEventListener("click", () => row.remove());
  row.querySelector(".cm-src-type")?.addEventListener("change", (e) => {
    body.innerHTML = sourceTypeControlsHtml({ type: e.target.value });
    bindSourceTypeControls(body);
  });
  bindSourceTypeControls(body);
}

/** Wires the Additional Sources section rendered by sourcesSectionHtml inside `el`. */
export function bindSourcesSection(el) {
  const list = el.querySelector(".cm-src-list");
  if (!list) return;
  list.querySelectorAll(".cm-src-row").forEach(_bindRow);
  el.querySelector(".cm-src-add")?.addEventListener("click", () => {
    const tmp = document.createElement("div");
    tmp.innerHTML = _sourceRowHtml({ id: uid(), type: "journal", label: "" }).trim();
    const row = tmp.firstElementChild;
    list.appendChild(row);
    _bindRow(row);
    row.querySelector(".cm-src-label")?.focus();
  });
}

/** Reads the Additional Sources section back into the config array shape. */
export function readSources(el) {
  return [...el.querySelectorAll(".cm-src-list .cm-src-row")].map(row => {
    const type = row.querySelector(".cm-src-type")?.value === "pdf" ? "pdf" : "journal";
    return {
      id:    row.dataset.srcId || uid(),
      label: row.querySelector(".cm-src-label")?.value.trim() || SOURCE_TYPES[type].label,
      type,
      ...readSourceTypeControls(row.querySelector(".cm-src-row-body"), type),
    };
  });
}

// ── Per-entity section (hex / zone / location dialogs) ────────────────────────

/**
 * Rows for each source: PDF → page range, Journal → page select. Empty string if no sources.
 * Tag sources (src.fromTag) carry defaults; leaving a row empty means "use the tag default".
 */
export function entitySourcesHtml(sources, entitySources = {}) {
  if (!sources.length) return "";
  const rows = sources.map(src => {
    const cur    = entitySources?.[src.id] ?? {};
    const tagCue = src.fromTag ? ` <i class="fa-solid fa-tag" title="From tag: ${escAttr(src.fromTag.name)}"></i>` : "";
    if (src.type === "pdf") {
      const placeholder = src.defaultPdfPages ? `default: ${src.defaultPdfPages}` : "e.g. 41-43, 56";
      return `
        <div class="cm-config-row">
          <label>${escHtml(src.label)}${tagCue} <small>(pages)</small></label>
          <input class="cm-entity-src" data-src-id="${escAttr(src.id)}" data-src-type="pdf" type="text"
            placeholder="${escAttr(placeholder)}" value="${escHtml(cur.pdfPages ?? "")}">
        </div>`;
    }
    const journal = safeFromUuid(src.journalId);
    const pages   = journal?.pages?.contents ?? [];
    const known   = pages.some(p => p.uuid === cur.pageUuid);
    const defName = src.defaultPageUuid ? (safeFromUuid(src.defaultPageUuid)?.name ?? "missing page") : null;
    const emptyLabel = src.fromTag
      ? (defName ? `— tag default (${escHtml(defName)}) —` : "— tag default (none) —")
      : "— none —";
    const opts = [
      `<option value="">${emptyLabel}</option>`,
      ...(cur.pageUuid && !known ? [`<option value="${escAttr(cur.pageUuid)}" selected>(missing page)</option>`] : []),
      ...pages.map(p => `<option value="${escAttr(p.uuid)}" ${p.uuid === cur.pageUuid ? "selected" : ""}>${escHtml(p.name)}</option>`),
    ].join("");
    return `
      <div class="cm-config-row">
        <label>${escHtml(src.label)}${tagCue} <small>(page)</small></label>
        <select class="cm-entity-src" data-src-id="${escAttr(src.id)}" data-src-type="journal"
          ${journal ? "" : "disabled title=\"Source journal not found\""}>${opts}</select>
      </div>`;
  }).join("");
  return `<div class="cm-config-section-title">Additional Sources</div>${rows}`;
}

/** Merges the per-entity rows back over `existing` (entity.sources); returns a new object. */
export function readEntitySources(el, existing = {}) {
  const out = foundry.utils.deepClone(existing ?? {});
  el.querySelectorAll(".cm-entity-src").forEach(inp => {
    const id = inp.dataset.srcId;
    out[id] ??= {};
    if (inp.dataset.srcType === "pdf") out[id].pdfPages = inp.value.trim();
    else if (!inp.disabled)            out[id].pageUuid = inp.value || null;
  });
  return out;
}
