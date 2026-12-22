# LoadStone

[English](README.md) | [简体中文](README.zh-CN.md)

Lightweight server performance inspector for Minecraft Bedrock Edition, built purely on the stable `@minecraft/server` Script API. No experimental toggles, no Beta APIs, and no `@minecraft/server-ui` dependency. Ships with a PBR-declared localization companion resource pack covering `en_US`, `zh_CN`, and `zh_TW` so Vibrant Visuals stays enabled.

Inspired by Spark for Java Edition and named after Lodestone and server load: a compass that points straight at what is slowing your server down.

## Capabilities and Boundaries

LoadStone stays honest about what Bedrock's stable Script API exposes:

| Capability | Status | Details |
| --- | --- | --- |
| Rolling TPS | Supported | Anchored on `system.currentTick` across 5s, 10s, 1m, 5m, and 15m windows |
| Overload MSPT | Supported | Real millisecond duration per tick once load exceeds 50ms |
| Healthy MSPT under 50ms | Not exposed | Bedrock sleeps to pad ticks to 50ms; healthy windows report ~50ms |
| Entity totals and auto-refresh | Supported | Refreshes every 15s while online and healthy, skips automatically during lag |
| Loaded chunk hotspots | Supported | Aggregated with `system.runJob` so JS loops yield across ticks |
| Global entity type ranking | Supported | Ranked by count with per-dimension location breakdown |
| Dropped item breakdown | Supported | On-demand stack and total item counts by item ID plus top chunk |
| Per-player entity density | Supported | Nearby entity count within a configurable radius of each player |
| Spike alerts and history | Supported | MSPT overrun alerts with recent 10-spike history and severe console logs |
| Event-rate probe | Supported | Opt-in counters for spawns, loads, deaths, hits, explosions, pistons, and projectiles |
| CPU flame graphs and heap memory | Not exposed | Use BDS `/script profiler start|stop` for script-layer profiling |
| Block entity lists | Not exposed | Hopper, chest, and piston inventories cannot be enumerated globally |

## Commands

Every subcommand works under `/loadstone <subcommand>` with enum tab-completion, and standalone aliases such as `/loadstone:health`, `/loadstone:monitor`, `/loadstone:probe`, `/tps`, and `/mspt` also expose typed enum autocomplete for secondary options.

| Command | Permission | Description |
| --- | --- | --- |
| `/tps [on\|off\|once]` | Any | Toggle bold blue/yellow TPS ActionBar HUD or print rolling windows |
| `/mspt [on\|off\|once]` | Any | Toggle bold red/yellow MSPT ActionBar HUD or print rolling windows |
| `/loadstone` or `/loadstone help` | Any | List available commands |
| `/loadstone health` | Any | Overview of rolling TPS, MSPT, entity totals by dimension, and spike summary |
| `/loadstone entities [dimension] [limit]` | Any | Rank loaded entity types globally with dimension breakdown |
| `/loadstone monitor [on\|off\|history\|set\|reset] [thresholdMs]` | Any | Toggle spike alerts or view history; `set` and `reset` require operator |
| `/loadstone probe [start\|stop] [seconds]` | Any | Run an event-rate probe for 5 to 120 seconds, default 10 |
| `/loadstone top [dimension] [limit]` | Operator | Rank loaded chunks by entity count with center coordinates for `/tp` |
| `/loadstone items [dimension] [limit]` | Operator | Rank dropped items by total amount and report the heaviest chunk |
| `/loadstone players [radius\|limit] [value]` | Operator | Rank online players by nearby entity density |

Valid `dimension` values are `all`, `overworld`, `nether`, and `the_end`.

### Realms Permissions

All commands register with `CommandPermissionLevel.Any` and `cheatsRequired: false`, and operator checks run in script using both `player.playerPermissionLevel` and `player.commandPermissionLevel`. Realm operators are recognized reliably even when cheats are disabled, while coordinate-revealing commands stay restricted to operators.

## Palette

- **ActionBar HUD**: steady bold blue/yellow baseline matching classic server HUD habits, shifting to yellow or red only during slowdown.
- **Chat reports**: inspired by `lucko/spark` `StatisticFormatter`, `HealthModule`, and `TickMonitor` — dark-gray bracket prefix, gold section headings, gray labels, green/yellow/red metric thresholds aligned around the 50ms floor, and gold highlights for spike overruns.

## Compatibility and Suppression Contract

LoadStone keeps no hard-coded logic for specific third-party packs. It follows this precedence order:

`Third-party packs > LoadStone > Private server patch BP`

To suppress LoadStone's ActionBar output temporarily for a player when another pack needs that slot:

1. Player tag: add `loadstone_mute` to pause updates immediately, and remove it to resume.
2. Timed ScriptEvent targeting the player:
   - `/scriptevent loadstone:mute 120` pauses updates for 120 ticks; omitting the number defaults to 120 and `0` clears the timer.
   - `/scriptevent loadstone:unmute` clears any active timed mute.

LoadStone uses its own `loadstone_tps` and `loadstone_mspt` player tags to avoid clashing with legacy `tps_` or `mspt_` packs, and writes rounded integer `tps` and `mspt` scores to the `tps` scoreboard objective once per second.

## Installation

1. For standalone use, import `LoadStone_v1.0.0.mcaddon` to install both the behavior pack and the PBR-safe localization resource pack.
2. For servers that merge `ls.*` translation keys into an existing resource pack, import `LoadStone_BP_v1.0.0.mcpack`.
3. No experimental toggles are required. Targets `@minecraft/server` `2.2.0` and `min_engine_version` `1.26.0`.

## Layout

```text
LoadStone/
├── manifest.json
├── pack_icon.png
├── LICENSE
├── README.md
├── README.zh-CN.md
├── resource_pack/
│   ├── manifest.json
│   ├── pack_icon.png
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
    └── format.js    # HUD and Spark-aligned chat report formatting helpers
```

## License

Licensed under the **MIT + NO CLAUDE License** — `MITNC-1.0`, SPDX identifier `LicenseRef-MITNC-1.0`. See [LICENSE](LICENSE) for full terms.
