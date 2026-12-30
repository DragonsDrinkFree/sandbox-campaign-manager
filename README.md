# Overview
Campaign Master is a FoundryVTT module for managing OSR style Sandbox campaigns. It currently provides tools to:

- Manage Multiple Parties in a single world. 
 - Create multiple parties, save the foundry world time stamp for each, load the timestamp of the active party, allowing different parties to exist at different calendar dates/times without having to manually track/adjust.
 - A Universal and customizable party sheet. Drag actors into a party sheet, and configure resources you want tracked with a search feature to find token attributes. Can be used to Find HP/AC/Any Exposed attribute available in the Foundry Console, allowing this to be fully system agnostic.
 - Assign an actor as a party token, the module remains aware that this actor represents the party. You can assign configure what party resources you want to track: Movement, Encumbrance, etc. And tell the tracker to display either: Total, Lowest, Highest, or Average of the attribute accross all party members. IE Assign Overland movement attribute with the lowest option, and the party token becomes aware of the lowest speed of the entire group.
- Overland Map manager: This tool allows you to set up an overland map (Default assumption is a Hex map, but square grids work too).
 - Allows you to assign One or more RollTable/Macros to a map that can be triggered: Daily, On Entering the Grid, On leaving the Grid as well as assigning a die size (d6, d8, 2d6,etc) to be rolled when an encounter check is triggered, and a result that signifies when the encounter table/Macro should be rolled/ran. IE on a 1-2, 1-3, etc.
 - Three levels of configuration Map Level -> Terrain Level -> Region Level -> Individual Hex Level. Encounter tables can be defined at any/all of these levels, 
  - A single primary table can be defined at the top, and over ridden at lower levels. 
  - Secondary tables can also be defined that will trigger their logic independently of the primary table.
  - Sub-tables can be defined that will roll only when specific results are rolled. IE your map level may define a generic encounter table with a specific text entry "region" at some point. You then define in the Overland Map manager different regions to be painted on your map which each have their own sub-tables using the 'region' key word. When the generic table rolls the result "region" it will trigger it to roll a defined sub-table based on where the party token is located when the check occured. 


## What players can see
The Campaign Overview and its configuration are GM only. The movement card players get when they move a token only shows terrain, regions and tags you have made visible to players in the Layers menu, and only on hexes that fog doesn't hide.

**NOTE**: Hiding something in the interface does not make it secret. Session notes, hex notes, encounter setup and map configuration are stored in Foundry world settings and scene flags, which Foundry sends to every connected player. A player who knows how to use the browser console can read them, so don't store anything there that would ruin the game if a player found it.

## Getting Started
All tools are located in the "Campaign Master" toolbox in foundry's scene tools on the left.

### The Party Manager
Always Enabled. The party Manager allows you to create/manage parties. 

Actors can be dragged in from the Actors tab to fill the party.

The gear Icon allows you to configure tracked fields to customize your view.


### The Map Manager
This is disabled by default. In your scene configuration -> basics tab -> Campaign Master Scene Settings
Check "Enable Map Manager"

- Scene type: 
 - Overland: This tells Campaign master that this scene will work based on the Overland map style. Allows you to define terrains/Regions.

- Tracked/Untracked: Tracked enables tracking/depletion of a movement resource. IE Your overland movement speed will deplete each time you move based on the terrain. Resets on rest. Untracked means that Campaign Master wont treat movement as a resource, but will still allow you to use other Map features. Note that even when tracked, movement tracking can be quickly toggled on/off in the scene. leaving it untracked is just if the feature is completely unwanted on the scene.

The Tool allows you to define Terrain/ Regions/Modify singular hex configurations. 

**Terain**: Holds Terrain specific configuration. 
  **NOTE**: This layer is where movement speed costs are tracked. Movement speed costs are calculated based on the cost to enter a new space, Leaving a space is considered free.

#### Fog of war
Enable Fog of war in the Map config.

GM opacity: Sets how opaque the fog displays for the GM
Type: Color vs Image: Color allows you to set a color for the fog, image sets an overall scene overlay.

Location Status: These are tiered status. Starting from the top, to the bottom the status' take priority. Top is the default status of each map scell. If auto status chagnes based on vision/exploration are enabled, they will only overright up to the next tier. IE Vision that sets hexes to discovered can overwrite hidden, but cannot overwrite visited or explored.