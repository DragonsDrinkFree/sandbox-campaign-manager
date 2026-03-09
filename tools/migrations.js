/* ============================================================
   Campaign Master — Migrations
   Run once on ready (GM only). Add new migrations here as
   numbered functions and bump CURRENT_SCHEMA_VERSION.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";

export const CURRENT_SCHEMA_VERSION = 1;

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
    console.log(`Campaign Master | v1 migration: paintedCells → terrainCells on scene "${scene.name}"`);
  }
}

// ── Runner ────────────────────────────────────────────────────────────────────

export async function runMigrationsIfNeeded() {
  if (!game.user.isGM) return;
  const stored = game.settings.get(MODULE_ID, "schemaVersion") ?? 0;
  if (stored >= CURRENT_SCHEMA_VERSION) return;

  console.log(`Campaign Master | Migrating schema v${stored} → v${CURRENT_SCHEMA_VERSION}…`);

  if (stored < 1) await _migrate_v1();

  await game.settings.set(MODULE_ID, "schemaVersion", CURRENT_SCHEMA_VERSION);
  console.log(`Campaign Master | Migration complete. Schema version: ${CURRENT_SCHEMA_VERSION}`);
}
