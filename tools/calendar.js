/* ============================================================
   Campaign Master — Calendar Integration
   Optional, GM-toggled layer that turns bare world-time seconds
   into proper calendar dates (month / day / year) for note
   timestamps. Off by default; when off, callers fall back to
   their existing "Day N, HH:MM" formatting.

   Two sources are supported: Foundry's native calendar
   (game.time.calendar, V14+) and Simple Calendar: Reborn's global
   SimpleCalendar.api (V13/V14 — see _hasSimpleCalendar). Both keep
   their clock in lockstep with game.time.worldTime, so the same
   `secs` argument works unchanged across sources. getCalendarSource()
   + the per-source branches below are the seam for any future
   calendar-module integration.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";

// ── Enable / source ─────────────────────────────────────────────────────────

/**
 * True only when the GM has enabled calendar integration AND the selected
 * source's API is actually available. The feature-detects mean enabling the
 * native source on V13 (no game.time.calendar), or selecting Simple Calendar
 * source without that module active, silently no-ops back to legacy
 * formatting instead of throwing.
 */
export function isCalendarEnabled() {
  if (!game.settings.get(MODULE_ID, "calendarEnabled")) return false;
  return getCalendarSource() === "simple-calendar"
    ? _hasSimpleCalendar()
    : !!game.time?.calendar?.format;
}

export function getCalendarSource() {
  return game.settings.get(MODULE_ID, "calendarSource") ?? "foundry";
}

// ── Formatting ──────────────────────────────────────────────────────────────

function _pad2(n) { return String(n).padStart(2, "0"); }

/**
 * Friendly in-world date only, e.g. "1 Lymewald 1111", built from the active
 * Foundry calendar's components. month / dayOfMonth are 0-based in Foundry's
 * TimeComponents (hence the +1); month names may be i18n keys, so they're
 * always run through localize (which returns the string unchanged if it isn't
 * a registered key). `months` may be null on a custom calendar, so that's
 * guarded with an "M{n}" fallback.
 */
function _foundryDate(cal, c) {
  const month     = cal.months?.values?.[c.month];
  const monthName = month ? game.i18n.localize(month.name) : `M${c.month + 1}`;
  const year      = c.year + (cal.years?.yearZero ?? 0);
  return `${c.dayOfMonth + 1} ${monthName} ${year}`;
}

/** Friendly date + clock, e.g. "1 Lymewald 1111, 08:00". */
function _formatFoundry(secs) {
  const cal = game.time.calendar;
  const c   = cal.timeToComponents(secs);
  return `${_foundryDate(cal, c)}, ${_pad2(c.hour)}:${_pad2(c.minute)}`;
}

// ── Simple Calendar: Reborn ───────────────────────────────────────────────────
// SC:R (module id "foundryvtt-simple-calendar-reborn") exposes a global
// `SimpleCalendar.api` once its own `init` hook runs. Its internal clock is
// kept in sync with game.time.worldTime (see its syncTime()), so `secs` here
// is the same world-time value used by the native path above. Verified
// byte-identical between the V13 and V14 builds in Reference/, so there's no
// version branch to make — one implementation covers both.

function _hasSimpleCalendar() {
  return !!window.SimpleCalendar?.api?.timestampToDate;
}

/**
 * SC:R's date object for secs — numeric year/month/day/hour/minute/second
 * plus a `display` block pre-formatted with the GM's configured date/time
 * format strings — or null when the API isn't available.
 */
function _scDate(secs) {
  return window.SimpleCalendar?.api?.timestampToDate?.(secs) ?? null;
}

/**
 * Friendly date + clock, e.g. "1 Lymewald 1111, 08:00". Uses SC:R's own
 * display.date (so month names / year affixes follow the GM's calendar
 * config) but builds the clock from the raw hour/minute ourselves, so the
 * compact "HH:MM" form matches the native path regardless of how the GM
 * has SC:R's own time format configured (12h/24h, with/without seconds).
 */
function _formatSimpleCalendar(secs) {
  const d = _scDate(secs);
  return d ? `${d.display.date}, ${_pad2(d.hour)}:${_pad2(d.minute)}` : null;
}

/**
 * The calendar-aware replacement for the module's "Day N, HH:MM" timestamp,
 * or null when integration is off / unavailable / the input isn't a finite
 * number — callers treat null as "use your legacy formatting".
 */
export function formatWorldStamp(secs) {
  if (!isCalendarEnabled()) return null;
  if (secs == null || !Number.isFinite(Number(secs))) return null;
  const s = Number(secs);
  switch (getCalendarSource()) {
    case "simple-calendar":
      return _formatSimpleCalendar(s);
    case "foundry":
    default:
      return _formatFoundry(s);
  }
}

/**
 * Friendly in-world date only, e.g. "1 Lymewald 1111", or null when
 * integration is off / unavailable — for day-marker text where a clock would
 * be redundant (e.g. the tracker's new-day session note).
 */
export function formatWorldDate(secs) {
  if (!isCalendarEnabled()) return null;
  if (secs == null || !Number.isFinite(Number(secs))) return null;
  const s = Number(secs);
  if (getCalendarSource() === "simple-calendar") return _scDate(s)?.display?.date ?? null;
  const cal = game.time.calendar;
  return _foundryDate(cal, cal.timeToComponents(s));
}

/**
 * Just the "HH:MM" clock from the active calendar's components, or null when
 * integration is off / unavailable — keeps the clock-only note display on the
 * same calendar as formatWorldStamp instead of the module's hoursPerDay math.
 */
export function formatWorldClock(secs) {
  if (!isCalendarEnabled()) return null;
  if (secs == null || !Number.isFinite(Number(secs))) return null;
  const s = Number(secs);
  if (getCalendarSource() === "simple-calendar") {
    const d = _scDate(s);
    return d ? `${_pad2(d.hour)}:${_pad2(d.minute)}` : null;
  }
  const c = game.time.calendar.timeToComponents(s);
  return `${_pad2(c.hour)}:${_pad2(c.minute)}`;
}

// ── Basic retrieval helpers (safe wrappers over the native API) ──────────────

/** Foundry's built-in timestamp string, e.g. "1111-02-01 08:00:00", or "" when unavailable. */
export function getTimestamp(secs = game.time?.worldTime) {
  if (!game.time?.calendar?.format) return "";
  return game.time.calendar.format(secs, "timestamp");
}

/** The raw TimeComponents object for a world-time value, or null when unavailable. */
export function getComponents(secs = game.time?.worldTime) {
  if (!game.time?.calendar?.timeToComponents) return null;
  return game.time.calendar.timeToComponents(secs);
}

/** Compact "D-Month-Year" date, e.g. "1-Lymewald-1111", or "" when unavailable. */
export function getDateString(secs = game.time?.worldTime) {
  const cal = game.time?.calendar;
  if (!cal?.timeToComponents) return "";
  const c = cal.timeToComponents(secs);
  const month     = cal.months?.values?.[c.month];
  const monthName = month ? game.i18n.localize(month.name) : `M${c.month + 1}`;
  const year      = c.year + (cal.years?.yearZero ?? 0);
  return `${c.dayOfMonth + 1}-${monthName}-${year}`;
}
