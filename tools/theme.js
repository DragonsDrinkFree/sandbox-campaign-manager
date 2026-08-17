/* ============================================================
   Campaign Master — Theme resolution
   ============================================================

   Resolves the module's effective light/dark theme and stamps it
   onto <body> as `cm-theme-light` / `cm-theme-dark`, which
   tools/theme.css keys its token overrides off.

   Foundry contract (verified against V14.363 source):
     - The user's choice lives in the composite CLIENT setting
       `core.uiConfig`, field `colorScheme.applications`. Values are
       "" (Browser Default -> prefers-color-scheme), "light", "dark".
       Registered at client/game.mjs:1398.
     - Game#configureUI (client/game.mjs:1824) applies the classes
       `theme-light` / `theme-dark` to <body>. Classes, not
       data-theme, and nothing on <html>.
     - NO hook fires on theme change, and the UIConfig settings form
       live-previews by calling game.configureUI() directly WITHOUT
       persisting the setting. A MutationObserver on <body>'s class
       is therefore the only signal that catches both the committed
       change and the live preview.
   ============================================================ */

import { MODULE_ID } from "./const.js";

const SETTING = "uiTheme";

let _observer    = null;
let _mediaQuery  = null;
let _applying    = false;   // re-entrancy guard: our own write mutates body.class

/**
 * The module's theme preference: "auto" | "light" | "dark".
 * Falls back to "auto" before the setting is registered.
 */
function _preference() {
  try { return game.settings.get(MODULE_ID, SETTING) ?? "auto"; }
  catch { return "auto"; }
}

/** True when the OS/browser prefers a dark colour scheme. */
function _prefersDark() {
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? true;
}

/**
 * Resolve the theme the module should render in.
 *
 * In "auto" we read Foundry's own preference rather than sniffing the
 * body class, so we stay correct even if another module has stamped
 * its own classes on <body>. The empty string means "Browser Default",
 * which is what prefers-color-scheme answers.
 *
 * @returns {"light"|"dark"}
 */
export function resolveTheme() {
  const pref = _preference();
  if (pref === "light" || pref === "dark") return pref;

  let core = "";
  try { core = game.settings.get("core", "uiConfig")?.colorScheme?.applications ?? ""; }
  catch { core = ""; }

  if (core === "light" || core === "dark") return core;
  return _prefersDark() ? "dark" : "light";
}

/** Stamp the resolved theme onto <body>. Safe to call repeatedly. */
export function applyTheme() {
  const body = document.body;
  if (!body) return;
  const theme = resolveTheme();
  const wantDark = theme === "dark";

  // No-op when already correct — keeps the MutationObserver from
  // ping-ponging on our own writes.
  if (body.classList.contains(`cm-theme-${theme}`)
    && !body.classList.contains(`cm-theme-${wantDark ? "light" : "dark"}`)) return;

  _applying = true;
  body.classList.toggle("cm-theme-dark",   wantDark);
  body.classList.toggle("cm-theme-light", !wantDark);
  _applying = false;

  Hooks.callAll("cm:themeChanged", theme);
}

/**
 * Watch for theme changes coming from Foundry.
 *
 * Two sources, because there is no hook:
 *   - MutationObserver on <body class> catches Game#configureUI, which
 *     covers both a committed uiConfig change and the settings form's
 *     unsaved live preview.
 *   - The prefers-color-scheme listener covers the "Browser Default"
 *     case, where the OS flips but Foundry's own classes may not.
 */
export function initThemeWatcher() {
  if (_observer) return;

  _observer = new MutationObserver(() => {
    if (_applying) return;   // our own class write, not Foundry's
    applyTheme();
  });
  _observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });

  _mediaQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  _mediaQuery?.addEventListener?.("change", () => applyTheme());
}

/** Tear down the watcher (module disable / teardown). */
export function destroyThemeWatcher() {
  _observer?.disconnect();
  _observer = null;
}
