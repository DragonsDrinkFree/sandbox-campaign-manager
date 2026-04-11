/* ============================================================
   Campaign Master — Encounter Manager
   Handles encounter rolls triggered by:
     - Daily check   (updateWorldTime crosses the configured check hour per entry)
     - Entering hex  (updateToken with position change)
     - Leaving hex   (preUpdateToken with position change)
   Only fires for the GM client.
   ============================================================ */

const CM_EM = { watcher: null };

// ── Threshold parser ──────────────────────────────────────────────────────────
// ""  / null  → [] (always trigger)
// "1,2"       → [1, 2]
// "1-3"       → [1, 2, 3]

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

    const dlg = new Dialog({
      title: `Encounter — choose table`,
      content: `
        <div class="cm-table-choice-dialog">
          <div class="cm-tcd-context">
            <i class="fa-solid fa-location-dot"></i>
            ${tokenName} → <b>${locationLabel}</b>
          </div>
          <div class="cm-tcd-list">${rows || "<p style='color:#555'>No tables configured.</p>"}</div>
        </div>`,
      buttons: {
        cancel: {
          icon:  '<i class="fa-solid fa-times"></i>',
          label: "Cancel",
          callback: () => _resolve(null),
        },
      },
      default: "cancel",
      close: () => _resolve(null),
      render: (html) => {
        const el = html[0] ?? html;
        el.querySelectorAll(".cm-tcd-pick[data-idx]").forEach(btn => {
          btn.addEventListener("click", () => {
            const idx = parseInt(btn.dataset.idx);
            _resolve(entries[idx] ?? null);  // resolve before closing
            dlg.close();
          });
        });
      },
    });
    dlg.render(true);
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

  // ── Draw from table / execute macro ───────────────────────────────────────
  let resultText = "";
  if (doc?.documentName === "RollTable") {
    // draw() is the canonical V13 method: posts to chat and returns rolled results.
    const drawn  = await doc.draw({ rollMode: "gmroll" });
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
    if (subDoc.documentName === "RollTable") await subDoc.draw({ rollMode: "gmroll" });
    else if (subDoc.documentName === "Macro") await subDoc.execute();
  }
}

// ── Token center helper ───────────────────────────────────────────────────────

function _tokenCenter(doc, x, y) {
  return {
    x: x + (doc.width  * canvas.grid.sizeX) / 2,
    y: y + (doc.height * canvas.grid.sizeY) / 2,
  };
}

// ── Watcher ───────────────────────────────────────────────────────────────────

export function startEncounterWatcher({ getResolvedConfig }) {
  if (CM_EM.watcher) return;

  // ── Daily ──────────────────────────────────────────────────────────────────
  // Fires when world time crosses the per-entry check hour on any day.

  const hookTime = Hooks.on("updateWorldTime", async (worldTime, delta) => {
    if (!game.user.isGM) return;
    if (!canvas?.scene)  return;
    if (delta <= 0)      return;

    const hoursPerDay = game.settings.get("sandbox-campaign-manager", "hoursPerDay") ?? 24;
    const secsPerDay  = hoursPerDay * 3600;
    const prevTime    = worldTime - delta;

    const tokens = canvas.tokens?.placeables ?? [];
    for (const token of tokens) {
      const c   = _tokenCenter(token.document, token.x, token.y);
      const off = canvas.grid.getOffset(c);
      const resolved = getResolvedConfig(off.i, off.j);
      const ctx = {
        tokenName:     token.name,
        locationLabel: resolved.hexName || `[${off.i},${off.j}]`,
      };

      // Primary — daily
      if (resolved.primary?.frequency === "daily") {
        const checkOffset = (resolved.primary.checkHour ?? 6) * 3600;
        if (_crossedCheckTime(prevTime, worldTime, secsPerDay, checkOffset)) {
          await rollEncounterCheck(resolved.primary, ctx, resolved.subtables ?? []);
        }
      }

      // Secondaries — daily
      for (const enc of resolved.secondaries ?? []) {
        if (enc.frequency !== "daily") continue;
        const checkOffset = (enc.checkHour ?? 6) * 3600;
        if (_crossedCheckTime(prevTime, worldTime, secsPerDay, checkOffset)) {
          await rollEncounterCheck(enc, ctx, resolved.subtables ?? []);
        }
      }
    }
  });

  // ── Entering hex ───────────────────────────────────────────────────────────

  const hookEnter = Hooks.on("updateToken", async (tokenDoc, changes) => {
    if (!game.user.isGM) return;
    if (changes.x === undefined && changes.y === undefined) return;

    const c   = _tokenCenter(tokenDoc, changes.x ?? tokenDoc.x, changes.y ?? tokenDoc.y);
    const off = canvas.grid.getOffset(c);
    const resolved = getResolvedConfig(off.i, off.j);
    const ctx = {
      tokenName:     tokenDoc.name,
      locationLabel: resolved.hexName || `[${off.i},${off.j}]`,
    };

    if (resolved.primary?.frequency === "entering") {
      await rollEncounterCheck(resolved.primary, ctx, resolved.subtables ?? []);
    }
    for (const enc of resolved.secondaries ?? []) {
      if (enc.frequency === "entering") {
        await rollEncounterCheck(enc, ctx, resolved.subtables ?? []);
      }
    }
  });

  // ── Leaving hex ────────────────────────────────────────────────────────────

  const hookLeave = Hooks.on("preUpdateToken", (tokenDoc, changes) => {
    if (!game.user.isGM) return;
    if (changes.x === undefined && changes.y === undefined) return;

    const c   = _tokenCenter(tokenDoc, tokenDoc.x, tokenDoc.y);
    const off = canvas.grid.getOffset(c);
    const resolved = getResolvedConfig(off.i, off.j);
    const ctx = {
      tokenName:     tokenDoc.name,
      locationLabel: resolved.hexName || `[${off.i},${off.j}]`,
    };

    if (resolved.primary?.frequency === "leaving") {
      rollEncounterCheck(resolved.primary, ctx, resolved.subtables ?? [])
        .catch(e => console.error("SCM | Encounter check failed", e));
    }
    for (const enc of resolved.secondaries ?? []) {
      if (enc.frequency === "leaving") {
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
