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

export function getSessions()          { return game.settings.get(MODULE_ID, "sessions") ?? {}; }
export async function saveSessions(s)  { return game.settings.set(MODULE_ID, "sessions", s); }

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
 * Returns sessions for a specific party, sorted newest-first (by worldTimestamp
 * or creation order via id string comparison as a tiebreaker).
 */
export function getSessionsForParty(partyId) {
  const all = getSessions();
  return Object.values(all)
    .filter(s => s.partyId === partyId)
    .sort((a, b) => {
      // Active first, then prep, then completed at the bottom
      const order = { active: 0, prep: 1, completed: 2 };
      const od = (order[a.status] ?? 1) - (order[b.status] ?? 1);
      if (od !== 0) return od;
      // Within same status: most-recent worldTimestamp first
      const ta = a.worldTimestamp ?? -Infinity;
      const tb = b.worldTimestamp ?? -Infinity;
      return tb - ta;
    });
}
