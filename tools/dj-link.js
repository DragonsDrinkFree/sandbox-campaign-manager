/* ============================================================
   Dynamic Journal Link
   Read-only bridge to the "dynamic-journal" module: detects it,
   reads its per-user tag registry, and produces DJ-compatible
   tag-block markup so completed session pages are surfaced by
   the Dynamic Journal tag system.

   All coupling to dynamic-journal lives here. If DJ later exposes
   a public API, swap the internals of these helpers for it.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { escHtml } from "./utils.js";
import { anchorRect } from "./ui-scale.js";

const DJ_ID            = "dynamic-journal";
const DJ_FLAG_REGISTRY = "tagRegistry";   // game.user flag: { path: { color } }
const DJ_DEFAULT_COLOR = "#888888";

// ── Enablement ────────────────────────────────────────────────────────────────

export function isDJLinkEnabled() {
  return (game.settings.get(MODULE_ID, "syncWithDynamicJournal") ?? false)
    && (game.modules.get(DJ_ID)?.active ?? false);
}

// ── Tag path / label conventions (mirror dynamic-journal) ─────────────────────

/** Lowercase, collapse spaces around colons, convert remaining spaces to hyphens. */
export function normalizeTagPath(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/\s*:\s*/g, ":")
    .replace(/\s+/g, "-")
    .trim();
}

function _cap(s) {
  return s.split(/[-_]+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** "npc:dragons-hoard" → "Npc: Dragons Hoard" */
export function tagPathToLabel(path) {
  return path.split(":").map(_cap).join(": ");
}

// ── Registry access (read-only) ───────────────────────────────────────────────

function _registry() {
  try { return game.user?.getFlag(DJ_ID, DJ_FLAG_REGISTRY) ?? {}; }
  catch { return {}; }
}

/** Tag's own color, else its root's color, else null. */
export function getTagColor(path) {
  const reg = _registry();
  const key = normalizeTagPath(path);
  if (reg[key]?.color) return reg[key].color;
  const root = key.split(":")[0];
  return reg[root]?.color ?? null;
}

export function getAllTagPaths() {
  return Object.keys(_registry()).sort();
}

// ── Tag-block markup (mirror EditorEnhancements._buildTagBlock) ───────────────

/**
 * Build a dynamic-journal tag-block from a list of raw tag strings and an
 * already-escaped body string (newlines become body lines). Returns null when
 * no usable tags remain, so the caller can fall back to plain rendering.
 */
export function buildTagBlockHTML(rawTags, escapedBody) {
  const paths = [...new Set((rawTags ?? []).map(normalizeTagPath).filter(Boolean))];
  if (!paths.length) return null;

  const header = paths
    .map(p => `<span class="dj-raw-enricher">@tag[${p}]{${escHtml(tagPathToLabel(p))}}</span>`)
    .join(" ");

  const color     = getTagColor(paths[0]);
  const styleAttr = color ? ` style="--dj-tag-color:${color}"` : "";

  const lines = String(escapedBody ?? "").split("\n");
  const body  = lines.map(l => `<div>${l || "<br>"}</div>`).join("");

  return `<div class="dj-tag-block" data-tag-path="${paths.join(" ")}"${styleAttr}>`
    + `<div class="dj-tag-block-header">${header}</div>`
    + `<div class="dj-tag-block-body">${body}</div>`
    + `</div>`;
}

/**
 * Render a single tag badge. When DJ link is enabled and the tag has a registry
 * color, the badge is tinted via the --tag-color CSS variable; otherwise it
 * renders as the plain badge. Always shows the raw tag text the user typed.
 */
export function djTagBadge(tag) {
  const color = isDJLinkEnabled() ? getTagColor(tag) : null;
  if (color) {
    return `<span class="cm-sess-note-tag cm-dj-colored" style="--tag-color:${color}">${escHtml(tag)}</span>`;
  }
  return `<span class="cm-sess-note-tag">${escHtml(tag)}</span>`;
}

// ── Autocomplete for comma-separated tag inputs ───────────────────────────────

let _acDropdown = null;
let _acInput    = null;
let _acMatches  = [];
let _acActive   = -1;

function _acEnsureDropdown() {
  if (_acDropdown) return _acDropdown;
  const el = document.createElement("div");
  el.className = "cm-dj-tag-ac";
  el.style.display = "none";
  document.body.appendChild(el);
  el.addEventListener("mousedown", e => {
    // mousedown (not click) so the input doesn't blur before we read the target
    const opt = e.target.closest("[data-ac-path]");
    if (!opt) return;
    e.preventDefault();
    _acApply(opt.dataset.acPath);
  });
  _acDropdown = el;
  return el;
}

function _acClose() {
  if (_acDropdown) _acDropdown.style.display = "none";
  _acInput   = null;
  _acMatches = [];
  _acActive  = -1;
}

/** The comma-separated segment currently being typed (before the caret). */
function _acCurrentSegment(input) {
  const upToCaret = input.value.slice(0, input.selectionStart ?? input.value.length);
  const lastComma = upToCaret.lastIndexOf(",");
  return upToCaret.slice(lastComma + 1).trim();
}

function _acApply(path) {
  const input = _acInput;
  if (!input) return;
  const caret     = input.selectionStart ?? input.value.length;
  const before    = input.value.slice(0, caret);
  const after     = input.value.slice(caret);
  const lastComma = before.lastIndexOf(",");
  const head      = before.slice(0, lastComma + 1);
  const prefix    = head ? (head.endsWith(" ") ? head : head + " ") : "";
  const newBefore = prefix + path + ", ";
  input.value = newBefore + after.replace(/^\s*,?\s*/, "");
  const pos = newBefore.length;
  input.setSelectionRange(pos, pos);
  input.focus();
  _acClose();
}

function _acRender(input) {
  const seg = normalizeTagPath(_acCurrentSegment(input));
  if (!seg) { _acClose(); return; }

  const chosen = new Set(input.value.split(",").map(t => normalizeTagPath(t)).filter(Boolean));
  _acMatches = getAllTagPaths()
    .filter(p => p.startsWith(seg) && !chosen.has(p))
    .slice(0, 8);

  if (!_acMatches.length) { _acClose(); return; }

  const dd = _acEnsureDropdown();
  _acInput  = input;
  _acActive = 0;
  dd.innerHTML = _acMatches.map((p, i) => {
    const color = getTagColor(p) ?? DJ_DEFAULT_COLOR;
    return `<div class="cm-dj-tag-ac-opt${i === 0 ? " active" : ""}" data-ac-path="${p}" style="--dj-tag-color:${color}">${escHtml(tagPathToLabel(p))}</div>`;
  }).join("");

  const r = anchorRect(input);
  dd.style.left    = `${r.left}px`;
  dd.style.top     = `${r.bottom + 2}px`;
  dd.style.minWidth = `${r.width}px`;
  dd.style.display = "block";
}

function _acMove(delta) {
  if (!_acDropdown || !_acMatches.length) return;
  _acActive = (_acActive + delta + _acMatches.length) % _acMatches.length;
  [..._acDropdown.children].forEach((c, i) => c.classList.toggle("active", i === _acActive));
}

/** Attach DJ tag autocomplete to a comma-separated tag <input>. No-op when DJ link is off. */
export function attachTagAutocomplete(input) {
  if (!input || input.dataset.djAc === "1") return;
  if (!isDJLinkEnabled()) return;
  input.dataset.djAc = "1";
  input.setAttribute("autocomplete", "off");

  input.addEventListener("input", () => _acRender(input));
  input.addEventListener("keydown", e => {
    if (_acInput !== input || _acDropdown?.style.display === "none") return;
    if (e.key === "ArrowDown")      { e.preventDefault(); _acMove(1); }
    else if (e.key === "ArrowUp")   { e.preventDefault(); _acMove(-1); }
    else if (e.key === "Enter" || e.key === "Tab") {
      if (_acActive >= 0 && _acMatches[_acActive]) { e.preventDefault(); _acApply(_acMatches[_acActive]); }
    } else if (e.key === "Escape")  { _acClose(); }
  });
  input.addEventListener("blur", () => setTimeout(() => { if (_acInput === input) _acClose(); }, 120));
}
