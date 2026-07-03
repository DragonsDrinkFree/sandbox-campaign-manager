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
    // Some modules guard their renderCombatTracker hook with (app === ui.combat)
    // so their listeners never bind to a second instance. Re-firing the hook
    // attributed to ui.combat — but pointing at our element — bypasses that guard.
    // Hard limit: modules that query "#combat" by ID or hold a captured reference
    // to ui.combat.element can't be reached this way.
    async _onRender(context, options) {
      await super._onRender(context, options);
      if (ui.combat && ui.combat !== this && this.element) {
        Hooks.callAll("renderCombatTracker", ui.combat, this.element, context, options);
      }
    }
  }
  return new EmbeddedCombatTracker({ id: "cm-combat-embedded" });
}

function _syncAndRender() {
  if (!_tracker) return;
  // Mirror the sidebar's viewed combat. CombatTracker#initialize is deprecated
  // in V13 — assign .viewed directly per the new API.
  _tracker.viewed = ui.combat?.viewed ?? null;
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
    id: Hooks.on("renderCombatTracker", (app, element) => {
      if (app === _tracker) return;
      // _onRender re-fires this hook attributed to ui.combat but with our element
      // to reach module handlers that guard on app identity. Detect and skip it
      // here to avoid an infinite render loop.
      if (element === _tracker?.element) return;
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
