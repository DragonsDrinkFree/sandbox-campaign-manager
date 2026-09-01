/* ============================================================
   Campaign Master — Token Movement Tracker tool
   ============================================================ */

const CM_TT = { tracker: null };

function _hexesBetween(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (canvas.grid.size * 0.4)));
  const seen = new Set(), result = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const off = canvas.grid.getOffset({ x: x0 + dx * t, y: y0 + dy * t });
    const key = `${off.i},${off.j}`;
    if (!seen.has(key)) { seen.add(key); result.push(off); }
  }
  return result;
}

export function startTracker({ getTerrainAtPoint, getRegionAtPoint, getResolvedConfig, getMapConfig, getSceneSettings, getMovementRemaining, isOverlandTrackedMove }) {
  if (CM_TT.tracker) return;
  const pending = {};

  const flushMove = (tokenId) => {
    const data = pending[tokenId];
    if (!data) return;
    clearTimeout(data.flushTimer);
    delete pending[tokenId];
    const { name, segments } = data;
    if (!segments.length) return;

    const fromFirst = segments[0].from;
    const toLast    = segments[segments.length - 1].to;
    const waypoints = [{ x: fromFirst.x, y: fromFirst.y }, ...segments.map(s => ({ x: s.to.x, y: s.to.y }))];

    let totalSpaces = segments.length;
    try {
      const result = canvas.grid.measurePath(waypoints);
      totalSpaces = result.spaces ?? Math.round(result.distance / canvas.grid.distance);
    } catch { /* measurePath may fail on non-standard grids; fall back to segment count */ }

    const toOffset = canvas.grid.getOffset({ x: toLast.x, y: toLast.y });
    const mapCfg   = getMapConfig?.() ?? {};
    const ss       = getSceneSettings?.() ?? {};
    const mmEnabled = ss.enabled === true && ss.sceneType === "overland";

    // The overland movement handler already sends its own merged card for
    // GM-triggered tracked party moves — don't duplicate it here.
    if (mmEnabled && isOverlandTrackedMove?.(data.actorId)) return;

    // MM-specific lookups — only when Map Manager is active on this scene
    let destTerrain = null, destRegion = null, resolved = null;
    if (mmEnabled) {
      destTerrain = getTerrainAtPoint(toLast.x, toLast.y);
      destRegion  = getRegionAtPoint(toLast.x, toLast.y);
      resolved    = getResolvedConfig(toOffset.i, toOffset.j);
    }

    // Hex name from hex config, or coordinates fallback
    const hexCfgName = resolved?.hexName ?? null;
    const hexLabel   = hexCfgName
      ? `<b>${hexCfgName}</b> <span style="color:#555;font-size:11px;">[${toOffset.i},${toOffset.j}]</span>`
      : `<code>[${toOffset.i},${toOffset.j}]</code>`;

    const regionLine  = destRegion
      ? `<div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Region")}</span> <b style="color:${destRegion.color}">${destRegion.name}</b></div>`
      : "";
    const terrainLine = destTerrain
      ? `<div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Terrain")}</span> <b style="color:${destTerrain.color}">${destTerrain.name}</b></div>`
      : "";

    const tags = resolved?.tags ?? [];
    const tagsLine = tags.length
      ? `<div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Tags")}</span> ${tags.map(t => `<span style="background:#1a2a3a;border:1px solid #3a5a7a;border-radius:10px;padding:1px 7px;font-size:11px;color:#7ab0dd;">${t}</span>`).join(" ")}</div>`
      : "";

    const enc = resolved?.primary ?? null;
    let encLine = "";
    if (enc?.uuid) {
      const doc      = fromUuidSync(enc.uuid);
      const docName  = doc?.name ?? enc.uuid;
      const details  = [enc.die, enc.threshold].filter(Boolean).join(" / ");
      encLine = `<div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.EncTable")}</span> <b>${docName}</b>${details ? ` <span style="color:#777;font-size:11px;">(${details})</span>` : ""} <span style="color:#555;font-size:11px;">via ${enc.inheritedFrom}</span></div>`;
    }

    // Movement cost — only on MM-enabled scenes with tracked movement
    let movementLine = "";
    if (mmEnabled && (mapCfg.movementType ?? "untracked") !== "untracked" && data.actorId) {
      let totalCost = 0;
      for (const seg of segments) {
        const hexes = _hexesBetween(seg.from.x, seg.from.y, seg.to.x, seg.to.y).slice(1);
        for (const { i, j } of hexes) {
          const c       = canvas.grid.getCenterPoint({ i, j });
          const terrain = getTerrainAtPoint(c.x, c.y);
          const cost    = terrain ? Number(terrain.data?.movementCost ?? 1) : 1;
          if (cost > 0) totalCost += cost;
        }
      }
      if (totalCost > 0) {
        const remaining = getMovementRemaining?.() ?? null;
        const remStr    = remaining != null ? ` (${remaining} ${game.i18n.localize("CM.TokenTracker.RemainingLabel")})` : "";
        movementLine = `<div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Movement")}</span> <b>${totalCost}${remStr}</b></div>`;
      }
    }

    ChatMessage.create({
      content: `<div style="border:1px solid #4a7c4e;border-radius:6px;padding:8px 12px;
                  background:#f4f9f4;font-family:sans-serif;font-size:13px;line-height:1.9;">
        <b>🗺️ ${game.i18n.format("CM.TokenTracker.MovedLabel", {name})}</b>
        <div><span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Hex")}</span> ${hexLabel}</div>
        ${regionLine}${terrainLine}${tagsLine}${encLine}
        <div style="border-top:1px solid #ddd;margin-top:4px;padding-top:4px;">
          <span style="color:#777;">${game.i18n.localize("CM.TokenTracker.Total")}</span> <b>${totalSpaces} ${game.i18n.localize(totalSpaces !== 1 ? "CM.TokenTracker.Spaces" : "CM.TokenTracker.Space")}</b>
        </div>
        ${movementLine}
      </div>`,
      speaker: { alias: game.i18n.localize("CM.TokenTracker.Speaker") },
      whisper: [game.user.id]
    });
  };

  const _tokenCenter = (doc, x, y) => ({
    x: x + (doc.width  * canvas.grid.sizeX) / 2,
    y: y + (doc.height * canvas.grid.sizeY) / 2,
  });

  const hookPre = Hooks.on("preUpdateToken", (tokenDoc, changes) => {
    if (changes.x === undefined && changes.y === undefined) return;
    const id = tokenDoc.id;
    if (!pending[id]) pending[id] = { name: tokenDoc.name, actorId: tokenDoc.actor?.id, segments: [], flushTimer: null };
    pending[id]._segmentStart = _tokenCenter(tokenDoc, tokenDoc.x, tokenDoc.y);
  });

  const hook = Hooks.on("updateToken", (tokenDoc, changes) => {
    if (changes.x === undefined && changes.y === undefined) return;
    const id   = tokenDoc.id;
    const data = pending[id];
    if (!data?._segmentStart) return;
    const from = data._segmentStart;
    const to   = _tokenCenter(tokenDoc, changes.x ?? tokenDoc.x, changes.y ?? tokenDoc.y);
    if (from.x === to.x && from.y === to.y) return;
    data.segments.push({ from, to });
    data._segmentStart = null;
    clearTimeout(data.flushTimer);
    data.flushTimer = setTimeout(() => flushMove(id), 300);
  });

  const hookCanvasReady = Hooks.on("canvasReady", () => {
    for (const id of Object.keys(pending)) { clearTimeout(pending[id].flushTimer); delete pending[id]; }
  });

  CM_TT.tracker = { hook, hookPre, hookCanvasReady, pending };
}

export function stopTracker() {
  if (!CM_TT.tracker) return;
  Hooks.off("updateToken",    CM_TT.tracker.hook);
  Hooks.off("preUpdateToken", CM_TT.tracker.hookPre);
  Hooks.off("canvasReady",    CM_TT.tracker.hookCanvasReady);
  for (const data of Object.values(CM_TT.tracker.pending)) clearTimeout(data.flushTimer);
  CM_TT.tracker = null;
}
