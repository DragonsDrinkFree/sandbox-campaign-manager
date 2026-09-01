/* ============================================================
   Campaign Master — Party Manager (data layer)
   Parties are world-scoped settings so they persist across
   all scenes and survive scene switches.

   Party shape:
   {
     id:           string,
     name:         string,
     timestamp:    number | null,   // saved world-time (seconds)
     members:      string[],        // actor IDs
     partyTokenId: string | null,   // single actor ID
     retainers:    { [memberActorId: string]: string[] } | undefined,
                                     // general (non-mount) companion actor IDs,
                                     // keyed by the owning member's actor ID.
     mounts:        { [memberActorId: string]: string[] } | undefined,
                                     // all of a member's mount actor IDs, keyed
                                     // by the owning member's actor ID. Exclusive
                                     // with that member's retainers list.
     primaryMounts: { [memberActorId: string]: string | null } | undefined,
                                     // pointer into mounts[memberActorId] naming
                                     // which one is currently "primary" — NOT a
                                     // separate slot. Promoting a new primary
                                     // just moves the pointer; the old primary
                                     // stays a mount. A legacy party saved before
                                     // `mounts` existed may have only this field
                                     // set (its one value being the sole mount) —
                                     // see _pmMemberMounts in co-party.js. Also
                                     // used as each member's overland fallback
                                     // mount when the party token is Mounted and
                                     // that member has no explicit Movement Mode
                                     // selection — see resolveMemberMovementActor.
     movementModes: { [actorId: string]: string } | undefined,
                                     // per-actor Movement Mode, keyed by member
                                     // OR party-token actor ID. Absent → walking.
                                     // For a member: "walking" or a specific
                                     // mount's actor ID (which mount they're
                                     // riding) — this always wins for that
                                     // member's exploration AND overland
                                     // contribution (resolveMemberMovementActor).
                                     // For the party token: "walking" or
                                     // "mounted" (binary — a token has no mounts
                                     // of its own and its own stats are never
                                     // read for overland; Mounted only widens
                                     // per-member resolution to fall back on
                                     // primaryMounts). Legacy values "standard"
                                     // and "mount" are also still read correctly.
                                     // Use isWalkingMode() below rather than
                                     // comparing against a literal string.
     exploredBonusActive: boolean | undefined,
                                     // party-wide "Toggle Explored" terrain-speed
                                     // bonus. When true, every member's exploration
                                     // movement is scaled by the party-level
                                     // partyConfig.explorationMultiplier. Absent → false.
                                     //
                                     // All of the above are optional and absent
                                     // on parties created before each field
                                     // existed — always read with `?? {}`/`?? "standard"`/`?? false`.
   }
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { formatWorldStamp } from "./calendar.js";

// ── Settings getters ──────────────────────────────────────────────────────────

export function getParties()       { return game.settings.get(MODULE_ID, "parties")      ?? {}; }
export function getActivePartyId() { return game.settings.get(MODULE_ID, "activePartyId") ?? ""; }
export function getPartyConfig()   { return game.settings.get(MODULE_ID, "partyConfig")   ?? {}; }

export function getActiveParty() {
  const id = getActivePartyId();
  return id ? (getParties()[id] ?? null) : null;
}

// ── Settings setters ──────────────────────────────────────────────────────────

export async function saveParties(parties)   { return game.settings.set(MODULE_ID, "parties",      parties); }
export async function saveActivePartyId(id)  { return game.settings.set(MODULE_ID, "activePartyId", id ?? ""); }
export async function savePartyConfig(cfg)   { return game.settings.set(MODULE_ID, "partyConfig",   cfg); }

// ── Helpers ───────────────────────────────────────────────────────────────────

export function newPartyId() { return foundry.utils.randomID(8); }

/**
 * True when a Movement Mode value means "walking" rather than "mounted".
 * Treats missing/legacy values ("", null, undefined, "standard", "walking")
 * as walking, and everything else (legacy "mount", a specific mount's actor
 * ID, or the party token's "mounted" sentinel) as mounted — so old saved
 * data keeps working without a migration step.
 */
export function isWalkingMode(mode) {
  return !mode || mode === "standard" || mode === "walking";
}

/**
 * The actor whose stats should drive memberId's contribution to a movement
 * field: an explicit per-member Movement Mode selection (a mount actor ID)
 * always wins; otherwise, when fallbackToPrimaryMount is set (party token is
 * Mounted), the member's own starred primary mount; otherwise the member's
 * own actor.
 */
export function resolveMemberMovementActor(party, memberId, { fallbackToPrimaryMount = false } = {}) {
  const actor = game.actors.get(memberId);
  if (!actor) return null;
  const mode = party?.movementModes?.[memberId] ?? "walking";
  if (!isWalkingMode(mode)) return game.actors.get(mode) ?? actor;
  if (fallbackToPrimaryMount) {
    const primaryId = party?.primaryMounts?.[memberId];
    const primaryActor = primaryId ? game.actors.get(primaryId) : null;
    if (primaryActor) return primaryActor;
  }
  return actor;
}

/** Deep property read from an Actor document using a dot-path or arithmetic formula.
 *  Formula syntax: wrap each path in parens, use standard operators outside them.
 *  Examples: "(system.movement.walk) / 2"  or  "(system.str) + (system.dex)"
 */
export function getActorStat(actor, path) {
  if (!actor || !path?.trim()) return null;
  const trimmed = path.trim();
  if (/[+\-*/()]/.test(trimmed)) return _evalActorFormula(actor, trimmed);
  const val = foundry.utils.getProperty(actor, trimmed);
  return val ?? null;
}

function _evalActorFormula(actor, formula) {
  const expr = formula.replace(/\(([^)]+)\)/g, (_, p) =>
    Number(foundry.utils.getProperty(actor, p.trim()) ?? 0)
  );
  // Whitelist: digits, operators, parens, decimal point, whitespace only
  if (!/^[\d\s+\-*/.()]+$/.test(expr)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${expr})`)();
    return typeof result === "number" && isFinite(result) ? result : null;
  } catch { return null; }
}

// ── Movement configuration (per actor type) ─────────────────────────────────
// Movement formulas are configured per actor type (Character/NPC/Vehicle/…),
// stored on partyConfig.movementByType. The three reserved movement fields
// below exist for every type; anything else on partyConfig.derivedFields is a
// custom "Derived Resource" (party-level, type-agnostic).

export const MOVEMENT_FIELD_IDS = new Set(["overland", "exploration", "combat"]);
export const MOVEMENT_FIELD_DEFAULTS = [
  { id: "overland",    label: "Overland Movement",    color: "#8899bb", path: "", derivation: "lowest" },
  { id: "exploration", label: "Exploration Movement", color: "#8899bb", path: "", derivation: "lowest" },
  { id: "combat",      label: "Combat Movement",      color: "#8899bb", path: "", derivation: "lowest" },
];

/** All actor subtypes the active system/modules define, minus the internal "base" type, sorted by localized label. */
export function enumerateActorTypes() {
  const base = CONST.BASE_DOCUMENT_TYPE;
  return (Actor.TYPES ?? []).filter(t => t !== base)
    .sort((a, b) => actorTypeLabel(a).localeCompare(actorTypeLabel(b), game.i18n?.lang));
}

/** Localized label for an actor subtype, falling back to the raw type key (mirrors core's createDialog). */
export function actorTypeLabel(type) {
  const key = CONFIG.Actor?.typeLabels?.[type];
  return key && game.i18n?.has(key) ? game.i18n.localize(key) : type;
}

/**
 * The per-actor-type movement map. Returns cfg.movementByType when present;
 * otherwise synthesizes a legacy map from the old Standard derivedFields so
 * pre-migration worlds keep resolving exactly as before.
 */
export function getMovementByType(cfg) {
  return cfg?.movementByType ?? _synthesizeLegacyMovementByType(cfg);
}

// ── LEGACY MOVEMENT MIGRATION fallback — remove in a future patch ────────────
// Before a world has been migrated to movementByType, seed every actor type
// from the old Standard `derivedFields` movement rows so movement resolves
// identically to the pre-per-type behaviour. Delete this function (and its one
// caller in getMovementByType above) once all worlds have migrated.
function _synthesizeLegacyMovementByType(cfg) {
  const legacy = (cfg?.derivedFields ?? []).filter(f => MOVEMENT_FIELD_IDS.has(f.id));
  // The old fixed-max override was party-level (one value applied to every
  // actor), so fold it into every type's per-field override to preserve behaviour.
  const legacyOvr = {
    overland:    { override: !!cfg?.overrideOverland,    max: cfg?.overlandMax    ?? "" },
    exploration: { override: !!cfg?.overrideExploration, max: cfg?.explorationMax ?? "" },
    combat:      { override: !!cfg?.overrideCombat,      max: cfg?.combatMax      ?? "" },
  };
  const fields = MOVEMENT_FIELD_DEFAULTS.map(def => ({
    ...def,
    ...(legacy.find(f => f.id === def.id) ?? {}),
    override: legacyOvr[def.id].override,
    max:      legacyOvr[def.id].max,
  }));
  const map = {};
  for (const type of enumerateActorTypes()) map[type] = { fields: foundry.utils.deepClone(fields) };
  return map;
}
// ── END LEGACY MOVEMENT MIGRATION fallback ───────────────────────────────────

/** A type's movement fields merged over the reserved defaults, preserving order (overland, exploration, combat). */
export function movementFieldsForType(cfg, type) {
  const saved = getMovementByType(cfg)?.[type]?.fields ?? [];
  return MOVEMENT_FIELD_DEFAULTS.map(def => {
    const found = saved.find(f => f.id === def.id);
    return found ? { ...def, ...found } : { ...def };
  });
}

/**
 * Resolve a movement field (overland/exploration/combat) for one actor using
 * that actor's TYPE config. A per-field Fixed-Maximum override (per actor type,
 * per movement type) wins over the derived formula; otherwise the configured
 * attribute path is read off the actor's own sheet. Returns a Number, or null
 * when neither an override nor a path is configured, or the actor is missing.
 */
export function resolveMovementField(cfg, actor, fieldId) {
  if (!actor) return null;
  const field = movementFieldsForType(cfg, actor.type).find(f => f.id === fieldId);
  if (!field) return null;
  if (field.override && field.max) return Number(field.max);
  const path = field.path?.trim();
  if (!path) return null;
  const v = getActorStat(actor, path);
  return v != null ? Number(v) : null;
}

/**
 * A member's resolved value for a movement field: read from whichever actor
 * resolveMemberMovementActor selects (own actor, an explicit mount, or the
 * primary-mount fallback), falling back to the member's own actor when that
 * actor's type has no override/path configured for this field — e.g. a mount
 * whose type was only ever set up for Exploration before Overland became
 * mount-aware. Returns null only when neither actor resolves a value.
 */
export function resolveMemberMovementValue(party, cfg, memberId, fieldId, opts) {
  const ownActor = game.actors.get(memberId);
  if (!ownActor) return null;
  const statActor = resolveMemberMovementActor(party, memberId, opts) ?? ownActor;
  const value = resolveMovementField(cfg, statActor, fieldId);
  if (value != null) return value;
  return statActor.id !== ownActor.id ? resolveMovementField(cfg, ownActor, fieldId) : null;
}

/** Derivation used to aggregate a movement field across the party — from the party-token actor's type config, else "lowest". */
export function aggregationDerivation(cfg, party, fieldId) {
  const tokenActor = party?.partyTokenId ? game.actors.get(party.partyTokenId) : null;
  if (tokenActor) {
    const field = movementFieldsForType(cfg, tokenActor.type).find(f => f.id === fieldId);
    if (field?.derivation) return field.derivation;
  }
  return "lowest";
}

/**
 * Formats world-time seconds into a human-readable string. When calendar
 * integration is enabled (see tools/calendar.js) this yields a proper
 * calendar date like "1 Lymewald 1111, 08:00"; otherwise it falls back to
 * the legacy "Day N, HH:MM" form, which respects the configured hoursPerDay.
 */
export function formatWorldTime(secs) {
  const stamp = formatWorldStamp(secs);
  if (stamp != null) return stamp;
  if (secs == null || !Number.isFinite(Number(secs))) return "—";
  const hpd = game.settings.get(MODULE_ID, "hoursPerDay") ?? 24;
  const spd = hpd * 3600;
  const s   = Math.floor(Math.abs(Number(secs)));
  const min = Math.floor(s / 60) % 60;
  const hr  = Math.floor(s / 3600) % hpd;
  const day = Math.floor(s / spd) + 1;
  return `Day ${day},  ${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Returns a human-readable delta between a party's saved timestamp and the
 * current world time. e.g. "6 Days, 2 Hrs Ahead of World" / "In Sync with World"
 */
export function formatTimeDelta(partyTs, worldTs) {
  if (partyTs == null) return null;
  const delta = partyTs - worldTs;
  if (Math.abs(delta) < 2) return "In Sync with World";
  const abs  = Math.abs(delta);
  const days = Math.floor(abs / 86400);
  const hrs  = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days} Day${days !== 1 ? "s" : ""}`);
  if (hrs  > 0) parts.push(`${hrs} Hr${hrs  !== 1 ? "s" : ""}`);
  if (days === 0 && hrs === 0 && mins > 0) parts.push(`${mins} Min`);
  if (parts.length === 0) parts.push("< 1 Min");
  const dir = delta > 0 ? "Ahead of" : "Behind";
  return `${parts.join(", ")} ${dir} World`;
}
