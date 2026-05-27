/* ============================================================
   Campaign Overview — Timers
   Named countdown timers (in turns) shown in the Tracker tab's
   right pane. State is derived from world time on every render
   (endsAt model), so there's no tick loop and no drift.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { escHtml, uid } from "./utils.js";

const KEY = "trackerTimers";

// ── Storage ───────────────────────────────────────────────────────────────────

export function getTimers() {
  const v = game.settings.get(MODULE_ID, KEY);
  return Array.isArray(v) ? v : [];
}
async function _save(arr) {
  return game.settings.set(MODULE_ID, KEY, arr);
}
function _isActiveGM() {
  return game.users.activeGM?.id === game.user.id;
}

// ── World-time helpers ────────────────────────────────────────────────────────

function _secsPerTurn() {
  return (game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10) * 60;
}
function _secsPerDay() {
  return (game.settings.get(MODULE_ID, "hoursPerDay") ?? 24) * 3600;
}

// ── Derive ────────────────────────────────────────────────────────────────────

/** Whole turns left until expiry. Clamped at 0. */
export function remainingTurns(timer) {
  if (timer.paused) return Math.max(0, Math.floor(timer.remainingAtPause ?? 0));
  const left = (timer.endsAt - game.time.worldTime) / _secsPerTurn();
  return Math.max(0, Math.ceil(left));
}

/** True if the timer has already fired (and isn't paused). */
export function isExpired(timer) {
  return !timer.paused && timer.endsAt <= game.time.worldTime;
}

/**
 * 0-indexed turn-of-day the timer "fills" on — i.e. the cell that becomes the
 * filled/current one at the moment the timer expires. Returns the same value
 * for both future timers (clock icon ahead of "now") AND already-expired-today
 * timers (stays on the past cell as a historical marker until the day rolls
 * over). Returns null when paused or expiring outside today.
 */
export function expiryTurnOfDay(timer) {
  if (timer.paused) return null;
  const wt       = game.time.worldTime;
  const secsDay  = _secsPerDay();
  const dayStart = Math.floor(wt / secsDay) * secsDay;
  if (timer.endsAt < dayStart)               return null;         // expired before today
  if (timer.endsAt >= dayStart + secsDay)    return null;         // expires tomorrow+
  const raw = Math.floor((timer.endsAt - dayStart) / _secsPerTurn());
  // The cell at raw represents the turn that STARTS when the timer fires; the
  // cell that VISUALLY fills at that moment is the one before it.
  return Math.max(0, raw - 1);
}

/**
 * GM-gated cleanup: remove timers whose endsAt is before today's start. Called
 * once on overview open and once per day rollover so stale "Expired" rows
 * don't accumulate across days.
 */
export async function purgeExpiredFromPreviousDays() {
  if (!_isActiveGM()) return;
  const dayStart = Math.floor(game.time.worldTime / _secsPerDay()) * _secsPerDay();
  const all      = getTimers();
  const kept     = all.filter(t => t.paused || t.endsAt >= dayStart);
  if (kept.length !== all.length) await _save(kept);
}

/** { [turnOfDay]: Timer[] } — for the tracker render path. */
export function timersByTurnOfDay() {
  const map = {};
  for (const t of getTimers()) {
    const turn = expiryTurnOfDay(t);
    if (turn != null) (map[turn] ??= []).push(t);
  }
  return map;
}

// ── CRUD (GM-gated) ───────────────────────────────────────────────────────────

export async function createTimer({ name, duration }) {
  if (!_isActiveGM()) return;
  const dur = Math.max(1, Math.floor(Number(duration) || 1));
  const t = {
    id:       uid(),
    name:     String(name ?? "").trim() || "Timer",
    duration: dur,
    endsAt:   game.time.worldTime + dur * _secsPerTurn(),
    paused:   false,
  };
  await _save([...getTimers(), t]);
}

export async function deleteTimer(id) {
  if (!_isActiveGM()) return;
  await _save(getTimers().filter(t => t.id !== id));
}

export async function refreshTimer(id) {
  if (!_isActiveGM()) return;
  await _save(getTimers().map(t => t.id !== id ? t : ({
    ...t,
    paused: false,
    remainingAtPause: undefined,
    endsAt: game.time.worldTime + t.duration * _secsPerTurn(),
  })));
}

export async function togglePause(id) {
  if (!_isActiveGM()) return;
  await _save(getTimers().map(t => {
    if (t.id !== id) return t;
    if (t.paused) {
      const r = Math.max(0, t.remainingAtPause ?? 0);
      return { ...t, paused: false, remainingAtPause: undefined,
               endsAt: game.time.worldTime + r * _secsPerTurn() };
    }
    return { ...t, paused: true, remainingAtPause: remainingTurns(t) };
  }));
}

// ── Sort ──────────────────────────────────────────────────────────────────────

/** Active first (asc by remaining), then paused at the bottom (asc by remaining). */
export function sortTimers(arr) {
  return [...arr].sort((a, b) => {
    if (a.paused !== b.paused) return a.paused ? 1 : -1;
    return remainingTurns(a) - remainingTurns(b);
  });
}

// ── UI ────────────────────────────────────────────────────────────────────────

function _timerRowHtml(t) {
  const rem     = remainingTurns(t);
  const expired = !t.paused && rem === 0;
  const cls = [
    "cm-tm-row",
    t.paused ? "cm-tm-row--paused" : "",
    expired  ? "cm-tm-row--expired" : "",
  ].filter(Boolean).join(" ");
  const remText = expired
    ? game.i18n.localize("CM.CampaignOverview.TimerExpired")
    : `${rem}t`;
  const isGM = game.user.isGM;
  const disabled = isGM ? "" : "disabled";
  return `
    <li class="${cls}" data-timer-id="${t.id}">
      <div class="cm-tm-name" title="${escHtml(t.name)}">${escHtml(t.name)}</div>
      <div class="cm-tm-remain">${remText}</div>
      <div class="cm-tm-controls">
        <button class="cm-tm-btn cm-tm-pause"   title="${t.paused ? "Resume" : "Pause"}" ${disabled}>
          <i class="fa-solid ${t.paused ? "fa-play" : "fa-pause"}"></i>
        </button>
        <button class="cm-tm-btn cm-tm-refresh" title="Refresh" ${disabled}>
          <i class="fa-solid fa-rotate-left"></i>
        </button>
        <button class="cm-tm-btn cm-tm-delete"  title="Delete" ${disabled}>
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    </li>`;
}

export function renderTimersPane(rootEl) {
  if (!rootEl) return;
  const timers = sortTimers(getTimers());
  const isGM   = game.user.isGM;
  const empty  = game.i18n.localize("CM.CampaignOverview.TimerEmpty");
  rootEl.innerHTML = `
    <div class="cm-tm-header">
      <span class="cm-tm-title">${game.i18n.localize("CM.CampaignOverview.Timers")}</span>
      <button class="cm-tm-new" ${isGM ? "" : "disabled"}>
        <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.CampaignOverview.NewTimer")}
      </button>
    </div>
    <ul class="cm-tm-list">
      ${timers.length
        ? timers.map(_timerRowHtml).join("")
        : `<li class="cm-tm-empty">${escHtml(empty)}</li>`}
    </ul>`;

  rootEl.querySelector(".cm-tm-new")?.addEventListener("click", () => _openNewTimerDialog());
  rootEl.querySelector(".cm-tm-list")?.addEventListener("click", async (e) => {
    const row = e.target.closest("[data-timer-id]");
    if (!row) return;
    const id = row.dataset.timerId;
    if      (e.target.closest(".cm-tm-pause"))   await togglePause(id);
    else if (e.target.closest(".cm-tm-refresh")) await refreshTimer(id);
    else if (e.target.closest(".cm-tm-delete"))  await deleteTimer(id);
  });
}

function _openNewTimerDialog() {
  const nameLabel = game.i18n.localize("CM.CampaignOverview.TimerName");
  const durLabel  = game.i18n.localize("CM.CampaignOverview.TimerDuration");
  const title     = game.i18n.localize("CM.CampaignOverview.NewTimer");
  new Dialog({
    title,
    content: `
      <div class="cm-tm-dlg">
        <div class="cm-tm-dlg-row">
          <label>${escHtml(nameLabel)}</label>
          <input type="text" id="cm-tm-dlg-name" placeholder="e.g. Lantern fuel">
        </div>
        <div class="cm-tm-dlg-row">
          <label>${escHtml(durLabel)}</label>
          <input type="number" id="cm-tm-dlg-duration" min="1" value="6">
        </div>
      </div>`,
    buttons: {
      create: {
        icon:  '<i class="fa-solid fa-check"></i>',
        label: "Create",
        callback: (html) => {
          const el       = html[0] ?? html;
          const name     = el.querySelector("#cm-tm-dlg-name")?.value ?? "";
          const duration = parseInt(el.querySelector("#cm-tm-dlg-duration")?.value) || 1;
          return createTimer({ name, duration });
        },
      },
      cancel: { icon: '<i class="fa-solid fa-times"></i>', label: "Cancel" },
    },
    default: "create",
  }).render(true);
}
