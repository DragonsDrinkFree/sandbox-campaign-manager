/* ============================================================
   Campaign Master — Movement Config Migration  (REMOVABLE)
   ------------------------------------------------------------
   One-time, GM-prompted migration from the legacy Standard/Mount
   movement configuration to the per-actor-type model
   (partyConfig.movementByType). Shown once on load to the primary
   GM via maybePromptMovementMigration() (called from the ready hook
   in sandbox-campaign-manager.js), gated by the world flag
   "movementMigrationPrompted".

   To retire in a future patch, delete: this file; its ready-hook
   call + the "movementMigrationPrompted" setting registration in
   sandbox-campaign-manager.js; and the fenced legacy fallback
   (_synthesizeLegacyMovementByType) in party-manager.js.
   ============================================================ */

import { escHtml } from "./utils.js";
import { MODULE_ID } from "./map-manager.js";
import {
  getPartyConfig, savePartyConfig, enumerateActorTypes, actorTypeLabel,
  MOVEMENT_FIELD_DEFAULTS, MOVEMENT_FIELD_IDS,
} from "./party-manager.js";

/** True when the world still holds legacy Standard/Mount movement config and hasn't been migrated to movementByType yet. */
export function movementMigrationNeeded(cfg) {
  if (cfg?.movementByType) return false;
  const hasLegacyStandard = (cfg?.derivedFields ?? []).some(f => MOVEMENT_FIELD_IDS.has(f.id) && f.path?.trim());
  const hasLegacyMount    = (cfg?.derivedFieldsMount ?? []).some(f => f.path?.trim());
  return hasLegacyStandard || hasLegacyMount;
}

/**
 * One-time, on-load migration wizard. Runs for the primary GM only, once ever
 * (guarded by the `movementMigrationPrompted` world flag), and only when the
 * world actually has legacy Standard/Mount movement data that hasn't been
 * migrated. Dismissing via the window X leaves the flag unset so it re-prompts
 * next load; an explicit Apply or Skip marks it handled.
 */
export async function maybePromptMovementMigration() {
  if (!game.user.isGM) return;
  if (game.users.activeGM?.id !== game.user.id) return;            // only one GM prompts
  if (game.settings.get(MODULE_ID, "movementMigrationPrompted")) return;
  if (!movementMigrationNeeded(getPartyConfig())) return;
  const result = await promptMovementConfigMigration();
  if (result !== null) await game.settings.set(MODULE_ID, "movementMigrationPrompted", true);
}

/**
 * Merge a legacy field list over the reserved movement defaults, folding the
 * legacy party-level fixed-max override (keyed by `ovr[fieldId] = {override, max}`)
 * into each field's new per-field override.
 */
function _seedFields(list, ovr) {
  return MOVEMENT_FIELD_DEFAULTS.map(def => ({
    ...def,
    ...((list ?? []).find(f => f.id === def.id) ?? {}),
    override: ovr?.[def.id]?.override ?? false,
    max:      ovr?.[def.id]?.max ?? "",
  }));
}

/**
 * Prompt the GM to seed each actor type's movement config from the legacy
 * Standard / Mount formulas (or leave it blank), then persist movementByType.
 * Resolves when done (whether migrated or skipped).
 */
export async function promptMovementConfigMigration() {
  const cfg   = getPartyConfig();
  const types = enumerateActorTypes();

  const rows = types.map(type => `
    <div class="cm-mig-row">
      <span class="cm-mig-type">${escHtml(actorTypeLabel(type))}</span>
      <select class="cm-mig-src" data-type="${escHtml(type)}">
        <option value="standard" selected>${game.i18n.localize("CM.MovementMigration.SeedStandard")}</option>
        <option value="mount">${game.i18n.localize("CM.MovementMigration.SeedMount")}</option>
        <option value="blank">${game.i18n.localize("CM.MovementMigration.SeedBlank")}</option>
      </select>
    </div>`).join("");

  const content = `<div class="cm-mig-dialog">
    <p class="cm-mig-intro">${game.i18n.localize("CM.MovementMigration.Intro")}</p>
    <div class="cm-mig-list">${rows}</div>
  </div>`;

  return foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app"],
    window: { title: game.i18n.localize("CM.MovementMigration.Title") },
    position: { width: 420 },
    content,
    rejectClose: false,
    buttons: [
      {
        action: "migrate",
        icon: '<i class="fa-solid fa-arrow-right-arrow-left"></i>',
        label: game.i18n.localize("CM.MovementMigration.Migrate"),
        default: true,
        callback: async (event, button, dialog) => {
          const stdOvr = {
            overland:    { override: !!cfg.overrideOverland,    max: cfg.overlandMax    ?? "" },
            exploration: { override: !!cfg.overrideExploration, max: cfg.explorationMax ?? "" },
            combat:      { override: !!cfg.overrideCombat,      max: cfg.combatMax      ?? "" },
          };
          const mntOvr = {
            overland:    { override: !!cfg.overrideOverlandMount,    max: cfg.overlandMaxMount    ?? "" },
            exploration: { override: !!cfg.overrideExplorationMount, max: cfg.explorationMaxMount ?? "" },
            combat:      { override: !!cfg.overrideCombatMount,      max: cfg.combatMaxMount      ?? "" },
          };
          const movementByType = {};
          for (const sel of dialog.element.querySelectorAll(".cm-mig-src")) {
            const type = sel.dataset.type;
            const src  = sel.value;
            const list = src === "mount" ? cfg.derivedFieldsMount
                       : src === "blank" ? []
                       : cfg.derivedFields;
            const ovr  = src === "mount" ? mntOvr : src === "blank" ? null : stdOvr;
            movementByType[type] = { fields: _seedFields(list, ovr) };
          }
          const existing = getPartyConfig();
          await savePartyConfig({
            ...existing,
            movementByType,
            // Strip the reserved movement rows out of derivedFields — they live
            // in movementByType now; only custom Derived Resources remain here.
            derivedFields: (existing.derivedFields ?? []).filter(f => !MOVEMENT_FIELD_IDS.has(f.id)),
          });
          return true;
        },
      },
      {
        action: "skip",
        icon: '<i class="fa-solid fa-xmark"></i>',
        label: game.i18n.localize("CM.MovementMigration.Skip"),
        callback: () => false,
      },
    ],
  });
}
