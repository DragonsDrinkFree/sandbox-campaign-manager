/* ============================================================
   Campaign Master — Shared constants
   ============================================================

   The module id lives here rather than in map-manager.js so that
   leaf utilities (tools/ui-scale.js, tools/theme.js) can read it
   without importing map-manager.js — which would otherwise create
   an import cycle, since map-manager.js needs the scale helpers.

   map-manager.js re-exports MODULE_ID, so the many existing
   `import { MODULE_ID } from "./map-manager.js"` callers are
   unaffected.
   ============================================================ */

export const MODULE_ID = "sandbox-campaign-manager";
