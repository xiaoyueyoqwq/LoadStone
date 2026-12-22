# LoadStone

Lightweight server performance inspector for Minecraft Bedrock Edition, built purely on the stable `@minecraft/server` Script API. No experimental toggles, no Beta APIs, and no `@minecraft/server-ui` dependency. Ships with a PBR-declared localization companion resource pack so Vibrant Visuals stays enabled.

Inspired by Spark for Java Edition and named as a nod to Lodestone and server load: a compass that points straight at what is slowing your server down.

## Capabilities and Boundaries

LoadStone stays honest about what Bedrock's stable Script API exposes:

| Capability | Status | Details |
| --- | --- | --- |
| Rolling TPS | Supported | Anchored on `system.currentTick` across 5s, 10s, 1m, 5m, and 15m windows |
| Overload MSPT | Supported | Real millisecond duration per tick once load exceeds 50ms |
| Healthy MSPT under 50ms | Not exposed | Bedrock sleeps to pad ticks to 50ms; healthy windows report ~50ms |
| Loaded chunk hotspots | Supported | Aggregated with `system.runJob` so JS loops yield across ticks |
| Dropped item breakdown | Supported | On-demand stack and total item counts by item ID plus top chunk |
| Per-player entity density | Supported | Nearby entity count within a configurable radius of each player |
| Spike alerts | Supported | Tracks worst and recent spikes above a configurable threshold |
| Event-rate probe | Supported | Short-lived opt-in counters for spawns, loads, deaths, hits, explosions, pistons, and projectiles |
| CPU flame graphs and heap memory | Not exposed | Use BDS `/script profiler start|stop` for script-layer profiling |
| Block entity lists | Not exposed | Hopper, chest, and piston inventories cannot be enumerated globally |

## Commands

All subcommands work under `/loadstone <subcommand>` with enum tab-completion, and standalone aliases such as `/loadstone:health`, `/loadstone:top`, `/tps`, and `/mspt` are also kept for direct autocomplete hints. Operator checks run in script so Realm operators work reliably without cheats.

| Command | Permission | Description |
| --- | --- | --- |
| `/tps [on\|off\|once]` | Any | Toggle TPS on the ActionBar or print rolling windows in chat |
| `/mspt [on\|off\|once]` | Any | Toggle MSPT on the ActionBar or print rolling windows in chat |
| `/loadstone` or `/loadstone help` | Any | List available commands |
| `/loadstone health` | Any | Overview of rolling TPS, MSPT, uptime, spike summary, and last scan |
| `/loadstone top [dimension] [limit]` | Operator | Rank loaded chunks by entity count with center coordinates for `/tp` |
| `/loadstone entities [dimension] [limit]` | Operator | Rank loaded entity types globally with percentage share |
| `/loadstone items [dimension] [limit]` | Operator | Rank dropped items by total amount and report the heaviest chunk |
| `/loadstone players [radius\|limit] [value]` | Operator | Rank online players by nearby entity density |
| `/loadstone monitor [on\|off\|set\|history\|reset] [thresholdMs]` | Operator | Toggle spike alerts, view recent spikes, set threshold in ms, or clear history |
| `/loadstone probe [start\|stop] [seconds]` | Operator | Run an event-rate probe for 5 to 120 seconds, default 10 |

Valid `dimension` values are `all`, `overworld`, `nether`, and `the_end`.

Console and command block execution is supported for read-only and diagnostic commands.

## Compatibility and Suppression Contract

LoadStone keeps no hard-coded logic for specific third-party packs. It is designed for this precedence order:

`Third-party packs > LoadStone > Private server patch BP`

To temporarily hide LoadStone's ActionBar output for a player when another pack needs that slot, use either mechanism from your server compatibility patch:

1. Player tag: add `loadstone_mute` to suppress updates immediately, and remove it to resume.
2. Timed ScriptEvent executed as or targeting the player:
   - `/scriptevent loadstone:mute 120` pauses updates for 120 ticks; omitting the number defaults to 120 and `0` clears the timer.
   - `/scriptevent loadstone:unmute` clears any active timed mute.

LoadStone also writes rounded integer `tps` and `mspt` scores to the `tps` scoreboard objective once per second for read-only integration with command blocks or external packs.

## Engineering Notes

- `system.runJob` splits JavaScript aggregation into batches of 150 entities per yield, while `dimension.getEntities()` itself remains a synchronous engine call. A global lock and 3-second cooldown prevent overlapping scans.
- `entity.isValid` is checked before reading properties during multi-tick jobs so despawned entities are safely skipped.
- Event subscriptions in `probe.js` attach only while a probe is active and unsubscribe automatically on completion or stop.

## Installation

1. Copy the `LoadStone` folder into your world's `behavior_packs/` directory or BDS `behavior_packs/`, and `resource_pack/` as `LoadStone_RP` into `resource_packs/`.
2. Enable both packs in `world_behavior_packs.json` and `world_resource_packs.json`.
3. The companion resource pack contains only translation files (`en_US`, `zh_CN`, `zh_TW`) and declares `"capabilities": ["pbr"]` so Vibrant Visuals stays enabled. Servers that already merge `ls.*` keys into their own resource pack may enable only the behavior pack.
4. No experimental toggles are required. Targets `@minecraft/server` `2.2.0` and `min_engine_version` `1.26.0`.

## Layout

```text
LoadStone/
├── manifest.json
├── LICENSE
├── README.md
├── resource_pack/
│   ├── manifest.json
│   └── texts/
│       ├── languages.json
│       ├── en_US.lang
│       ├── zh_CN.lang
│       └── zh_TW.lang
└── scripts/
    ├── main.js      # Command registration, ActionBar loop, suppression contract
    ├── i18n.js      # RawMessage translation helpers and console English fallback
    ├── metrics.js   # Tick-anchored rolling TPS/MSPT windows and spike tracking
    ├── scanner.js   # runJob chunk, entity-type, dropped-item, and player-density scanners
    ├── probe.js     # On-demand event-rate probe with zero idle subscriptions
    └── format.js    # Chat and ActionBar formatting helpers
```

## License

Licensed under the **MIT + NO CLAUDE License** — `MITNC-1.0`, SPDX identifier `LicenseRef-MITNC-1.0`. See [LICENSE](LICENSE) for full terms.
