/* ============================================================
   Campaign Overview — Combat Tab
   Embeds Foundry's native CombatTracker into the panel.
   ============================================================ */

let _tracker = null;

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

export function renderCombatTab(panel) {
  if (!panel) return;
  if (!_tracker) _tracker = _makeTracker();
  _tracker.setContainer(panel);
  _tracker.render({ force: true });
}

export function setupCombatHooks(panel) {
  renderCombatTab(panel);
}

export function teardownCombatHooks() {
  _tracker?.close();
  _tracker = null;
}
