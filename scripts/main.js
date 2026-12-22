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
    PlayerPermissionLevel,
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
    tr,
    prefixed,
    linesRaw,
    dimRaw,
    stripSectionCodes,
    renderRawFallback,
} from "./i18n.js";
import {
    startMetricsLoop,
    getMultiWindowStats,
    getSpikeSummary,
    getSpikeThresholdMs,
    setSpikeThresholdMs,
    resetSpikes,
} from "./metrics.js";
import {
    normalizeDimensionArg,
    getLastSnapshot,
    isScanActive,
    refreshEntityCountsFast,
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
const AUTO_COUNT_INTERVAL_MS = 15000;
const HEALTHY_TPS_MIN = 18.0;
const HEALTHY_MSPT_MAX = 55.0;

let lastAutoCountAt = 0;
let scoreboardObj = null;
let lastSbTps = undefined;
let lastSbMspt = undefined;

const OP_COMMAND_LEVELS = new Set([
    CommandPermissionLevel.GameDirectors,
    CommandPermissionLevel.Admin,
    CommandPermissionLevel.Host,
    CommandPermissionLevel.Owner,
]);

const mutedUntilTick = new Map();

function getSourcePlayer(origin) {
    const entity = origin?.sourceEntity;
    if (!entity || entity.typeId !== "minecraft:player") return null;
    return entity;
}

// Explicit operator check so /loadstone can use CommandPermissionLevel.Any
// (Realm operators and normal players both work reliably, console is always allowed).
function isOperator(origin) {
    const player = getSourcePlayer(origin);
    if (!player) return true;
    try {
        if (player.playerPermissionLevel !== undefined) {
            if (
                (PlayerPermissionLevel && player.playerPermissionLevel === PlayerPermissionLevel.Operator) ||
                player.playerPermissionLevel === 2 ||
                player.playerPermissionLevel === "Operator"
            ) {
                return true;
            }
        }
    } catch {}
    try {
        if (player.commandPermissionLevel !== undefined && OP_COMMAND_LEVELS.has(player.commandPermissionLevel)) {
            return true;
        }
    } catch {}
    return false;
}

function reply(origin, message) {
    const player = getSourcePlayer(origin);
    if (player) {
        try {
            player.sendMessage(message);
        } catch {}
    } else {
        console.log(stripSectionCodes(renderRawFallback(message)));
    }
}

function sendError(origin, key, args) {
    reply(origin, prefixed("§c", key, args));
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

function formatDimsRaw(dimTotals) {
    const rawtext = [];
    const entries = Object.entries(dimTotals);
    entries.forEach(([d, c], idx) => {
        if (idx > 0) rawtext.push({ text: " §8| §7" });
        rawtext.push(dimRaw(d));
        rawtext.push({ text: `:${c}` });
    });
    return { rawtext };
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
    const t = Math.min(20, Math.round(tps));
    const m = Math.round(mspt);
    if (scoreboardObj && t === lastSbTps && m === lastSbMspt) return;
    try {
        if (!scoreboardObj || scoreboardObj.isValid === false) {
            scoreboardObj = world.scoreboard.getObjective(SCOREBOARD_OBJ) ?? null;
            if (!scoreboardObj) {
                try {
                    scoreboardObj = world.scoreboard.addObjective(SCOREBOARD_OBJ);
                } catch {}
            }
        }
        if (scoreboardObj) {
            if (t !== lastSbTps) {
                scoreboardObj.setScore("tps", t);
                lastSbTps = t;
            }
            if (m !== lastSbMspt) {
                scoreboardObj.setScore("mspt", m);
                lastSbMspt = m;
            }
        }
    } catch {
        scoreboardObj = null;
    }
}

function formatOverrunMs(mspt) {
    const over = Math.max(0, mspt - 50);
    return `+${over.toFixed(1)}ms`;
}

function broadcastSpikeAlert(spike, players) {
    const msg = prefixed("§7", "ls.spike.alert", [
        `§6${spike.mspt.toFixed(1)}ms`,
        `§6${formatOverrunMs(spike.mspt)}`,
        formatTpsValue(spike.tps, 1),
    ]);
    try {
        for (const p of players) {
            if (p.hasTag(TAG_MONITOR)) {
                p.sendMessage(msg);
            }
        }
    } catch {}
}

startMetricsLoop(({ now, tick, tps, mspt, players }) => {
    updateScoreboard(tps, mspt);
    if (
        players.length > 0 &&
        tps >= HEALTHY_TPS_MIN &&
        mspt <= HEALTHY_MSPT_MAX &&
        !isScanActive() &&
        now - lastAutoCountAt >= AUTO_COUNT_INTERVAL_MS
    ) {
        lastAutoCountAt = now;
        try {
            refreshEntityCountsFast();
        } catch {}
    }
    if (players.length === 0) return;

    let cachedTps = undefined;
    let cachedMspt = undefined;
    let cachedBoth = undefined;
    try {
        for (const p of players) {
            if (isActionBarMuted(p, tick)) continue;
            const showTps = p.hasTag(TAG_TPS);
            const showMspt = p.hasTag(TAG_MSPT);
            if (!showTps && !showMspt) continue;
            let text;
            if (showTps && showMspt) {
                if (cachedBoth === undefined) cachedBoth = formatPerfActionBar(true, true, tps, mspt);
                text = cachedBoth;
            } else if (showTps) {
                if (cachedTps === undefined) cachedTps = formatPerfActionBar(true, false, tps, mspt);
                text = cachedTps;
            } else {
                if (cachedMspt === undefined) cachedMspt = formatPerfActionBar(false, true, tps, mspt);
                text = cachedMspt;
            }
            if (text !== null) {
                p.onScreenDisplay.setActionBar(text);
            }
        }
    } catch {}
}, broadcastSpikeAlert);

function requireOp(origin) {
    if (isOperator(origin)) return true;
    sendError(origin, "ls.err.no_perm");
    return false;
}

function handleToggleHud(tag, label, origin, state) {
    const player = getSourcePlayer(origin);
    if (!player) {
        return {
            status: CustomCommandStatus.Failure,
            message: renderRawFallback(prefixed("§c", "ls.err.player_only")),
        };
    }
    const s = state === undefined || state === null ? "" : String(state).toLowerCase().trim();
    if (s !== "" && s !== "on" && s !== "off" && s !== "once") {
        return {
            status: CustomCommandStatus.Failure,
            message: renderRawFallback(prefixed("§c", "ls.err.usage_hud", [label.toLowerCase()])),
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
        player.sendMessage(
            prefixed("§e", "ls.hud.toggled", [label, tr(enable ? "ls.state.on" : "ls.state.off")]),
        );
    });
    return { status: CustomCommandStatus.Success };
}

function handleHealth(origin) {
    system.run(() => {
        const now = Date.now();
        const windows = getMultiWindowStats(now);
        const spikes = getSpikeSummary();
        let snap = getLastSnapshot();
        if ((!snap || now - snap.ts >= AUTO_COUNT_INTERVAL_MS) && !isScanActive()) {
            try {
                snap = refreshEntityCountsFast();
                lastAutoCountAt = now;
            } catch {}
        }

        const parts = [
            tr("ls.health.title"),
            formatMultiWindowTps(windows).replace("§8[§e§lLoadStone§8] ", "  "),
            formatMultiWindowMspt(windows).replace("§8[§e§lLoadStone§8] ", "  "),
        ];

        if (snap) {
            parts.push(
                tr("ls.health.entities", [
                    String(snap.totalEntities),
                    formatDimsRaw(snap.dimTotals),
                ]),
            );
        } else {
            parts.push(
                tr("ls.health.entities_none", [
                    formatDimsRaw({ overworld: "--", nether: "--", the_end: "--" }),
                ]),
            );
        }

        if (spikes.worst) {
            parts.push(
                tr("ls.health.spikes_summary", [
                    String(spikes.thresholdMs),
                    String(spikes.totalCount),
                    formatMsptValue(spikes.worst.mspt, 1),
                    formatTpsValue(spikes.worst.tps, 1),
                    formatDurationAgo(now - spikes.worst.ts),
                ]),
            );
        } else {
            parts.push(tr("ls.health.spikes_none", [String(spikes.thresholdMs)]));
        }

        reply(origin, linesRaw(parts));
    });
    return { status: CustomCommandStatus.Success };
}

function handleScanReject(origin, reason) {
    if (reason.startsWith("A scan is already running")) {
        sendError(origin, "ls.err.scan_busy");
        return;
    }
    const m = reason.match(/\(([\d.]+)s left\)/);
    if (m) {
        sendError(origin, "ls.err.scan_cooldown", [m[1]]);
        return;
    }
    reply(origin, `§c[LoadStone] ${reason}`);
}

function handleTop(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        sendError(origin, "ls.err.usage_dim");
        return;
    }
    const count = limit === undefined || limit === null ? 5 : Math.min(15, Math.max(1, limit));

    const res = startChunkHotspotScan({
        dimArg,
        limit: count,
        onDone: report => {
            const parts = [
                tr("ls.top.title", [
                    String(report.topChunks.length),
                    String(report.totalEntities),
                    String(report.durationMs),
                ]),
                tr("ls.top.dims", [formatDimsRaw(report.dimTotals)]),
            ];
            if (report.skipped > 0) {
                parts.push(tr("ls.scan.skipped", [String(report.skipped)]));
            }
            if (!report.topChunks.length) {
                parts.push(tr("ls.scan.none_entities"));
            } else {
                report.topChunks.forEach((c, idx) => {
                    parts.push({
                        rawtext: [
                            { text: `  §6#${idx + 1}§r §b` },
                            dimRaw(c.dimId),
                            {
                                text:
                                    `§r §f(${c.cx}, ${c.cz})§r §7tp (${c.centerX}, ~, ${c.centerZ})§r ` +
                                    `§e${c.total}§r §7[${formatTopCounts(c.topTypes, 3)}§7]`,
                            },
                        ],
                    });
                });
            }
            reply(origin, linesRaw(parts));
        },
        onError: err => {
            sendError(origin, "ls.err.scan_failed", [String(err)]);
        },
    });

    if (!res.ok) {
        handleScanReject(origin, res.reason);
    } else {
        reply(origin, prefixed("§7", "ls.scan.chunks_start", [dimArg === "all" ? "all" : dimRaw(dimArg)]));
    }
}

function handleEntities(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        sendError(origin, "ls.err.usage_dim");
        return;
    }
    const count = limit === undefined || limit === null ? 10 : Math.min(25, Math.max(1, limit));

    const res = startEntityTypesScan({
        dimArg,
        limit: count,
        onDone: report => {
            const parts = [
                tr("ls.entities.title", [
                    String(report.totalEntities),
                    String(report.uniqueTypes),
                    String(report.durationMs),
                ]),
                tr("ls.top.dims", [formatDimsRaw(report.dimTotals)]),
            ];
            if (report.skipped > 0) {
                parts.push(tr("ls.scan.skipped", [String(report.skipped)]));
            }
            if (!report.topTypes.length) {
                parts.push(tr("ls.scan.none_entities"));
            } else {
                report.topTypes.forEach(({ typeId, count: num, dims }, idx) => {
                    const dimNodes = [];
                    if (dims.length === 1) {
                        dimNodes.push(dimRaw(dims[0][0]));
                    } else {
                        dims.forEach(([dId, dCount], dIdx) => {
                            if (dIdx > 0) dimNodes.push({ text: ", " });
                            dimNodes.push(dimRaw(dId));
                            dimNodes.push({ text: `:${dCount}` });
                        });
                    }
                    parts.push({
                        rawtext: [
                            { text: `  §6#${idx + 1}§r ${stripNamespace(typeId)} §e${num}§r §7(` },
                            ...dimNodes,
                            { text: ")" },
                        ],
                    });
                });
            }
            reply(origin, linesRaw(parts));
        },
        onError: err => {
            sendError(origin, "ls.err.scan_failed", [String(err)]);
        },
    });

    if (!res.ok) {
        handleScanReject(origin, res.reason);
    } else {
        reply(origin, prefixed("§7", "ls.scan.entities_start", [dimArg === "all" ? "all" : dimRaw(dimArg)]));
    }
}

function handleItems(origin, dimension, limit) {
    const dimArg = normalizeDimensionArg(dimension);
    if (!dimArg) {
        sendError(origin, "ls.err.usage_dim");
        return;
    }
    const count = limit === undefined || limit === null ? 5 : Math.min(15, Math.max(1, limit));

    const res = startDroppedItemScan({
        dimArg,
        limit: count,
        onDone: report => {
            const parts = [
                tr("ls.items.title", [
                    String(report.totalStacks),
                    String(report.totalAmount),
                    String(report.durationMs),
                ]),
            ];
            if (report.topChunk) {
                const tc = report.topChunk;
                parts.push(
                    tr("ls.items.top_chunk", [
                        { rawtext: [{ text: "§b" }, dimRaw(tc.dimId), { text: "§r" }] },
                        String(tc.cx),
                        String(tc.cz),
                        String(tc.centerX),
                        String(tc.centerZ),
                        String(tc.stacks),
                        String(tc.amount),
                    ]),
                );
            }
            if (!report.topItems.length) {
                parts.push(tr("ls.scan.none_items"));
            } else {
                report.topItems.forEach((item, idx) => {
                    parts.push(`  §6#${idx + 1}§r ${stripNamespace(item.id)} §e${item.amount}§r §7(${item.stacks})`);
                });
            }
            reply(origin, linesRaw(parts));
        },
        onError: err => {
            sendError(origin, "ls.err.scan_failed", [String(err)]);
        },
    });

    if (!res.ok) {
        handleScanReject(origin, res.reason);
    } else {
        reply(origin, prefixed("§7", "ls.scan.items_start", [dimArg === "all" ? "all" : dimRaw(dimArg)]));
    }
}

function handlePlayers(origin, target, value) {
    const mode = target === undefined || target === null ? "" : String(target).toLowerCase().trim();
    let r = 64;
    let count = 5;
    if (mode === "radius" || mode === "r") {
        if (value === undefined || value === null) {
            sendError(origin, "ls.err.usage_players");
            return;
        }
        r = Math.min(256, Math.max(16, value));
    } else if (mode === "top" || mode === "limit") {
        if (value === undefined || value === null) {
            sendError(origin, "ls.err.usage_players");
            return;
        }
        count = Math.min(20, Math.max(1, value));
    } else if (mode !== "" && mode !== "all") {
        sendError(origin, "ls.err.usage_players");
        return;
    } else if (value !== undefined && value !== null) {
        r = Math.min(256, Math.max(16, value));
    }

    const res = startPlayerDensityScan({
        radius: r,
        limit: count,
        onDone: report => {
            const parts = [
                tr("ls.players.title", [
                    String(report.radius),
                    String(report.playerCount),
                    String(report.durationMs),
                ]),
            ];
            if (!report.topPlayers.length) {
                parts.push(tr("ls.scan.none_players"));
            } else {
                report.topPlayers.forEach((p, idx) => {
                    parts.push({
                        rawtext: [
                            { text: `  §6#${idx + 1}§r §f${p.name}§r §7(` },
                            dimRaw(p.dimId),
                            {
                                text:
                                    ` ${p.x}, ${p.y}, ${p.z})§r §e${p.count}§r ` +
                                    `§7[${formatTopCounts(p.topTypes, 3)}§7]`,
                            },
                        ],
                    });
                });
            }
            reply(origin, linesRaw(parts));
        },
        onError: err => {
            sendError(origin, "ls.err.scan_failed", [String(err)]);
        },
    });

    if (!res.ok) {
        handleScanReject(origin, res.reason);
    } else {
        reply(origin, prefixed("§7", "ls.scan.players_start", [String(r)]));
    }
}

function handleMonitor(origin, mode, thresholdMs) {
    const arg = mode === undefined || mode === null ? "" : String(mode).toLowerCase().trim();
    const player = getSourcePlayer(origin);

    if (arg === "reset") {
        if (!requireOp(origin)) return;
        resetSpikes();
        reply(origin, prefixed("§e", "ls.monitor.cleared"));
        return;
    }
    if (arg === "history") {
        const now = Date.now();
        const spikes = getSpikeSummary();
        const parts = [
            tr("ls.monitor.history_title", [String(spikes.thresholdMs), String(spikes.totalCount)]),
        ];
        if (spikes.worst) {
            parts.push(
                tr("ls.monitor.history_worst", [
                    `§6${spikes.worst.mspt.toFixed(1)}ms`,
                    `§6${formatOverrunMs(spikes.worst.mspt)}`,
                    formatTpsValue(spikes.worst.tps, 1),
                    formatDurationAgo(now - spikes.worst.ts),
                ]),
            );
        }
        if (!spikes.recent.length) {
            parts.push(tr("ls.monitor.history_none"));
        } else {
            spikes.recent.forEach((s, idx) => {
                parts.push(
                    `  §8#${idx + 1} §7MSPT §6${s.mspt.toFixed(1)}ms §7(§6${formatOverrunMs(s.mspt)}§7)` +
                    ` §8| §7TPS ${formatTpsValue(s.tps, 1)}§8, §7${formatDurationAgo(now - s.ts)}`,
                );
            });
        }
        reply(origin, linesRaw(parts));
        return;
    }
    if (arg === "set") {
        if (!requireOp(origin)) return;
        if (thresholdMs === undefined || thresholdMs === null) {
            sendError(origin, "ls.err.usage_monitor_set");
            return;
        }
        const val = setSpikeThresholdMs(thresholdMs);
        reply(origin, prefixed("§e", "ls.monitor.threshold_set", [String(val)]));
        return;
    }
    if (arg !== "" && arg !== "on" && arg !== "off") {
        sendError(origin, "ls.err.usage_monitor");
        return;
    }
    if (thresholdMs !== undefined && thresholdMs !== null) {
        if (!requireOp(origin)) return;
        setSpikeThresholdMs(thresholdMs);
    }
    if (!player) {
        reply(origin, prefixed("§e", "ls.monitor.console_info", [String(getSpikeThresholdMs())]));
        return;
    }
    const enable = arg === "" ? !player.hasTag(TAG_MONITOR) : arg === "on";
    if (enable) player.addTag(TAG_MONITOR);
    else player.removeTag(TAG_MONITOR);
    player.sendMessage(
        prefixed("§e", "ls.monitor.toggled", [
            tr(enable ? "ls.state.on" : "ls.state.off"),
            String(getSpikeThresholdMs()),
        ]),
    );
}

function formatProbeReport(report) {
    const sec = report.elapsedSec;
    const rate = n => `${(n / sec).toFixed(1)}/s`;
    const reasonKey = report.reason === "complete" ? "ls.probe.reason_complete" : "ls.probe.reason_stopped";
    const parts = [
        tr("ls.probe.title", [tr(reasonKey), sec.toFixed(1)]),
        `  §7entitySpawn:§r ${report.counts.entitySpawn} §7(${rate(report.counts.entitySpawn)})`,
        `  §7entityLoad:§r ${report.counts.entityLoad} §7(${rate(report.counts.entityLoad)})`,
        `  §7entityDie:§r ${report.counts.entityDie} §7(${rate(report.counts.entityDie)})`,
        `  §7entityHurt:§r ${report.counts.entityHurt} §7(${rate(report.counts.entityHurt)})`,
        `  §7explosion:§r ${report.counts.explosion} §7(${rate(report.counts.explosion)})`,
        `  §7pistonActivate:§r ${report.counts.pistonActivate} §7(${rate(report.counts.pistonActivate)})`,
        `  §7projectileHit:§r ${report.counts.projectileHit} §7(${rate(report.counts.projectileHit)})`,
    ];
    if (report.topSpawns.length) {
        parts.push(tr("ls.probe.top_spawns", [formatTopCounts(report.topSpawns, 3)]));
    }
    if (report.topDeaths.length) {
        parts.push(tr("ls.probe.top_deaths", [formatTopCounts(report.topDeaths, 3)]));
    }
    if (report.unavailable.length) {
        parts.push(tr("ls.probe.unavailable", [report.unavailable.join(", ")]));
    }
    return linesRaw(parts);
}

function handleProbe(origin, action, seconds) {
    const act = action === undefined || action === null ? "" : String(action).toLowerCase().trim();
    if (act === "stop") {
        if (!isProbeActive()) {
            reply(origin, prefixed("§7", "ls.probe.none"));
            return;
        }
        stopProbe("stopped");
        return;
    }
    if (act !== "" && act !== "start") {
        sendError(origin, "ls.err.usage_probe");
        return;
    }
    const duration = seconds === undefined || seconds === null ? 10 : seconds;
    if (duration <= 0) {
        sendError(origin, "ls.err.usage_probe");
        return;
    }

    const res = startProbe(duration, report => {
        reply(origin, formatProbeReport(report));
    });
    if (!res.ok) {
        const m = res.reason.match(/\((\d+)s left\)/);
        if (m) sendError(origin, "ls.err.probe_busy", [m[1]]);
        else reply(origin, `§c[LoadStone] ${res.reason}`);
        return;
    }
    if (res.unavailable.length) {
        reply(
            origin,
            prefixed("§e", "ls.probe.started_warn", [
                String(res.durationSec),
                res.unavailable.join(", "),
            ]),
        );
    } else {
        reply(origin, prefixed("§e", "ls.probe.started", [String(res.durationSec)]));
    }
}

function sendHelp(origin) {
    reply(
        origin,
        linesRaw([
            tr("ls.help.title"),
            tr("ls.help.tps"),
            tr("ls.help.mspt"),
            tr("ls.help.health"),
            tr("ls.help.top"),
            tr("ls.help.entities"),
            tr("ls.help.items"),
            tr("ls.help.players"),
            tr("ls.help.monitor"),
            tr("ls.help.probe"),
        ]),
    );
}

function handleLoadstone(origin, subcommand, target, value) {
    const sub = subcommand === undefined || subcommand === null ? "help" : String(subcommand).toLowerCase();
    if (sub === "tps") return handleToggleHud(TAG_TPS, "TPS", origin, target);
    if (sub === "mspt") return handleToggleHud(TAG_MSPT, "MSPT", origin, target);
    if (sub === "health") return handleHealth(origin);
    if (sub === "help") {
        system.run(() => sendHelp(origin));
        return { status: CustomCommandStatus.Success };
    }

    system.run(() => {
        if (sub === "entities") handleEntities(origin, target, value);
        else if (sub === "monitor") handleMonitor(origin, target, value);
        else if (sub === "probe") handleProbe(origin, target, value);
        else if (sub === "top" || sub === "items" || sub === "players") {
            if (!requireOp(origin)) return;
            if (sub === "top") handleTop(origin, target, value);
            else if (sub === "items") handleItems(origin, target, value);
            else handlePlayers(origin, target, value);
        } else {
            sendHelp(origin);
        }
    });
    return { status: CustomCommandStatus.Success };
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerEnum("loadstone:subcommand", [
        "health",
        "top",
        "entities",
        "items",
        "players",
        "monitor",
        "probe",
        "tps",
        "mspt",
        "help",
    ]);
    customCommandRegistry.registerEnum("loadstone:hud_state", ["on", "off", "once"]);
    customCommandRegistry.registerEnum("loadstone:dimension", ["all", "overworld", "nether", "the_end"]);
    customCommandRegistry.registerEnum("loadstone:players_mode", ["radius", "limit"]);
    customCommandRegistry.registerEnum("loadstone:monitor_mode", ["on", "off", "history", "set", "reset"]);
    customCommandRegistry.registerEnum("loadstone:probe_action", ["start", "stop"]);

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:loadstone",
            description: "ls.cmd.loadstone.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:subcommand" },
                { type: CustomCommandParamType.String, name: "target" },
                { type: CustomCommandParamType.Integer, name: "value" },
            ],
            cheatsRequired: false,
        },
        (origin, subcommand, target, value) => handleLoadstone(origin, subcommand, target, value),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:tps",
            description: "ls.cmd.tps.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [{ type: CustomCommandParamType.Enum, name: "loadstone:hud_state" }],
            cheatsRequired: false,
        },
        (origin, state) => handleToggleHud(TAG_TPS, "TPS", origin, state),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:mspt",
            description: "ls.cmd.mspt.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [{ type: CustomCommandParamType.Enum, name: "loadstone:hud_state" }],
            cheatsRequired: false,
        },
        (origin, state) => handleToggleHud(TAG_MSPT, "MSPT", origin, state),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:health",
            description: "ls.cmd.health.desc",
            permissionLevel: CommandPermissionLevel.Any,
            cheatsRequired: false,
        },
        origin => handleHealth(origin),
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:top",
            description: "ls.cmd.top.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => {
            system.run(() => {
                if (!requireOp(origin)) return;
                handleTop(origin, dimension, limit);
            });
            return { status: CustomCommandStatus.Success };
        },
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:entities",
            description: "ls.cmd.entities.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => {
            system.run(() => {
                handleEntities(origin, dimension, limit);
            });
            return { status: CustomCommandStatus.Success };
        },
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:items",
            description: "ls.cmd.items.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:dimension" },
                { type: CustomCommandParamType.Integer, name: "limit" },
            ],
            cheatsRequired: false,
        },
        (origin, dimension, limit) => {
            system.run(() => {
                if (!requireOp(origin)) return;
                handleItems(origin, dimension, limit);
            });
            return { status: CustomCommandStatus.Success };
        },
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:players",
            description: "ls.cmd.players.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:players_mode" },
                { type: CustomCommandParamType.Integer, name: "value" },
            ],
            cheatsRequired: false,
        },
        (origin, mode, value) => {
            system.run(() => {
                if (!requireOp(origin)) return;
                handlePlayers(origin, mode, value);
            });
            return { status: CustomCommandStatus.Success };
        },
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:monitor",
            description: "ls.cmd.monitor.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:monitor_mode" },
                { type: CustomCommandParamType.Integer, name: "thresholdMs" },
            ],
            cheatsRequired: false,
        },
        (origin, mode, thresholdMs) => {
            system.run(() => {
                handleMonitor(origin, mode, thresholdMs);
            });
            return { status: CustomCommandStatus.Success };
        },
    );

    customCommandRegistry.registerCommand(
        {
            name: "loadstone:probe",
            description: "ls.cmd.probe.desc",
            permissionLevel: CommandPermissionLevel.Any,
            optionalParameters: [
                { type: CustomCommandParamType.Enum, name: "loadstone:probe_action" },
                { type: CustomCommandParamType.Integer, name: "seconds" },
            ],
            cheatsRequired: false,
        },
        (origin, action, seconds) => {
            system.run(() => {
                handleProbe(origin, action, seconds);
            });
            return { status: CustomCommandStatus.Success };
        },
    );
});

console.log("[LoadStone] v1.0.1 ready.");
