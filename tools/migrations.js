/* ============================================================
   Campaign Master — Migrations
   Run once on ready (GM only). Add new migrations here as
   numbered functions and bump CURRENT_SCHEMA_VERSION.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";

export const CURRENT_SCHEMA_VERSION = 2;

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

// ── Runner ────────────────────────────────────────────────────────────────────

export async function runMigrationsIfNeeded() {
  if (!game.user.isGM) return;
  const stored = game.settings.get(MODULE_ID, "schemaVersion") ?? 0;
  if (stored >= CURRENT_SCHEMA_VERSION) return;

  console.log(`SCM | Migrating schema v${stored} → v${CURRENT_SCHEMA_VERSION}…`);

  if (stored < 1) await _migrate_v1();
  if (stored < 2) await _migrate_v2();

  await game.settings.set(MODULE_ID, "schemaVersion", CURRENT_SCHEMA_VERSION);
  console.log(`SCM | Migration complete. Schema version: ${CURRENT_SCHEMA_VERSION}`);
}
