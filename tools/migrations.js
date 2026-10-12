/* ============================================================
   Campaign Master — Migrations
   Run once on ready (GM only). Add new migrations here as
   numbered functions and bump CURRENT_SCHEMA_VERSION.
   ============================================================ */

import { MODULE_ID, DEFAULT_FOG_STATES } from "./map-manager.js";
import { migrateEncounterArray } from "./encounter-ui.js";

export const CURRENT_SCHEMA_VERSION = 10;

// ── Migration functions ───────────────────────────────────────────────────────
// Each function migrates from the previous version to the named version.

// v0 → v1: rename paintedCells → terrainCells across all scenes.
// (Previously handled ad-hoc per-scene on canvasReady; consolidated here.)
async function _migrate_v1() {
  for (const scene of game.scenes) {
    const old = scene.getFlag(MODULE_ID, "paintedCells");
    if (!old) continue;
    const hasTerrain = scene.getFlag(MODULE_ID, "terrainCells");
    if (!hasTerrain) await scene.setFlag(MODULE_ID, "terrainCells", old);
    await scene.update({ [`flags.${MODULE_ID}.-=paintedCells`]: null });
    console.log(`SCM | v1 migration: paintedCells → terrainCells on scene "${scene.name}"`);
  }
}

// v1 → v2: encounter entries converted from {type, frequency} to {primary, eventType, tableType}
async function _migrate_v2() {
  function _migrateEncEntry(enc) {
    if ("primary" in enc && "eventType" in enc) return enc;
    const isPrimary  = enc.type === "primary";
    const isSubtable = enc.type === "subtable" || enc.type === "subTable";
    return {
      primary:   isPrimary,
      tableType: "single",
      eventType: isSubtable ? "subtable" : (enc.frequency ?? "daily"),
      uuid:      enc.uuid      ?? "",
      die:       enc.die       ?? "",
      threshold: enc.threshold ?? "",
      checkHour: enc.checkHour ?? 6,
      keyword:   enc.keyword   ?? "",
      ...(enc.override !== undefined ? { override: enc.override } : {}),
    };
  }

  function _migrateEncsArray(encs) {
    if (!Array.isArray(encs)) return encs;
    return encs.map(_migrateEncEntry);
  }

  for (const scene of game.scenes) {
    const updates = {};

    // mapConfig
    const mapConfig = scene.getFlag(MODULE_ID, "mapConfig");
    if (mapConfig?.encounters) {
      updates[`flags.${MODULE_ID}.mapConfig`] = {
        ...mapConfig,
        encounters: _migrateEncsArray(mapConfig.encounters),
      };
    }

    // terrainTypes
    const terrainTypes = scene.getFlag(MODULE_ID, "terrainTypes");
    if (terrainTypes) {
      const updated = {};
      let changed = false;
      for (const [id, terrain] of Object.entries(terrainTypes)) {
        if (terrain?.data?.encounters) {
          updated[id] = { ...terrain, data: { ...terrain.data, encounters: _migrateEncsArray(terrain.data.encounters) } };
          changed = true;
        } else {
          updated[id] = terrain;
        }
      }
      if (changed) updates[`flags.${MODULE_ID}.terrainTypes`] = updated;
    }

    // regions
    const regions = scene.getFlag(MODULE_ID, "regions");
    if (regions) {
      const updated = {};
      let changed = false;
      for (const [id, region] of Object.entries(regions)) {
        if (region?.data?.encounters) {
          updated[id] = { ...region, data: { ...region.data, encounters: _migrateEncsArray(region.data.encounters) } };
          changed = true;
        } else {
          updated[id] = region;
        }
      }
      if (changed) updates[`flags.${MODULE_ID}.regions`] = updated;
    }

    // hexConfigs
    const hexConfigs = scene.getFlag(MODULE_ID, "hexConfigs");
    if (hexConfigs) {
      const updated = {};
      let changed = false;
      for (const [key, hex] of Object.entries(hexConfigs)) {
        if (hex?.encounters) {
          updated[key] = { ...hex, encounters: _migrateEncsArray(hex.encounters) };
          changed = true;
        } else {
          updated[key] = hex;
        }
      }
      if (changed) updates[`flags.${MODULE_ID}.hexConfigs`] = updated;
    }

    if (Object.keys(updates).length) {
      await scene.update(updates);
      console.log(`SCM | v2 migration: encounter entries converted on scene "${scene.name}"`);
    }
  }
}

// v2 → v3: exploration encounter entries converted from {type, trigger} to
// unified {primary, tableType, eventType} shape shared with overland.
async function _migrate_v3() {
  for (const scene of game.scenes) {
    const updates = {};

    // explorationConfig (map-level)
    const cfg = scene.getFlag(MODULE_ID, "explorationConfig");
    if (cfg?.encounters) {
      updates[`flags.${MODULE_ID}.explorationConfig`] = {
        ...cfg,
        encounters: migrateEncounterArray(cfg.encounters),
      };
    }

    // zones
    const zones = scene.getFlag(MODULE_ID, "zones");
    if (zones) {
      const updated = {};
      let changed = false;
      for (const [id, zone] of Object.entries(zones)) {
        if (zone?.encounters) {
          updated[id] = { ...zone, encounters: migrateEncounterArray(zone.encounters) };
          changed = true;
        } else {
          updated[id] = zone;
        }
      }
      if (changed) updates[`flags.${MODULE_ID}.zones`] = updated;
    }

    // rooms (locations)
    const rooms = scene.getFlag(MODULE_ID, "rooms");
    if (rooms) {
      const updated = {};
      let changed = false;
      for (const [id, room] of Object.entries(rooms)) {
        if (room?.encounters) {
          updated[id] = { ...room, encounters: migrateEncounterArray(room.encounters) };
          changed = true;
        } else {
          updated[id] = room;
        }
      }
      if (changed) updates[`flags.${MODULE_ID}.rooms`] = updated;
    }

    if (Object.keys(updates).length) {
      await scene.update(updates);
      console.log(`SCM | v3 migration: exploration encounters unified on scene "${scene.name}"`);
    }
  }
}

// v3 → v4: split the "sessions" world setting into active ("sessions") and
// archive ("sessionsArchive") stores. Completed sessions move to the archive
// so note writes stop re-serializing all campaign history.
async function _migrate_v4() {
  const all = game.settings.get(MODULE_ID, "sessions") ?? {};
  const active  = {};
  const archive = {};
  let moved = 0;
  for (const [id, sess] of Object.entries(all)) {
    // "archived" never shipped as a status but handle it defensively alongside
    // the real terminal status "completed".
    if (sess?.status === "completed" || sess?.status === "archived") {
      archive[id] = sess;
      moved++;
    } else {
      active[id] = sess;
    }
  }
  if (!moved) return;
  const existingArchive = game.settings.get(MODULE_ID, "sessionsArchive") ?? {};
  await game.settings.set(MODULE_ID, "sessionsArchive", { ...existingArchive, ...archive });
  await game.settings.set(MODULE_ID, "sessions", active);
  console.log(`SCM | v4 migration: moved ${moved} completed session(s) to the archive store`);
}

// v4 → v5: party members can now have more than one mount, not just a single
// Primary Mount. Materialize each member's legacy single `primaryMounts`
// value into a real `mounts[memberId]` array, and normalize Movement Mode
// values: "standard" → "walking" everywhere, and a member's "mount" → the
// specific mount actor ID they were riding (their old primaryMounts value —
// the only mount that could have meant), while the party token's "mount" →
// the new binary "mounted" sentinel (a token has no mounts list of its own).
async function _migrate_v5() {
  const parties = game.settings.get(MODULE_ID, "parties") ?? {};
  let changed = false;
  for (const party of Object.values(parties)) {
    const legacyMounts = party.primaryMounts ?? {};
    for (const memberId of party.members ?? []) {
      const legacyMount = legacyMounts[memberId];
      if (legacyMount) {
        party.mounts ??= {};
        if (!party.mounts[memberId]) { party.mounts[memberId] = [legacyMount]; changed = true; }
      }
      const mode = party.movementModes?.[memberId];
      if (mode === "standard") {
        party.movementModes[memberId] = "walking";
        changed = true;
      } else if (mode === "mount") {
        party.movementModes[memberId] = legacyMount ?? "walking";
        changed = true;
      }
    }
    if (party.partyTokenId) {
      const tokenMode = party.movementModes?.[party.partyTokenId];
      if (tokenMode === "standard") { party.movementModes[party.partyTokenId] = "walking";  changed = true; }
      else if (tokenMode === "mount") { party.movementModes[party.partyTokenId] = "mounted"; changed = true; }
    }
  }
  if (changed) {
    await game.settings.set(MODULE_ID, "parties", parties);
    console.log("SCM | v5 migration: normalized party mounts/movement modes");
  }
}

// v5 → v6: Location Status's boolean "fog" checkbox is replaced by a
// reusable "Fog State" (opacity/color/striping) referenced via fogStateId.
// Seed the default Hidden/50%/Revealed states on every scene that has
// statusOptions configured, and convert each status's old boolean into the
// matching seeded state id (fog:true → "hidden", fog:false/unset → "revealed").
// Scenes with no mapConfig.statusOptions yet need no migration — the updated
// DEFAULT_STATUS_OPTIONS fallback already uses the new shape.
async function _migrate_v6() {
  for (const scene of game.scenes) {
    const mapConfig = scene.getFlag(MODULE_ID, "mapConfig");
    if (!Array.isArray(mapConfig?.statusOptions)) continue;
    if (mapConfig.fogStates) continue; // already migrated

    const statusOptions = mapConfig.statusOptions.map(s => {
      const { fog, ...rest } = s;
      return { ...rest, fogStateId: fog ? "hidden" : "revealed" };
    });

    await scene.update({
      [`flags.${MODULE_ID}.mapConfig`]: {
        ...mapConfig,
        fogStates: DEFAULT_FOG_STATES,
        statusOptions,
      },
    });
    console.log(`SCM | v6 migration: fog states introduced on scene "${scene.name}"`);
  }
}

// v6 → v7: the single hard-coded PDF source (config pdfSrc/pdfOffsetEnabled/
// pdfOffset + per-entity pdfPages) becomes the first entry of the new
// "Additional Sources" list. Applies to Overland (mapConfig + hexConfigs) and
// Exploration (explorationConfig + zones + rooms). Pages move under
// entity.sources.pdf.pdfPages; legacy keys are removed with -= deletions.
async function _migrate_v7() {
  const SRC_ID = "pdf";
  const F = `flags.${MODULE_ID}`;

  for (const scene of game.scenes) {
    const update = {};

    const migrateConfig = (key) => {
      const cfg = scene.getFlag(MODULE_ID, key);
      if (!cfg || !("pdfSrc" in cfg || "pdfOffsetEnabled" in cfg || "pdfOffset" in cfg)) return;
      if (cfg.pdfSrc && !Array.isArray(cfg.additionalSources)) {
        update[`${F}.${key}.additionalSources`] = [{
          id: SRC_ID, label: "PDF", type: "pdf",
          pdfSrc: cfg.pdfSrc,
          pdfOffsetEnabled: !!cfg.pdfOffsetEnabled,
          pdfOffset: cfg.pdfOffset ?? 0,
        }];
      }
      for (const k of ["pdfSrc", "pdfOffsetEnabled", "pdfOffset"]) {
        if (k in cfg) update[`${F}.${key}.-=${k}`] = null;
      }
    };

    const migrateEntities = (key) => {
      const map = scene.getFlag(MODULE_ID, key);
      if (!map || typeof map !== "object") return;
      for (const [id, ent] of Object.entries(map)) {
        if (!ent || !("pdfPages" in ent)) continue;
        if (ent.pdfPages) update[`${F}.${key}.${id}.sources.${SRC_ID}.pdfPages`] = ent.pdfPages;
        update[`${F}.${key}.${id}.-=pdfPages`] = null;
      }
    };

    migrateConfig("mapConfig");
    migrateConfig("explorationConfig");
    migrateEntities("hexConfigs");
    migrateEntities("zones");
    migrateEntities("rooms");

    if (!Object.keys(update).length) continue;
    await scene.update(update);
    console.log(`SCM | v7 migration: PDF source moved to Additional Sources on scene "${scene.name}"`);
  }
}

// v7 → v8: tags become scene-level definitions ({ id, name, color, data } in
// the "tagTypes" flag) that can be painted. Sweep every scene for free-text
// tag strings on mapConfig / terrainTypes / regions / hexConfigs, create one
// definition per distinct name (case-insensitive), rewrite Map/Terrain/Region
// tag lists as definition ids, and move each hex's tags into the painted
// "tagCells" layer (which is now the hex-level tag set).
const _V8_TAG_COLORS = [
  "#cc88ff", "#ff8866", "#66ccaa", "#ffcc44", "#66aaff",
  "#ff66aa", "#aacc44", "#44cccc", "#dd9966", "#9999ff",
];

async function _migrate_v8() {
  const F = `flags.${MODULE_ID}`;

  for (const scene of game.scenes) {
    const mapConfig    = scene.getFlag(MODULE_ID, "mapConfig");
    const terrainTypes = scene.getFlag(MODULE_ID, "terrainTypes") ?? {};
    const regions      = scene.getFlag(MODULE_ID, "regions")      ?? {};
    const hexConfigs   = scene.getFlag(MODULE_ID, "hexConfigs")   ?? {};

    const tagTypes = { ...(scene.getFlag(MODULE_ID, "tagTypes") ?? {}) };
    const byName   = new Map(Object.values(tagTypes).map(t => [t.name.toLowerCase(), t.id]));
    let created    = 0;

    // String → definition id. Strings that are already ids of a definition
    // (a re-run after partial migration) pass through unchanged.
    const idFor = (raw) => {
      if (typeof raw !== "string") return null;
      if (tagTypes[raw]) return raw;
      const name = raw.trim();
      if (!name) return null;
      const lc = name.toLowerCase();
      if (byName.has(lc)) return byName.get(lc);
      const id = foundry.utils.randomID(8);
      tagTypes[id] = {
        id, name,
        color: _V8_TAG_COLORS[Object.keys(tagTypes).length % _V8_TAG_COLORS.length],
        data: {},
      };
      byName.set(lc, id);
      created++;
      return id;
    };
    const idsFor = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(idFor).filter(Boolean))];

    const update = {};

    if (Array.isArray(mapConfig?.tags) && mapConfig.tags.length) {
      update[`${F}.mapConfig.tags`] = idsFor(mapConfig.tags);
    }
    for (const [id, t] of Object.entries(terrainTypes)) {
      if (Array.isArray(t?.data?.tags) && t.data.tags.length) {
        update[`${F}.terrainTypes.${id}.data.tags`] = idsFor(t.data.tags);
      }
    }
    for (const [id, r] of Object.entries(regions)) {
      if (Array.isArray(r?.data?.tags) && r.data.tags.length) {
        update[`${F}.regions.${id}.data.tags`] = idsFor(r.data.tags);
      }
    }

    const tagCells = { ...(scene.getFlag(MODULE_ID, "tagCells") ?? {}) };
    let movedHexes = 0;
    for (const [key, hex] of Object.entries(hexConfigs)) {
      if (!hex || !("tags" in hex)) continue;
      const ids = idsFor(hex.tags);
      if (ids.length) {
        tagCells[key] = [...new Set([...(tagCells[key] ?? []), ...ids])];
        movedHexes++;
      }
      update[`${F}.hexConfigs.${key}.-=tags`] = null;
    }
    if (movedHexes) update[`${F}.tagCells`] = tagCells;
    if (created)    update[`${F}.tagTypes`] = tagTypes;

    if (!Object.keys(update).length) continue;
    await scene.update(update);
    console.log(`SCM | v8 migration: ${created} tag definition(s) created, ${movedHexes} hex(es) moved to painted tags on scene "${scene.name}"`);
  }
}

// v8 → v9: the Layers menu (tools/layer-visibility.js) introduced a full
// Players column (Fog / Terrain / Region / Tags). Older worlds could carry
// terrain/region "on" for players from the previous "Players see:" toggles,
// so reset the whole Players column once to the defaults: Fog on, the rest off.
async function _migrate_v9() {
  const defaults = {
    fogVisiblePlayers:     true,
    terrainVisiblePlayers: false,
    regionVisiblePlayers:  false,
    tagVisiblePlayers:     false,
  };
  for (const [key, value] of Object.entries(defaults)) {
    await game.settings.set(MODULE_ID, key, value);
  }
  console.log("SCM | v9 migration: Players layer visibility reset to defaults (Fog on; Terrain/Region/Tags off)");
}

// v9 → v10: the Movement Override effect's "Required at destination" became
// "Create Path" — routes now follow path links recorded while painting
// (tagPaths flag) instead of joining every adjacent same-tag hex. Rename the
// field on every tag effect; paths start empty (repaint roads along their route).
async function _migrate_v10() {
  for (const scene of game.scenes) {
    const tagTypes = scene.getFlag(MODULE_ID, "tagTypes");
    if (!tagTypes) continue;
    const update = {};
    for (const [id, tag] of Object.entries(tagTypes)) {
      const effects = tag?.data?.effects;
      if (!Array.isArray(effects) || !effects.some(e => "requireAtDestination" in (e ?? {}))) continue;
      update[`flags.${MODULE_ID}.tagTypes.${id}.data.effects`] = effects.map(e => {
        if (!e || !("requireAtDestination" in e)) return e;
        const { requireAtDestination, ...rest } = e;
        return { ...rest, createPath: !!requireAtDestination };
      });
    }
    if (!Object.keys(update).length) continue;
    await scene.update(update);
    console.log(`SCM | v10 migration: "Required at destination" → "Create Path" on scene "${scene.name}"`);
  }
}

// ── Runner ────────────────────────────────────────────────────────────────────

export async function runMigrationsIfNeeded() {
  if (!game.user.isGM) return;
  const stored = game.settings.get(MODULE_ID, "schemaVersion") ?? 0;
  if (stored >= CURRENT_SCHEMA_VERSION) return;

  console.log(`SCM | Migrating schema v${stored} → v${CURRENT_SCHEMA_VERSION}…`);

  if (stored < 1) await _migrate_v1();
  if (stored < 2) await _migrate_v2();
  if (stored < 3) await _migrate_v3();
  if (stored < 4) await _migrate_v4();
  if (stored < 5) await _migrate_v5();
  if (stored < 6) await _migrate_v6();
  if (stored < 7) await _migrate_v7();
  if (stored < 8) await _migrate_v8();
  if (stored < 9) await _migrate_v9();
  if (stored < 10) await _migrate_v10();

  await game.settings.set(MODULE_ID, "schemaVersion", CURRENT_SCHEMA_VERSION);
  console.log(`SCM | Migration complete. Schema version: ${CURRENT_SCHEMA_VERSION}`);
}
