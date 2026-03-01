# Campaign Master

A FoundryVTT module for overland and hex-grid campaign management. Provides terrain painting, region marking, encounter tables, party tracking, and overland movement budgets — all stored as scene flags or world settings so everything persists across sessions and scene switches.

**Requires:** Foundry V13+

---

## Tools

Campaign Master adds a **Campaign Master** control group to the scene toolbar (hexagon icon). It contains five tools:

| Tool | Icon | Description |
|------|------|-------------|
| Select | Arrow | Default inert tool — no action on click |
| Hex Preview | Magnifying glass | Toggle hex highlight under the cursor |
| Token Movement Tracker | Route | Toggle per-move chat summaries for token movement |
| Map Manager | Map | GM-only floating panel for painting terrain, regions, and hex configs |
| Party Manager | Users | GM-only floating panel for managing parties and overland movement |

---

## Feature Reference

### Hex Preview

A PIXI overlay that highlights the hex cell currently under the mouse cursor. Purely visual — no data stored. State persists across page reloads (client setting).

---

### Token Movement Tracker

When active, a GM-whisper chat message is sent after every token move containing:

- Total spaces moved (using `canvas.grid.measurePath`)
- Terrain types crossed and their individual costs
- Remaining overland movement if an active party with a rested budget exists

---

### Map Manager *(GM only)*

A floating, draggable panel. All data is stored as **scene flags** so each scene has its own independent map.

#### Terrain Types

- Create named terrain types with a colour
- Paint terrain onto hex cells using a variable brush size (1–7)
- Click a terrain type row to select it as the active brush
- Edit a terrain type's name, colour, movement cost, and encounter configuration via the edit (pencil) button
- Each terrain type carries a `data` object with: `movementCost`, tags, and encounter settings

#### Regions

- Create named regions with a colour
- Paint region outlines onto hex cells independently of terrain
- Region borders are rendered as thick coloured outlines using a border-detection algorithm
- Each region carries a `data` object with the same tag/encounter shape as terrain types

#### Paint / Erase Modes

- **Paint mode** — click or drag to fill cells with the active terrain or region
- **Erase mode** — click or drag to remove terrain, region, and/or hex config data; individual layers can be excluded via checkboxes
- **Hard terrain borders** checkbox — renders a thin separator between adjacent terrain cells of different types
- **Configure Hex mode** — clicking a cell opens the per-hex config dialog instead of painting

#### Map Config

The **Map Config** button opens a scene-level configuration dialog with:

- **Movement type** — `untracked`, `overland`, or `exploration` (controls which derived field is used by the party movement system)
- **Hours per day** — used by the daily encounter check
- **Tags** — scene-level tags included in resolved config for any hex
- **Primary and secondary encounter tables** — UUID, roll die, threshold, frequency, and check hour

#### Hex Config

Clicking a hex in Configure Hex mode opens a per-cell dialog with:

- **Tags** — additional tags for this specific hex (inherited tags from Map/Terrain/Region are shown read-only)
- **Override** checkbox — if checked, this hex's encounter settings replace the inherited ones
- **Encounter** — UUID, roll die, threshold, and frequency (only editable when Override is checked)

A ⚙ glyph is drawn on any cell that has a per-hex config saved.

#### Inheritance / Resolved Config

Encounter and tag data resolves through a four-level hierarchy:

```
Map Config → Terrain Type → Region → Hex Config
```

Each level can override the level above by setting `override: true`. Tags accumulate from all levels. The resolved result (used by the encounter system and accessible via the public API) includes `inheritedFrom` so you know which level supplied the effective encounter.

#### Clear All

A **Clear** button in the panel footer offers per-layer checkboxes to wipe terrain fills, region borders, and hex configs for the current scene.

---

### Party Manager *(GM only)*

A floating, draggable panel. Party data is stored as a **world setting** so it is shared across all scenes.

#### Party CRUD

- Create, rename, and delete parties
- A single party is marked *active* at a time; the active party is used by the movement tracker and token tracker

#### World Time

- Save the current world time to the active party
- Load a party's saved time back to the world (advances/rewinds `game.time`)
- A sync dot shows whether the current world time matches the party's saved time

#### Party Members

- Drag actors from the sidebar into the Members drop zone
- Click an actor's avatar to open their sheet
- Tracked fields (HP, saves, etc.) are shown on each member row — configured via the gear icon

#### Party Token

- Drag a single actor into the Party Token drop zone
- The party token is used to identify which token triggers overland movement deduction
- Derived party resources (computed from member stats) are shown below the token

#### Configuration

The gear icon opens the **Field Configuration** dialog:

- **Tracked Fields** — dot-path fields shown on each member; supports Single value or Current/Max pairs with optional % display; customisable label and value colours
- **Derived Party Resources** — dot-path fields aggregated across all members; aggregation mode is Lowest / Highest / Average / Total; includes built-in Overland Movement and Exploration Movement slots
- **Attribute Inspector** — the eye button next to any path input opens a searchable list of all attributes on the currently-selected token

#### Rest & Overland Movement

Pressing **Rest** resets the active party's `movementRemaining` to the current derived value of the map's active movement type (as configured in Map Config). Movement is **not tracked** until the party has rested at least once.

After Rest, every move by a party member or party token on a scene with `movementType = "overland"` deducts the hex cost from `movementRemaining` and sends a GM whisper with the breakdown. The remaining balance is shown in the Derived Party Resources section as `remaining / budget`.

---

### Encounter System

Always running in the background (GM client only). Checks for encounters based on the resolved config of each hex using three trigger types:

| Frequency | Trigger |
|-----------|---------|
| `daily` | World time crosses the configured check hour (per-entry `checkHour`, default 06:00) on any day |
| `entering` | A token moves into a hex |
| `leaving` | A token moves out of a hex |

#### Roll Flow

1. If a **die formula** is configured (e.g. `1d6`), the die is rolled
2. The result is compared to the **threshold** (e.g. `1,2` or `1-3`); an empty threshold always triggers
3. On trigger: posts an encounter announcement whisper and draws from the linked **RollTable** (or executes a **Macro**)
4. **Sub-tables** with keyword matching — if the draw result text contains a configured keyword, the linked sub-table is automatically drawn

All encounter messages are GM-whispered only.

---

## Public API

The `window.CampaignMaster` object is available after Foundry's `ready` hook.

### Terrain

```js
// World pixel coordinates → terrain type object or null
CampaignMaster.getTerrainAtPoint(x, y)

// Grid offset → terrain type object or null
CampaignMaster.getTerrainAtOffset(i, j)

// Token object → terrain type at its centre or null
CampaignMaster.getTerrainForToken(token)
```

### Regions

```js
// World pixel coordinates → region object or null
CampaignMaster.getRegionAtPoint(x, y)

// Grid offset → region object or null
CampaignMaster.getRegionAtOffset(i, j)

// Token object → region at its centre or null
CampaignMaster.getRegionForToken(token)
```

### Combined Cell State

```js
// World pixel coordinates → { terrain, region } (both objects or null)
CampaignMaster.getCellStateAtPoint(x, y)
```

### Resolved Config

```js
// Grid offset → merged config object
const cfg = CampaignMaster.getResolvedConfig(i, j);
// {
//   tags: string[],
//   tagsWithSource: [{ tag, source }],
//   primary:    { uuid, die, threshold, frequency, checkHour, inheritedFrom } | null,
//   secondaries: [...],
//   subtables:   [...],
//   hexName:     string | null,
// }
```

### Party Movement

```js
// Get remaining movement for the active party (null = not yet rested)
const remaining = CampaignMaster.getMovementRemaining();

// Get remaining movement for a specific party by ID
const remaining = CampaignMaster.getMovementRemaining(partyId);

// Set remaining movement (updates in-memory cache + persisted setting)
await CampaignMaster.setMovementRemaining(50);

// Set for a specific party
await CampaignMaster.setMovementRemaining(50, partyId);

// Clear (sets to null — party must rest again before movement is tracked)
await CampaignMaster.setMovementRemaining(null);
```

---

## Custom Hooks

```js
// Fired by the Rest button and by setMovementRemaining(null)
// partyId: string
Hooks.on("cm:partyRest", (partyId) => { ... });

// Fired before a hex config dialog opens (Configure Hex mode)
// i, j: grid offset integers
Hooks.on("cm:openHexConfig", (i, j) => { ... });
```

---

## Data Structures

### Scene Flags (`scene.flags["campaign-master"]`)

```js
terrainTypes: {
  [id]: { id, name, color, data: { movementCost, tags, encounter: { ... } } }
}

paintedCells: {
  "i,j": terrainTypeId
}

regions: {
  [id]: { id, name, color, data: { tags, encounter: { ... } } }
}

regionCells: {
  "i,j": regionId
}

hexConfigs: {
  "i,j": { tags: [], encounter: { override, uuid, frequency, die, threshold, checkHour } }
}

mapConfig: {
  movementType: "untracked" | "overland" | "exploration",
  hoursPerDay: number,
  tags: [],
  encounter: { uuid, frequency, die, threshold, checkHour },
  secondaries: [...],
  subtables: [{ uuid, keyword }]
}
```

### World Settings (`game.settings.get("campaign-master", ...)`)

```js
// "parties"
{
  [partyId]: {
    id:               string,
    name:             string,
    timestamp:        number | null,   // saved world-time (seconds)
    members:          string[],        // actor IDs
    partyTokenId:     string | null,   // single actor ID
    movementRemaining: number | null,  // null until first Rest
  }
}

// "activePartyId"  — string
// "partyConfig"    — { trackedFields: [...], derivedFields: [...], labelColor: string }
```
