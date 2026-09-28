/* ============================================================
   Campaign Master — Exploration Map Manager
   Panel UI for exploration/dungeon scenes.
   Manages Zones and Locations (internal flag key: "rooms" for compat).
   Encounter hierarchy: Map → Zone → Location.
   Syncs with linked Journal: Zones category → Zones, Locations category → Locations.
   ============================================================ */

import { MODULE_ID, getSceneSettings, getTagTypes, getTagEncounters } from "./map-manager.js";
import { createTag, deleteTag, editTag, findTagByName, nextTagColor } from "./tags.js";
import { escHtml, makeDraggable, bindCollapsibleSections, safeFromUuid, uid, showInfoPopup, bringToFront, liftAbove, PANEL_SELECTORS } from "./utils.js";
import { anchorRect } from "./ui-scale.js";
import {
  getAdditionalSources, sourcesSectionHtml, bindSourcesSection, readSources,
  entitySourcesHtml, readEntitySources,
} from "./additional-sources.js";
import { getActiveParty, getPartyConfig, aggregationDerivation, resolveMemberMovementValue } from "./party-manager.js";
import {
  EP,
  activatePainting, deactivatePainting,
  setZonesVisible, setLocationsVisible, setTagsVisible,
  clearEntityCells, clearLayerCells, renderExplorationPaint,
} from "./exploration-painter.js";
import {
  makeEncounterRow,
  showAddEncounterDialog,
  readEncounterRows,
  migrateEncounterEntry,
  migrateEncounterArray,
} from "./encounter-ui.js";

// ── Help-popup support (mirrors map-manager-ui.js) ────────────────────────────

const _infoBadge = (id) =>
  `<button type="button" class="cm-info-badge" id="${id}" title="Help"><i class="fa-solid fa-circle-info"></i></button>`;

const _INFO_PANEL = {
  "cm-em-panel-info-btn": `
    <p><strong>Exploration Manager</strong></p>
    <ul>
      <li><strong>Toggles (top icons)</strong> — Toggle GM visibility of zone and location painting, and whether those paints are visible to players.</li>
      <li><strong>Map Config</strong> — Opens the configuration dialog for this Adventure Map (journal, additional sources, encounter tables).</li>
      <li><strong>Zones and Locations</strong> — Created from the journal selected in Map Config. The manager will automatically import any journal pages with a category of <em>Zones</em> or <em>Locations</em>.
        <ul><li><em>Recommended:</em> set up your journal first and use it to import your zones and locations.</li></ul>
      </li>
      <li><strong>Zones</strong> — High-level organizational structures that cover multiple sub-locations (e.g. <em>"Floor 1"</em>, <em>"The Basement"</em>). Areas that have multiple rooms grouped into an overarching theme or sharing an encounter table.</li>
      <li><strong>Locations</strong> — Your adventure's main points of interest: rooms in a dungeon, areas on the surface — the places that get individual descriptions as players move through them.</li>
      <li><strong>Tags</strong> — Freeform fields you paint over any part of the map (e.g. <em>"Darkness"</em>, <em>"Flooded"</em>). Unlike zones and locations, tags can overlap each other — one spot can carry several tags. Give a tag a <em>Movement Override</em> effect (edit it) to make its field cost more or less movement for chosen movement types; where two such fields overlap, the GM picks which applies.</li>
      <li><strong>Paint Tools</strong> — Paint different shapes on the map using a Zone, Location or Tag as the selected "color".
        <ul>
          <li>By default different zones, and different locations, share a color — same color does <em>not</em> mean same entity.</li>
          <li>Zones, Locations and Tags can overlay each other. Multiple zones, or multiple locations, cannot overlap; multiple tags can.</li>
          <li>Erasing with a tag selected removes only that tag; tags stay on the tag layer until erased.</li>
        </ul>
      </li>
      <li><strong>Clears</strong>
        <ul>
          <li><strong>Clear Entity</strong> — Clears all painted instances of the selected zone, location or tag, and only that selection.</li>
          <li><strong>Clear Layer</strong> — Opens a dialog to choose Zones, Locations or Tags and clears all of the selected layer. Use as a hard reset for the map.</li>
        </ul>
      </li>
      <li><strong>Overwrite</strong> — When enabled, painting a location or zone can overwrite an already painted section. (Tags always stack, so this doesn't apply to them.)</li>
      <li><strong>Level</strong> — Displays the Foundry V14 map <em>level</em> currently selected for painting.
        <ul><li><em>Note:</em> this tool does not currently support painting on multiple levels at once — informational only.</li></ul>
      </li>
    </ul>`,
};

const _INFO_DIALOG = {
  "em-cfg-journal-info-btn": `
    <p><strong>Exploration Journal</strong></p>
    <ul>
      <li><strong>Journal UUID</strong> — Select the journal to be used for details about this map.
        <ul><li><em>Note:</em> this module organizes information using Journal <em>Categories</em>. The categories used are <strong>Zones</strong> and <strong>Locations</strong>. These are not created automatically — they must be configured from the Foundry journal first.</li></ul>
      </li>
      <li><strong>Additional Sources</strong> — Extra Journal or PDF sources for this map. Each one adds its own tab to the Campaign Overview's Location tab. Each Zone or Location can link a page (Journal) or set page ranges (PDF) in its own configuration, or from that tab as players explore.</li>
      <li><strong>Encounter Tables</strong> — Link encounter Rollable Tables and set encounter roll rules at the map level.</li>
    </ul>`,
};

// ── Panel lifecycle hook IDs ──────────────────────────────────────────────────

let _dirtyHookId       = null;
let _canvasReadyHookId = null;

function _updatePaintStatus(panel, dirty) {
  const dot  = panel.querySelector("#cm-em-paint-dot");
  const text = panel.querySelector("#cm-em-paint-status-text");
  if (!dot || !text) return;
  dot.className  = `cm-em-paint-dot ${dirty ? "cm-em-paint-dot--dirty" : "cm-em-paint-dot--clean"}`;
  text.textContent = dirty ? "Unsaved changes" : "Synced";
}

// ── Scene flag helpers ─────────────────────────────────────────────────────────

function _getFlag(key, def) {
  return canvas.scene?.getFlag(MODULE_ID, key) ?? def;
}

async function _setFlag(key, val) {
  return canvas.scene?.setFlag(MODULE_ID, key, val);
}

export function getZones()             { return _getFlag("zones",             {}); }
export function getRooms()             { return _getFlag("rooms",             {}); }  // "rooms" flag = Locations
export function getZoneCells()         { return _getFlag("zoneCells",         {}); }
export function getRoomCells()         { return _getFlag("roomCells",         {}); }
export function getExplorationConfig() { return _getFlag("explorationConfig", {}); }

/**
 * Save zones using flat dotted-key updates so Foundry's recursive mergeObject
 * actually removes deleted entries (via the "-=" deletion prefix).
 * Plain setFlag() only merges nested objects, leaving deleted keys behind.
 */
async function _saveZones(zones) {
  if (!canvas.scene) return;
  const current = canvas.scene.getFlag(MODULE_ID, "zones") ?? {};
  const update  = {};
  for (const id of Object.keys(current)) {
    if (!(id in zones)) update[`flags.${MODULE_ID}.zones.-=${id}`] = null;
  }
  for (const [id, val] of Object.entries(zones)) {
    update[`flags.${MODULE_ID}.zones.${id}`] = val;
  }
  if (Object.keys(update).length) return canvas.scene.update(update);
}

async function _saveRooms(rooms) {
  if (!canvas.scene) return;
  const current = canvas.scene.getFlag(MODULE_ID, "rooms") ?? {};
  const update  = {};
  for (const id of Object.keys(current)) {
    if (!(id in rooms)) update[`flags.${MODULE_ID}.rooms.-=${id}`] = null;
  }
  for (const [id, val] of Object.entries(rooms)) {
    update[`flags.${MODULE_ID}.rooms.${id}`] = val;
  }
  if (Object.keys(update).length) return canvas.scene.update(update);
}

async function _saveExplConfig(cfg) { return _setFlag("explorationConfig", cfg); }

// _uid / _esc → imported from utils.js as uid / escHtml

// ── Encounter resolution helpers ───────────────────────────────────────────────

/** Migrate + tag every entry with the level it came from. */
function _encsFrom(cfg, level) {
  const arr = migrateEncounterArray(cfg?.encounters ?? []);
  // Do NOT alias `frequency` to eventType here — `frequency` is the numeric
  // "every N turns" multiplier the per-turn roller reads. Overwriting it with
  // the string made `currentTurn % freq` NaN, so per-turn never fired.
  return arr.map(e => ({ ...e, inheritedFrom: e.inheritedFrom ?? level }));
}

function _findPrimary(encounters = []) {
  return encounters.find(e => e.primary === true) ?? null;
}

export function getZoneInheritedPrimary(zoneId) {
  return _findPrimary(_encsFrom(getExplorationConfig(), "Map")) ?? null;
}

export function getRoomInheritedPrimary(zoneId, roomId) {
  const zone = zoneId ? getZones()[zoneId] : null;
  if (zone) {
    const zp = _findPrimary(_encsFrom(zone, zone.name ?? "Zone"));
    if (zp) return { primary: zp, from: zone.name ?? "Zone" };
  }
  const mp = _findPrimary(_encsFrom(getExplorationConfig(), "Map"));
  if (mp) return { primary: mp, from: "Map" };
  return null;
}

/**
 * Returns the fully resolved encounter config for a given zone+location pair.
 * Precedence: Location primary → Zone primary → Map primary.
 * `tagIds` (tags painted at the token's position) add their Encounter Table
 * effects as secondaries / sub-tables.
 */
export function getResolvedExplorationConfig(zoneId, roomId, tagIds = []) {
  const mapCfg = getExplorationConfig();
  const zone   = zoneId ? getZones()[zoneId] : null;
  const room   = roomId ? getRooms()[roomId] : null;

  const mapEncs  = _encsFrom(mapCfg, "Map");
  const zoneEncs = zone ? _encsFrom(zone, zone.name ?? "Zone") : [];
  const roomEncs = room ? _encsFrom(room, room.name ?? "Location") : [];

  let primary = _findPrimary(mapEncs);
  const zp = _findPrimary(zoneEncs); if (zp) primary = zp;
  const rp = _findPrimary(roomEncs); if (rp) primary = rp;

  const isSubtable  = e => e.eventType === "subtable";
  const isSecondary = e => e.primary !== true && e.eventType !== "subtable";

  const tagEncs     = getTagEncounters(tagIds);
  const secondaries = [...mapEncs, ...zoneEncs, ...roomEncs, ...tagEncs].filter(isSecondary);
  const subtables   = [...mapEncs, ...zoneEncs, ...roomEncs, ...tagEncs].filter(isSubtable);

  return { primary, secondaries, subtables };
}

/**
 * Returns "tracked" when the scene's exploration movement limit is set to tracked,
 * "untracked" otherwise.
 */
export function getExplorationMovementType() {
  const ss = getSceneSettings();
  return (ss.enabled && ss.sceneType === "exploration" && ss.explorationMovementLimits === "tracked")
    ? "tracked" : "untracked";
}

// ── Exploration Movement Cache ─────────────────────────────────────────────────
// In-memory cache: actorId → { used: number, max: number, warned: boolean }
// Persistent store: actor flag "explorationMovement" { used, warned }
// Cache is cleared on canvasReady; max is resolved fresh from actor data each scene.

const _explorationMovementCache = new Map();

// ── Combat mode state ─────────────────────────────────────────────────────────

let _combatMode = false;

export function isInCombatMode() { return _combatMode; }

export function setCombatMode(active) {
  if (_combatMode === active) return;
  _combatMode = active;
  Hooks.callAll("cm:combatModeChanged", active);
}

export function clearExplorationMovementCache() {
  _explorationMovementCache.clear();
}

/**
 * Force a fresh max lookup for one actor (e.g. after their Movement Mode
 * changes). resolveExplMax only recomputes when entry.max === 0, so a mode
 * switch would otherwise keep reading the pre-switch cached value until the
 * whole cache is cleared. Keeps used/warned intact — only the max resets.
 */
export function invalidateExplMax(actorId) {
  const entry = _explorationMovementCache.get(actorId);
  if (entry) entry.max = 0;
}

// When the GM writes updated flag data (e.g. turn reset), sync every client's cache
// so preUpdateToken sees the correct used/warned values without a scene reload.
Hooks.on("updateActor", (actor, changes) => {
  const mv = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.explorationMovement`);
  if (!mv || typeof mv !== "object") return;
  const existing = _explorationMovementCache.get(actor.id);
  if (!existing) return; // not yet cached — will load fresh from flag on next access
  if (mv.used    !== undefined) existing.used    = mv.used;
  if (mv.warned  !== undefined) existing.warned  = mv.warned;
});

export function getExplMovementEntry(actorId) {
  if (!_explorationMovementCache.has(actorId)) {
    const stored = game.actors.get(actorId)?.getFlag(MODULE_ID, "explorationMovement") ?? {};
    _explorationMovementCache.set(actorId, { used: stored.used ?? 0, max: 0, warned: stored.warned ?? false });
  }
  return _explorationMovementCache.get(actorId);
}

export async function setExplMovementEntry(actorId, data) {
  _explorationMovementCache.set(actorId, data);
  await game.actors.get(actorId)?.setFlag(MODULE_ID, "explorationMovement", { used: data.used, warned: data.warned });
}

function _getExplMax(actor) {
  if (!actor) return 0;
  const cfg   = getPartyConfig();
  const party = getActiveParty();
  // resolveMemberMovementValue decides WHICH actor drives the stat (an
  // explicit Movement Mode selection, or the actor itself when walking),
  // falling back to the actor's own formula if the mount's type has no
  // exploration value configured.
  let base = resolveMemberMovementValue(party, cfg, actor.id, "exploration") ?? 0;
  // "Previously Explored" terrain bonus — a party-wide toggle that scales the
  // budget on top of whatever base resolved above (override or derived). The
  // matching `used` value is scaled once at toggle time (see
  // _pmToggleExploredBonus in co-party.js), so remaining stays proportional.
  if (party?.exploredBonusActive) {
    const multiplier = Number(cfg.explorationMultiplier) || 1;
    base *= multiplier;
  }
  return base;
}

/**
 * Display-only rounding for an exploration-movement distance. On gridless
 * scenes measurePath()/measureMovementPath() return continuous floats (e.g.
 * 20.22342790980234); the underlying values keep full precision for cap/clamp
 * math (see deductExplMovement, preUpdateToken's hard-cap check) — this is
 * only for turning a distance into text.
 */
export function fmtExplDist(n) {
  return Math.round(n);
}

export function resolveExplMax(actorId) {
  const entry = getExplMovementEntry(actorId);
  if (entry.max === 0) {
    const actor = game.actors.get(actorId);
    entry.max = _getExplMax(actor);
  }
  return entry;
}

/**
 * Deduct dist from an actor's exploration movement on ALL clients.
 * Flag persistence is restricted to the GM so only one client writes to the database.
 */
export function deductExplMovement(actorId, dist) {
  const entry = resolveExplMax(actorId);
  entry.used = entry.max > 0 ? Math.min(entry.max, entry.used + dist) : entry.used + dist;
  _explorationMovementCache.set(actorId, entry);
  if (game.user.isGM) {
    game.actors.get(actorId)
      ?.setFlag(MODULE_ID, "explorationMovement", { used: entry.used, warned: entry.warned })
      .catch(() => {});
  }
}

function _derive(values, mode) {
  if (!values.length) return 0;
  if (mode === "lowest")  return Math.min(...values);
  if (mode === "max")     return Math.max(...values);
  if (mode === "total")   return values.reduce((a, b) => a + b, 0);
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

export function getPartyExplorationStats(party) {
  if (!party) return { max: 0, used: 0, mode: "lowest", members: [] };
  const cfg = getPartyConfig();
  const mode = aggregationDerivation(cfg, party, "exploration");

  const members = (party.members ?? []).map(id => {
    const actor = game.actors.get(id);
    const max   = _getExplMax(actor);
    const entry = actor ? resolveExplMax(id) : { used: 0, max };
    return { name: actor?.name ?? "?", used: entry.used, max };
  });

  // Each member's max already reflects its actor-type override (via _getExplMax
  // → resolveMemberMovementValue); aggregate them by the party-token type's derivation.
  const maxes = members.map(m => m.max).filter(v => v > 0);
  const partyMax = maxes.length ? _derive(maxes, mode) : 0;
  // Party "used" is always the highest individual usage — one member moving
  // far advances the whole party's frontier regardless of derivation mode.
  const partyUsed = members.length ? Math.max(...members.map(m => m.used)) : 0;
  const remaining = Math.max(0, partyMax - partyUsed);

  return { max: partyMax, used: partyUsed, remaining, mode, members };
}

/**
 * Party-token exploration budget: the party moves only as far as its most
 * constrained member. Smallest per-member remaining across members that have a
 * configured exploration speed, plus that member's max and name.
 * { remaining: Infinity, max: 0, limiting: null } when no member has a speed
 * configured (→ no gate, same as an unconfigured individual token).
 */
export function getPartyTokenExplBudget(party) {
  const capped = getPartyExplorationStats(party).members.filter(m => m.max > 0);
  if (!capped.length) return { remaining: Infinity, max: 0, limiting: null };
  let lim = capped[0];
  for (const m of capped) if ((m.max - m.used) < (lim.max - lim.used)) lim = m;
  return { remaining: Math.max(0, lim.max - lim.used), max: lim.max, limiting: lim.name };
}

export async function syncExplorationTurnStart() {
  if (!game.user.isGM) return;
  if (!game.ready) return;   // world-level settings writes are not allowed before ready
  const current = game.settings.get(MODULE_ID, "explorationTurnStart") ?? 0;
  if (current === 0) {
    await game.settings.set(MODULE_ID, "explorationTurnStart", game.time.worldTime);
  }
}

export async function onUpdateWorldTimeExploration(worldTime) {
  if (!game.user.isGM) return;
  if (getExplorationMovementType() !== "tracked") return;

  const turnSeconds  = (game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10) * 60;
  let   turnStart    = game.settings.get(MODULE_ID, "explorationTurnStart") ?? 0;

  // If the anchor is in the future (world time was rewound or jumped back),
  // re-anchor to the current worldTime so forward turns count again. Without
  // this, turnsElapsed stays negative until the user advances past the old
  // anchor — meaning movement never resets across reloads.
  if (turnStart > worldTime) {
    turnStart = worldTime;
    await game.settings.set(MODULE_ID, "explorationTurnStart", turnStart);
    return;
  }

  const turnsElapsed = Math.floor((worldTime - turnStart) / turnSeconds);
  if (turnsElapsed <= 0) return;

  turnStart += turnsElapsed * turnSeconds;
  await game.settings.set(MODULE_ID, "explorationTurnStart", turnStart);

  const party = getActiveParty();
  for (const id of party?.members ?? []) {
    const entry = getExplMovementEntry(id);
    entry.used   = 0;
    entry.warned = false;
    await setExplMovementEntry(id, entry);
  }

  Hooks.callAll("cm:explorationMovementChanged");

  ChatMessage.create({
    content: game.i18n.localize("CM.ExplorationMovement.ResetLabel"),
    whisper: ChatMessage.getWhisperRecipients("GM"),
    speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
  });
}

// ── Journal integration helpers ────────────────────────────────────────────────

function _getLinkedJournal() {
  const cfg = getExplorationConfig();
  if (!cfg.journalId) return null;
  return safeFromUuid(cfg.journalId);
}

/** Ensures a journal category with the given name exists; returns its _id. */
async function _ensureJournalCategory(journal, categoryName) {
  const cats = journal.categories ?? [];
  const existing = cats.find(c => c.name === categoryName);
  if (existing) return existing._id;

  const raw = journal.toObject();
  const existingCats = raw.categories ?? [];
  const newId = foundry.utils.randomID();
  const newCat = {
    _id: newId,
    name: categoryName,
    sort: (existingCats.length + 1) * 100000,
    flags: {},
  };
  await journal.update({ categories: [...existingCats, newCat] });
  const liveJournal = game.journal.get(journal.id);
  return liveJournal?.categories?.find(c => c.name === categoryName)?._id ?? newId;
}

/** Creates a new text page in the given journal under the given category. */
async function _createJournalPage(journal, categoryId, name) {
  if (!journal || !categoryId) return null;
  try {
    return await JournalEntryPage.create({
      name,
      type: "text",
      category: categoryId,
      text: { format: 1, content: "" },
      title: { show: true, level: 1 },
      ownership: { default: -1 },
    }, { parent: journal });
  } catch(e) {
    console.warn("CM | Failed to create journal page:", e);
    return null;
  }
}

/** Opens the linked journal page in Foundry's journal sheet. */
async function _openJournalPage(journalPageId) {
  if (!journalPageId) return;
  const journal = _getLinkedJournal();
  if (!journal) { ui.notifications.warn("No journal linked to this scene."); return; }
  const page = journal.pages.get(journalPageId);
  if (!page) { ui.notifications.warn("Journal page not found."); return; }
  journal.sheet.render(true, { pageId: page.id });
}

/**
 * Reads the linked journal's Zones and Locations categories and creates
 * any missing zone/location entries in the scene flags.
 * After syncing in, detects orphaned manager entries (no linked journal page)
 * and prompts the user to link or delete them.
 */
async function _syncFromJournal(panel) {
  const journal = _getLinkedJournal();
  if (!journal) return;

  const cats         = journal.categories ?? [];
  const zonesCat     = cats.find(c => c.name === "Zones");
  const locationsCat = cats.find(c => c.name === "Locations");

  let zonesChanged = false;
  let roomsChanged = false;

  // Step 1 — Pull new journal pages into the manager
  if (zonesCat) {
    const pages = journal.pages.contents.filter(p => p.category === zonesCat._id);
    const zones = foundry.utils.deepClone(getZones());
    for (const page of pages) {
      if (!Object.values(zones).find(z => z.journalPageId === page.id)) {
        zones[uid()] = { name: page.name, color: "#6688aa", encounters: [], journalPageId: page.id };
        zonesChanged = true;
      }
    }
    if (zonesChanged) await _saveZones(zones);
  }

  if (locationsCat) {
    const pages = journal.pages.contents.filter(p => p.category === locationsCat._id);
    const rooms = foundry.utils.deepClone(getRooms());
    for (const page of pages) {
      if (!Object.values(rooms).find(r => r.journalPageId === page.id)) {
        rooms[uid()] = { name: page.name, color: "#aa8866", encounters: [], journalPageId: page.id };
        roomsChanged = true;
      }
    }
    if (roomsChanged) await _saveRooms(rooms);
  }

  if (panel) _refreshAll(panel);

  // Step 2 — Find manager entries not linked to any journal page
  const validPageIds = new Set(journal.pages.contents.map(p => p.id));

  const orphanZones = Object.entries(getZones()).filter(([, z]) =>
    !z.journalPageId || !validPageIds.has(z.journalPageId)
  );
  const orphanRooms = Object.entries(getRooms()).filter(([, r]) =>
    !r.journalPageId || !validPageIds.has(r.journalPageId)
  );

  if (orphanZones.length || orphanRooms.length) {
    _promptOrphanedEntries(panel, orphanZones, orphanRooms, journal, zonesCat, locationsCat);
  }
}

/**
 * Shows a dialog listing manager entries that have no linked journal page,
 * letting the user choose to link each (create a journal page) or delete it.
 */
function _promptOrphanedEntries(panel, orphanZones, orphanRooms, journal, zonesCat, locationsCat) {
  const makeRows = (entries, type) => entries.map(([id, entry]) => `
    <label class="cm-orphan-row">
      <input type="checkbox" class="cm-orphan-check" data-id="${id}" data-type="${type}" checked>
      <span class="cm-orphan-name">${escHtml(entry.name)}</span>
      <span class="cm-orphan-tag">${type === "zone" ? "Zone" : "Location"}</span>
    </label>`).join("");

  const hasZones = orphanZones.length > 0;
  const hasRooms = orphanRooms.length > 0;
  const label    = hasZones && hasRooms ? "Zones and Locations" : hasZones ? "Zones" : "Locations";

  new Dialog({
    title: "Unlinked Entries Found",
    content: `
      <div class="cm-orphan-dialog">
        <p class="cm-orphan-intro">The following <strong>${label}</strong> were found in the
          Exploration Manager that are not linked to the journal. Check the ones you'd like to
          link now. Unchecked entries will be deleted.</p>
        <div class="cm-orphan-list">
          ${makeRows(orphanZones, "zone")}
          ${makeRows(orphanRooms, "location")}
        </div>
      </div>`,
    buttons: {
      apply: {
        icon: '<i class="fa-solid fa-check"></i>', label: "Apply",
        callback: async (jqHtml) => {
          const el      = jqHtml[0] ?? jqHtml;
          const checked = [...el.querySelectorAll(".cm-orphan-check:checked")];
          const unchecked = [...el.querySelectorAll(".cm-orphan-check:not(:checked)")];

          const zones = foundry.utils.deepClone(getZones());
          const rooms = foundry.utils.deepClone(getRooms());

          // Link checked entries → create journal pages
          for (const cb of checked) {
            const { id, type } = cb.dataset;
            if (type === "zone" && zones[id]) {
              const catId = zonesCat?._id ?? await _ensureJournalCategory(journal, "Zones");
              const page  = await _createJournalPage(journal, catId, zones[id].name);
              if (page) zones[id].journalPageId = page.id;
            } else if (type === "location" && rooms[id]) {
              const catId = locationsCat?._id ?? await _ensureJournalCategory(journal, "Locations");
              const page  = await _createJournalPage(journal, catId, rooms[id].name);
              if (page) rooms[id].journalPageId = page.id;
            }
          }

          // Delete unchecked entries
          for (const cb of unchecked) {
            const { id, type } = cb.dataset;
            if (type === "zone") delete zones[id];
            else if (type === "location") delete rooms[id];
          }

          await _saveZones(zones);
          await _saveRooms(rooms);
          if (panel) _refreshAll(panel);
        },
      },
      keep: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Keep All" },
    },
    default: "apply",
  }, { width: 420, classes: ["dialog", "cm-dark-dialog"] }).render(true);
}

// ── Open / Close ──────────────────────────────────────────────────────────────

export function toggleExplorationManagerUI() {
  const existing = document.getElementById("cm-exploration-manager");
  if (existing) { existing.remove(); return; }
  _buildPanel();
}

export function closeExplorationManagerUI() {
  document.getElementById("cm-exploration-manager")?.remove();
  if (_dirtyHookId !== null) {
    Hooks.off("cmEPDirtyChanged", _dirtyHookId);
    _dirtyHookId = null;
  }
  if (_canvasReadyHookId !== null) {
    Hooks.off("canvasReady", _canvasReadyHookId);
    _canvasReadyHookId = null;
  }
  deactivatePainting();
}

// ── Build panel ───────────────────────────────────────────────────────────────

function _buildPanel() {
  const panel = document.createElement("div");
  panel.id = "cm-exploration-manager";
  panel.innerHTML = _panelHTML();
  document.body.appendChild(panel);

  const saved = game.settings.get(MODULE_ID, "explorationManagerPos") ?? {};
  panel.style.left = `${saved.left ?? 140}px`;
  panel.style.top  = `${saved.top  ?? 80}px`;

  makeDraggable(panel, panel.querySelector(".cm-panel-header"), {
    defaultX: 140, defaultY: 80,
    onEnd: (pos) => game.settings.set(MODULE_ID, "explorationManagerPos", pos).catch(() => {}),
  });
  _bindEvents(panel);
  _refreshAll(panel);
  bringToFront(panel, PANEL_SELECTORS);
  _syncFromJournal(panel);  // async — updates after any new journal pages are found
  activatePainting();

  // Show current dirty state and keep indicator live.
  _updatePaintStatus(panel, EP._dirty);
  _dirtyHookId = Hooks.on("cmEPDirtyChanged", (dirty) => {
    _updatePaintStatus(panel, dirty);
  });

  // Refresh panel content and re-activate painting whenever the scene changes.
  _canvasReadyHookId = Hooks.on("canvasReady", () => {
    const p = document.getElementById("cm-exploration-manager");
    if (!p) return;
    _refreshAll(p);
    _syncFromJournal(p);
    activatePainting();
    _updatePaintStatus(p, EP._dirty);
    // Sync all header visibility buttons to the new scene's saved state.
    const zBtn  = p.querySelector("#cm-em-zones-vis");
    const lBtn  = p.querySelector("#cm-em-locs-vis");
    const tBtn  = p.querySelector("#cm-em-tags-vis");
    const pvBtn = p.querySelector("#cm-em-players-vis");
    if (zBtn)  zBtn.classList.toggle("active",  EP.zonesVisible);
    if (lBtn)  lBtn.classList.toggle("active",  EP.locationsVisible);
    if (tBtn)  tBtn.classList.toggle("active",  EP.tagsVisible);
    if (pvBtn) {
      const on = canvas.scene?.getFlag(MODULE_ID, "explorationPaintVisibleToPlayers") ?? false;
      pvBtn.classList.toggle("active", on);
      pvBtn.title = on ? "Hide overlay from players" : "Show overlay to players (currently hidden)";
    }
  });
}

// ── HTML ──────────────────────────────────────────────────────────────────────

function _panelHTML() {
  const zonesOn = EP.zonesVisible;
  const locsOn  = EP.locationsVisible;
  const tagsOn  = EP.tagsVisible;
  return `
    <div class="cm-panel-header">
      <span><i class="fa-solid fa-dungeon"></i> Exploration Manager</span>
      <div class="cm-header-actions">
        <button id="cm-em-zones-vis" class="${zonesOn ? "active" : ""}" title="Toggle zone layer visibility">
          <i class="fa-solid fa-layer-group"></i>
        </button>
        <button id="cm-em-locs-vis" class="${locsOn ? "active" : ""}" title="Toggle location layer visibility">
          <i class="fa-solid fa-location-dot"></i>
        </button>
        <button id="cm-em-tags-vis" class="${tagsOn ? "active" : ""}" title="Toggle tag layer visibility">
          <i class="fa-solid fa-tags"></i>
        </button>
        <button id="cm-em-players-vis" title="Show overlay to players (currently hidden)">
          <i class="fa-solid fa-eye"></i>
        </button>
        <button id="cm-em-close" title="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
    </div>

    <div class="cm-panel-tabs">
      <button class="cm-panel-tab active" data-tab="configure">Manage</button>
      <button class="cm-panel-tab" data-tab="import-export">Import / Export</button>
    </div>

    <div class="cm-panel-tab-body" id="cm-em-tab-configure">
      ${_configureTabHTML()}
    </div>

    <div class="cm-panel-tab-body" id="cm-em-tab-import-export" style="display:none">
      ${_importExportTabHTML()}
    </div>`;
}

function _configureTabHTML() {
  return `
    <!-- ── Paint sync status ── -->
    <div class="cm-em-paint-status" id="cm-em-paint-status">
      <span class="cm-em-paint-dot cm-em-paint-dot--clean" id="cm-em-paint-dot"></span>
      <span class="cm-em-paint-status-text" id="cm-em-paint-status-text">Synced</span>
    </div>

    <!-- ── Map Config ── -->
    <div class="cm-map-config-row">
      <button id="cm-em-map-config-btn" class="cm-map-config-btn">
        <i class="fa-solid fa-gear"></i> Map Config
      </button>
      ${_infoBadge("cm-em-panel-info-btn")}
    </div>

    <!-- ── Zones Section ── -->
    <div class="cm-em-section" id="cm-em-zones-section">
      <div class="cm-em-section-header" role="button" tabindex="0" data-collapse-target="cm-em-zones-body">
        <button class="cm-em-section-toggle" data-target="cm-em-zones-body" title="Toggle zones">
          <i class="fa-solid fa-chevron-down"></i>
        </button>
        <span class="cm-em-section-title">Zones</span>
        <span class="cm-em-section-count" id="cm-em-zone-count">0</span>
      </div>
      <div class="cm-em-section-body" id="cm-em-zones-body">
        <div class="cm-em-filter-row">
          <i class="fa-solid fa-magnifying-glass cm-em-filter-icon"></i>
          <input type="text" class="cm-em-filter-input" id="cm-em-zone-filter" placeholder="Filter zones…">
        </div>
        <div class="cm-type-list cm-em-scrollable-list" id="cm-em-zone-list"></div>
        <div class="cm-add-row">
          <input type="text"  id="cm-em-zone-name"  placeholder="New zone…">
          <input type="color" id="cm-em-zone-color" value="#6688aa">
          <button id="cm-em-zone-add" title="Add zone"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    </div>

    <!-- ── Locations Section ── -->
    <div class="cm-em-section" id="cm-em-locations-section">
      <div class="cm-em-section-header" role="button" tabindex="0" data-collapse-target="cm-em-locations-body">
        <button class="cm-em-section-toggle" data-target="cm-em-locations-body" title="Toggle locations">
          <i class="fa-solid fa-chevron-down"></i>
        </button>
        <span class="cm-em-section-title">Locations</span>
        <span class="cm-em-section-count" id="cm-em-location-count">0</span>
      </div>
      <div class="cm-em-section-body" id="cm-em-locations-body">
        <div class="cm-em-filter-row">
          <i class="fa-solid fa-magnifying-glass cm-em-filter-icon"></i>
          <input type="text" class="cm-em-filter-input" id="cm-em-location-filter" placeholder="Filter locations…">
        </div>
        <div class="cm-type-list cm-em-scrollable-list" id="cm-em-room-list"></div>
        <div class="cm-add-row">
          <input type="text"  id="cm-em-room-name"  placeholder="New location…">
          <input type="color" id="cm-em-room-color" value="#aa8866">
          <button id="cm-em-room-add" title="Add location"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    </div>

    <!-- ── Tags Section ── -->
    <div class="cm-em-section" id="cm-em-tags-section">
      <div class="cm-em-section-header" role="button" tabindex="0" data-collapse-target="cm-em-tags-body">
        <button class="cm-em-section-toggle" data-target="cm-em-tags-body" title="Toggle tags">
          <i class="fa-solid fa-chevron-down"></i>
        </button>
        <span class="cm-em-section-title">Tags</span>
        <span class="cm-em-section-count" id="cm-em-tag-count">0</span>
      </div>
      <div class="cm-em-section-body" id="cm-em-tags-body">
        <div class="cm-em-filter-row">
          <i class="fa-solid fa-magnifying-glass cm-em-filter-icon"></i>
          <input type="text" class="cm-em-filter-input" id="cm-em-tag-filter" placeholder="Filter tags…">
        </div>
        <div class="cm-type-list cm-em-scrollable-list" id="cm-em-tag-list"></div>
        <div class="cm-add-row">
          <input type="text"  id="cm-em-tag-name"  placeholder="New tag…" maxlength="32">
          <input type="color" id="cm-em-tag-color" value="${nextTagColor()}">
          <button id="cm-em-tag-add" title="Add tag"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    </div>

    <!-- ── Paint Tools Section ── -->
    <div class="cm-em-section" id="cm-em-paint-section">
      <div class="cm-em-section-header" role="button" tabindex="0" data-collapse-target="cm-em-paint-body">
        <button class="cm-em-section-toggle" data-target="cm-em-paint-body" title="Toggle paint controls">
          <i class="fa-solid fa-chevron-down"></i>
        </button>
        <span class="cm-em-section-title">Paint Tools</span>
      </div>
      <div class="cm-em-section-body" id="cm-em-paint-body">

        <div class="cm-paint-row cm-paint-tools">
          <button class="cm-paint-tool active" data-tool="brush" data-shape="round" title="Round Brush">
            <i class="fa-solid fa-circle"></i>
          </button>
          <button class="cm-paint-tool" data-tool="brush" data-shape="square" title="Square Brush">
            <i class="fa-solid fa-square-full"></i>
          </button>
          <button class="cm-paint-tool" data-tool="rect" title="Drag Rectangle">
            <i class="fa-solid fa-vector-square"></i>
          </button>
          <button class="cm-paint-tool" data-tool="circ-center" title="Circle (drag from center)">
            <i class="fa-solid fa-circle-dot"></i>
          </button>
          <button class="cm-paint-tool" data-tool="circ-corner" title="Circle (corner to corner)">
            <i class="fa-regular fa-circle"></i>
          </button>
          <button class="cm-paint-tool" data-tool="bucket" title="Fill (bounded by walls)">
            <i class="fa-solid fa-fill-drip"></i>
          </button>
          <button class="cm-paint-tool cm-paint-tool--erase" data-tool="erase" title="Erase">
            <i class="fa-solid fa-eraser"></i>
          </button>
        </div>

        <div class="cm-paint-row cm-paint-brush-row" id="cm-paint-brush-row">
          <span class="cm-paint-label">Size</span>
          <input type="range" id="cm-paint-brush-size" class="cm-paint-slider" min="8" max="200" step="8" value="40">
          <span id="cm-paint-brush-size-val" class="cm-paint-size-val">40</span>
        </div>

        <div class="cm-paint-row cm-paint-options-row">
          <label class="cm-paint-option-label">
            <input type="checkbox" id="cm-paint-snap"> Snap to Grid
          </label>
          <label class="cm-paint-option-label">
            <input type="checkbox" id="cm-paint-overwrite"> Overwrite
          </label>
        </div>

        <div class="cm-paint-row cm-paint-clear-row">
          <button id="cm-paint-clear-entity" class="cm-paint-clear-btn">
            <i class="fa-solid fa-eraser"></i> Clear Entity
          </button>
          <button id="cm-paint-clear-layer" class="cm-paint-clear-btn cm-paint-clear-btn--danger">
            <i class="fa-solid fa-trash"></i> Clear Layer
          </button>
        </div>

        ${_paintLevelIndicatorHTML()}

      </div>
    </div>`;
}

/**
 * Returns a small info row showing the current canvas level, or nothing when
 * the scene has no levels configured (v13-style single-level scenes).
 */
function _paintLevelIndicatorHTML() {
  if (!canvas.level) return "";  // no levels feature in use — hide entirely
  const name = canvas.level.name ?? canvas.level.id;
  return `
    <div class="cm-paint-row cm-paint-level-row" title="Cells are being painted on this level only">
      <i class="fa-solid fa-layer-group"></i>
      <span class="cm-paint-level-label">Level: <strong>${escHtml(name)}</strong></span>
    </div>`;
}

function _importExportTabHTML() {
  return `
    <div class="cm-ie-blurb">Import and export exploration data for this scene.</div>

    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="explorationConfig" checked>
        Exploration Config
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="explorationConfig" data-field="journalId" checked>
        Linked Journal
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="explorationConfig" data-field="encounters" checked>
        Map Encounter Tables
      </label>
    </div>

    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="zones" checked>
        Zones
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="zones" data-field="definitions" checked>
        Zone Definitions &amp; Encounters
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="zones" data-field="cells" checked>
        Zone Cell Paint
      </label>
    </div>

    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="rooms" checked>
        Locations
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="rooms" data-field="definitions" checked>
        Location Definitions &amp; Encounters
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="rooms" data-field="cells" checked>
        Location Cell Paint
      </label>
    </div>

    <div class="cm-ie-group">
      <label class="cm-ie-group-title">
        <input type="checkbox" class="cm-ie-section-all" data-section="tags" checked>
        Tags
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="tags" data-field="definitions" checked>
        Tag Definitions
      </label>
      <label class="cm-ie-option">
        <input type="checkbox" class="cm-ie-check" data-section="tags" data-field="cells" checked>
        Tag Cell Paint
      </label>
    </div>

    <div class="cm-ie-actions">
      <button id="cm-em-import-scene" class="cm-ie-btn">
        <i class="fa-solid fa-file-import"></i> Import from Scene
      </button>
      <button id="cm-em-import-file" class="cm-ie-btn">
        <i class="fa-solid fa-folder-open"></i> Import from File
      </button>
      <button id="cm-em-export-file" class="cm-ie-btn cm-ie-btn-export">
        <i class="fa-solid fa-file-export"></i> Export to File
      </button>
    </div>`;
}

// ── Bind events ───────────────────────────────────────────────────────────────

function _bindEvents(panel) {
  // Bring to front on interaction — normal window behavior: the panel comes
  // forward when clicked, but another panel can still cover it afterward.
  panel.addEventListener("pointerdown", () => bringToFront(panel, PANEL_SELECTORS));

  panel.querySelector("#cm-em-close").addEventListener("click", () => closeExplorationManagerUI());

  // Tab switching
  panel.querySelectorAll(".cm-panel-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      panel.querySelectorAll(".cm-panel-tab").forEach(t => t.classList.remove("active"));
      panel.querySelectorAll(".cm-panel-tab-body").forEach(b => { b.style.display = "none"; });
      tab.classList.add("active");
      panel.querySelector(`#cm-em-tab-${tab.dataset.tab}`).style.display = "";
    });
  });

  // Header layer visibility toggles
  panel.querySelector("#cm-em-zones-vis")?.addEventListener("click", function() {
    EP.zonesVisible = !EP.zonesVisible;
    setZonesVisible(EP.zonesVisible);
    this.classList.toggle("active", EP.zonesVisible);
    canvas.scene?.setFlag(MODULE_ID, "explorationGmZonesVisible", EP.zonesVisible);
  });
  panel.querySelector("#cm-em-locs-vis")?.addEventListener("click", function() {
    EP.locationsVisible = !EP.locationsVisible;
    setLocationsVisible(EP.locationsVisible);
    this.classList.toggle("active", EP.locationsVisible);
    canvas.scene?.setFlag(MODULE_ID, "explorationGmLocationsVisible", EP.locationsVisible);
  });
  panel.querySelector("#cm-em-tags-vis")?.addEventListener("click", function() {
    EP.tagsVisible = !EP.tagsVisible;
    setTagsVisible(EP.tagsVisible);
    this.classList.toggle("active", EP.tagsVisible);
    canvas.scene?.setFlag(MODULE_ID, "explorationGmTagsVisible", EP.tagsVisible);
  });

  // Player overlay visibility toggle
  const playersVisBtn = panel.querySelector("#cm-em-players-vis");
  const _syncPlayersVisBtn = (btn) => {
    const on = canvas.scene?.getFlag(MODULE_ID, "explorationPaintVisibleToPlayers") ?? false;
    btn.classList.toggle("active", on);
    btn.title = on ? "Hide overlay from players" : "Show overlay to players (currently hidden)";
  };
  if (playersVisBtn) {
    _syncPlayersVisBtn(playersVisBtn);
    playersVisBtn.addEventListener("click", async function() {
      const cur = canvas.scene?.getFlag(MODULE_ID, "explorationPaintVisibleToPlayers") ?? false;
      await canvas.scene.setFlag(MODULE_ID, "explorationPaintVisibleToPlayers", !cur);
      // updateScene fires on all clients and calls refreshPaintVisibility() there;
      // sync the button immediately for the GM without waiting.
      _syncPlayersVisBtn(this);
    });
  }

  // Map Config
  panel.querySelector("#cm-em-map-config-btn").addEventListener("click", () => _openMapConfig(panel));

  // Help icon (next to Map Config)
  panel.querySelector("#cm-em-panel-info-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    showInfoPopup(e.currentTarget, _INFO_PANEL["cm-em-panel-info-btn"]);
  });

  // Section collapse (state remembered per user — see bindCollapsibleSections)
  bindCollapsibleSections(panel);

  // Zone filter
  panel.querySelector("#cm-em-zone-filter")?.addEventListener("input", (e) => {
    _applyFilter(panel.querySelector("#cm-em-zone-list"), e.target.value);
  });

  // Location filter
  panel.querySelector("#cm-em-location-filter")?.addEventListener("input", (e) => {
    _applyFilter(panel.querySelector("#cm-em-room-list"), e.target.value);
  });

  // Tag filter
  panel.querySelector("#cm-em-tag-filter")?.addEventListener("input", (e) => {
    _applyFilter(panel.querySelector("#cm-em-tag-list"), e.target.value);
  });

  // Tag add
  panel.querySelector("#cm-em-tag-add").addEventListener("click", async () => {
    const nameEl  = panel.querySelector("#cm-em-tag-name");
    const colorEl = panel.querySelector("#cm-em-tag-color");
    const name    = nameEl.value.trim();
    if (!name) return;
    if (findTagByName(name)) {
      ui.notifications.warn(game.i18n.format("CM.Tags.NameTaken", { name }));
      return;
    }
    await createTag(name, colorEl.value);
    nameEl.value  = "";
    colorEl.value = nextTagColor();
    _refreshTags(panel);
  });
  panel.querySelector("#cm-em-tag-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") panel.querySelector("#cm-em-tag-add").click();
  });

  // Tag list delegation
  panel.querySelector("#cm-em-tag-list").addEventListener("click", async (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    if (e.target.closest(".cm-edit-type")) {
      if (await editTag(row.dataset.id)) { _refreshTags(panel); renderExplorationPaint(); }
    }
    else if (e.target.closest(".cm-delete-type")) _deleteTag(panel, row.dataset.id);
    else _selectPaintEntity(panel, "tag", row.dataset.id);
  });

  // Zone add
  panel.querySelector("#cm-em-zone-add").addEventListener("click", async () => {
    const name  = panel.querySelector("#cm-em-zone-name").value.trim();
    const color = panel.querySelector("#cm-em-zone-color").value;
    if (!name) return;

    const zones = foundry.utils.deepClone(getZones());
    const entry = { name, color, encounters: [] };

    const journal = _getLinkedJournal();
    if (journal) {
      const catId = await _ensureJournalCategory(journal, "Zones");
      const page  = await _createJournalPage(journal, catId, name);
      if (page) entry.journalPageId = page.id;
    }

    zones[uid()] = entry;
    await _saveZones(zones);
    panel.querySelector("#cm-em-zone-name").value = "";
    _refreshZones(panel);
  });
  panel.querySelector("#cm-em-zone-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") panel.querySelector("#cm-em-zone-add").click();
  });

  // Location add
  panel.querySelector("#cm-em-room-add").addEventListener("click", async () => {
    const name  = panel.querySelector("#cm-em-room-name").value.trim();
    const color = panel.querySelector("#cm-em-room-color").value;
    if (!name) return;

    const rooms = foundry.utils.deepClone(getRooms());
    const entry = { name, color, encounters: [] };

    const journal = _getLinkedJournal();
    if (journal) {
      const catId = await _ensureJournalCategory(journal, "Locations");
      const page  = await _createJournalPage(journal, catId, name);
      if (page) entry.journalPageId = page.id;
    }

    rooms[uid()] = entry;
    await _saveRooms(rooms);
    panel.querySelector("#cm-em-room-name").value = "";
    _refreshRooms(panel);
  });
  panel.querySelector("#cm-em-room-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") panel.querySelector("#cm-em-room-add").click();
  });

  // Zone list delegation
  panel.querySelector("#cm-em-zone-list").addEventListener("click", (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    if (e.target.closest(".cm-open-page-btn"))    _openJournalPage(row.dataset.pageId);
    else if (e.target.closest(".cm-edit-type"))   _editZone(panel, row.dataset.id);
    else if (e.target.closest(".cm-delete-type")) _deleteZone(panel, row.dataset.id);
    else _selectPaintEntity(panel, "zone", row.dataset.id);
  });

  // Location list delegation
  panel.querySelector("#cm-em-room-list").addEventListener("click", (e) => {
    const row = e.target.closest(".cm-type-row");
    if (!row) return;
    if (e.target.closest(".cm-open-page-btn"))    _openJournalPage(row.dataset.pageId);
    else if (e.target.closest(".cm-edit-type"))   _editRoom(panel, row.dataset.id);
    else if (e.target.closest(".cm-delete-type")) _deleteRoom(panel, row.dataset.id);
    else _selectPaintEntity(panel, "location", row.dataset.id);
  });

  // Import/Export section-all checkboxes
  panel.querySelectorAll(".cm-ie-section-all").forEach(master => {
    master.addEventListener("change", () => {
      panel.querySelectorAll(`.cm-ie-check[data-section="${master.dataset.section}"]`)
        .forEach(cb => { cb.checked = master.checked; });
    });
  });
  panel.querySelectorAll(".cm-ie-check").forEach(cb => {
    cb.addEventListener("change", () => {
      const children = [...panel.querySelectorAll(`.cm-ie-check[data-section="${cb.dataset.section}"]`)];
      const master   = panel.querySelector(`.cm-ie-section-all[data-section="${cb.dataset.section}"]`);
      if (!master) return;
      const n = children.filter(c => c.checked).length;
      master.indeterminate = n > 0 && n < children.length;
      master.checked       = n === children.length;
    });
  });

  panel.querySelector("#cm-em-import-scene").addEventListener("click", () => _importFromScene(panel));
  panel.querySelector("#cm-em-import-file").addEventListener("click", () => {
    new Dialog({
      title: "Import from File",
      content: `<p>Importing a file will overwrite all data contained in the export.</p>`,
      buttons: {
        confirm: {
          icon: '<i class="fa-solid fa-folder-open"></i>', label: "Choose File",
          callback: () => _importFromFile(panel),
        },
        cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
      },
      default: "cancel",
    }, { classes: ["cm-config-dialog-app"], width: 340 }).render(true);
  });
  panel.querySelector("#cm-em-export-file").addEventListener("click", () => _exportToFile(panel));

  // Paint tool palette
  panel.querySelectorAll(".cm-paint-tool").forEach(btn => {
    btn.addEventListener("click", () => {
      panel.querySelectorAll(".cm-paint-tool").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const tool = btn.dataset.tool;
      if (tool === "erase") {
        EP.erasing = true;
        EP.tool    = "brush";
      } else {
        EP.erasing = false;
        EP.tool    = tool;
        if (tool === "brush") EP.brushShape = btn.dataset.shape ?? "round";
      }
      panel.querySelector("#cm-paint-brush-row").style.display =
        (EP.tool === "brush") ? "" : "none";
    });
  });

  // Brush size
  const sizeSlider = panel.querySelector("#cm-paint-brush-size");
  const sizeVal    = panel.querySelector("#cm-paint-brush-size-val");
  sizeSlider?.addEventListener("input", () => {
    EP.brushSize = parseInt(sizeSlider.value);
    if (sizeVal) sizeVal.textContent = sizeSlider.value;
  });

  // Options
  panel.querySelector("#cm-paint-snap")?.addEventListener("change", (e) => {
    EP.snapToGrid = e.target.checked;
  });
  panel.querySelector("#cm-paint-overwrite")?.addEventListener("change", (e) => {
    EP.overwrite = e.target.checked;
  });

  // Clear entity
  panel.querySelector("#cm-paint-clear-entity")?.addEventListener("click", async () => {
    if (!EP.activeId) { ui.notifications.warn("Select a zone, location or tag first."); return; }
    await clearEntityCells(EP.layerType, EP.activeId);
  });

  // Clear layer
  panel.querySelector("#cm-paint-clear-layer")?.addEventListener("click", () => {
    const zoneChecked = EP.layerType === "zone" ? "checked" : "";
    const locChecked  = EP.layerType === "location" ? "checked" : "";
    const tagChecked  = EP.layerType === "tag" ? "checked" : "";
    new Dialog({
      title: "Clear Paint Layer",
      content: `
        <div class="cm-delete-dialog">
          <p>Select which layers to clear. This cannot be undone.</p>
          <div class="cm-clear-layer-checks">
            <label><input type="checkbox" id="cm-clear-zones" ${zoneChecked}> Zones</label>
            <label><input type="checkbox" id="cm-clear-locs" ${locChecked}> Locations</label>
            <label><input type="checkbox" id="cm-clear-tags" ${tagChecked}> Tags</label>
          </div>
        </div>`,
      buttons: {
        clear: {
          icon: '<i class="fa-solid fa-trash"></i>', label: "Clear",
          callback: (html) => {
            const types = [];
            if (html[0].querySelector("#cm-clear-zones")?.checked) types.push("zone");
            if (html[0].querySelector("#cm-clear-locs")?.checked)  types.push("location");
            if (html[0].querySelector("#cm-clear-tags")?.checked)  types.push("tag");
            if (types.length) clearLayerCells(types);
          },
        },
        cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
      },
      default: "cancel",
    }, { width: 340, classes: ["dialog", "cm-dark-dialog"] }).render(true);
  });
}

// ── Paint entity selection ────────────────────────────────────────────────────

function _selectPaintEntity(panel, layerType, id) {
  // Toggle off if already selected; otherwise switch to this entity
  if (EP.activeId === id && EP.layerType === layerType) {
    EP.activeId = null;
  } else {
    EP.layerType = layerType;
    EP.activeId  = id;
  }
  _refreshZones(panel);
  _refreshRooms(panel);
  _refreshTags(panel);
}


// ── Filter helper ──────────────────────────────────────────────────────────────

function _applyFilter(listEl, query) {
  if (!listEl) return;
  const q = (query ?? "").toLowerCase().trim();
  listEl.querySelectorAll(".cm-type-row").forEach(row => {
    const name = (row.dataset.name ?? "").toLowerCase();
    row.style.display = (!q || name.includes(q)) ? "" : "none";
  });
}

// ── Refresh ───────────────────────────────────────────────────────────────────

function _refreshAll(panel) {
  _refreshZones(panel);
  _refreshRooms(panel);
  _refreshTags(panel);
}

/** Re-render the Exploration Manager's tag list if the panel is open. */
export function refreshExplorationTagList() {
  const panel = document.getElementById("cm-exploration-manager");
  if (panel) _refreshTags(panel);
}

function _refreshTags(panel) {
  const tags    = Object.values(getTagTypes()).sort((a, b) => a.name.localeCompare(b.name));
  const list    = panel.querySelector("#cm-em-tag-list");
  const countEl = panel.querySelector("#cm-em-tag-count");
  if (!list) return;
  if (countEl) countEl.textContent = tags.length;

  list.innerHTML = tags.length
    ? tags.map(t => `
        <div class="cm-type-row${EP.activeId === t.id && EP.layerType === "tag" ? " selected" : ""}" data-id="${escHtml(t.id)}" data-name="${escHtml(t.name)}">
          <span class="cm-type-swatch" style="background:${escHtml(t.color ?? "#888")};"></span>
          <span class="cm-type-name">${escHtml(t.name)}</span>
          <button class="cm-edit-type"   title="Edit tag"><i class="fa-solid fa-pen"></i></button>
          <button class="cm-delete-type" title="Delete tag"><i class="fa-solid fa-trash"></i></button>
        </div>`).join("")
    : `<div class="cm-type-empty">No tags yet.</div>`;

  const filter = panel.querySelector("#cm-em-tag-filter")?.value ?? "";
  if (filter) _applyFilter(list, filter);
}

async function _deleteTag(panel, id) {
  const tag = getTagTypes()[id];
  if (!tag) return;
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window:  { title: game.i18n.localize("CM.Tags.DeleteTitle") },
    content: `<p>${game.i18n.format("CM.Tags.DeleteConfirm", { name: escHtml(tag.name) })}</p>`,
    rejectClose: false,
  });
  if (!confirmed) return;
  // Clear this level's live paint first so the painter doesn't re-save it,
  // then strip the definition + every other level's cells.
  await clearEntityCells("tag", id);
  await deleteTag(id);
  if (EP.activeId === id) EP.activeId = null;
  _refreshTags(panel);
  renderExplorationPaint();
}

function _refreshZones(panel) {
  const zones   = getZones();
  const entries = Object.entries(zones);
  const list    = panel.querySelector("#cm-em-zone-list");
  const countEl = panel.querySelector("#cm-em-zone-count");
  if (countEl) countEl.textContent = entries.length;

  list.innerHTML = entries.length
    ? entries.map(([id, z]) => `
        <div class="cm-type-row${EP.activeId === id && EP.layerType === "zone" ? " selected" : ""}" data-id="${id}" data-name="${escHtml(z.name)}" data-page-id="${escHtml(z.journalPageId ?? "")}">
          <span class="cm-type-swatch" style="background:${escHtml(z.color ?? "#888")};"></span>
          <span class="cm-type-name">${escHtml(z.name)}</span>
          ${(z.encounters?.length ?? 0) > 0
            ? `<span class="cm-type-enc-badge" title="${z.encounters.length} encounter entr${z.encounters.length === 1 ? "y" : "ies"}">⚔</span>`
            : ""}
          <button class="cm-open-page-btn${z.journalPageId ? " cm-open-page-btn--linked" : ""}"
            title="${z.journalPageId ? "Open journal page" : "No journal page linked"}"
            ${z.journalPageId ? "" : "disabled"}><i class="fa-solid fa-book-open"></i></button>
          <button class="cm-edit-type"   title="Edit zone"><i class="fa-solid fa-pen"></i></button>
          <button class="cm-delete-type" title="Delete zone"><i class="fa-solid fa-trash"></i></button>
        </div>`).join("")
    : `<div class="cm-type-empty">No zones yet.</div>`;

  // Re-apply active filter
  const filter = panel.querySelector("#cm-em-zone-filter")?.value ?? "";
  if (filter) _applyFilter(list, filter);
}

function _refreshRooms(panel) {
  const rooms   = getRooms();
  const entries = Object.entries(rooms);
  const list    = panel.querySelector("#cm-em-room-list");
  const countEl = panel.querySelector("#cm-em-location-count");
  if (countEl) countEl.textContent = entries.length;

  list.innerHTML = entries.length
    ? entries.map(([id, r]) => `
        <div class="cm-type-row${EP.activeId === id && EP.layerType === "location" ? " selected" : ""}" data-id="${id}" data-name="${escHtml(r.name)}" data-page-id="${escHtml(r.journalPageId ?? "")}">
          <span class="cm-type-swatch" style="background:${escHtml(r.color ?? "#888")};"></span>
          <span class="cm-type-name">${escHtml(r.name)}</span>
          ${(r.encounters?.length ?? 0) > 0
            ? `<span class="cm-type-enc-badge" title="${r.encounters.length} encounter entr${r.encounters.length === 1 ? "y" : "ies"}">⚔</span>`
            : ""}
          <button class="cm-open-page-btn${r.journalPageId ? " cm-open-page-btn--linked" : ""}"
            title="${r.journalPageId ? "Open journal page" : "No journal page linked"}"
            ${r.journalPageId ? "" : "disabled"}><i class="fa-solid fa-book-open"></i></button>
          <button class="cm-edit-type"   title="Edit location"><i class="fa-solid fa-pen"></i></button>
          <button class="cm-delete-type" title="Delete location"><i class="fa-solid fa-trash"></i></button>
        </div>`).join("")
    : `<div class="cm-type-empty">No locations yet.</div>`;

  // Re-apply active filter
  const filter = panel.querySelector("#cm-em-location-filter")?.value ?? "";
  if (filter) _applyFilter(list, filter);
}

// ── Map Config Dialog ─────────────────────────────────────────────────────────

function _openMapConfig(panel) {
  const cfg = getExplorationConfig();

  const dlg = new Dialog({
    title: "Exploration Map Config",
    content: `
      <div class="cm-config-dialog">
        <!-- ── Journal ── -->
        <div class="cm-config-section-title">Exploration Journal ${_infoBadge("em-cfg-journal-info-btn")}</div>
        <div class="cm-config-row cm-journal-row">
          <label>Journal UUID</label>
          <div class="cm-journal-input-group">
            <div class="cm-journal-picker-row">
              <input id="em-cfg-journal-uuid" type="text" placeholder="JournalEntry.XXXXXXXX or drag here…"
                value="${escHtml(cfg.journalId ?? "")}">
              <button id="em-cfg-journal-browse" class="cm-journal-pick-btn"
                title="Browse journals"><i class="fa-solid fa-magnifying-glass"></i></button>
              <button id="em-cfg-journal-new" class="cm-journal-pick-btn cm-journal-pick-btn--new"
                title="Create new journal"><i class="fa-solid fa-plus"></i></button>
            </div>
            <span id="em-cfg-journal-name" class="cm-journal-resolve"></span>
          </div>
        </div>

        <!-- ── Additional Sources ── -->
        ${sourcesSectionHtml(getAdditionalSources(cfg))}

        <!-- ── Encounter Tables ── -->
        <div class="cm-config-section-title">${game.i18n.localize("CM.Config.EncounterTables")}</div>
        <div class="cm-encounter-section">
          <div id="em-cfg-enc-list" class="cm-enc-list"></div>
          <button id="em-cfg-enc-add" type="button" class="cm-enc-add-btn">
            <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Config.AddEncounterEntry")}
          </button>
        </div>
      </div>`,
    buttons: {
      save: {
        icon: '<i class="fa-solid fa-floppy-disk"></i>', label: "Save",
        callback: async (jqHtml) => {
          const el   = jqHtml[0] ?? jqHtml;
          const uuid = el.querySelector("#em-cfg-journal-uuid")?.value.trim();
          const updated = foundry.utils.deepClone(cfg);
          if (uuid) updated.journalId = uuid; else delete updated.journalId;
          updated.additionalSources = readSources(el);
          updated.encounters = readEncounterRows(el.querySelector("#em-cfg-enc-list"));
          await _saveExplConfig(updated);
          // Re-sync now that journal may have changed
          const panelEl = document.getElementById("cm-exploration-manager");
          if (panelEl) _syncFromJournal(panelEl);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "save",
  }, { width: 560, classes: ["cm-config-dialog-app"] });

  dlg.render(true);

  const hookId = Hooks.on("renderDialog", (app) => {
    if (app === dlg) {
      // Lift above whatever's currently on top (dynamic — see liftAbove in
      // utils.js) — this dialog is opened from inside the panel and must
      // visually layer on top of it.
      const root = app.element?.[0] ?? app.element;
      if (root) liftAbove(root, 10);

      const el = document.querySelector(".cm-config-dialog-app .cm-config-dialog");
      if (!el) return;

      const jUuid = el.querySelector("#em-cfg-journal-uuid");
      const jName = el.querySelector("#em-cfg-journal-name");
      const _resolveJ = () => _resolveJournal(jUuid?.value.trim(), jName);
      jUuid?.addEventListener("input", _resolveJ);
      _resolveJ();

      jUuid?.addEventListener("dragover",  e => { e.preventDefault(); jUuid.classList.add("drag-over"); });
      jUuid?.addEventListener("dragleave", () => jUuid.classList.remove("drag-over"));
      jUuid?.addEventListener("drop", (e) => {
        e.preventDefault(); jUuid.classList.remove("drag-over");
        const data = TextEditor.getDragEventData(e);
        if (data?.type === "JournalEntry" && data.uuid) { jUuid.value = data.uuid; _resolveJ(); }
      });

      el.querySelector("#em-cfg-journal-browse")?.addEventListener("click", (e) => {
        e.stopPropagation();
        _openJournalPicker(e.currentTarget, (journal) => {
          jUuid.value = journal.uuid; _resolveJ();
        });
      });

      el.querySelector("#em-cfg-journal-new")?.addEventListener("click", () => {
        _promptCreateJournal((journal) => { jUuid.value = journal.uuid; _resolveJ(); });
      });

      bindSourcesSection(el);

      _wireEncounterSection(el, "#em-cfg-enc-list", "#em-cfg-enc-add", cfg.encounters ?? []);

      // Help icon (next to "Exploration Journal" label)
      el.querySelector("#em-cfg-journal-info-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        showInfoPopup(e.currentTarget, _INFO_DIALOG["em-cfg-journal-info-btn"]);
      });

      Hooks.off("renderDialog", hookId);
    }
  });
}

// ── Encounter table helpers ───────────────────────────────────────────────────

// Populates the list from existing encounter data and wires the Add button.
// Always allows the "Per Turn" event type — exploration maps only.
function _wireEncounterSection(el, listSel, addBtnSel, existingEncs = []) {
  const listEl = el.querySelector(listSel);
  const addBtn = el.querySelector(addBtnSel);
  if (!listEl) return;

  const rowOpts = { listEl, isMapLevel: true, allowPerTurn: true };

  listEl.innerHTML = "";
  for (const enc of migrateEncounterArray(existingEncs)) {
    listEl.appendChild(makeEncounterRow(enc, rowOpts));
  }

  addBtn?.addEventListener("click", () => showAddEncounterDialog(rowOpts));
}

// ── Zone CRUD ─────────────────────────────────────────────────────────────────

function _editZone(panel, id) {
  const zones = foundry.utils.deepClone(getZones());
  const z = zones[id]; if (!z) return;

  const mapPrimary = _findPrimary(_encsFrom(getExplorationConfig(), "Map"));
  const inheritHtml = mapPrimary
    ? `<div class="cm-enc-inherited">
        <span class="cm-enc-inherited-label">${game.i18n.localize("CM.Config.InheritedFrom").replace("{from}", "Map")}:</span>
        <span class="cm-enc-inherited-uuid">${escHtml(mapPrimary.uuid || game.i18n.localize("CM.Config.NoInheritedPrimary"))}</span>
       </div>`
    : `<div class="cm-enc-inherited cm-enc-inherited--none">${game.i18n.localize("CM.Config.NoInheritedPrimary")}</div>`;

  const journalLinkHtml = z.journalPageId
    ? `<div class="cm-config-row">
        <label>Journal Page</label>
        <button type="button" class="cm-em-open-page-link" id="em-zone-open-page">
          <i class="fa-solid fa-book-open"></i> Open Page
        </button>
       </div>`
    : "";

  const dlg = new Dialog({
    title: `Edit Zone: ${z.name}`,
    content: `
      <div class="cm-config-dialog">
        <div class="cm-config-row">
          <label>Name</label>
          <input id="em-zone-name" type="text" value="${escHtml(z.name)}">
        </div>
        <div class="cm-config-row">
          <label>Color</label>
          <input id="em-zone-color" type="color" value="${z.color ?? "#6688aa"}">
        </div>
        ${journalLinkHtml}
        ${entitySourcesHtml(getAdditionalSources(getExplorationConfig()), z.sources)}

        <div class="cm-config-section-title">${game.i18n.localize("CM.Config.EncounterTables")}</div>
        <div class="cm-encounter-section">
          ${inheritHtml}
          <div id="em-zone-enc-list" class="cm-enc-list"></div>
          <button id="em-zone-enc-add" type="button" class="cm-enc-add-btn">
            <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Config.AddEncounterEntry")}
          </button>
        </div>
      </div>`,
    buttons: {
      save: {
        icon: '<i class="fa-solid fa-floppy-disk"></i>', label: "Save",
        callback: async (jqHtml) => {
          const el      = jqHtml[0] ?? jqHtml;
          const newName = el.querySelector("#em-zone-name")?.value.trim() || z.name;
          zones[id].name       = newName;
          zones[id].color      = el.querySelector("#em-zone-color")?.value;
          zones[id].sources    = readEntitySources(el, z.sources);
          zones[id].encounters = readEncounterRows(el.querySelector("#em-zone-enc-list"));
          await _saveZones(zones);

          // Rename the journal page if name changed
          if (newName !== z.name && z.journalPageId) {
            const journal = _getLinkedJournal();
            const page = journal?.pages.get(z.journalPageId);
            if (page) page.update({ name: newName }).catch(e => console.error("SCM | Page rename failed", e));
          }

          _refreshZones(panel);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "save",
  }, { width: 520, classes: ["cm-config-dialog-app"] });

  dlg.render(true);
  const hookId = Hooks.on("renderDialog", (app) => {
    if (app === dlg) {
      // Lift above whatever's currently on top (dynamic — see liftAbove in utils.js).
      const root = app.element?.[0] ?? app.element;
      if (root) liftAbove(root, 10);
      const el = document.querySelector(".cm-config-dialog-app .cm-config-dialog");
      if (el) {
        _wireEncounterSection(el, "#em-zone-enc-list", "#em-zone-enc-add", z.encounters ?? []);
        el.querySelector("#em-zone-open-page")?.addEventListener("click", () => _openJournalPage(z.journalPageId));
      }
      Hooks.off("renderDialog", hookId);
    }
  });
}

async function _deleteZone(panel, id) {
  const zones = foundry.utils.deepClone(getZones());
  const z = zones[id]; if (!z) return;
  const hasPage = !!z.journalPageId;

  new Dialog({
    title: "Delete Zone",
    content: `
      <div class="cm-delete-dialog">
        <p>Delete zone <strong>${escHtml(z.name)}</strong>?</p>
        ${hasPage ? `<label class="cm-delete-page-label">
          <input type="checkbox" id="cm-del-zone-page" checked>
          Also delete the linked journal page
        </label>` : ""}
      </div>`,
    buttons: {
      delete: {
        icon: '<i class="fa-solid fa-trash"></i>', label: "Delete",
        callback: async (jqHtml) => {
          const el = jqHtml[0] ?? jqHtml;
          const deletePage = hasPage && (el.querySelector("#cm-del-zone-page")?.checked ?? true);
          delete zones[id];
          await _saveZones(zones);
          if (deletePage) {
            const page = _getLinkedJournal()?.pages.get(z.journalPageId);
            if (page) await page.delete().catch(e => console.error("SCM | Page delete failed", e));
          }
          _refreshZones(panel);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "cancel",
  }, { width: 380, classes: ["dialog", "cm-dark-dialog"] }).render(true);
}

// ── Location CRUD ──────────────────────────────────────────────────────────────

function _editRoom(panel, id) {
  const rooms = foundry.utils.deepClone(getRooms());
  const r = rooms[id]; if (!r) return;

  const inherited = getRoomInheritedPrimary(r.zoneId, id);
  const inheritLabel = inherited
    ? game.i18n.localize("CM.Config.InheritedFrom").replace("{from}", inherited.from)
    : null;
  const inheritHtml = inherited
    ? `<div class="cm-enc-inherited">
        <span class="cm-enc-inherited-label">${inheritLabel}:</span>
        <span class="cm-enc-inherited-uuid">${escHtml(inherited.primary.uuid || game.i18n.localize("CM.Config.NoInheritedPrimary"))}</span>
       </div>`
    : `<div class="cm-enc-inherited cm-enc-inherited--none">${game.i18n.localize("CM.Config.NoInheritedPrimary")}</div>`;

  const journalLinkHtml = r.journalPageId
    ? `<div class="cm-config-row">
        <label>Journal Page</label>
        <button type="button" class="cm-em-open-page-link" id="em-room-open-page">
          <i class="fa-solid fa-book-open"></i> Open Page
        </button>
       </div>`
    : "";

  const dlg = new Dialog({
    title: `Edit Location: ${r.name}`,
    content: `
      <div class="cm-config-dialog">
        <div class="cm-config-row">
          <label>Name</label>
          <input id="em-room-name" type="text" value="${escHtml(r.name)}">
        </div>
        <div class="cm-config-row">
          <label>Color</label>
          <input id="em-room-color" type="color" value="${r.color ?? "#aa8866"}">
        </div>
        ${journalLinkHtml}
        ${entitySourcesHtml(getAdditionalSources(getExplorationConfig()), r.sources)}

        <div class="cm-config-section-title">${game.i18n.localize("CM.Config.EncounterTables")}</div>
        <div class="cm-encounter-section">
          ${inheritHtml}
          <div id="em-room-enc-list" class="cm-enc-list"></div>
          <button id="em-room-enc-add" type="button" class="cm-enc-add-btn">
            <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.Config.AddEncounterEntry")}
          </button>
        </div>
      </div>`,
    buttons: {
      save: {
        icon: '<i class="fa-solid fa-floppy-disk"></i>', label: "Save",
        callback: async (jqHtml) => {
          const el      = jqHtml[0] ?? jqHtml;
          const newName = el.querySelector("#em-room-name")?.value.trim() || r.name;
          rooms[id].name       = newName;
          rooms[id].color      = el.querySelector("#em-room-color")?.value;
          rooms[id].sources    = readEntitySources(el, r.sources);
          rooms[id].encounters = readEncounterRows(el.querySelector("#em-room-enc-list"));
          await _saveRooms(rooms);

          // Rename the journal page if name changed
          if (newName !== r.name && r.journalPageId) {
            const journal = _getLinkedJournal();
            const page = journal?.pages.get(r.journalPageId);
            if (page) page.update({ name: newName }).catch(e => console.error("SCM | Page rename failed", e));
          }

          _refreshRooms(panel);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "save",
  }, { width: 520, classes: ["cm-config-dialog-app"] });

  dlg.render(true);
  const hookId = Hooks.on("renderDialog", (app) => {
    if (app === dlg) {
      // Lift above whatever's currently on top (dynamic — see liftAbove in utils.js).
      const root = app.element?.[0] ?? app.element;
      if (root) liftAbove(root, 10);
      const el = document.querySelector(".cm-config-dialog-app .cm-config-dialog");
      if (el) {
        _wireEncounterSection(el, "#em-room-enc-list", "#em-room-enc-add", r.encounters ?? []);
        el.querySelector("#em-room-open-page")?.addEventListener("click", () => _openJournalPage(r.journalPageId));
      }
      Hooks.off("renderDialog", hookId);
    }
  });
}

async function _deleteRoom(panel, id) {
  const rooms = foundry.utils.deepClone(getRooms());
  const r = rooms[id]; if (!r) return;
  const hasPage = !!r.journalPageId;

  new Dialog({
    title: "Delete Location",
    content: `
      <div class="cm-delete-dialog">
        <p>Delete location <strong>${escHtml(r.name)}</strong>?</p>
        ${hasPage ? `<label class="cm-delete-page-label">
          <input type="checkbox" id="cm-del-room-page" checked>
          Also delete the linked journal page
        </label>` : ""}
      </div>`,
    buttons: {
      delete: {
        icon: '<i class="fa-solid fa-trash"></i>', label: "Delete",
        callback: async (jqHtml) => {
          const el = jqHtml[0] ?? jqHtml;
          const deletePage = hasPage && (el.querySelector("#cm-del-room-page")?.checked ?? true);
          delete rooms[id];
          await _saveRooms(rooms);
          if (deletePage) {
            const page = _getLinkedJournal()?.pages.get(r.journalPageId);
            if (page) await page.delete().catch(e => console.error("SCM | Page delete failed", e));
          }
          _refreshRooms(panel);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "cancel",
  }, { width: 380, classes: ["dialog", "cm-dark-dialog"] }).render(true);
}

// ── Journal helpers ───────────────────────────────────────────────────────────

function _resolveJournal(uuid, resolveEl) {
  if (!resolveEl) return;
  if (!uuid) { resolveEl.innerHTML = ""; resolveEl.className = "cm-journal-resolve"; return; }
  const doc = safeFromUuid(uuid);
  if (!doc) {
    resolveEl.textContent = "Journal not found";
    resolveEl.className   = "cm-journal-resolve cm-journal-error";
    return;
  }
  const cats     = doc.categories ?? [];
  const hasZones = cats.some(c => c.name === "Zones");
  const hasLocs  = cats.some(c => c.name === "Locations");
  const missing  = [!hasZones && "Zones", !hasLocs && "Locations"].filter(Boolean);

  let html = `<span class="cm-journal-found">✓ ${escHtml(doc.name)}</span>`;
  if (missing.length) {
    html += `<span class="cm-journal-cat-warn">
      <i class="fa-solid fa-triangle-exclamation"></i>
      Categories not set: <strong>${missing.join(", ")}</strong> — zone/location details may not be detected
    </span>`;
  }
  resolveEl.innerHTML = html;
  resolveEl.className = "cm-journal-resolve";
}

// ── Journal Picker ────────────────────────────────────────────────────────────

function _openJournalPicker(anchorEl, onSelect) {
  const PICKER_ID = "cm-em-journal-picker";
  const existing  = document.getElementById(PICKER_ID);
  if (existing) { existing.remove(); return; }

  const rect   = anchorRect(anchorEl);
  const picker = document.createElement("div");
  picker.id        = PICKER_ID;
  picker.className = "cm-em-journal-picker";
  picker.style.left   = `${rect.left}px`;
  picker.style.top    = `${rect.bottom + 4}px`;
  liftAbove(picker, 10);

  const journals = [...game.journal.contents].sort((a, b) => a.name.localeCompare(b.name));

  picker.innerHTML = `
    <div class="cm-em-picker-header"><i class="fa-solid fa-book"></i> Select Journal</div>
    <div class="cm-em-picker-filter-row">
      <input id="cm-em-jp-filter" class="cm-em-picker-filter" type="text" placeholder="Filter…">
    </div>
    <div class="cm-em-picker-list" id="cm-em-jp-list">
      ${journals.map(j => `
        <div class="cm-em-picker-row" data-id="${j.id}" data-name="${escHtml(j.name)}">
          <span class="cm-em-picker-name">
            <i class="fa-solid fa-book-open" style="margin-right:5px;opacity:0.5;"></i>${escHtml(j.name)}
          </span>
          <button class="cm-em-picker-link-btn" title="Select">
            <i class="fa-solid fa-link"></i>
          </button>
        </div>`).join("")}
      ${!journals.length ? `<div class="cm-em-picker-empty">No journal entries found.</div>` : ""}
    </div>`;

  document.body.appendChild(picker);

  picker.querySelector("#cm-em-jp-filter").focus();
  picker.querySelector("#cm-em-jp-filter").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    picker.querySelectorAll(".cm-em-picker-row").forEach(row => {
      row.style.display = row.dataset.name.toLowerCase().includes(q) ? "" : "none";
    });
  });

  picker.querySelector("#cm-em-jp-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".cm-em-picker-link-btn");
    if (!btn) return;
    const row = btn.closest(".cm-em-picker-row");
    if (!row) return;
    const journal = game.journal.get(row.dataset.id);
    if (journal) onSelect(journal);
    picker.remove();
  });

  requestAnimationFrame(() => {
    if (!picker.isConnected) return;
    document.addEventListener("mousedown", function _outside(e) {
      if (!picker.contains(e.target)) {
        picker.remove();
        document.removeEventListener("mousedown", _outside, true);
      }
    }, true);
  });
}

// ── Create Journal ────────────────────────────────────────────────────────────

function _promptCreateJournal(onCreated) {
  new Dialog({
    title: "Create New Journal",
    content: `
      <div class="cm-em-edit-form">
        <div class="cm-em-edit-row">
          <label>Journal Name</label>
          <input id="cm-em-new-jname" type="text" placeholder="My Dungeon Journal…">
        </div>
      </div>`,
    buttons: {
      create: {
        icon: '<i class="fa-solid fa-plus"></i>', label: "Create",
        callback: async (jqHtml) => {
          const el   = jqHtml[0] ?? jqHtml;
          const name = el.querySelector("#cm-em-new-jname").value.trim();
          if (!name) return;
          const journal = await JournalEntry.create({ name, ownership: { default: 0 } });
          if (journal) onCreated(journal);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "create",
  }, { width: 320, classes: ["cm-config-dialog-app"] }).render(true);
}

// ── Import / Export ───────────────────────────────────────────────────────────

function _getSelections(panel) {
  const sel = {};
  panel.querySelectorAll(".cm-ie-check").forEach(cb => {
    if (!sel[cb.dataset.section]) sel[cb.dataset.section] = {};
    sel[cb.dataset.section][cb.dataset.field] = cb.checked;
  });
  return sel;
}

function _buildExportData(sel) {
  const cfg  = getExplorationConfig();
  const data = { _type: "cm-exploration-export", sceneId: canvas.scene?.id };
  if (sel.explorationConfig?.journalId)  data.explorationConfig = cfg;
  if (sel.zones?.definitions) data.zones     = getZones();
  if (sel.zones?.cells)       data.zoneCells = canvas.scene?.getFlag(MODULE_ID, "zoneCells") ?? {};
  if (sel.rooms?.definitions) data.rooms     = getRooms();
  if (sel.rooms?.cells)       data.roomCells = canvas.scene?.getFlag(MODULE_ID, "roomCells") ?? {};
  if (sel.tags?.definitions)  data.tagTypes  = getTagTypes();
  if (sel.tags?.cells)        data.explorationTagCells = canvas.scene?.getFlag(MODULE_ID, "explorationTagCells") ?? "{}";
  return data;
}

async function _applyImport(data, panel) {
  const sel = _getSelections(panel);
  if (sel.explorationConfig?.journalId && data.explorationConfig) await _saveExplConfig(data.explorationConfig);
  if (sel.zones?.definitions && data.zones)     await _saveZones(data.zones);
  if (sel.zones?.cells && data.zoneCells)       await _setFlag("zoneCells", data.zoneCells);
  if (sel.rooms?.definitions && data.rooms)     await _saveRooms(data.rooms);
  if (sel.rooms?.cells && data.roomCells)       await _setFlag("roomCells", data.roomCells);
  // Tag definitions merge by id (ids are kept so imported tag paint still
  // resolves); tag paint replaces this scene's tag layer on every level.
  if (sel.tags?.definitions && data.tagTypes) {
    const update = {};
    for (const [id, t] of Object.entries(data.tagTypes)) update[`flags.${MODULE_ID}.tagTypes.${id}`] = t;
    if (Object.keys(update).length) await canvas.scene.update(update);
  }
  if (sel.tags?.cells && data.explorationTagCells) {
    const str = typeof data.explorationTagCells === "string"
      ? data.explorationTagCells : JSON.stringify(data.explorationTagCells);
    await _setFlag("explorationTagCells", str);
  }
  _refreshAll(panel);
}

async function _importFromScene(panel) {
  const scenes = game.scenes.contents.filter(s => s.id !== canvas.scene?.id);
  if (!scenes.length) { ui.notifications.warn("No other scenes available."); return; }
  const opts = scenes.map(s => `<option value="${s.id}">${escHtml(s.name)}</option>`).join("");
  new Dialog({
    title: "Import from Scene",
    content: `<div class="form-group"><label>Scene</label><div class="form-fields">
      <select id="cm-em-scene-pick">${opts}</select></div></div>`,
    buttons: {
      import: {
        icon: '<i class="fa-solid fa-file-import"></i>', label: "Import",
        callback: async (jqHtml) => {
          const el    = jqHtml[0] ?? jqHtml;
          const scene = game.scenes.get(el.querySelector("#cm-em-scene-pick").value);
          if (!scene) return;
          await _applyImport({
            explorationConfig: scene.getFlag(MODULE_ID, "explorationConfig") ?? {},
            zones:     scene.getFlag(MODULE_ID, "zones")     ?? {},
            zoneCells: scene.getFlag(MODULE_ID, "zoneCells") ?? {},
            rooms:     scene.getFlag(MODULE_ID, "rooms")     ?? {},
            roomCells: scene.getFlag(MODULE_ID, "roomCells") ?? {},
            tagTypes:  scene.getFlag(MODULE_ID, "tagTypes")  ?? {},
            explorationTagCells: scene.getFlag(MODULE_ID, "explorationTagCells") ?? "{}",
          }, panel);
        },
      },
      cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel" },
    },
    default: "cancel",
  }, { classes: ["cm-config-dialog-app"], width: 340 }).render(true);
}

async function _exportToFile(panel) {
  const data = _buildExportData(_getSelections(panel));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement("a"), {
    href: url,
    download: `cm-exploration-${(canvas.scene?.name ?? "scene").replace(/\s+/g, "-")}.json`,
  });
  a.click();
  URL.revokeObjectURL(url);
}

async function _importFromFile(panel) {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json" });
  input.addEventListener("change", async () => {
    const file = input.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data._type !== "cm-exploration-export") {
        ui.notifications.error("This file is not a valid Exploration Manager export.");
        return;
      }
      await _applyImport(data, panel);
      ui.notifications.info("Exploration data imported.");
    } catch(e) {
      ui.notifications.error("Failed to read import file.");
    }
  });
  input.click();
}

// _makeDraggable → imported from utils.js as makeDraggable
