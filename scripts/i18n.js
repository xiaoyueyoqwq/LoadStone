// Native Bedrock RawMessage i18n helpers with English fallback for BDS console.
// Language files live in resource_pack/texts/{en_US,zh_CN,zh_TW}.lang.

export const MSG_PREFIX = "[LoadStone]";

export const EN_FALLBACK = {
    "ls.dim.overworld": "Overworld",
    "ls.dim.nether": "Nether",
    "ls.dim.the_end": "The End",

    "ls.hud.toggled": "%1 display %2",
    "ls.state.on": "§aON§r",
    "ls.state.off": "§cOFF§r",
    "ls.err.no_perm": "Permission denied: only operators can run this subcommand.",
    "ls.err.player_only": "This command can only be used by a player.",
    "ls.err.usage_hud": "Usage: /%1 [on|off|once]",
    "ls.err.usage_dim": "Dimension must be: all | overworld | nether | the_end",
    "ls.err.usage_players": "Usage: /loadstone players [radius|limit] [value]",
    "ls.err.usage_monitor": "Usage: /loadstone monitor [on|off|set|history|reset] [thresholdMs]",
    "ls.err.usage_monitor_set": "Usage: /loadstone monitor set <thresholdMs>",
    "ls.err.usage_probe": "Usage: /loadstone probe [start|stop] [seconds(5-120)]",
    "ls.err.scan_busy": "A scan is already running. Please wait for it to finish.",
    "ls.err.scan_cooldown": "Scanner cooling down (%1s left).",
    "ls.err.scan_failed": "Scan failed: %1",
    "ls.err.probe_busy": "A probe is already running (%1s left).",

    "ls.health.title": "§e§l[LoadStone] Health Overview§r",
    "ls.health.now": "  §7Now:§r %1 TPS §8| %2 MSPT §8| §7Players:§r %3 §8| §7Up:§r %4",
    "ls.health.spikes_none": "  §7Spikes (≥%1ms):§r §7none recorded",
    "ls.health.spikes_summary": "  §7Spikes (≥%1ms):§r %2 total, worst %3 §7(%4 TPS, %5)",
    "ls.health.last_scan": "  §7Last scan (%1):§r %2 entities §7(%3)",
    "ls.health.note": "  §8Note: <50ms MSPT is hidden by the 20 TPS sleep floor; >50ms is real overload time.",

    "ls.scan.chunks_start": "Scanning loaded chunks (%1)...",
    "ls.scan.entities_start": "Scanning entity types (%1)...",
    "ls.scan.items_start": "Scanning dropped items (%1)...",
    "ls.scan.players_start": "Scanning nearby entities (r=%1)...",
    "ls.scan.skipped": "  §8Skipped %1 entities invalidated mid-scan.",
    "ls.scan.none_entities": "  §7No loaded entities found.",
    "ls.scan.none_items": "  §7No dropped items found.",
    "ls.scan.none_players": "  §7No online players found.",
    "ls.top.title": "§e§l[LoadStone] Top %1 Chunks§r §7(%2 entities, %3ms)",
    "ls.top.dims": "  §7Dims:§r %1",
    "ls.entities.title": "§e§l[LoadStone] Entity Types§r §7(%1 total, %2 types, %3ms)",
    "ls.items.title": "§e§l[LoadStone] Dropped Items§r §7(%1 stacks, %2 items, %3ms)",
    "ls.items.top_chunk": "  §7Top chunk:§r %1 §f(%2, %3)§r §7tp (%4, ~, %5)§r §e%6 stacks§r (%7 items)",
    "ls.players.title": "§e§l[LoadStone] Player Density§r §7(r=%1, %2 players, %3ms)",

    "ls.spike.alert": "Spike: %1 §7| TPS %2 §7| players=%3",
    "ls.monitor.cleared": "Spike history cleared.",
    "ls.monitor.threshold_set": "Spike alert threshold set to §f%1ms§e.",
    "ls.monitor.console_info": "Threshold is currently %1ms. Pass 'set <ms>' or 'reset'.",
    "ls.monitor.toggled": "Spike monitor %1 §7(threshold: %2ms)",
    "ls.monitor.history_title": "§e§l[LoadStone] Spike History§r §7(threshold ≥%1ms, %2 total)",
    "ls.monitor.history_worst": "  §7Worst:§r %1 §8| %2 TPS §8| §7players=%3, %4",
    "ls.monitor.history_none": "  §7No spikes recorded.",

    "ls.probe.none": "No active probe.",
    "ls.probe.started": "Event probe started for §f%1s§e.",
    "ls.probe.started_warn": "Event probe started for §f%1s§e. §8(unavailable: %2)",
    "ls.probe.title": "§e§l[LoadStone] Event Probe (%1, %2s)§r",
    "ls.probe.reason_complete": "complete",
    "ls.probe.reason_stopped": "stopped",
    "ls.probe.top_spawns": "  §7Top spawns:§r %1",
    "ls.probe.top_deaths": "  §7Top deaths:§r %1",
    "ls.probe.unavailable": "  §8Unavailable signals: %1",

    "ls.help.title": "§e§l[LoadStone] Commands§r",
    "ls.help.tps": "  §f/tps [on|off|once]§7 - Toggle TPS HUD or print rolling windows",
    "ls.help.mspt": "  §f/mspt [on|off|once]§7 - Toggle MSPT HUD or print rolling windows",
    "ls.help.health": "  §f/loadstone health§7 - TPS/MSPT overview, uptime, spike summary",
    "ls.help.top": "  §f/loadstone top [dim] [limit]§7 - Loaded chunk entity hotspots (OP)",
    "ls.help.entities": "  §f/loadstone entities [dim] [limit]§7 - Global entity type ranking (OP)",
    "ls.help.items": "  §f/loadstone items [dim] [limit]§7 - Dropped item breakdown (OP)",
    "ls.help.players": "  §f/loadstone players [radius|limit] [val]§7 - Nearby entity density per player (OP)",
    "ls.help.monitor": "  §f/loadstone monitor [on|off|set|history|reset] [ms]§7 - Spike alert control (OP)",
    "ls.help.probe": "  §f/loadstone probe [start|stop] [sec]§7 - On-demand event-rate probe (OP)",
};

export function tr(key, args) {
    if (!args || args.length === 0) return { translate: key };
    const hasNested = args.some(v => typeof v === "object" && v !== null);
    if (hasNested) {
        return {
            translate: key,
            with: {
                rawtext: args.map(v => (typeof v === "object" && v !== null ? v : { text: String(v) })),
            },
        };
    }
    return { translate: key, with: args.map(String) };
}

export function prefixed(color, key, args) {
    return {
        rawtext: [{ text: `${color}${MSG_PREFIX} ` }, tr(key, args)],
    };
}

export function linesRaw(parts) {
    const rawtext = [];
    parts.forEach((part, idx) => {
        if (idx > 0) rawtext.push({ text: "\n" });
        if (typeof part === "string") rawtext.push({ text: part });
        else if (part && typeof part === "object") rawtext.push(part);
    });
    return { rawtext };
}

export function dimRaw(dimId) {
    const clean = String(dimId).replace(/^minecraft:/, "");
    if (clean === "overworld" || clean === "nether" || clean === "the_end") {
        return { translate: `ls.dim.${clean}` };
    }
    return { text: clean };
}

export function stripSectionCodes(text) {
    return String(text).replace(/§[0-9a-fk-or]/gi, "");
}

export function renderRawFallback(node) {
    if (node === null || node === undefined) return "";
    if (typeof node === "string") return node;
    if (Array.isArray(node.rawtext)) {
        return node.rawtext.map(renderRawFallback).join("");
    }
    if (typeof node.text === "string") return node.text;
    if (typeof node.translate === "string") {
        const tpl = EN_FALLBACK[node.translate] ?? node.translate;
        let args = [];
        if (Array.isArray(node.with)) {
            args = node.with.map(renderRawFallback);
        } else if (node.with && Array.isArray(node.with.rawtext)) {
            args = node.with.rawtext.map(renderRawFallback);
        }
        return tpl.replace(/%(\d+)/g, (_, n) => {
            const idx = Number.parseInt(n, 10) - 1;
            return idx >= 0 && idx < args.length ? args[idx] : `%${n}`;
        });
    }
    return "";
}
