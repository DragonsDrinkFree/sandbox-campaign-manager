/* ============================================================
   Campaign Master — Encounter Manager
   Handles encounter rolls triggered by:
     - Daily check   (updateWorldTime crosses the configured check hour per entry)
     - Entering hex  (updateToken with position change)
     - Leaving hex   (preUpdateToken with position change)
   Only fires for the GM client.
   ============================================================ */

import { addSessionNote } from "./co-sessions.js";
import { purgeExpiredFromPreviousDays } from "./co-timers.js";
import { formatWorldDate } from "./calendar.js";

const CM_EM = { watcher: null };

const _MODULE_ID = "sandbox-campaign-manager";

// ── Threshold parser ──────────────────────────────────────────────────────────
// ""  / null  → [] (always trigger)
// "1,2"       → [1, 2]
// "1-3"       → [1, 2, 3]

// ── Roll-mode-aware chat privacy ─────────────────────────────────────────────
// Manual (V14-safe) equivalent of ChatMessage.applyRollMode for the four core
// modes — see the note in _drawAndPostTable for why we don't call that or
// draw({rollMode}) directly.

function _messageDataForRollMode(rollMode) {
  switch (rollMode) {
    case "blindroll": return { whisper: ChatMessage.getWhisperRecipients("GM"), blind: true };
    case "selfroll":  return { whisper: [game.user.id] };
    case "gmroll":    return { whisper: ChatMessage.getWhisperRecipients("GM") };
    case "roll":
    default:          return {};   // public
  }
}

/** messageData for an entry's table/macro draw: GM-only when privateResults
 *  is true, otherwise the GM's current core roll-mode setting, read fresh at
 *  roll time so it reflects whatever's selected in the chat log right now. */
function _resultMessageData(privateResults) {
  return privateResults
    ? { whisper: ChatMessage.getWhisperRecipients("GM") }
    : _messageDataForRollMode(game.settings.get("core", "rollMode"));
}

function _parseThreshold(str) {
  if (!str?.trim()) return [];
  const s = str.trim();
  if (s.includes("-")) {
    const [a, b] = s.split("-").map(Number);
    const arr = [];
    for (let i = a; i <= b; i++) arr.push(i);
    return arr;
  }
  return s.split(",").map(p => parseInt(p.trim())).filter(n => !isNaN(n));
}

// ── Daily check-time crossing detector ───────────────────────────────────────

function _crossedCheckTime(prevTime, worldTime, secsPerDay, checkOffset) {
  const dayStart = Math.floor(prevTime  / secsPerDay);
  const dayEnd   = Math.floor(worldTime / secsPerDay);
  for (let d = dayStart; d <= dayEnd; d++) {
    const t = d * secsPerDay + checkOffset;
    if (t > prevTime && t <= worldTime) return true;
  }
  return false;
}

// ── Per-turn boundary crossing detector ───────────────────────────────────────
// Returns true if worldTime crossed at least one multiple of secsPerTurn
// (counted from worldTime=0) since prevTime.

function _crossedTurnTime(prevTime, worldTime, secsPerTurn) {
  if (secsPerTurn <= 0) return false;
  const prevTurn = Math.floor(prevTime  / secsPerTurn);
  const currTurn = Math.floor(worldTime / secsPerTurn);
  return currTurn > prevTurn;
}

// ── Core roll ─────────────────────────────────────────────────────────────────
// enc: { uuid, die?, threshold?, frequency, checkHour, inheritedFrom }
// ctx: { tokenName, locationLabel }
// subtables: [{ uuid, keyword, inheritedFrom }] — checked against draw results
//
// If enc.die is empty the table draws automatically (100% chance).

// ── GM table-choice dialog (List table type) ──────────────────────────────────
// Resolves to the chosen document, or null if cancelled.

async function _showTableChoiceDialog(uuids, { tokenName, locationLabel }) {
  // Resolve all docs up front
  const entries = await Promise.all(uuids.map(async (uuid) => {
    const doc = await fromUuid(uuid).catch(() => null);
    return { uuid, doc, name: doc?.name ?? uuid };
  }));

  // Use a wrapper so the first call wins — close() fires its callback which
  // would otherwise race against the button click's resolve call.
  return new Promise((resolve) => {
    let settled = false;
    const _resolve = (val) => { if (!settled) { settled = true; resolve(val); } };

    const rows = entries.map((e, i) => {
      const icon    = e.doc?.documentName === "Macro" ? "fa-terminal" : "fa-dice-d20";
      const dimmed  = e.doc ? "" : " cm-tcd-row--missing";
      const safeName = e.name.replace(/</g, "&lt;");
      return `<button class="cm-tcd-pick${dimmed}" data-idx="${i}" type="button">
        <i class="fa-solid ${icon}"></i>
        <span class="cm-tcd-pick-label">Roll: ${safeName}</span>
      </button>`;
    }).join("");

    const DialogV2 = foundry.applications.api.DialogV2;
    const dlg = new DialogV2({
      window: { title: `Encounter — choose table` },
      content: `
        <div class="cm-table-choice-dialog">
          <div class="cm-tcd-context">
            <i class="fa-solid fa-location-dot"></i>
            ${tokenName} → <b>${locationLabel}</b>
          </div>
          <div class="cm-tcd-list">${rows || "<p style='color:#555'>No tables configured.</p>"}</div>
        </div>`,
      buttons: [{
        action: "cancel",
        icon: "fa-solid fa-times",
        label: "Cancel",
        default: true,
        callback: () => null,
      }],
      submit: () => _resolve(null),
      close:  () => _resolve(null),
    });

    // V2 has no per-instance render callback — hook the global event once and
    // filter by app identity, then wire the custom in-content row buttons.
    const hookId = Hooks.on("renderDialogV2", (app, html) => {
      if (app !== dlg) return;
      Hooks.off("renderDialogV2", hookId);
      const el = html instanceof HTMLElement ? html : html[0];
      el?.querySelectorAll(".cm-tcd-pick[data-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.dataset.idx);
          _resolve(entries[idx] ?? null);  // resolve before closing
          dlg.close();
        });
      });
    });

    dlg.render({ force: true });
  });
}

export async function rollEncounterCheck(enc, { tokenName, locationLabel }, subtables = []) {
  const isListType = enc.tableType === "list";

  // List type needs at least one uuid; single type needs enc.uuid
  if (isListType) {
    if (!Array.isArray(enc.uuids) || !enc.uuids.length) return;
  } else {
    if (!enc?.uuid) return;
  }

  const typeLabel = enc.primary === true ? game.i18n.localize("CM.Config.TypePrimary") : game.i18n.localize("CM.Config.TypeSecondary");
  const viaLabel  = enc.inheritedFrom
    ? `<span style="color:#555;font-size:10px;"> via ${enc.inheritedFrom}</span>` : "";

  // For list type: show the die check first, then the GM choice dialog on trigger
  const tableName = isListType
    ? `[List: ${enc.uuids.length} table${enc.uuids.length !== 1 ? "s" : ""}]`
    : ((await fromUuid(enc.uuid).catch(() => null))?.name ?? enc.uuid);

  // ── Roll check (optional) ─────────────────────────────────────────────────
  const hasDie = !!(enc.die?.trim());
  let roll      = null;
  let triggered = true;
  let thrLabel  = "auto";

  if (hasDie) {
    try {
      roll = await new Roll(enc.die).evaluate();
    } catch (e) {
      console.warn("Campaign Master | Bad encounter die formula:", enc.die, e);
      return;
    }
    const threshold = _parseThreshold(enc.threshold);
    triggered = !threshold.length || threshold.includes(roll.total);
    thrLabel  = threshold.length ? enc.threshold : "any";
  }

  if (!triggered) {
    ChatMessage.create({
      content: `
        <div style="border:1px solid #444;border-radius:6px;padding:6px 10px;
            background:#1a1a1a;font-size:12px;line-height:1.7;color:#aaa;">
          <b style="color:#888;">🎲 ${game.i18n.localize("CM.Encounter.NoEncounterTitle")}</b>
          <div><span style="color:#666;">Token:</span> ${tokenName} → <b>${locationLabel}</b></div>
          <div><span style="color:#666;">${game.i18n.localize("CM.Encounter.Rolled")}</span>
            <b style="color:#ccc;">${roll.total}</b> on <code>${enc.die}</code>
            — ${game.i18n.localize("CM.Encounter.Threshold")} ${thrLabel} — <i>${game.i18n.localize("CM.Encounter.NoTrigger")}</i>
          </div>
          <div><span style="color:#666;">[${typeLabel}] ${game.i18n.localize("CM.Encounter.TableLabel")}</span> ${tableName}${viaLabel}</div>
        </div>`,
      speaker: { alias: game.i18n.localize("CM.Encounter.Speaker") },
      whisper: ChatMessage.getWhisperRecipients("GM"),
    });
    return;
  }

  // ── Announce trigger ──────────────────────────────────────────────────────
  const rollLine = roll
    ? `<b style="color:#e8c040;">${roll.total}</b> on <code>${enc.die}</code> — ${game.i18n.localize("CM.Encounter.Threshold")} ${thrLabel} — <b style="color:#e8c040;">${game.i18n.localize("CM.Encounter.TriggeredLabel")}</b>`
    : `<span style="color:#e8c040;">${game.i18n.localize("CM.Encounter.AutoLabel")}</span>`;

  ChatMessage.create({
    content: `
      <div style="border:1px solid #c0a020;border-radius:6px;padding:6px 10px;
          background:#1a1500;font-size:12px;line-height:1.7;color:#aaa;">
        <b style="color:#e8c040;">⚔️ ${game.i18n.localize("CM.Encounter.EncounterTitle")}</b>
        <div><span style="color:#666;">Token:</span> ${tokenName} → <b>${locationLabel}</b></div>
        <div><span style="color:#666;">${game.i18n.localize("CM.Encounter.Rolled")}</span> ${rollLine}</div>
        <div><span style="color:#666;">[${typeLabel}] ${game.i18n.localize("CM.Encounter.TableLabel")}</span> ${tableName}${viaLabel}</div>
      </div>`,
    speaker: { alias: game.i18n.localize("CM.Encounter.Speaker") },
    whisper: ChatMessage.getWhisperRecipients("GM"),
  });

  // ── Resolve doc: for list type show GM choice dialog ─────────────────────
  let doc;
  if (isListType) {
    const chosen = await _showTableChoiceDialog(enc.uuids, { tokenName, locationLabel });
    if (!chosen) return;  // GM cancelled
    doc = chosen.doc;
  } else {
    doc = await fromUuid(enc.uuid).catch(() => null);
  }

  await _drawAndPostTable(doc, subtables, { privateResults: enc.privateResults !== false });
}

/**
 * Shared "draw a table (or execute a macro) + match keywords against subtables"
 * tail used by rollEncounterCheck and rollEncounterTable. Posts results to chat
 * via doc.draw() / subDoc.draw(); the subtable keyword-match also posts an
 * announcement card before the subtable draws.
 */
async function _drawAndPostTable(doc, subtables = [], { privateResults = true } = {}) {
  // V14 restructured CONFIG.ChatMessage.modes — string mode keys like "gmroll"
  // crash inside applyMode/draw({rollMode}). _resultMessageData sidesteps the
  // modes registry entirely by building {whisper, blind} by hand.
  const messageData = _resultMessageData(privateResults);

  let resultText = "";
  if (doc?.documentName === "RollTable") {
    // draw() is the canonical V13 method: posts to chat and returns rolled results.
    const drawn  = await doc.draw({ messageData });
    const results = drawn?.results ?? [];

    const textParts = [];
    for (const r of results) {
      // Match against the result Name field — this is what the GM sees in the
      // table editor and what the user intends to use as the keyword target.
      const text = (r.name ?? r._source?.name ?? "").trim();
      if (text) textParts.push(text);
    }
    resultText = textParts.join(" ").trim();
    console.debug(`SCM | Roll resultText="${resultText}" | ${subtables.length} subtable(s)`);
  } else if (doc?.documentName === "Macro") {
    await doc.execute();
  }

  // ── Sub-table keyword matching ────────────────────────────────────────────
  for (const sub of subtables) {
    if (!sub.keyword || !sub.uuid) continue;
    const matched = resultText.toLowerCase().includes(sub.keyword.toLowerCase());
    if (!matched) continue;

    // Resolve sub-table document (async for compendium support)
    const subDoc  = await fromUuid(sub.uuid);
    const subName = subDoc?.name ?? sub.uuid;
    const subVia  = `<span style="color:#555;font-size:10px;"> via ${sub.inheritedFrom}</span>`;

    // Announce keyword match — always visible even if UUID was bad
    ChatMessage.create({
      content: `
        <div style="border:1px solid #4a5a7a;border-radius:6px;padding:6px 10px;
            background:#0d1020;font-size:12px;line-height:1.7;color:#aaa;">
          <b style="color:#7ab0dd;">📋 ${game.i18n.localize("CM.Encounter.SubTableTitle")}</b>
          — ${game.i18n.format("CM.Encounter.KeywordMatched", {keyword: sub.keyword})}
          <div><span style="color:#666;">${game.i18n.localize("CM.Encounter.TableLabel")}</span> ${subName}${subVia}</div>
        </div>`,
      speaker: { alias: game.i18n.localize("CM.Encounter.Speaker") },
      whisper: ChatMessage.getWhisperRecipients("GM"),
    });

    if (!subDoc) {
      console.warn(`Campaign Master | Sub-table UUID not found: "${sub.uuid}"`);
      continue;
    }
    // Each sub-table entry carries its own "always private" checkbox,
    // independent of the parent entry that triggered it.
    const subMessageData = _resultMessageData(sub.privateResults !== false);
    if (subDoc.documentName === "RollTable") await subDoc.draw({ messageData: subMessageData });
    else if (subDoc.documentName === "Macro") await subDoc.execute();
  }
}

/**
 * Direct table roll for the manual encounter popup — skips the die-check entirely
 * and draws either the encounter's UUID (single-type) or the explicit `tableUuid`
 * (one of the entries in a list-type's `uuids[]`). Posts a small "manual roll"
 * announcement card and then runs the shared draw+subtable pipeline.
 */
export async function rollEncounterTable(enc, { tokenName, locationLabel }, subtables = [], { tableUuid } = {}) {
  const uuid = tableUuid || enc?.uuid;
  if (!uuid) return;
  const doc = await fromUuid(uuid).catch(() => null);
  if (!doc) return;

  const typeLabel = enc?.primary === true
    ? game.i18n.localize("CM.Config.TypePrimary")
    : game.i18n.localize("CM.Config.TypeSecondary");
  const viaLabel  = enc?.inheritedFrom
    ? `<span style="color:#555;font-size:10px;"> via ${enc.inheritedFrom}</span>` : "";
  const tableName = doc.name ?? uuid;

  ChatMessage.create({
    content: `
      <div style="border:1px solid #4a4a6a;border-radius:6px;padding:6px 10px;
          background:#15151c;font-size:12px;line-height:1.7;color:#aaa;">
        <b style="color:#9ab0dd;">🎲 ${game.i18n.localize("CM.Encounter.ManualRollTitle")}</b>
        <div><span style="color:#666;">Token:</span> ${tokenName} → <b>${locationLabel}</b></div>
        <div><span style="color:#666;">[${typeLabel}] ${game.i18n.localize("CM.Encounter.TableLabel")}</span> ${tableName}${viaLabel}</div>
      </div>`,
    speaker: { alias: game.i18n.localize("CM.Encounter.Speaker") },
    whisper: ChatMessage.getWhisperRecipients("GM"),
  });

  await _drawAndPostTable(doc, subtables, { privateResults: enc?.privateResults !== false });
}

// ── Token center helper ───────────────────────────────────────────────────────

function _tokenCenter(doc, x, y) {
  return {
    x: x + (doc.width  * canvas.grid.sizeX) / 2,
    y: y + (doc.height * canvas.grid.sizeY) / 2,
  };
}

// ── Watcher ───────────────────────────────────────────────────────────────────

/**
 * Resolve the encounter config + label context for a token position.
 * Returns { resolved, ctx } — context includes tokenName + locationLabel,
 * or null when the scene isn't configured for encounter watching.
 */
function _resolveForToken(tokenDoc, x, y, deps) {
  const sceneSettings = deps.getSceneSettings?.() ?? {};
  const sceneType     = sceneSettings.sceneType;

  if (sceneType === "exploration") {
    if (!deps.getEntityAtPoint || !deps.getResolvedExplorationConfig) return null;
    const c = _tokenCenter(tokenDoc, x, y);
    const { zoneId, roomId, tagIds } = deps.getEntityAtPoint(c.x, c.y);
    const resolved = deps.getResolvedExplorationConfig(zoneId, roomId, tagIds ?? []);
    const zones = deps.getZones?.() ?? {};
    const rooms = deps.getRooms?.() ?? {};
    const roomName = roomId ? (rooms[roomId]?.name ?? null) : null;
    const zoneName = zoneId ? (zones[zoneId]?.name ?? null) : null;
    const locationLabel = roomName ?? zoneName ?? "Unknown";
    return { resolved, ctx: { tokenName: tokenDoc.name, locationLabel } };
  }

  // Overland (default)
  if (!deps.getResolvedConfig) return null;
  const c   = _tokenCenter(tokenDoc, x, y);
  const off = canvas.grid.getOffset(c);
  const resolved = deps.getResolvedConfig(off.i, off.j);
  return {
    resolved,
    ctx: {
      tokenName:     tokenDoc.name,
      locationLabel: resolved.hexName || `[${off.i},${off.j}]`,
    },
  };
}

// ── Group-token resolver ──────────────────────────────────────────────────────
// Returns a single token representing the party's position for group rolls.
// Prefers the active party's designated token; falls back to the first
// non-hidden player-owned token; returns null if the scene has no party presence.

function _groupToken(deps) {
  const partyTokenId = deps.getActiveParty?.()?.partyTokenId ?? null;
  const placeable = canvas.tokens?.placeables ?? [];

  // 1. Designated party token
  if (partyTokenId) {
    const t = placeable.find(t => t.id === partyTokenId);
    if (t) return t;
  }

  // 2. First player-owned non-hidden token
  const pc = placeable.find(t => !t.document.hidden && t.document.hasPlayerOwner);
  if (pc) return pc;

  // 3. Any non-hidden token (overland party tokens are often GM-placed)
  return placeable.find(t => !t.document.hidden) ?? null;
}

// ── Party-owned token guard ───────────────────────────────────────────────────
// Returns true if this token should trigger entering/leaving checks.
// Fires for the designated party token, or any player-owned token when no
// party token is set.

function _isPartyToken(tokenDoc, deps) {
  const partyTokenId = deps.getActiveParty?.()?.partyTokenId ?? null;
  if (partyTokenId) return tokenDoc.id === partyTokenId;
  return tokenDoc.hasPlayerOwner;
}

export function startEncounterWatcher(deps) {
  if (CM_EM.watcher) return;

  // ── World-time driven checks (daily + per-turn) — one roll per group ──────
  const hookTime = Hooks.on("updateWorldTime", async (worldTime, delta) => {
    if (!game.user.isGM) return;
    if (!canvas?.scene)  return;
    if (delta <= 0)      return;

    const token = _groupToken(deps);
    if (!token) return;

    const hoursPerDay    = game.settings.get(_MODULE_ID, "hoursPerDay")    ?? 24;
    const minutesPerTurn = game.settings.get(_MODULE_ID, "minutesPerTurn") ?? 10;
    const secsPerDay     = hoursPerDay    * 3600;
    const secsPerTurn    = minutesPerTurn * 60;
    const prevTime       = worldTime - delta;

    const turnCrossed  = _crossedTurnTime(prevTime, worldTime, secsPerTurn);
    // Turn-of-day (1-based), matching _trackerState in campaign-overview.js so
    // the cells the tracker highlights are exactly the turns that roll. An
    // "every N turns" encounter hits turns N, 2N, 3N… of the day. At an exact
    // day rollover the raw value is 0, but that instant is the *last* turn of
    // the outgoing day — so it counts as turnsPerDay, not 0. Otherwise every
    // frequency would fire at midnight (0 % N === 0) even when N doesn't
    // divide the day, which the tracker never highlights.
    const turnsPerDay  = Math.max(1, Math.floor(secsPerDay / secsPerTurn));
    const rawTurnOfDay = Math.floor(
      (((worldTime % secsPerDay) + secsPerDay) % secsPerDay) / secsPerTurn);
    const turnOfDay    = rawTurnOfDay === 0 ? turnsPerDay : rawTurnOfDay;
    const isExploration = deps.getSceneSettings?.()?.sceneType === "exploration";

    // Tracker is now world-time-derived; we just notify listeners on each turn
    // boundary so they refresh. Also post a session note when the day rolls
    // over — the new equivalent of the old "24 turns completed" wrap note.
    if (turnCrossed && isExploration) {
      Hooks.callAll("cmTurnTrackerUpdate");
    }
    const prevDay = Math.floor(prevTime / secsPerDay);
    const newDay  = Math.floor(worldTime / secsPerDay);
    if (newDay > prevDay && isExploration && game.users.activeGM?.id === game.user.id) {
      // Prefer the full in-world date (e.g. "1 Lymewald 1111") when calendar
      // integration is on; otherwise the plain day counter. The note row shows
      // its own clock, so date-only avoids duplicating the time.
      const dayLabel = formatWorldDate(worldTime) ?? `Day ${newDay + 1} started`;
      addSessionNote({ text: dayLabel, tags: ["TRACKER"] }).catch(() => {});
      // Throw out yesterday's expired timers — historical clock icons reset with the day.
      purgeExpiredFromPreviousDays().catch(() => {});
    }

    const result = _resolveForToken(token.document, token.x, token.y, deps);
    if (!result) return;
    const { resolved, ctx } = result;
    const all = [resolved.primary, ...(resolved.secondaries ?? [])].filter(Boolean);

    for (const enc of all) {
      const ev = enc.eventType ?? enc.frequency;
      if (ev === "daily") {
        const checkOffset = (enc.checkHour ?? 6) * 3600;
        if (_crossedCheckTime(prevTime, worldTime, secsPerDay, checkOffset)) {
          await rollEncounterCheck(enc, ctx, resolved.subtables ?? []);
        }
      } else if (ev === "turn") {
        if (turnCrossed) {
          // `||` not `??` — legacy blobs and the duplicate migrator in
          // map-manager.js can still hand us a string or 0 here.
          const freq = Number(enc.frequency) || 1;
          if (turnOfDay % freq === 0) {
            await rollEncounterCheck(enc, ctx, resolved.subtables ?? []);
          }
        }
      }
    }
  });

  // ── Entering — only the designated party token (or any PC when none set) ──
  const hookEnter = Hooks.on("updateToken", async (tokenDoc, changes) => {
    if (!game.user.isGM) return;
    if (changes.x === undefined && changes.y === undefined) return;
    if (!_isPartyToken(tokenDoc, deps)) return;

    const result = _resolveForToken(tokenDoc, changes.x ?? tokenDoc.x, changes.y ?? tokenDoc.y, deps);
    if (!result) return;
    const { resolved, ctx } = result;
    const all = [resolved.primary, ...(resolved.secondaries ?? [])].filter(Boolean);

    for (const enc of all) {
      const ev = enc.eventType ?? enc.frequency;
      if (ev === "entering") {
        await rollEncounterCheck(enc, ctx, resolved.subtables ?? []);
      }
    }
  });

  // ── Leaving — same guard as entering ─────────────────────────────────────
  const hookLeave = Hooks.on("preUpdateToken", (tokenDoc, changes) => {
    if (!game.user.isGM) return;
    if (changes.x === undefined && changes.y === undefined) return;
    if (!_isPartyToken(tokenDoc, deps)) return;

    const result = _resolveForToken(tokenDoc, tokenDoc.x, tokenDoc.y, deps);
    if (!result) return;
    const { resolved, ctx } = result;
    const all = [resolved.primary, ...(resolved.secondaries ?? [])].filter(Boolean);

    for (const enc of all) {
      const ev = enc.eventType ?? enc.frequency;
      if (ev === "leaving") {
        rollEncounterCheck(enc, ctx, resolved.subtables ?? [])
          .catch(e => console.error("SCM | Encounter check failed", e));
      }
    }
  });

  CM_EM.watcher = { hookTime, hookEnter, hookLeave };
}

export function stopEncounterWatcher() {
  if (!CM_EM.watcher) return;
  Hooks.off("updateWorldTime", CM_EM.watcher.hookTime);
  Hooks.off("updateToken",     CM_EM.watcher.hookEnter);
  Hooks.off("preUpdateToken",  CM_EM.watcher.hookLeave);
  CM_EM.watcher = null;
}
