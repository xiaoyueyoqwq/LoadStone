// LoadStone - Lightweight server performance inspector for Minecraft Bedrock
// Pure @minecraft/server stable API: zero experimental toggles, zero UI dependencies.
//
// Compatibility hierarchy:
//   Third-party packs > LoadStone > Private server patch BP
// Other packs or server compatibility patches may suppress LoadStone ActionBar output via:
//   1. Player tag: `loadstone_mute`
//   2. ScriptEvent: `/scriptevent loadstone:mute [ticks]` (default 120, 0 to clear)
//                   `/scriptevent loadstone:unmute`

import {
    world,
    system,
    CommandPermissionLevel,
    CustomCommandParamType,
    CustomCommandStatus,
} from "@minecraft/server";
import {
    formatPerfActionBar,
    formatMultiWindowTps,
    formatMultiWindowMspt,
    formatTpsValue,
    formatMsptValue,
    formatDimensionName,
    formatTopCounts,
    formatDurationAgo,
    stripNamespace,
} from "./format.js";
import {
    startMetricsLoop,
    getLatestMetrics,
    getMultiWindowStats,
    getUptimeMs,
    getSpikeSummary,
    getSpikeThresholdMs,
    setSpikeThresholdMs,
    resetSpikes,
} from "./metrics.js";
import {
    normalizeDimensionArg,
    getLastSnapshot,
    startChunkHotspotScan,
    startEntityTypesScan,
    startDroppedItemScan,
    startPlayerDensityScan,
} from "./scanner.js";
import { startProbe, stopProbe, isProbeActive } from "./probe.js";

const TAG_TPS = "loadstone_tps";
const TAG_MSPT = "loadstone_mspt";
const TAG_MONITOR = "loadstone_monitor";
const TAG_MUTE = "loadstone_mute";
const SCOREBOARD_OBJ = "tps";
const DEFAULT_MUTE_TICKS = 120;
const MAX_MUTE_TICKS = 12000;

const mutedUntilTick = new Map();

function stripSectionCodes(text) {
    return String(text).replace(/§[0-9a-fk-or]/gi, "");
}

function getSourcePlayer(origin) {
    const entity = origin?.sourceEntity;
    if (!entity || entity.typeId !== "minecraft:player") return null;
    return entity;
}

function reply(origin, message) {
    const player = getSourcePlayer(origin);
    if (player) {
        try {
            player.sendMessage(message);
        } catch {}
    } else {
        console.log(stripSectionCodes(message));
    }
}

function formatUptime(ms) {
    const totalSec = Math.floor(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

function isActionBarMuted(player, tick) {
    if (player.hasTag(TAG_MUTE)) return true;
    const until = mutedUntilTick.get(player.id);
    if (until !== undefined) {
        if (tick < until) return true;
        mutedUntilTick.delete(player.id);
    }
    return false;
}

// External suppression contract for third-party / server compat patches.
system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
        if (!sourceEntity || sourceEntity.typeId !== "minecraft:player") return;
        if (id === "loadstone:unmute") {
            mutedUntilTick.delete(sourceEntity.id);
            return;
        }
        if (id === "loadstone:mute") {
            const raw = String(message ?? "").trim();
            const parsed = raw === "" ? DEFAULT_MUTE_TICKS : Number.parseInt(raw, 10);
            if (!Number.isFinite(parsed)) return;
            if (parsed <= 0) {
                mutedUntilTick.delete(sourceEntity.id);
                return;
            }
            const ticks = Math.min(MAX_MUTE_TICKS, parsed);
            const until = system.currentTick + ticks;
            const prev = mutedUntilTick.get(sourceEntity.id) ?? 0;
            if (until > prev) mutedUntilTick.set(sourceEntity.id, until);
        }
    },
    { namespaces: ["loadstone"] },
);

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    mutedUntilTick.delete(playerId);
});

function updateScoreboard(tps, mspt) {
    try {
        let obj = world.scoreboard.getObjective(SCOREBOARD_OBJ);
        if (!obj) {
            try {
                obj = world.scoreboard.addObjective(SCOREBOARD_OBJ);
            } catch {}
        }
        if (obj) {
            obj.setScore("tps", Math.min(20, Math.round(tps)));
            obj.setScore("mspt", Math.round(mspt));
        }
    } catch {}
}

function broadcastSpikeAlert(spike) {
    const line =
        `§c§l[LoadStone] Spike:§r ${formatMsptValue(spike.mspt, 1)}` +
        ` §7| TPS ${formatTpsValue(spike.tps, 1)} §7| players=${spike.players}`;
    try {
        for (const p of world.getAllPlayers()) {
            if (p.hasTag(TAG_MONITOR)) {
                p.sendMessage(line);
            }
        }
    } catch {}
}

startMetricsLoop(({ tick, tps, mspt }) => {
    updateScoreboard(tps, mspt);
    try {
        for (const p of world.getAllPlayers()) {
            if (isActionBarMuted(p, tick)) continue;
            const text = formatPerfActionBar(p.hasTag(TAG_TPS), p.hasTag(TAG_MSPT), tps, mspt);
            if (text !== null) {
                p.onScreenDisplay.setActionBar(text);
            }
        }
    } catch {}
}, broadcastSpikeAlert);

function handleToggleHud(tag, label, origin, state) {
    const player = getSourcePlayer(origin);
    if (!player) {
        return {
            status: CustomCommandStatus.Failure,
            message: "§cThis command can only be used by a player.",
        };
    }
    const s = state === undefined || state === null ? "" : String(state).toLowerCase().trim();
    if (s !== "" && s !== "on" && s !== "off" && s !== "once") {
        return {
            status: CustomCommandStatus.Failure,
            message: `§cUsage: /${label.toLowerCase()} [on|off|once]`,
        };
    }
    system.run(() => {
        if (s === "once") {
            const windows = getMultiWindowStats();
            if (tag === TAG_MSPT) {
                player.sendMessage(formatMultiWindowMspt(windows));
                player.sendMessage(formatMultiWindowTps(windows));
            } else {
                player.sendMessage(formatMultiWindowTps(windows));
            }
            return;
        }
        const enable = s === "" ? !player.hasTag(tag) : s === "on";
        if (enable) player.addTag(tag);
        else player.removeTag(tag);
        player.sendMessage(`§e[LoadStone] ${label} display ${enable ? "§aON" : "§cOFF"}§r`);
    });
    return { status: CustomCommandStatus.Success };
}

function handleHealth(origin) {
    system.run(() => {
        const now = Date.now();
        const windows = getMultiWindowStats(now);
        const latest = getLatestMetrics();
        const spikes = getSpikeSummary();
        const snap = getLastSnapshot();

        let online = 0;
        try {
            online = world.getAllPlayers().length;
        } catch {}

        const lines = [
            "§e§l[LoadStone] Health Overview§r",
            formatMultiWindowTps(windows).replace("§e§l[LoadStone]§r ", "  "),
            formatMultiWindowMspt(windows).replace("§e§l[LoadStone]§r ", "  "),
            `  §7Now:§r ${formatTpsValue(latest.tps, 1)} TPS §8| ${formatMsptValue(latest.mspt, 1)} MSPT §8| §7Players:§r ${online} §8| §7Up:§r ${formatUptime(getUptimeMs())}`,
        ];

        if (spikes.worst) {
            lines.push(
                `  §7Spikes (≥${spikes.thresholdMs}ms):§r ${spikes.totalCount} total, worst ${formatMsptValue(spikes.worst.mspt, 1)}` +
                ` §7(${formatTpsValue(spikes.worst.tps, 1)} TPS, ${formatDurationAgo(now - spikes.worst.ts)})`,
            );
        } else {
            lines.push(`  §7Spikes (≥${spikes.thresholdMs}ms):§r §7none recorded`);
        }

        if (snap) {
            const dims = Object.entries(snap.dimTotals)
                .map(([d, c]) => `${formatDimensionName(d)}=${c}`)
                .join(", ");
            lines.push(
                `  §7Last scan (${formatDurationAgo(now - snap.ts)}):§r ${snap.totalEntities} entities §7(${dims})`,
            );
        }

        lines.push("  §8Note: <50ms MSPT is hidden by the 20 TPS sleep floor; >50ms is real overload time.");
        reply(origin, lines.join("\n"));
    });
    return { status: CustomCommandStatus.Success };
}

function handleTop(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        return {
            status: CustomCommandStatus.Failure,
            message: "§cDimension must be: all | overworld | nether | the_end",
        };
    }
    const count = limit === undefined || limit === null ? 5 : Math.min(15, Math.max(1, limit));

    system.run(() => {
        const res = startChunkHotspotScan({
            dimArg,
            limit: count,
            onDone: report => {
                const dims = Object.entries(report.dimTotals)
                    .map(([d, c]) => `${formatDimensionName(d)}:${c}`)
                    .join(" §8| §r");
                const lines = [
                    `§e§l[LoadStone] Top ${report.topChunks.length} Chunks§r §7(${report.totalEntities} entities, ${report.durationMs}ms)`,
                    `  §7Dims:§r ${dims}`,
                ];
                if (report.skipped > 0) {
                    lines.push(`  §8Skipped ${report.skipped} entities invalidated mid-scan.`);
                }
                if (!report.topChunks.length) {
                    lines.push("  §7No loaded entities found.");
                } else {
                    report.topChunks.forEach((c, idx) => {
                        lines.push(
                            `  §6#${idx + 1}§r §b${formatDimensionName(c.dimId)}§r ` +
                            `chunk §f(${c.cx}, ${c.cz})§r §7tp (${c.centerX}, ~, ${c.centerZ})§r ` +
                            `§e${c.total}§r §7[${formatTopCounts(c.topTypes, 3)}§7]`,
                        );
                    });
                }
                reply(origin, lines.join("\n"));
            },
            onError: err => {
                reply(origin, `§c[LoadStone] Chunk scan failed: ${err}`);
            },
        });

        if (!res.ok) {
            reply(origin, `§c[LoadStone] ${res.reason}`);
        } else {
            reply(origin, `§7[LoadStone] Scanning loaded chunks (${dimArg})...`);
        }
    });
    return { status: CustomCommandStatus.Success };
}

function handleEntities(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        return {
            status: CustomCommandStatus.Failure,
            message: "§cDimension must be: all | overworld | nether | the_end",
        };
    }
    const count = limit === undefined || limit === null ? 10 : Math.min(25, Math.max(1, limit));

    system.run(() => {
        const res = startEntityTypesScan({
            dimArg,
            limit: count,
            onDone: report => {
                const dims = Object.entries(report.dimTotals)
                    .map(([d, c]) => `${formatDimensionName(d)}:${c}`)
                    .join(" §8| §r");
                const lines = [
                    `§e§l[LoadStone] Entity Types§r §7(${report.totalEntities} total, ${report.uniqueTypes} types, ${report.durationMs}ms)`,
                    `  §7Dims:§r ${dims}`,
                ];
                if (report.skipped > 0) {
                    lines.push(`  §8Skipped ${report.skipped} entities invalidated mid-scan.`);
                }
                if (!report.topTypes.length) {
                    lines.push("  §7No loaded entities found.");
                } else {
                    report.topTypes.forEach(([typeId, num], idx) => {
                        const pct = report.totalEntities > 0
                            ? ((num / report.totalEntities) * 100).toFixed(1)
                            : "0.0";
                        lines.push(
                            `  §6#${idx + 1}§r ${stripNamespace(typeId)} §e${num}§r §7(${pct}%)`,
                        );
                    });
                }
                reply(origin, lines.join("\n"));
            },
            onError: err => {
                reply(origin, `§c[LoadStone] Entity scan failed: ${err}`);
            },
        });

        if (!res.ok) {
            reply(origin, `§c[LoadStone] ${res.reason}`);
        } else {
            reply(origin, `§7[LoadStone] Scanning entity types (${dimArg})...`);
        }
    });
    return { status: CustomCommandStatus.Success };
}

function handleItems(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        return {
            status: CustomCommandStatus.Failure,
            message: "§cDimension must be: all | overworld | nether | the_end",
        };
    }
    const count = limit === undefined || limit === null ? 5 : Math.min(15, Math.max(1, limit));

    system.run(() => {
        const res = startDroppedItemScan({
            dimArg,
            limit: count,
            onDone: report => {
                const lines = [
                    `§e§l[LoadStone] Dropped Items§r §7(${report.totalStacks} stacks, ${report.totalAmount} items, ${report.durationMs}ms)`,
                ];
                if (report.topChunk) {
                    const tc = report.topChunk;
                    lines.push(
                        `  §7Top chunk:§r §b${formatDimensionName(tc.dimId)}§r ` +
                        `§f(${tc.cx}, ${tc.cz})§r §7tp (${tc.centerX}, ~, ${tc.centerZ})§r ` +
                        `§e${tc.stacks} stacks§r (${tc.amount} items)`,
                    );
                }
                if (!report.topItems.length) {
                    lines.push("  §7No dropped items found.");
                } else {
                    report.topItems.forEach((item, idx) => {
                        lines.push(
                            `  §6#${idx + 1}§r ${stripNamespace(item.id)} ` +
                            `§e${item.amount}§r §7(${item.stacks} stacks)`,
                        );
                    });
                }
                reply(origin, lines.join("\n"));
            },
            onError: err => {
                reply(origin, `§c[LoadStone] Item scan failed: ${err}`);
            },
        });

        if (!res.ok) {
            reply(origin, `§c[LoadStone] ${res.reason}`);
        } else {
            reply(origin, `§7[LoadStone] Scanning dropped items (${dimArg})...`);
        }
    });
    return { status: CustomCommandStatus.Success };
}

function handlePlayers(origin, radius, limit) {
    const r = radius === undefined || radius === null ? 64 : Math.min(256, Math.max(16, radius));
    const count = limit === undefined || limit === null ? 5 : Math.min(20, Math.max(1, limit));

    system.run(() => {
        const res = startPlayerDensityScan({
            radius: r,
            limit: count,
            onDone: report => {
                const lines = [
                    `§e§l[LoadStone] Player Density§r §7(r=${report.radius}, ${report.playerCount} players, ${report.durationMs}ms)`,
                ];
                if (!report.topPlayers.length) {
                    lines.push("  §7No online players found.");
                } else {
                    report.topPlayers.forEach((p, idx) => {
                        lines.push(
                            `  §6#${idx + 1}§r §f${p.name}§r §7(${formatDimensionName(p.dimId)} ${p.x}, ${p.y}, ${p.z})§r ` +
                            `§e${p.count}§r §7[${formatTopCounts(p.topTypes, 3)}§7]`,
                        );
                    });
                }
                reply(origin, lines.join("\n"));
            },
            onError: err => {
                reply(origin, `§c[LoadStone] Player scan failed: ${err}`);
            },
        });

        if (!res.ok) {
            reply(origin, `§c[LoadStone] ${res.reason}`);
        } else {
            reply(origin, `§7[LoadStone] Scanning nearby entities (r=${r})...`);
        }
    });
    return { status: CustomCommandStatus.Success };
}

function handleMonitor(origin, mode, thresholdMs) {
    const arg = mode === undefined || mode === null ? "" : String(mode).toLowerCase().trim();
    const player = getSourcePlayer(origin);

    system.run(() => {
        if (arg === "reset") {
            resetSpikes();
            reply(origin, "§e[LoadStone] Spike history cleared.");
            return;
        }
        if (arg === "history") {
            const now = Date.now();
            const spikes = getSpikeSummary();
            const lines = [
                `§e§l[LoadStone] Spike History§r §7(threshold ≥${spikes.thresholdMs}ms, ${spikes.totalCount} total)`,
            ];
            if (spikes.worst) {
                lines.push(
                    `  §7Worst:§r ${formatMsptValue(spikes.worst.mspt, 1)} §8| ` +
                    `${formatTpsValue(spikes.worst.tps, 1)} TPS §8| ` +
                    `§7players=${spikes.worst.players}, ${formatDurationAgo(now - spikes.worst.ts)}`,
                );
            }
            if (!spikes.recent.length) {
                lines.push("  §7No spikes recorded.");
            } else {
                spikes.recent.forEach((s, idx) => {
                    lines.push(
                        `  §6#${idx + 1}§r ${formatMsptValue(s.mspt, 1)} §8| ` +
                        `${formatTpsValue(s.tps, 1)} TPS §8| ` +
                        `§7p=${s.players}, ${formatDurationAgo(now - s.ts)}`,
                    );
                });
            }
            reply(origin, lines.join("\n"));
            return;
        }
        if (arg === "set") {
            if (thresholdMs === undefined || thresholdMs === null) {
                reply(origin, "§cUsage: /loadstone:monitor set <thresholdMs>");
                return;
            }
            const val = setSpikeThresholdMs(thresholdMs);
            reply(origin, `§e[LoadStone] Spike alert threshold set to §f${val}ms§e.`);
            return;
        }
        if (arg !== "" && arg !== "on" && arg !== "off") {
            reply(origin, "§cUsage: /loadstone:monitor [on|off|set|history|reset] [thresholdMs]");
            return;
        }
        if (thresholdMs !== undefined && thresholdMs !== null) {
            setSpikeThresholdMs(thresholdMs);
        }
        if (!player) {
            reply(origin, `§e[LoadStone] Threshold is currently ${getSpikeThresholdMs()}ms. Pass 'set <ms>' or 'reset'.`);
            return;
        }
        const enable = arg === "" ? !player.hasTag(TAG_MONITOR) : arg === "on";
        if (enable) player.addTag(TAG_MONITOR);
        else player.removeTag(TAG_MONITOR);
        player.sendMessage(
            `§e[LoadStone] Spike monitor ${enable ? "§aON" : "§cOFF"}§r §7(threshold: ${getSpikeThresholdMs()}ms)`,
        );
    });
    return { status: CustomCommandStatus.Success };
}

function formatProbeReport(report) {
    const sec = report.elapsedSec;
    const rate = n => `${(n / sec).toFixed(1)}/s`;
    const lines = [
        `§e§l[LoadStone] Event Probe (${report.reason}, ${sec.toFixed(1)}s)§r`,
        `  §7entitySpawn:§r ${report.counts.entitySpawn} §7(${rate(report.counts.entitySpawn)})`,
        `  §7entityLoad:§r ${report.counts.entityLoad} §7(${rate(report.counts.entityLoad)})`,
        `  §7entityDie:§r ${report.counts.entityDie} §7(${rate(report.counts.entityDie)})`,
        `  §7entityHurt:§r ${report.counts.entityHurt} §7(${rate(report.counts.entityHurt)})`,
        `  §7explosion:§r ${report.counts.explosion} §7(${rate(report.counts.explosion)})`,
        `  §7pistonActivate:§r ${report.counts.pistonActivate} §7(${rate(report.counts.pistonActivate)})`,
        `  §7projectileHit:§r ${report.counts.projectileHit} §7(${rate(report.counts.projectileHit)})`,
    ];
    if (report.topSpawns.length) {
        lines.push(`  §7Top spawns:§r ${formatTopCounts(report.topSpawns, 3)}`);
    }
    if (report.topDeaths.length) {
        lines.push(`  §7Top deaths:§r ${formatTopCounts(report.topDeaths, 3)}`);
    }
    if (report.unavailable.length) {
        lines.push(`  §8Unavailable signals: ${report.unavailable.join(", ")}`);
    }
    return lines.join("\n");
}

function handleProbe(origin, seconds) {
    if (seconds === 0) {
        system.run(() => {
            if (!isProbeActive()) {
                reply(origin, "§7[LoadStone] No active probe.");
                return;
            }
            stopProbe("stopped");
        });
        return { status: CustomCommandStatus.Success };
    }

    const duration = seconds === undefined || seconds === null ? 10 : seconds;
    if (duration < 0) {
        return {
            status: CustomCommandStatus.Failure,
            message: "§cUsage: /loadstone:probe [seconds(5-120)|0 to stop]",
        };
    }

    system.run(() => {
        const res = startProbe(duration, report => {
            reply(origin, formatProbeReport(report));
        });
        if (!res.ok) {
            reply(origin, `§c[LoadStone] ${res.reason}`);
            return;
        }
        const warn = res.unavailable.length ? ` §8(unavailable: ${res.unavailable.join(", ")})` : "";
        reply(origin, `§e[LoadStone] Event probe started for §f${res.durationSec}s§e.${warn}`);
    });
    return { status: CustomCommandStatus.Success };
}

function handleHelp(origin) {
    system.run(() => {
        reply(
            origin,
            [
                "§e§l[LoadStone] Commands§r",
                "  §f/loadstone§7 - List LoadStone commands",
                "  §f/tps [on|off|once]§7 - Toggle TPS HUD or print rolling windows",
                "  §f/mspt [on|off|once]§7 - Toggle MSPT HUD or print rolling windows",
                "  §f/loadstone:health§7 - TPS/MSPT overview, uptime, spike summary",
                "  §f/loadstone:top [dim] [limit]§7 - Loaded chunk entity hotspots (OP)",
                "  §f/loadstone:entities [dim] [limit]§7 - Global entity type ranking (OP)",
                "  §f/loadstone:items [dim] [limit]§7 - Dropped item breakdown (OP)",
                "  §f/loadstone:players [radius] [limit]§7 - Nearby entity density per player (OP)",
                "  §f/loadstone:monitor [on|off|set|history|reset] [ms]§7 - Spike alert control (OP)",
                "  §f/loadstone:probe [seconds]§7 - Event-rate probe, 0 stops (OP)",
            ].join("\n"),
        );
    });
    return { status: CustomCommandStatus.Success };
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerCommand(
        {
            name: "loadstone:tps",
            description: "Toggle TPS ActionBar display (on|off|once).",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [{ type: CustomCommandParamType.String, name: "state" }],
            cheatsRequired: false,
        },
        (origin, state) => handleToggleHud(TAG_TPS, "TPS", origin, state),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:mspt",
            description: "Toggle MSPT ActionBar display (on|off|once).",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [{ type: CustomCommandParamType.String, name: "state" }],
            cheatsRequired: false,
        },
        (origin, state) => handleToggleHud(TAG_MSPT, "MSPT", origin, state),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:health",
            description: "Show rolling TPS/MSPT, uptime, and spike summary.",
            permissionLevel: CommandPermissionLevel.Any,
            cheatsRequired: false,
        },
        origin => handleHealth(origin),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:loadstone",
            description: "List LoadStone commands.",
            permissionLevel: CommandPermissionLevel.Any,
            cheatsRequired: false,
        },
        origin => handleHelp(origin),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:top",
            description: "Find loaded chunks with the most entities.",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [
                { type: CustomCommandParamType.String, name: "dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => handleTop(origin, dimension, limit),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:entities",
            description: "Rank loaded entity types globally across dimensions.",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [
                { type: CustomCommandParamType.String, name: "dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => handleEntities(origin, dimension, limit),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:items",
            description: "Break down dropped items by item ID and top chunk.",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [
                { type: CustomCommandParamType.String, name: "dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => handleItems(origin, dimension, limit),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:players",
            description: "Rank online players by nearby entity count.",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [
                { type: CustomCommandParamType.Integer, name: "radius" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, radius, limit) => handlePlayers(origin, radius, limit),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:monitor",
            description: "Toggle spike alerts, inspect history, or set threshold ms.",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [
                { type: CustomCommandParamType.String, name: "mode" },
                { type: CustomCommandParamType.Integer, name: "thresholdMs" },
            ],
            cheatsRequired: false,
        },
        (origin, mode, thresholdMs) => handleMonitor(origin, mode, thresholdMs),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:probe",
            description: "Run an on-demand event-rate probe (seconds, 0 to stop).",
            permissionLevel: CommandPermissionLevel.GameDirectors,
            optionalParameters: [{ type: CustomCommandParamType.Integer, name: "seconds" }],
            cheatsRequired: false,
        },
        (origin, seconds) => handleProbe(origin, seconds),
    );
});

console.log("[LoadStone] v0.1.0 ready.");
