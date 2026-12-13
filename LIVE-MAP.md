# Refreshing the fleet road map

The browser reads one compressed road layer at a time. Both markers and roads use game X and Z directly, including the UK. All visible roads use the explored yellow style regardless of individual discovery progress. Multi-lane sections use a wider stroke. These are drawn centre lines, with curves sampled from road nodes and connections from prefab map points. Hidden and secret roads are omitted. No game textures or models are served.

The current data comes from ETS2 1.62.3.3 and ATS 1.62.2.2. The ATS layer covers California, Nevada and Arizona. The build-map.js guard filter matches the installed map sets. Check that filter against the installed expansions before rebuilding. TruckersMP modifications, other game revisions and modded maps may differ.

## Local build

Normal deployment uses the checked-in .roads files. To refresh after a game update, use Node 24 and a disposable checkout of [TruckSim Maps](https://github.com/truckermudgeon/maps) under dist. The preparation script replaces three source files in that checkout using the pinned Git revision. It uses CityHash 1.0.2 for short paths and the newer algorithm for paths over 64 bytes. It skips unrelated textures and models and exports selected JSON records under dist. These files are local build inputs only.

From the dashboard root in PowerShell, for a fresh checkout:

```powershell
git clone https://github.com/truckermudgeon/maps.git dist/scsmaps
git -C dist/scsmaps checkout --detach 43f52224cdd29d03eb09279df2983805c3981574
npm install --prefix dist/hash --ignore-scripts ch-city-wasm@0.1.1 google-cityhash@1.0.0
Push-Location dist/scsmaps
npm ci --workspace packages/clis/parser --ignore-scripts --engine-strict=false
Pop-Location
node prepare-map.js
```

With the game directories adjusted to the local Steam library, run the parsers sequentially. Check the printed game versions and pass them to the builder.

```powershell
Push-Location dist/scsmaps
$games = "C:/Program Files (x86)/Steam/steamapps/common"
node --max-old-space-size=7000 --import tsx packages/clis/parser/index.ts -i "$games/Euro Truck Simulator 2" -o ../extracted
node --max-old-space-size=7000 --import tsx packages/clis/parser/index.ts -i "$games/American Truck Simulator" -o ../extracted
Pop-Location
node build-map.js dist europe 1.62.3.3
node build-map.js dist usa 1.62.2.2
npm test
```

The builder rejects missing nodes and junction definitions. Before publishing, verify newly added DLC guards, search for cities in each simulator and compare junctions against the installed version.

## Convoy map (7.2)

Open Convoys, choose View on map and use the selector to return to All fleet. Events remain available until six hours after departure. Exact matches for both city names provide provisional pins. Event Team and admins can use Edit pins before meeting time. Click or tap the meeting point, any checkpoints in order and the destination, then save. The dashed line shows stop order only. Changing game or either endpoint clears saved pins.

Registration does not display a convoy label. From 30 minutes before meeting, registered drivers sharing live positions can choose Show my convoy label for one convoy. Labels are visible to approved members on the matching simulator. Leaving, cancellation, absence, disabling position sharing, re-pairing, or changing the game or schedule clears the selection. Telemetry includes single-player and cannot verify server or attendance.

Convoy only filters the visible drivers. Follow group keeps the sharing group in view. Selecting an individual driver shows the nearest fresh convoy marker by straight-line distance in game space. Samples are asynchronous, so reported gaps are estimates.
