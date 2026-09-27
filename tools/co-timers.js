/* ============================================================
   Campaign Overview — Timers
   Named countdown timers (in turns, minutes, hours, days or
   months) shown in the Tracker tab's right pane; days+ timers
   render in a separate "Long Term" section. State is derived from world time on every render
   (endsAt model), so there's no tick loop and no drift.

   Two types are supported:
     - "basic": pure countdown.
     - "light": applies an actual light source to one or more
       selected tokens; restores the previous light on expiry
       or delete.

   Presets store reusable (basic or light) configs; applying a
   preset creates new timers, one per selected token (light) or
   one timer (basic).
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { escHtml, escAttr, uid } from "./utils.js";

const KEY        = "trackerTimers";
const PRESET_KEY = "trackerTimerPresets";

// ── Storage ───────────────────────────────────────────────────────────────────

export function getTimers() {
  const v = game.settings.get(MODULE_ID, KEY);
  return Array.isArray(v) ? v : [];
}
async function _save(arr) {
  return game.settings.set(MODULE_ID, KEY, arr);
}
export function getPresets() {
  const v = game.settings.get(MODULE_ID, PRESET_KEY);
  return Array.isArray(v) ? v : [];
}
async function _savePresets(arr) {
  return game.settings.set(MODULE_ID, PRESET_KEY, arr);
}
function _isActiveGM() {
  return game.users.activeGM?.id === game.user.id;
}

// ── World-time helpers ────────────────────────────────────────────────────────

function _secsPerTurn() {
  return (game.settings.get(MODULE_ID, "minutesPerTurn") ?? 10) * 60;
}
function _secsPerDay() {
  return (game.settings.get(MODULE_ID, "hoursPerDay") ?? 24) * 3600;
}
function _secsPerMonth() {
  return (game.settings.get(MODULE_ID, "daysPerMonth") ?? 30) * _secsPerDay();
}

// ── Units ─────────────────────────────────────────────────────────────────────
// Timers count down in one of these units. Days+ are "long term" and render in
// their own section of the timers pane. Timers saved before units existed have
// no `unit` and are treated as turns.

export const TIMER_UNITS = {
  turns:   { secs: _secsPerTurn,  suffix: "t",  labelKey: "TimerUnitTurns",   longTerm: false },
  minutes: { secs: () => 60,      suffix: "m",  labelKey: "TimerUnitMinutes", longTerm: false },
  hours:   { secs: () => 3600,    suffix: "h",  labelKey: "TimerUnitHours",   longTerm: false },
  days:    { secs: _secsPerDay,   suffix: "d",  labelKey: "TimerUnitDays",    longTerm: true  },
  months:  { secs: _secsPerMonth, suffix: "mo", labelKey: "TimerUnitMonths",  longTerm: true  },
};

function _unitOf(t) {
  return TIMER_UNITS[t?.unit] ? t.unit : "turns";
}
function _secsPerUnit(unit) {
  return (TIMER_UNITS[unit] ?? TIMER_UNITS.turns).secs();
}
function _unitSuffix(t) {
  return TIMER_UNITS[_unitOf(t)].suffix;
}
export function isLongTerm(t) {
  return TIMER_UNITS[_unitOf(t)].longTerm;
}

// ── Derive ────────────────────────────────────────────────────────────────────

/** World seconds left until expiry. Clamped at 0. Paused timers store the exact
 *  remainder; legacy paused timers stored a whole-turn count instead. */
export function remainingSecs(timer) {
  if (timer.paused) {
    const s = timer.remainingSecsAtPause ?? (timer.remainingAtPause ?? 0) * _secsPerTurn();
    return Math.max(0, s);
  }
  return Math.max(0, timer.endsAt - game.time.worldTime);
}

/** Whole units (in the timer's own unit) left until expiry. Clamped at 0. */
export function remainingUnits(timer) {
  return Math.ceil(remainingSecs(timer) / _secsPerUnit(_unitOf(timer)));
}

/** True if the timer has already fired (and isn't paused). */
export function isExpired(timer) {
  return !timer.paused && timer.endsAt <= game.time.worldTime;
}

/**
 * 0-indexed turn-of-day the timer "fills" on — i.e. the cell that becomes the
 * filled/current one at the moment the timer expires. Returns the same value
 * for both future timers (clock icon ahead of "now") AND already-expired-today
 * timers (stays on the past cell as a historical marker until the day rolls
 * over). Returns null when paused or expiring outside today.
 */
export function expiryTurnOfDay(timer) {
  if (timer.paused) return null;
  const wt       = game.time.worldTime;
  const secsDay  = _secsPerDay();
  const dayStart = Math.floor(wt / secsDay) * secsDay;
  if (timer.endsAt < dayStart)            return null;            // expired before today
  if (timer.endsAt >= dayStart + secsDay) return null;            // expires tomorrow+
  const raw = Math.floor((timer.endsAt - dayStart) / _secsPerTurn());
  return Math.max(0, raw - 1);
}

/** { [turnOfDay]: Timer[] } — for the tracker render path. */
export function timersByTurnOfDay() {
  const map = {};
  for (const t of getTimers()) {
    const turn = expiryTurnOfDay(t);
    if (turn != null) (map[turn] ??= []).push(t);
  }
  return map;
}

// ── Light helpers ─────────────────────────────────────────────────────────────

/** Available light animation options sourced from CONFIG.Canvas.lightAnimations.
 *  Foundry stores .label as a localization key, so resolve it to a display string. */
function _lightAnimations() {
  const map = CONFIG?.Canvas?.lightAnimations ?? {};
  return Object.entries(map).map(([id, v]) => ({
    id,
    label: v.label ? game.i18n.localize(v.label) : id,
  }));
}

/** Fallback coloration-technique list (indices match Foundry's core set) used
 *  only if the shader class can't be reached. */
const _COLORATION_FALLBACK = [
  "Legacy", "Adaptive Luminance", "Adaptive Luminance (Sharpened)", "Distortion",
  "Chroma", "Sunburst", "Light Dome", "Emanation", "Hexagonal Dome",
  "Radial Rainbow", "Fairy Light", "Iridescent Field", "Radial Wave",
  "Fog of War", "Bewitching Wave",
].map((label, value) => ({ value, label }));

/** Coloration-technique options for the light dialog, sourced from Foundry's
 *  AdaptiveLightingShader when available, so labels/order track the core UI. */
function _colorationTechniques() {
  const cls = foundry.canvas?.rendering?.shaders?.AdaptiveLightingShader
           ?? globalThis.AdaptiveLightingShader;
  const map = cls?.SHADER_TECHNIQUES;
  if (!map) return _COLORATION_FALLBACK;
  const out = Object.values(map).map(t => ({
    value: Number(t.id ?? t.value),
    label: t.label ? game.i18n.localize(t.label) : String(t.id ?? t.value),
  })).filter(t => Number.isFinite(t.value));
  return out.length ? out : _COLORATION_FALLBACK;
}

/** Apply a LightSpec to a TokenDocument. Absent keys fall back to Foundry's own
 *  LightData defaults, so partial / legacy specs stay well-formed. */
async function _applyLight(tokenDoc, spec) {
  await tokenDoc.update({ light: {
    bright:      Number(spec.bright) || 0,
    dim:         Number(spec.dim)    || 0,
    angle:       Number(spec.angle)  || 360,
    color:       spec.color || null,
    alpha:       Number(spec.alpha ?? 0.5),
    priority:    Math.round(Number(spec.priority) || 0),
    negative:    !!spec.negative,
    coloration:  Number(spec.coloration ?? 1),
    luminosity:  Number(spec.luminosity  ?? 0.5),
    attenuation: Number(spec.attenuation ?? 0.5),
    saturation:  Number(spec.saturation  ?? 0),
    contrast:    Number(spec.contrast    ?? 0),
    shadows:     Number(spec.shadows     ?? 0),
    animation: {
      type:      spec.animation || null,
      speed:     Math.round(Number(spec.animSpeed     ?? 5)),
      intensity: Math.round(Number(spec.animIntensity ?? 5)),
      reverse:   !!spec.animReverse,
    },
  } });
}

/** Restore a timer's previously-saved token.light. Idempotent. Silent on missing tokens. */
async function _restoreLight(timer) {
  try {
    const scene = game.scenes.get(timer.light?.sceneId);
    const td    = scene?.tokens.get(timer.light?.tokenId);
    if (!td) return;
    await td.update({ light: timer.light.prevLight });
  } catch (e) {
    console.warn("CM | Light timer restore failed:", e);
  }
}

// ── Party-token merge: carry timer-tracked light across merge / unmerge ───────
// The party-token feature (co-party.js) deletes member tokens on merge and
// rebuilds them from prototype on unmerge, so a light timer bound to a member
// token would be orphaned. These helpers move an active light onto the party
// token for the duration of the merge and re-bind everything on unmerge. Timers
// keep counting throughout (the endsAt model needs no token).

/**
 * Active ("light", running, not yet cleaned up, not expired) timers currently
 * bound to any of the given token ids on the given scene. Pure query.
 */
export function getActiveLightTimersForTokens(tokenIds, sceneId) {
  const ids = new Set(tokenIds);
  return getTimers().filter(t =>
    t.type === "light" && !t.paused && !t.cleanedUp &&
    t.light?.sceneId === sceneId &&
    ids.has(t.light?.tokenId) &&
    !isExpired(t));
}

/**
 * GM prompt: which candidate light should the party token show while merged?
 * Modeled on encounter-manager.js `_showTableChoiceDialog`. Resolves to the
 * chosen timer id, or null for "None" / Cancel / close.
 */
function _promptMergeLightChoice(timers) {
  return new Promise((resolve) => {
    let settled = false;
    const _resolve = (val) => { if (!settled) { settled = true; resolve(val); } };

    const rows = timers.map((t, i) => {
      const turns = game.i18n.format("CM.CampaignOverview.MergeLightLeft", { n: remainingUnits(t), u: _unitSuffix(t) });
      return `<button class="cm-tcd-pick" data-idx="${i}" type="button">
        <i class="fa-solid fa-lightbulb"></i>
        <span class="cm-tcd-pick-label">${escHtml(t.name)} (${escHtml(turns)})</span>
      </button>`;
    }).join("");

    const noneRow = `<button class="cm-tcd-pick" data-choice="none" type="button">
      <i class="fa-solid fa-ban"></i>
      <span class="cm-tcd-pick-label">${escHtml(game.i18n.localize("CM.CampaignOverview.MergeLightNone"))}</span>
    </button>`;

    const DialogV2 = foundry.applications.api.DialogV2;
    const dlg = new DialogV2({
      window: { title: game.i18n.localize("CM.CampaignOverview.MergeLightChoiceTitle") },
      content: `
        <div class="cm-table-choice-dialog">
          <p class="cm-tcd-context">${escHtml(game.i18n.localize("CM.CampaignOverview.MergeLightChoiceHint"))}</p>
          <div class="cm-tcd-list">${rows}${noneRow}</div>
        </div>`,
      buttons: [{
        action: "cancel",
        icon: "fa-solid fa-times",
        label: game.i18n.localize("CM.CampaignOverview.MergeLightCancel"),
        default: true,
        callback: () => null,
      }],
      submit: () => _resolve(null),
      close:  () => _resolve(null),
    });

    const hookId = Hooks.on("renderDialogV2", (app, html) => {
      if (app !== dlg) return;
      Hooks.off("renderDialogV2", hookId);
      const el = html instanceof HTMLElement ? html : html[0];
      el?.querySelectorAll(".cm-tcd-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.choice === "none") _resolve(null);
          else _resolve(timers[parseInt(btn.dataset.idx)]?.id ?? null);
          dlg.close();
        });
      });
    });

    dlg.render({ force: true });
  });
}

/**
 * Called from party-token merge, after the party token has been created and the
 * member tokens deleted. Moves one member's tracked light onto the party token
 * (the GM picks when several qualify) and tags every candidate timer with a
 * `light.mergedFrom` marker so unmerge can re-bind it to the member's fresh token.
 *
 * @param {{tokenId:string, actorId:string}[]} memberTokenInfos  members that were merged
 * @param {TokenDocument} partyTokenDoc                           the freshly-created party token
 */
export async function transferLightTimersOnMerge(memberTokenInfos, partyTokenDoc) {
  if (!_isActiveGM() || !partyTokenDoc) return;
  const sceneId      = partyTokenDoc.parent.id;
  const actorByToken = new Map((memberTokenInfos ?? []).map(m => [m.tokenId, m.actorId]));
  const cands        = getActiveLightTimersForTokens([...actorByToken.keys()], sceneId);
  if (!cands.length) return;

  let chosenId;
  if (cands.length === 1) {
    chosenId = cands[0].id;
    ui.notifications.info(game.i18n.format("CM.CampaignOverview.MergeLightMoved", { name: cands[0].name }));
  } else {
    chosenId = await _promptMergeLightChoice(cands);
  }

  // The party token's own light is the restore target for whichever timer we
  // move onto it (so an expiry-while-merged puts the party token back to normal).
  const partyPrev = foundry.utils.deepClone(partyTokenDoc.light?.toObject?.() ?? partyTokenDoc.light ?? {});
  const candIds   = new Set(cands.map(c => c.id));

  const arr = getTimers().map((t) => {
    if (!candIds.has(t.id)) return t;
    const mergedFrom = {
      actorId:     actorByToken.get(t.light.tokenId) ?? null,
      fromTokenId: t.light.tokenId,
      fromSceneId: t.light.sceneId,
    };
    if (t.id === chosenId) {
      return { ...t, light: { ...t.light, mergedFrom, prevLight: partyPrev,
        tokenId: partyTokenDoc.id, sceneId } };
    }
    // Not shown on the party token — park it (null token) until unmerge.
    return { ...t, light: { ...t.light, mergedFrom, detached: true, tokenId: null } };
  });
  await _save(arr);

  if (chosenId) {
    const chosen = arr.find(t => t.id === chosenId);
    if (chosen) await _applyLight(partyTokenDoc, chosen.light);
  }
}

/**
 * Called from party-token unmerge, after the member tokens have been recreated.
 * Re-binds every `mergedFrom`-tagged light timer to its owner's fresh token and
 * re-applies the light — unless the timer expired while merged, in which case it
 * just clears the marker (the torch already burned out).
 */
export async function restoreLightTimersOnUnmerge(sceneId) {
  if (!_isActiveGM()) return;
  const scene = game.scenes.get(sceneId);
  if (!scene) return;

  let changed = false;
  const arr   = [];
  for (const t of getTimers()) {
    const mf = t.light?.mergedFrom;
    if (!mf) { arr.push(t); continue; }
    changed = true;

    const light = { ...t.light };
    delete light.mergedFrom;
    delete light.detached;

    const newTd = mf.actorId ? scene.tokens.find(td => td.actorId === mf.actorId) : null;
    light.sceneId = sceneId;
    light.tokenId = newTd?.id ?? null;

    if (newTd && !t.cleanedUp) {
      light.prevLight = foundry.utils.deepClone(newTd.light?.toObject?.() ?? newTd.light ?? {});
      await _applyLight(newTd, light);
    }
    arr.push({ ...t, light });
  }
  if (changed) await _save(arr);
}

// ── CRUD (GM-gated) ───────────────────────────────────────────────────────────

/**
 * Create one or more timers. For type === "light", a timer is created per
 * currently-selected token (or per token in `opts.tokenIds`), each with a
 * "<TokenName>: <name>" prefixed display name, and the light is applied to
 * each token. For type === "basic", a single tokenless timer is created.
 * Returns the array of created timer entries.
 */
export async function createTimer({ name, duration, unit = "turns", type = "basic", light, tokenIds } = {}) {
  if (!_isActiveGM()) return [];
  const dur = Math.max(1, Math.floor(Number(duration) || 1));
  const wt  = game.time.worldTime;
  unit = TIMER_UNITS[unit] ? unit : "turns";
  const spt = _secsPerUnit(unit);
  const baseName = String(name ?? "").trim() || "Timer";

  if (type === "light") {
    let tokens;
    if (Array.isArray(tokenIds) && tokenIds.length) {
      tokens = tokenIds
        .map(id => canvas.tokens?.get(id)?.document)
        .filter(Boolean);
    } else {
      tokens = (canvas.tokens?.controlled ?? []).map(t => t.document);
    }
    if (!tokens.length) {
      ui.notifications.warn(game.i18n.localize("CM.CampaignOverview.NoTokenSelected"));
      return [];
    }
    const made = [];
    for (const td of tokens) {
      // Snapshot the existing light so cleanup is an idempotent restore.
      const rawLight = td.light?.toObject?.() ?? td.light ?? {};
      const prev     = foundry.utils.deepClone(rawLight);
      await _applyLight(td, light ?? {});
      made.push({
        id:       uid(),
        name:     `${td.name}: ${baseName}`,
        duration: dur,
        unit,
        endsAt:   wt + dur * spt,
        paused:   false,
        type:     "light",
        light: {
          bright:      Number(light?.bright) || 0,
          dim:         Number(light?.dim)    || 0,
          angle:       Number(light?.angle)  || 360,
          color:       light?.color || "#ffffff",
          animation:   light?.animation || "",
          alpha:       Number(light?.alpha ?? 0.5),
          priority:    Math.round(Number(light?.priority) || 0),
          negative:    !!light?.negative,
          coloration:  Number(light?.coloration ?? 1),
          luminosity:  Number(light?.luminosity  ?? 0.5),
          attenuation: Number(light?.attenuation ?? 0.5),
          saturation:  Number(light?.saturation  ?? 0),
          contrast:    Number(light?.contrast    ?? 0),
          shadows:     Number(light?.shadows     ?? 0),
          animSpeed:     Math.round(Number(light?.animSpeed     ?? 5)),
          animIntensity: Math.round(Number(light?.animIntensity ?? 5)),
          animReverse:   !!light?.animReverse,
          tokenId:   td.id,
          sceneId:   td.parent.id,
          prevLight: prev,
        },
      });
    }
    await _save([...getTimers(), ...made]);
    return made;
  }

  // Basic
  const t = {
    id:       uid(),
    name:     baseName,
    duration: dur,
    unit,
    endsAt:   wt + dur * spt,
    paused:   false,
    type:     "basic",
  };
  await _save([...getTimers(), t]);
  return [t];
}

export async function deleteTimer(id) {
  if (!_isActiveGM()) return;
  const t = getTimers().find(x => x.id === id);
  // Active light timer being canceled — restore the token's light first.
  if (t?.type === "light" && !t.cleanedUp) await _restoreLight(t);
  await _save(getTimers().filter(x => x.id !== id));
}

export async function refreshTimer(id) {
  if (!_isActiveGM()) return;
  await _save(getTimers().map(t => t.id !== id ? t : ({
    ...t,
    paused: false,
    remainingAtPause: undefined,
    remainingSecsAtPause: undefined,
    cleanedUp: false,                  // re-activated; allow cleanup on next expiry
    endsAt: game.time.worldTime + t.duration * _secsPerUnit(_unitOf(t)),
  })));
}

export async function togglePause(id) {
  if (!_isActiveGM()) return;
  const timers = getTimers();
  const idx    = timers.findIndex(t => t.id === id);
  if (idx < 0) return;
  const t = timers[idx];

  let updated;
  if (t.paused) {
    // Resume — re-apply the light (it was turned off on pause). Snapshot the
    // token's CURRENT light first so any manual tweaks the GM made during the
    // pause are preserved as the new restore target.
    updated = {
      ...t,
      paused: false,
      remainingAtPause: undefined,
      remainingSecsAtPause: undefined,
      endsAt: game.time.worldTime + remainingSecs(t),
    };
    if (t.type === "light") {
      try {
        const scene = game.scenes.get(t.light?.sceneId);
        const td    = scene?.tokens.get(t.light?.tokenId);
        if (td) {
          const rawLight = td.light?.toObject?.() ?? td.light ?? {};
          const prev     = foundry.utils.deepClone(rawLight);
          await _applyLight(td, t.light);
          updated.light = { ...t.light, prevLight: prev };
        }
      } catch (e) {
        console.warn("CM | Light timer resume failed:", e);
      }
    }
  } else {
    // Pause — flip off the light (restore the snapshotted previous light).
    updated = { ...t, paused: true, remainingAtPause: undefined, remainingSecsAtPause: remainingSecs(t) };
    if (t.type === "light") await _restoreLight(t);
  }
  timers[idx] = updated;
  await _save(timers);
}

// ── Expiration processing ────────────────────────────────────────────────────

/**
 * Forward-crossing expiration processor — called from the updateWorldTime hook
 * with the prev/new world times. Runs light cleanup exactly once per timer
 * (the first time `endsAt` lands inside (prevTime, worldTime]) and marks it
 * `cleanedUp` so subsequent ticks / reloads don't re-restore.
 */
export async function processTimerExpirations(prevTime, worldTime) {
  if (!_isActiveGM()) return;
  if (!(worldTime > prevTime)) return;
  const arr = getTimers();
  let changed = false;
  for (let i = 0; i < arr.length; i++) {
    const t = arr[i];
    if (t.paused || t.cleanedUp) continue;
    if (t.endsAt <= prevTime || t.endsAt > worldTime) continue;
    if (t.type === "light") await _restoreLight(t);
    arr[i] = { ...t, cleanedUp: true };
    changed = true;
  }
  if (changed) await _save(arr);
}

/**
 * One-time catch-up on world load: handles timers that crossed `endsAt` while
 * the world was off (no updateWorldTime fired for that span). Safe to call
 * multiple times — only acts on timers that need cleanup.
 */
export async function processPendingExpirations() {
  if (!_isActiveGM()) return;
  const wt  = game.time.worldTime;
  const arr = getTimers();
  let changed = false;
  for (let i = 0; i < arr.length; i++) {
    const t = arr[i];
    if (t.paused || t.cleanedUp) continue;
    if (t.endsAt > wt) continue;
    if (t.type === "light") await _restoreLight(t);
    arr[i] = { ...t, cleanedUp: true };
    changed = true;
  }
  if (changed) await _save(arr);
}

/**
 * GM-gated cleanup: remove timers whose endsAt is before today's start. Called
 * once on overview open and once per day rollover so stale "Expired" rows
 * don't accumulate across days. Active light cleanups already ran via
 * processTimerExpirations / processPendingExpirations, so this is safe to
 * drop the entries entirely.
 */
export async function purgeExpiredFromPreviousDays() {
  if (!_isActiveGM()) return;
  const dayStart = Math.floor(game.time.worldTime / _secsPerDay()) * _secsPerDay();
  const all      = getTimers();
  const kept     = all.filter(t => t.paused || t.endsAt >= dayStart);
  if (kept.length !== all.length) await _save(kept);
}

// ── Presets ──────────────────────────────────────────────────────────────────

export async function createPreset(preset) {
  if (!_isActiveGM()) return;
  const p = { id: uid(), ...preset };
  await _savePresets([...getPresets(), p]);
  return p;
}
export async function updatePreset(id, patch) {
  if (!_isActiveGM()) return;
  await _savePresets(getPresets().map(p => p.id === id ? { ...p, ...patch, id } : p));
}
export async function deletePreset(id) {
  if (!_isActiveGM()) return;
  await _savePresets(getPresets().filter(p => p.id !== id));
}
/** Apply a saved preset — light presets fan out to all selected tokens. */
export async function applyPreset(id) {
  const p = getPresets().find(x => x.id === id);
  if (!p) return [];
  return createTimer({ name: p.name, duration: p.duration, unit: p.unit, type: p.type, light: p.light });
}

// ── Sort ──────────────────────────────────────────────────────────────────────

/** Active first (asc by remaining time), then paused at the bottom (asc by
 *  remaining time). Compares seconds since a list can mix units. */
export function sortTimers(arr) {
  return [...arr].sort((a, b) => {
    if (a.paused !== b.paused) return a.paused ? 1 : -1;
    return remainingSecs(a) - remainingSecs(b);
  });
}

// ── UI: timer row ────────────────────────────────────────────────────────────

function _timerRowHtml(t) {
  const rem      = remainingUnits(t);
  const expired  = !t.paused && rem === 0;
  const cls = [
    "cm-tm-row",
    t.paused ? "cm-tm-row--paused" : "",
    expired  ? "cm-tm-row--expired" : "",
  ].filter(Boolean).join(" ");
  const remText = expired
    ? game.i18n.localize("CM.CampaignOverview.TimerExpired")
    : `${rem}${_unitSuffix(t)}`;
  const isGM = game.user.isGM;
  const disabled = isGM ? "" : "disabled";
  const typeIcon = t.type === "light"
    ? `<i class="fa-solid fa-lightbulb cm-tm-type-icon" title="${escAttr(game.i18n.localize("CM.CampaignOverview.TimerTypeLight"))}"></i>`
    : "";
  return `
    <li class="${cls}" data-timer-id="${t.id}">
      <div class="cm-tm-name" title="${escAttr(t.name)}">${typeIcon}${escHtml(t.name)}</div>
      <div class="cm-tm-remain">${remText}</div>
      <div class="cm-tm-controls">
        <button class="cm-tm-btn cm-tm-pause"   title="${t.paused ? "Resume" : "Pause"}" ${disabled}>
          <i class="fa-solid ${t.paused ? "fa-play" : "fa-pause"}"></i>
        </button>
        <button class="cm-tm-btn cm-tm-refresh" title="Refresh" ${disabled}>
          <i class="fa-solid fa-rotate-left"></i>
        </button>
        <button class="cm-tm-btn cm-tm-delete"  title="Delete" ${disabled}>
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    </li>`;
}

export function renderTimersPane(rootEl) {
  if (!rootEl) return;
  const sorted   = sortTimers(getTimers());
  const timers   = sorted.filter(t => !isLongTerm(t));
  const longTerm = sorted.filter(isLongTerm);
  const isGM     = game.user.isGM;
  const empty    = game.i18n.localize("CM.CampaignOverview.TimerEmpty");
  rootEl.innerHTML = `
    <div class="cm-tm-header">
      <span class="cm-tm-title">${game.i18n.localize("CM.CampaignOverview.Timers")}</span>
      <div class="cm-tm-header-btns">
        <button class="cm-tm-presets" ${isGM ? "" : "disabled"}>
          <i class="fa-solid fa-bookmark"></i> ${game.i18n.localize("CM.CampaignOverview.Presets")}
        </button>
        <button class="cm-tm-new" ${isGM ? "" : "disabled"}>
          <i class="fa-solid fa-plus"></i> ${game.i18n.localize("CM.CampaignOverview.NewTimer")}
        </button>
      </div>
    </div>
    ${timers.length || longTerm.length ? `
    <div class="cm-tm-col-headers">
      <span class="cm-tm-col-name">${escHtml(game.i18n.localize("CM.CampaignOverview.TimerName"))}</span>
      <span class="cm-tm-col-dur" title="${escAttr(game.i18n.localize("CM.CampaignOverview.TimerDuration"))}">
        <i class="fa-solid fa-clock"></i>
      </span>
      <span></span>
    </div>` : ""}
    ${timers.length || !longTerm.length ? `
    <ul class="cm-tm-list">
      ${timers.length
        ? timers.map(_timerRowHtml).join("")
        : `<li class="cm-tm-empty">${escHtml(empty)}</li>`}
    </ul>` : ""}
    ${longTerm.length ? `
    <div class="cm-tm-section-title">${escHtml(game.i18n.localize("CM.CampaignOverview.TimersLongTerm"))}</div>
    <ul class="cm-tm-list">${longTerm.map(_timerRowHtml).join("")}</ul>` : ""}`;

  rootEl.querySelector(".cm-tm-new")?.addEventListener("click", () => _openTimerDialog());
  rootEl.querySelector(".cm-tm-presets")?.addEventListener("click", () => _openPresetsDialog());
  rootEl.querySelectorAll(".cm-tm-list").forEach(list => list.addEventListener("click", async (e) => {
    const row = e.target.closest("[data-timer-id]");
    if (!row) return;
    const id = row.dataset.timerId;
    if      (e.target.closest(".cm-tm-pause"))   await togglePause(id);
    else if (e.target.closest(".cm-tm-refresh")) await refreshTimer(id);
    else if (e.target.closest(".cm-tm-delete"))  await deleteTimer(id);
  }));
}

// ── UI: New / Edit dialog ────────────────────────────────────────────────────

/**
 * Unified timer / preset dialog.
 *   mode = "createTimer" (default): builds a runtime timer; the "Save as preset"
 *       checkbox optionally also persists a preset.
 *   mode = "editPreset": pre-fills from preset, hides save-as-preset checkbox,
 *       saves updates back to the preset (no timer creation).
 */
function _openTimerDialog({ mode = "createTimer", preset = null } = {}) {
  const isEdit = mode === "editPreset";
  const LIGHT_DEFAULTS = {
    bright: 10, dim: 30, angle: 360, animation: "", color: "#ffaa44",
    alpha: 0.5, priority: 0, negative: false,
    coloration: 1, luminosity: 0.5, attenuation: 0.5,
    saturation: 0, contrast: 0, shadows: 0,
    animSpeed: 5, animIntensity: 5, animReverse: false,
  };
  const init = preset ?? { name: "", duration: 6, unit: "turns", type: "basic", light: { ...LIGHT_DEFAULTS } };
  const initLight = { ...LIGHT_DEFAULTS, ...(init.light ?? {}) };
  const initUnit  = _unitOf(init);
  const unitOptions = Object.entries(TIMER_UNITS)
    .map(([id, u]) => `<option value="${id}" ${id === initUnit ? "selected" : ""}>${escHtml(game.i18n.localize("CM.CampaignOverview." + u.labelKey))}</option>`)
    .join("");

  const nameLabel = game.i18n.localize("CM.CampaignOverview.TimerName");
  const durLabel  = game.i18n.localize("CM.CampaignOverview.TimerDuration");
  const typeLabel = game.i18n.localize("CM.CampaignOverview.TimerType");
  const noneLabel = game.i18n.localize("CM.CampaignOverview.LightAnimationNone");
  const title     = isEdit
    ? game.i18n.localize("CM.CampaignOverview.EditPreset")
    : game.i18n.localize("CM.CampaignOverview.NewTimer");

  const animOptions = _lightAnimations()
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(a => `<option value="${escAttr(a.id)}" ${a.id === initLight.animation ? "selected" : ""}>${escHtml(a.label)}</option>`)
    .join("");

  const initColoration = Number(initLight.coloration ?? 1);
  const colorationOptions = _colorationTechniques()
    .map(c => `<option value="${c.value}" ${c.value === initColoration ? "selected" : ""}>${escHtml(c.label)}</option>`)
    .join("");

  // range row: <label> + slider + live numeric readout. `field` is both the
  // initLight key and the element id suffix (id = "cm-tm-dlg-<field>").
  const rangeRow = (field, labelKey, min, max, step) => {
    const v = Number(initLight[field] ?? min);
    return `
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview." + labelKey))}</label>
          <input type="range" id="cm-tm-dlg-${field}" min="${min}" max="${max}" step="${step}" value="${v}">
          <span class="cm-tm-dlg-val">${v}</span>
        </div>`;
  };

  const lightShown = init.type === "light";

  const content = `
    <div class="cm-tm-dlg">
      <div class="cm-tm-dlg-row">
        <label>${escHtml(nameLabel)}</label>
        <input type="text" id="cm-tm-dlg-name" placeholder="e.g. Torch" value="${escAttr(init.name ?? "")}">
      </div>
      <div class="cm-tm-dlg-row">
        <label>${escHtml(typeLabel)}</label>
        <select id="cm-tm-dlg-type">
          <option value="basic" ${init.type === "basic" ? "selected" : ""}>${escHtml(game.i18n.localize("CM.CampaignOverview.TimerTypeBasic"))}</option>
          <option value="light" ${init.type === "light" ? "selected" : ""}>${escHtml(game.i18n.localize("CM.CampaignOverview.TimerTypeLight"))}</option>
        </select>
      </div>
      <div class="cm-tm-dlg-row">
        <label>${escHtml(durLabel)}</label>
        <div class="cm-tm-dlg-dur">
          <input type="number" id="cm-tm-dlg-duration" min="1" value="${Number(init.duration) || 6}">
          <select id="cm-tm-dlg-unit" title="${escAttr(game.i18n.localize("CM.CampaignOverview.TimerUnit"))}">${unitOptions}</select>
        </div>
      </div>

      <div class="cm-tm-dlg-light" style="${lightShown ? "" : "display:none"}">
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightRadius"))}</label>
          <div class="cm-tm-dlg-pair">
            <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightDim"))}
              <input type="number" id="cm-tm-dlg-dim" min="0" value="${Number(initLight.dim) || 0}">
            </label>
            <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightBright"))}
              <input type="number" id="cm-tm-dlg-bright" min="0" value="${Number(initLight.bright) || 0}">
            </label>
          </div>
        </div>
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightAngle"))}</label>
          <input type="number" id="cm-tm-dlg-angle" min="1" max="360" value="${Number(initLight.angle) || 360}">
        </div>
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightColor"))}</label>
          <input type="color" id="cm-tm-dlg-color" value="${escAttr(initLight.color || "#ffaa44")}">
        </div>
        ${rangeRow("alpha", "LightColorIntensity", 0, 1, 0.05)}
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightPriority"))}</label>
          <input type="number" id="cm-tm-dlg-priority" min="0" step="1" value="${Math.round(Number(initLight.priority) || 0)}">
        </div>
        <div class="cm-tm-dlg-row">
          <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightDarknessSource"))}</label>
          <input type="checkbox" id="cm-tm-dlg-negative" ${initLight.negative ? "checked" : ""}>
        </div>
        <div class="cm-tm-dlg-adv-header" data-target="cm-tm-dlg-anim-adv">
          <i class="fa-solid fa-chevron-right"></i>
          <span>${escHtml(game.i18n.localize("CM.CampaignOverview.LightAnimation"))}</span>
        </div>
        <div class="cm-tm-dlg-anim-adv" id="cm-tm-dlg-anim-adv" style="display:none">
          <div class="cm-tm-dlg-row">
            <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightAnimationType"))}</label>
            <select id="cm-tm-dlg-anim">
              <option value="" ${!initLight.animation ? "selected" : ""}>${escHtml(noneLabel)}</option>
              ${animOptions}
            </select>
          </div>
          ${rangeRow("animSpeed", "LightAnimationSpeed", 0, 10, 1)}
          ${rangeRow("animIntensity", "LightAnimationIntensity", 0, 10, 1)}
          <div class="cm-tm-dlg-row">
            <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightAnimationReverse"))}</label>
            <input type="checkbox" id="cm-tm-dlg-animReverse" ${initLight.animReverse ? "checked" : ""}>
          </div>
        </div>
        <div class="cm-tm-dlg-adv-header" data-target="cm-tm-dlg-adv">
          <i class="fa-solid fa-chevron-right"></i>
          <span>${escHtml(game.i18n.localize("CM.CampaignOverview.LightAdvanced"))}</span>
        </div>
        <div class="cm-tm-dlg-adv" id="cm-tm-dlg-adv" style="display:none">
          <div class="cm-tm-dlg-row">
            <label>${escHtml(game.i18n.localize("CM.CampaignOverview.LightColoration"))}</label>
            <select id="cm-tm-dlg-coloration">${colorationOptions}</select>
          </div>
          ${rangeRow("luminosity", "LightLuminosity", -1, 1, 0.05)}
          ${rangeRow("attenuation", "LightAttenuation", 0, 1, 0.05)}
          ${rangeRow("saturation", "LightSaturation", -1, 1, 0.05)}
          ${rangeRow("contrast", "LightContrast", -1, 1, 0.05)}
          ${rangeRow("shadows", "LightShadows", 0, 1, 0.05)}
        </div>
      </div>

      ${isEdit ? "" : `
      <label class="cm-tm-dlg-row cm-tm-dlg-preset">
        <input type="checkbox" id="cm-tm-dlg-save-preset">
        ${escHtml(game.i18n.localize("CM.CampaignOverview.SaveAsPreset"))}
      </label>`}
    </div>`;

  const okLabel = isEdit
    ? game.i18n.localize("CM.CampaignOverview.UpdatePreset")
    : "Create";

  const dlg = new Dialog({
    title,
    content,
    buttons: {
      save: {
        icon:  '<i class="fa-solid fa-check"></i>',
        label: okLabel,
        callback: async (html) => {
          const el = html[0] ?? html;
          const type     = el.querySelector("#cm-tm-dlg-type")?.value ?? "basic";
          const name     = el.querySelector("#cm-tm-dlg-name")?.value ?? "";
          const duration = parseInt(el.querySelector("#cm-tm-dlg-duration")?.value) || 1;
          const unit     = el.querySelector("#cm-tm-dlg-unit")?.value ?? "turns";
          const num = (sel, dflt) => {
            const v = parseFloat(el.querySelector(sel)?.value);
            return Number.isFinite(v) ? v : dflt;
          };
          const light = (type === "light") ? {
            bright:    parseInt(el.querySelector("#cm-tm-dlg-bright")?.value) || 0,
            dim:       parseInt(el.querySelector("#cm-tm-dlg-dim")?.value)    || 0,
            angle:     parseInt(el.querySelector("#cm-tm-dlg-angle")?.value)  || 360,
            animation: el.querySelector("#cm-tm-dlg-anim")?.value ?? "",
            color:     el.querySelector("#cm-tm-dlg-color")?.value ?? "#ffaa44",
            alpha:       num("#cm-tm-dlg-alpha", 0.5),
            priority:    Math.round(num("#cm-tm-dlg-priority", 0)),
            negative:    !!el.querySelector("#cm-tm-dlg-negative")?.checked,
            coloration:  Math.round(num("#cm-tm-dlg-coloration", 1)),
            luminosity:  num("#cm-tm-dlg-luminosity",  0.5),
            attenuation: num("#cm-tm-dlg-attenuation", 0.5),
            saturation:  num("#cm-tm-dlg-saturation",  0),
            contrast:    num("#cm-tm-dlg-contrast",    0),
            shadows:     num("#cm-tm-dlg-shadows",     0),
            animSpeed:     Math.round(num("#cm-tm-dlg-animSpeed",     5)),
            animIntensity: Math.round(num("#cm-tm-dlg-animIntensity", 5)),
            animReverse:   !!el.querySelector("#cm-tm-dlg-animReverse")?.checked,
          } : undefined;

          if (isEdit) {
            const patch = { name: String(name).trim() || "Timer", duration, unit, type };
            if (type === "light") patch.light = light; else delete patch.light;
            await updatePreset(preset.id, patch);
            return;
          }

          // Optionally save as preset (always before creating the timer so the
          // preset captures the pre-prefix bare name).
          const savePreset = el.querySelector("#cm-tm-dlg-save-preset")?.checked;
          if (savePreset && String(name).trim()) {
            const p = { name: String(name).trim(), duration, unit, type };
            if (type === "light") p.light = light;
            await createPreset(p);
          }

          await createTimer({ name, duration, unit, type, light });
        },
      },
      cancel: { icon: '<i class="fa-solid fa-times"></i>', label: "Cancel" },
    },
    default: "save",
    render: (html) => {
      const el      = html[0] ?? html;
      const typeSel = el.querySelector("#cm-tm-dlg-type");
      const lightEl = el.querySelector(".cm-tm-dlg-light");
      // Foundry Dialog locks its height to the initial content; re-fit after any
      // show/hide so freshly-revealed fields aren't clipped at the bottom.
      const refit = () => dlg.setPosition({ height: "auto" });

      typeSel?.addEventListener("change", () => {
        lightEl.style.display = typeSel.value === "light" ? "" : "none";
        refit();
      });

      // Collapsible sub-sections: the animation-detail chevron and the
      // "Advanced" header each toggle the block named by their data-target.
      for (const toggle of el.querySelectorAll("[data-target]")) {
        toggle.addEventListener("click", () => {
          const block = el.querySelector("#" + toggle.dataset.target);
          if (!block) return;
          const open = block.style.display === "none";
          block.style.display = open ? "" : "none";
          toggle.classList.toggle("is-open", open);
          refit();
        });
      }

      // Live numeric readout beside each slider.
      for (const slider of el.querySelectorAll('.cm-tm-dlg-row input[type="range"]')) {
        slider.addEventListener("input", () => {
          const out = slider.parentElement.querySelector(".cm-tm-dlg-val");
          if (out) out.textContent = slider.value;
        });
      }
    },
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  dlg.render(true);
}

// ── UI: Presets dialog ───────────────────────────────────────────────────────

function _presetRowHtml(p) {
  const isLight = p.type === "light";
  const icon    = isLight ? "fa-lightbulb" : "fa-hourglass-half";
  const isGM    = game.user.isGM;
  const dis     = isGM ? "" : "disabled";
  return `
    <li class="cm-tm-presets-row" data-preset-id="${p.id}">
      <i class="fa-solid ${icon} cm-tm-presets-icon"></i>
      <span class="cm-tm-presets-name" title="${escAttr(p.name)}">${escHtml(p.name)}</span>
      <span class="cm-tm-presets-dur">${Number(p.duration) || 0}${_unitSuffix(p)}</span>
      <button class="cm-tm-presets-edit" title="${escAttr(game.i18n.localize("CM.CampaignOverview.EditPreset"))}" ${dis}>
        <i class="fa-solid fa-pen"></i>
      </button>
      <button class="cm-tm-presets-del"  title="${escAttr(game.i18n.localize("CM.CampaignOverview.DeletePreset"))}" ${dis}>
        <i class="fa-solid fa-trash"></i>
      </button>
    </li>`;
}

function _openPresetsDialog() {
  const title = game.i18n.localize("CM.CampaignOverview.PresetsTitle");
  const dlg = new Dialog({
    title,
    content: `
      <div class="cm-tm-presets-wrap">
        <div class="cm-tm-presets-col-headers">
          <span></span>
          <span class="cm-tm-col-name">${escHtml(game.i18n.localize("CM.CampaignOverview.TimerName"))}</span>
          <span class="cm-tm-col-dur" title="${escAttr(game.i18n.localize("CM.CampaignOverview.TimerDuration"))}">
            <i class="fa-solid fa-clock"></i>
          </span>
          <span></span>
          <span></span>
        </div>
        <ul class="cm-tm-presets-list"></ul>
      </div>`,
    buttons: { close: { label: "Close" } },
    default: "close",
    render: (html) => {
      const el   = html[0] ?? html;
      const list = el.querySelector(".cm-tm-presets-list");
      const draw = () => {
        const presets = getPresets();
        list.innerHTML = presets.length
          ? presets.map(_presetRowHtml).join("")
          : `<li class="cm-tm-empty">${escHtml(game.i18n.localize("CM.CampaignOverview.NoPresets"))}</li>`;
      };
      draw();

      // Live refresh while the dialog is open (settings can change via Edit/Delete).
      const hookId = Hooks.on("updateSetting", (s) => {
        if (s?.key?.includes("trackerTimerPresets")) Promise.resolve().then(draw);
      });
      // Tear down when the dialog closes.
      const origClose = dlg.close.bind(dlg);
      dlg.close = (...args) => { Hooks.off("updateSetting", hookId); return origClose(...args); };

      list.addEventListener("click", async (e) => {
        const row = e.target.closest("[data-preset-id]");
        if (!row) return;
        const id = row.dataset.presetId;
        const p  = getPresets().find(x => x.id === id);
        if (!p) return;
        if (e.target.closest(".cm-tm-presets-edit")) {
          _openTimerDialog({ mode: "editPreset", preset: p });
          return;
        }
        if (e.target.closest(".cm-tm-presets-del")) {
          await deletePreset(id);
          return;
        }
        // Row body click → apply.
        const made = await applyPreset(id);
        if (made?.length) {
          ui.notifications.info(`Applied ${p.name} (×${made.length})`);
          dlg.close();
        }
      });
    },
  }, { classes: ["cm-config-dialog-app"], width: 360 });
  dlg.render(true);
}
