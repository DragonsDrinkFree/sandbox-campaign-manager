/* ============================================================
   Campaign Master — Calendar Integration
   Optional, GM-toggled layer that turns bare world-time seconds
   into proper calendar dates (month / day / year) for note
   timestamps. Off by default; when off, callers fall back to
   their existing "Day N, HH:MM" formatting.

   Only Foundry V14's native calendar (game.time.calendar) is
   supported today. getCalendarSource() + the switch in
   formatWorldStamp() are the seam where future calendar-module
   integrations (e.g. Simple Calendar) plug in.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";

// ── Enable / source ─────────────────────────────────────────────────────────

/**
 * True only when the GM has enabled calendar integration AND the running
 * Foundry actually exposes the native calendar API. The feature-detect on
 * game.time.calendar.format means enabling this on V13 (where the API doesn't
 * exist) or before the `setup` hook silently no-ops back to legacy formatting.
 */
export function isCalendarEnabled() {
  if (!game.settings.get(MODULE_ID, "calendarEnabled")) return false;
  return !!game.time?.calendar?.format;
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
    // Future calendar-module integrations slot in here, e.g.:
    // case "simple-calendar": return _formatSimpleCalendar(s);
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
  const cal = game.time.calendar;
  return _foundryDate(cal, cal.timeToComponents(Number(secs)));
}

/**
 * Just the "HH:MM" clock from the active calendar's components, or null when
 * integration is off / unavailable — keeps the clock-only note display on the
 * same calendar as formatWorldStamp instead of the module's hoursPerDay math.
 */
export function formatWorldClock(secs) {
  if (!isCalendarEnabled()) return null;
  if (secs == null || !Number.isFinite(Number(secs))) return null;
  const c = game.time.calendar.timeToComponents(Number(secs));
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
