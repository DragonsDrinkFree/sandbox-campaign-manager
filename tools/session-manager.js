/* ============================================================
   Campaign Master — Session Manager (data layer)

   Session shape:
   {
     id:             string,
     title:          string,
     partyId:        string,
     status:         "prep" | "active" | "archived",
     dateRan:        string | null,   // real-world date when status → active
     worldTimestamp: number | null,   // Foundry world-time (secs) at session start
     worldDate:      string,          // GM-entered in-world date label
     notes: [
       {
         id:                 string,
         worldTimestampDelta: number | null, // secs elapsed since session start
         tags:               string[],
         text:               string,
       }
     ]
   }
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";

// ── Getters / setters ─────────────────────────────────────────────────────────

// Two stores: "sessions" holds prep/active sessions (all frequent writes land
// here), "sessionsArchive" holds completed ones. Splitting them keeps the cost
// of a note write proportional to the current sessions, not campaign history.

export function getSessions()          { return game.settings.get(MODULE_ID, "sessions") ?? {}; }
export async function saveSessions(s)  { return game.settings.set(MODULE_ID, "sessions", s); }

export function getArchivedSessions()          { return game.settings.get(MODULE_ID, "sessionsArchive") ?? {}; }
export async function saveArchivedSessions(s)  { return game.settings.set(MODULE_ID, "sessionsArchive", s); }

/** Merged view of both stores (active keys win on id collision). Read-only use. */
export function getAllSessions() {
  return { ...getArchivedSessions(), ...getSessions() };
}

/** Look up a single session in either store. */
export function getSessionById(id) {
  return getSessions()[id] ?? getArchivedSessions()[id] ?? null;
}

/**
 * Move a session from the active store to the archive (status → completed).
 * If `record` is given it replaces the stored session wholesale (the complete
 * flow slims the record — notes live on in the generated journal page);
 * otherwise the session moves as-is with status set to "completed".
 */
export async function completeSession(id, record = null) {
  const active = { ...getSessions() };
  const sess   = active[id];
  if (!sess && !record) return;
  delete active[id];
  const archive = { ...getArchivedSessions() };
  archive[id] = record ?? { ...sess, status: "completed" };
  await saveArchivedSessions(archive);
  await saveSessions(active);
}

/** Delete session records by id from whichever store holds them. */
export async function deleteSessionRecords(ids) {
  const idList  = Array.isArray(ids) ? ids : [ids];
  const active  = { ...getSessions() };
  const archive = { ...getArchivedSessions() };
  let activeChanged = false, archiveChanged = false;
  for (const id of idList) {
    if (id in active)  { delete active[id];  activeChanged  = true; }
    if (id in archive) { delete archive[id]; archiveChanged = true; }
  }
  if (activeChanged)  await saveSessions(active);
  if (archiveChanged) await saveArchivedSessions(archive);
}

/**
 * Move a session out of the archive back into the active store (e.g. the GM
 * reopens a completed session). `status` is the new non-completed status.
 */
export async function reopenSession(id, status = "active", patch = {}) {
  const archive = { ...getArchivedSessions() };
  const sess    = archive[id];
  if (!sess) return;
  delete archive[id];
  const active = { ...getSessions() };
  active[id] = { ...sess, ...patch, status };
  await saveSessions(active);
  await saveArchivedSessions(archive);
}

/** Patch fields on a completed (archived) session record in place. */
export async function patchArchivedSession(id, patch = {}) {
  const archive = { ...getArchivedSessions() };
  const cur = archive[id];
  if (!cur) return;
  archive[id] = { ...cur, ...patch };
  await saveArchivedSessions(archive);
}

export function newSessionId() { return foundry.utils.randomID(8); }
export function newNoteId()    { return foundry.utils.randomID(8); }

export const SESSION_STATUSES = ["prep", "active", "completed"];

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Format a seconds-elapsed value into a compact string, e.g. "2d 4h", "45m".
 * Returns "—" if the value is not finite.
 */
export function formatSessionDelta(deltaSecs) {
  if (deltaSecs == null || !Number.isFinite(Number(deltaSecs))) return "—";
  const abs  = Math.abs(Math.floor(Number(deltaSecs)));
  const days = Math.floor(abs / 86400);
  const hrs  = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hrs  > 0) parts.push(`${hrs}h`);
  if (days === 0 && mins > 0) parts.push(`${mins}m`);
  return parts.length ? parts.join(" ") : "< 1m";
}

/**
 * Sessions for a party, ordered for display: active first, then prep, then
 * completed; within a bucket newest real-world session first, oldest last.
 * Falls back to archival/creation order when no timestamp is stored.
 *
 * Note: worldTimestamp is dropped when a session is archived, so it can't be
 * used to order completed sessions — realWorldStart/End (and the date strings)
 * survive archival and are used instead.
 */
export function getSessionsForParty(partyId) {
  const all  = getAllSessions();
  const list = Object.values(all).filter(s => s.partyId === partyId);

  // Stable "newer last" tiebreaker: getAllSessions() yields archived records
  // (in archival order) then active/prep, so a higher index == more recent.
  const seq = new Map(list.map((s, i) => [s.id, i]));

  const bucket = { active: 0, prep: 1, completed: 2 };

  // Real-world ms for a session, or null when nothing usable is stored.
  const stamp = (s) => {
    if (Number.isFinite(s.realWorldStart)) return s.realWorldStart;
    if (Number.isFinite(s.realWorldEnd))   return s.realWorldEnd;
    const d = Date.parse(s.completedAt ?? s.dateRan ?? "");
    return Number.isFinite(d) ? d : null;
  };

  return list.sort((a, b) => {
    const bd = (bucket[a.status] ?? 1) - (bucket[b.status] ?? 1);
    if (bd !== 0) return bd;

    const ta = stamp(a), tb = stamp(b);
    if (ta !== null && tb !== null && ta !== tb) return tb - ta; // newer first
    if (ta !== null && tb === null) return -1;                   // dated before undated
    if (ta === null && tb !== null) return 1;
    return (seq.get(b.id) ?? 0) - (seq.get(a.id) ?? 0);          // newer-created first
  });
}
