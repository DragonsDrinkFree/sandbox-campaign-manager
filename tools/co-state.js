/* ============================================================
   Campaign Overview — Shared State
   ============================================================ */

export const CO = {
  panelEl:          null,
  visible:          false,
  activeTab:        "sessions",
  activeSessionId:  null,   // currently selected session ID
  noteFilter:       "",     // current note filter string
  _settingHookId:    null,
  _combatTabHookId:  null,
  // Party tab hooks
  party: {
    timeHookId:       null,
    actorHookId:      null,
    settingHookId:    null,
    tokenHookId:      null,
    tokenDeleteHookId: null,
  },
  // Location tab state
  loc: {
    mode:             "party",   // "party" | "hover" | "locked"
    lockedHex:        null,      // { i, j }
    hoverHex:         null,      // { i, j }
    currentHex:       null,      // { i, j } currently displayed
    activeSubTab:     "journal", // "journal" | "zone" | "notes" | "src:<sourceId>"
    ctrlHeld:         false,
    partyHexOverride: null,
    moveHandler:      null,
    downHandler:      null,
    keyDown:          null,
    keyUp:            null,
    hooks:            null,
    noteFilter:        "",     // note filter string for hex/exploration notes
    // Exploration-mode state
    lockedLocationId:  null,
    hoverLocationId:   null,
    currentLocationId: null,
    // Additional-source tab state
    srcState: {},    // { [sourceId]: { pageIdx } } — PDF viewer position per source
    _srcKey:  null,  // hex / location key srcState belongs to (reset when it changes)
    _srcSig:  null,  // signature of the source list the tab was rendered with
  },
  // Turn tracker hooks
  tracker: {
    updateHookId: null,   // cmTurnTrackerUpdate hook
    sceneHookId:  null,   // canvasReady / updateScene hook
    // Render memoization — signatures of the last-drawn strip/tab state so
    // updateWorldTime ticks that change nothing visible skip the DOM rebuild.
    _lastBarSig:  null,
    _lastTabSig:  null,
  },
};
