/* ============================================================
   Campaign Overview — Combat Tab
   Embeds Foundry's native CombatTracker into the panel.
   ============================================================ */

let _tracker = null;
let _hookIds = [];

// Combat#_onCreate/_onUpdate/_onDelete call ui.combat.render() directly, so a
// second tracker instance gets no notification — we have to subscribe ourselves.
const COMBAT_HOOKS = [
  "createCombat", "updateCombat", "deleteCombat",
  "createCombatant", "updateCombatant", "deleteCombatant",
  "combatStart", "combatTurn", "combatRound",
];

function _makeTracker() {
  // Extend whatever class the active system/module registered — falls back to
  // the core CombatTracker if CONFIG.ui.combat hasn't been overridden.
  const Base = CONFIG.ui.combat ?? CombatTracker;
  class EmbeddedCombatTracker extends Base {
    _container = null;
    setContainer(el) { this._container = el; }
    async _insertElement(element) {
      if (!this._container) return;
      this._container.innerHTML = "";
      this._container.appendChild(element);
    }
  }
  return new EmbeddedCombatTracker({ id: "cm-combat-embedded" });
}

function _syncAndRender() {
  if (!_tracker) return;
  // Mirror the sidebar's viewed combat — switching the active combat changes
  // ui.combat.viewed (instance state), not the underlying documents, so a bare
  // render() would re-display the stale viewed combat.
  const viewed = ui.combat?.viewed ?? null;
  _tracker.initialize?.({ combat: viewed, render: false });
  _tracker.render({ force: true });
}

function _registerHooks() {
  if (_hookIds.length) return;
  for (const ev of COMBAT_HOOKS) {
    _hookIds.push({ event: ev, id: Hooks.on(ev, _syncAndRender) });
  }
  // Mirror the sidebar's renders — catches viewed-combat switches that don't
  // fire a document hook. Skip our own renders to avoid an infinite loop.
  _hookIds.push({
    event: "renderCombatTracker",
    id: Hooks.on("renderCombatTracker", (app) => {
      if (app === _tracker) return;
      _syncAndRender();
    }),
  });
}

function _unregisterHooks() {
  for (const { event, id } of _hookIds) Hooks.off(event, id);
  _hookIds = [];
}

export function renderCombatTab(panel) {
  if (!panel) return;
  if (!_tracker) {
    _tracker = _makeTracker();
    _registerHooks();
  }
  _tracker.setContainer(panel);
  _tracker.render({ force: true });
}

export function setupCombatHooks(_panel) {
  // No-op — hooks are registered alongside tracker creation in renderCombatTab.
  // Kept for API parity with other tabs.
}

export function teardownCombatHooks() {
  _unregisterHooks();
  _tracker?.close();
  _tracker = null;
}
