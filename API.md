# Sandbox Campaign Manager — External Module API

All public functions are available after the `ready` hook via:

```js
const scm = game.modules.get("sandbox-campaign-manager")?.api;
```

If `scm` is `undefined` the module is not active. Guard every call with optional chaining or an explicit check.

---

## Sessions

### `addSessionNote({ text, tags? })` → `Promise<boolean>`

Adds a note to the currently active session.

| Param | Type | Description |
|-------|------|-------------|
| `text` | `string` | Note body (required, non-empty) |
| `tags` | `string[]` | Optional tag list |

Returns `true` if the note was saved. Returns `false` silently when there is no selected session, the session is `"completed"`, or the current user is not a GM — no error is thrown and no UI is shown.

Works for sessions in both `"active"` and `"prep"` status. Notes added to a prep-status session automatically receive a `"prep"` tag (appended if not already present).

Timestamps (`worldTime`, `worldTimestampDelta`) are stamped automatically from `game.time.worldTime`. If the sessions tab is open in the Campaign Overview it refreshes immediately.

```js
const saved = await scm.addSessionNote({
  text: "Players defeated the goblin patrol.",
  tags: ["combat", "goblins"],
});
```

---

### `getActiveSession()` → `Object | null`

Returns the session object currently selected in the Campaign Overview, or `null` if none is selected.

**Session shape:**
```js
{
  id:               string,
  title:            string,
  partyId:          string,
  status:           "prep" | "active" | "completed",
  dateRan:          string | null,    // real-world date session went active
  worldTimestamp:   number | null,    // world-time (secs) at session start
  worldDate:        string,           // GM-entered in-world date label
  notes:            NoteObject[],
  journalPageUuid:  string | null,    // set after session is completed
}
```

**Note shape:**
```js
{
  id:                   string,
  text:                 string,
  tags:                 string[],
  worldTime:            number,        // absolute world-time when note was created
  worldTimestampDelta:  number | null, // seconds elapsed since session start
  locationRef:          LocationRef | null,
}
```

---

## Party

### `getActiveParty()` → `Object | null`

Returns the active party record, or `null` if none is set.

**Party shape:**
```js
{
  id:                string,
  name:              string,
  members:           ActorMember[],
  partyTokenId:      string | null,
  movementRemaining: number | null,   // null = not yet rested this day
}
```

---

### `getActivePartyId()` → `string`

Returns the ID of the active party, or an empty string if none is set.

---

### `getParties()` → `{ [partyId: string]: Object }`

Returns all party records keyed by party ID.

---

## Overland Map Queries

All map queries operate on the **current scene**. They return `null` / empty objects when the scene has no Campaign Manager data.

### `getTerrainAtPoint(x, y)` → `TerrainType | null`

Returns the terrain type at world pixel coordinates, or `null` if the hex is unpainted.

### `getTerrainAtOffset(i, j)` → `TerrainType | null`

Returns the terrain type at hex grid offset `(i, j)`, or `null` if unpainted.

**TerrainType shape:**
```js
{
  id:    string,
  name:  string,
  color: string,   // hex color e.g. "#4a7c4e"
  // ...any custom data fields added in the Map Manager
}
```

---

### `getRegionAtPoint(x, y)` → `Region | null`

Returns the region at world pixel coordinates, or `null` if unpainted.

### `getRegionAtOffset(i, j)` → `Region | null`

Returns the region at hex grid offset `(i, j)`, or `null` if unpainted.

**Region shape:**
```js
{
  id:    string,
  name:  string,
  color: string,
}
```

---

### `getTerrainTypes()` → `{ [id: string]: TerrainType }`

Returns all terrain type definitions configured for the current scene.

### `getRegions()` → `{ [id: string]: Region }`

Returns all region definitions configured for the current scene.

---

### `getResolvedConfig(i, j)` → `ResolvedConfig`

Returns the fully resolved encounter and tag configuration for hex `(i, j)`, merging the inheritance chain: map → terrain → region → hex.

**ResolvedConfig shape:**
```js
{
  hexName:        string,
  tags:           string[],
  tagsWithSource: { tag: string, from: string }[],
  primary:        EncounterEntry | null,
  secondaries:    EncounterEntry[],
  subtables:      SubtableEntry[],
}
```

**EncounterEntry shape:**
```js
{
  uuid:          string,         // RollTable or Macro UUID (tableType "single")
  uuids:         string[],       // RollTable/Macro UUIDs (tableType "list")
  tableType:     "single" | "list",
  eventType:     "manual" | "daily" | "turn" | "entering" | "leaving" | "subtable",
                                 // "manual" fires only from the Encounters canvas
                                 // tool; "turn" is exploration scenes only
  primary:       boolean,
  die:           string,         // e.g. "1d20", empty = auto-trigger
  threshold:     string,         // e.g. "18-20", "20", empty = any
  checkHour:     number,         // hour-of-day for daily checks
  frequency:     number,         // eventType "turn": roll every Nth turn (default 1).
                                 // Legacy blobs held the string trigger here;
                                 // migrateEncounterEntry discards non-numeric values.
  color:         string,         // eventType "turn": turn-tracker highlight color
  inheritedFrom: string,         // source level name for display
}
```

**SubtableEntry shape:**
```js
{
  uuid:          string,
  keyword:       string,         // result Name to match (case-insensitive)
  inheritedFrom: string,
}
```

---

### `getSceneSettings()` → `Object`

Returns scene-level Campaign Manager settings.

```js
{
  enabled:        boolean,
  sceneType:      "overland" | "exploration" | null,
  movementLimits: Object,
}
```

---

### `getMapConfig()` → `Object`

Returns the map-level config including the derived `movementType` field and any map-level encounter/tag configuration.

---

## Hex Data

### `getHexData(i, j)` → `HexData`

Returns all stored metadata for hex `(i, j)`.

**HexData shape:**
```js
{
  name:             string,           // hex display name
  tags:             string[],
  notes:            HexNote[],
  journalPageUuid:  string | null,
  partyStatus:      { [partyId]: statusId },
  encounters:       EncounterEntry[],
}
```

---

### `setHexData(i, j, data)` → `Promise<void>`

Merges `data` into the existing hex record at `(i, j)`. Pass `null` to delete the hex record entirely.

Only the fields present in `data` are updated; omitted fields are preserved.

```js
await scm.setHexData(3, 7, { name: "Ashwood", tags: ["forest", "haunted"] });
```

---

### `addHexNote(i, j, text, partyId?, partyName?, tags?)` → `Promise<HexNote[]>`

Appends a note to the hex at `(i, j)` and persists it. Returns the updated notes array.

| Param | Type | Description |
|-------|------|-------------|
| `i, j` | `number` | Hex grid offset |
| `text` | `string` | Note body |
| `partyId` | `string \| null` | Party to attribute the note to |
| `partyName` | `string \| null` | Party display name |
| `tags` | `string[]` | Optional tags |

```js
await scm.addHexNote(3, 7, "Ancient ruins discovered here.", partyId, partyName, ["ruins"]);
```

---

## Utility: Converting World Coordinates to Grid Offset

To translate a world-space point to the `(i, j)` grid offset expected by map query functions:

```js
const offset = canvas.grid.getOffset({ x, y });
// offset.i, offset.j
```

To get the offset for a token:

```js
const center = {
  x: token.x + (token.document.width  * canvas.grid.sizeX) / 2,
  y: token.y + (token.document.height * canvas.grid.sizeY) / 2,
};
const { i, j } = canvas.grid.getOffset(center);
```

---

## Checking for Active Module

```js
Hooks.once("ready", () => {
  const scm = game.modules.get("sandbox-campaign-manager")?.api;
  if (!scm) return; // module not active, skip integration

  // safe to use scm.* here
});
```
