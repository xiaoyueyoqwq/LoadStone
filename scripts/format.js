// Formatting helpers for pure-chat reports and ActionBar HUD.

export const MSPT_FLOOR_EPSILON = 50.5;

export function stripNamespace(id) {
    if (!id) return "unknown";
    return id.startsWith("minecraft:") ? id.slice(10) : id;
}

export function tpsColor(tps) {
    if (tps >= 19.0) return "§a";
    if (tps >= 16.0) return "§e";
    if (tps >= 12.0) return "§6";
    return "§c";
}

export function msptColor(mspt) {
    if (mspt <= MSPT_FLOOR_EPSILON) return "§a";
    if (mspt <= 65.0) return "§e";
    if (mspt <= 100.0) return "§6";
    return "§c";
}

export function formatTpsValue(tps, digits = 1) {
    const capped = Math.min(20, Math.max(0, tps));
    return `${tpsColor(capped)}${capped.toFixed(digits)}`;
}

export function formatMsptValue(mspt, digits = 1) {
    if (mspt <= MSPT_FLOOR_EPSILON) {
        return `§a≤50ms`;
    }
    return `${msptColor(mspt)}${mspt.toFixed(digits)}ms`;
}

export function formatMsptShort(mspt) {
    if (mspt <= MSPT_FLOOR_EPSILON) {
        return "§a≤50";
    }
    return `${msptColor(mspt)}${Math.round(mspt)}`;
}

export function formatDurationAgo(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ${sec % 60}s ago`;
    const hr = Math.floor(min / 60);
    return `${hr}h ${min % 60}m ago`;
}

function padLineForCenter(line, diffChars) {
    if (diffChars <= 0) return line;
    // Approximate Bedrock bold glyph width (~7px) vs space width (~4px).
    const spaces = Math.round((diffChars * 7) / 2 / 4);
    return spaces > 0 ? `${" ".repeat(spaces)}${line}` : line;
}

export function formatPerfActionBar(showTps, showMspt, tps, mspt) {
    if (!showTps && !showMspt) return null;
    const t = Math.min(20, Math.round(tps));
    const isHealthy = mspt <= MSPT_FLOOR_EPSILON;
    const mPlain = isHealthy ? "≤50" : `${Math.round(mspt)}`;
    const mColored = isHealthy ? "§a≤50" : `${msptColor(mspt)}${Math.round(mspt)}`;

    if (showTps && !showMspt) {
        return `§e§lTPS:§r${tpsColor(t)}${t}`;
    }
    if (!showTps && showMspt) {
        return `§4§lMSPT:§r${mColored}`;
    }

    const tpsText = `TPS:${t}`;
    const msptText = `MSPT:${mPlain}`;
    const tpsLine = padLineForCenter(`§e§lTPS:§r${tpsColor(t)}${t}`, msptText.length - tpsText.length);
    const msptLine = padLineForCenter(`§4§lMSPT:§r${mColored}`, tpsText.length - msptText.length);
    return `${tpsLine}\n${msptLine}`;
}

export function formatDimensionName(dimId) {
    const clean = stripNamespace(dimId);
    if (clean === "overworld") return "Overworld";
    if (clean === "nether") return "Nether";
    if (clean === "the_end") return "The End";
    return clean;
}

export function formatTopCounts(entries, limit = 3) {
    if (!entries.length) return "none";
    return entries
        .slice(0, limit)
        .map(([id, count]) => `${stripNamespace(id)} §7x${count}§r`)
        .join("§7, §r");
}

export function formatMultiWindowTps(windows) {
    const parts = windows.map(({ label, stats }) => {
        if (!stats) return `§7${label}:§8--`;
        return `§7${label}:§r${formatTpsValue(stats.tps, 1)}`;
    });
    return `§e§l[LoadStone]§r TPS: ${parts.join(" §8| ")}`;
}

export function formatMultiWindowMspt(windows) {
    const parts = windows.map(({ label, stats }) => {
        if (!stats) return `§7${label}:§8--`;
        return `§7${label}:§r${formatMsptValue(stats.mspt, 1)}`;
    });
    return `§e§l[LoadStone]§r MSPT: ${parts.join(" §8| ")}`;
}
