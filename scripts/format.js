// Formatting helpers for pure-chat reports and ActionBar HUD.

export const MSPT_FLOOR_EPSILON = 50.5;

export function stripNamespace(id) {
    if (!id) return "unknown";
    return id.startsWith("minecraft:") ? id.slice(10) : id;
}

// ActionBar HUD palette: calm blue/yellow baseline, bold numbers, no green.
export function tpsColor(tps) {
    if (tps >= 18.0) return "§3";
    if (tps >= 14.0) return "§e";
    return "§c";
}

export function msptColor(mspt) {
    if (mspt <= 55.0) return "§e";
    if (mspt <= 75.0) return "§6";
    return "§c";
}

// Formal chat report palette matching lucko/spark StatisticFormatter:
// TPS: >18 green, >16 yellow, <=16 red.
// MSPT: aligned with the 50ms Bedrock sleep floor (<=55 green, <=62.5 yellow, >62.5 red).
export function reportTpsColor(tps) {
    if (tps > 18.0) return "§a";
    if (tps > 16.0) return "§e";
    return "§c";
}

export function reportMsptColor(mspt) {
    if (mspt <= 55.0) return "§a";
    if (mspt <= 62.5) return "§e";
    return "§c";
}

export function formatTpsValue(tps, digits = 1) {
    const capped = Math.min(20, Math.max(0, tps));
    return `${reportTpsColor(capped)}${capped.toFixed(digits)}`;
}

export function formatMsptValue(mspt, digits = 1) {
    return `${reportMsptColor(mspt)}${mspt.toFixed(digits)}ms`;
}

export function formatMsptShort(mspt) {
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
    const m = Math.round(mspt);

    if (showTps && !showMspt) {
        return `§e§lTPS:${tpsColor(t)}${t}`;
    }
    if (!showTps && showMspt) {
        return `§4§lMSPT:${msptColor(mspt)}${m}`;
    }

    const tpsText = `TPS:${t}`;
    const msptText = `MSPT:${m}`;
    const tpsLine = padLineForCenter(`§e§lTPS:${tpsColor(t)}${t}`, msptText.length - tpsText.length);
    const msptLine = padLineForCenter(`§4§lMSPT:${msptColor(mspt)}${m}`, tpsText.length - msptText.length);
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
    return `§8[§e§lLoadStone§8] §7TPS: ${parts.join("§7, ")}`;
}

export function formatMultiWindowMspt(windows) {
    const parts = windows.map(({ label, stats }) => {
        if (!stats) return `§7${label}:§8--`;
        return `§7${label}:§r${formatMsptValue(stats.mspt, 1)}`;
    });
    return `§8[§e§lLoadStone§8] §7MSPT: ${parts.join("§7, ")}`;
}
