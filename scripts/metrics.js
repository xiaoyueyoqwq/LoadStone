// Tick-anchored TPS / MSPT rolling-window sampler and spike tracker.
// Anchors on system.currentTick because runInterval fires on wall-clock schedule
// while system.currentTick counts actual game ticks.

import { world, system } from "@minecraft/server";
import { MSPT_FLOOR_EPSILON } from "./format.js";
import { getLastSnapshot } from "./scanner.js";

const WINDOW_DEFS = [
    ["5s", 5],
    ["10s", 10],
    ["1m", 60],
    ["5m", 300],
    ["15m", 900],
];

const MAX_HISTORY_MS = 900 * 1000;
const MAX_SPIKES = 10;
const SPIKE_ALERT_COOLDOWN_MS = 5000;
const SEVERE_LOG_THRESHOLD_MS = 100;
const SEVERE_LOG_COOLDOWN_MS = 60 * 1000;
const WARMUP_WINDOWS = 2;

const samples = [];
const recentSpikes = [];

let lastTick = system.currentTick;
let lastMs = Date.now();
let winStart = lastMs;
let winTicks = 0;
let winMs = 0;

let lastTps = 20;
let lastMspt = 50;
let intervalId = undefined;

let spikeThresholdMs = 60;
let worstSpike = null;
let lastSpikeAlertAt = 0;
let lastSevereLogAt = 0;
let totalSpikeCount = 0;
let warmupRemaining = WARMUP_WINDOWS;

export function getLatestMetrics() {
    return { tps: lastTps, mspt: lastMspt };
}

export function getSpikeThresholdMs() {
    return spikeThresholdMs;
}

export function setSpikeThresholdMs(ms) {
    const clamped = Math.min(1000, Math.max(51, Math.round(ms)));
    spikeThresholdMs = clamped;
    return clamped;
}

export function resetSpikes() {
    worstSpike = null;
    recentSpikes.length = 0;
    totalSpikeCount = 0;
}

export function getSpikeSummary() {
    return {
        thresholdMs: spikeThresholdMs,
        totalCount: totalSpikeCount,
        worst: worstSpike,
        recent: recentSpikes.slice(),
    };
}

export function getWindowStats(windowSec, now = Date.now()) {
    const cutoff = now - windowSec * 1000;
    let ticks = 0;
    let ms = 0;
    let count = 0;
    let minMspt = Infinity;
    let maxMspt = 0;

    for (let i = samples.length - 1; i >= 0; i--) {
        const s = samples[i];
        if (s.ts < cutoff) break;
        ticks += s.ticks;
        ms += s.ms;
        count += 1;
        if (s.mspt < minMspt) minMspt = s.mspt;
        if (s.mspt > maxMspt) maxMspt = s.mspt;
    }

    if (count === 0 || ms <= 0) return null;
    const secs = ms / 1000;
    const tps = ticks / secs;
    const mspt = ticks > 0 ? ms / ticks : 0;
    return {
        tps,
        mspt,
        minMspt,
        maxMspt,
        ticks,
        coveredSec: secs,
        sampleCount: count,
        overloaded: mspt > MSPT_FLOOR_EPSILON,
    };
}

export function getMultiWindowStats(now = Date.now()) {
    return WINDOW_DEFS.map(([label, sec]) => ({
        label,
        sec,
        stats: getWindowStats(sec, now),
    }));
}

export function startMetricsLoop(onWindow, onSpikeAlert) {
    if (intervalId !== undefined) return;
    lastTick = system.currentTick;
    lastMs = Date.now();
    winStart = lastMs;
    winTicks = 0;
    winMs = 0;
    warmupRemaining = WARMUP_WINDOWS;

    intervalId = system.runInterval(() => {
        const now = Date.now();
        const tick = system.currentTick;
        const deltaTicks = tick - lastTick;
        const deltaMs = now - lastMs;
        lastTick = tick;
        lastMs = now;

        if (deltaMs < 0) return;

        winTicks += Math.max(0, deltaTicks);
        winMs += deltaMs;

        const elapsed = now - winStart;
        if (elapsed < 1000) return;

        const secs = elapsed / 1000;
        const tps = winTicks / secs;
        const mspt = winTicks > 0 ? winMs / winTicks : elapsed;

        if (warmupRemaining > 0) {
            warmupRemaining -= 1;
            winStart = now;
            winTicks = 0;
            winMs = 0;
            return;
        }

        lastTps = tps;
        lastMspt = mspt;

        samples.push({ ts: now, ticks: winTicks, ms: elapsed, tps, mspt });
        const pruneCutoff = now - MAX_HISTORY_MS;
        while (samples.length > 0 && samples[0].ts < pruneCutoff) {
            samples.shift();
        }

        if (mspt >= spikeThresholdMs) {
            const snap = getLastSnapshot();
            let topDim = null;
            let topDimCount = 0;
            if (snap && snap.dimTotals) {
                for (const [d, c] of Object.entries(snap.dimTotals)) {
                    if (c > topDimCount) {
                        topDim = d;
                        topDimCount = c;
                    }
                }
            }
            const spike = {
                ts: now,
                tick,
                tps,
                mspt,
                entities: snap ? snap.totalEntities : null,
                topDim,
                topDimCount,
            };
            totalSpikeCount += 1;
            recentSpikes.unshift(spike);
            if (recentSpikes.length > MAX_SPIKES) recentSpikes.pop();
            if (!worstSpike || mspt > worstSpike.mspt) {
                worstSpike = spike;
            }
            if (mspt >= SEVERE_LOG_THRESHOLD_MS && now - lastSevereLogAt >= SEVERE_LOG_COOLDOWN_MS) {
                lastSevereLogAt = now;
                let playerCoords = [];
                try {
                    playerCoords = world.getAllPlayers().slice(0, 12).map(p => {
                        const loc = p.location;
                        const dim = p.dimension.id.replace("minecraft:", "");
                        return `${p.name}@${dim}(${Math.floor(loc.x)},${Math.floor(loc.z)})`;
                    });
                } catch {}
                const entInfo = spike.entities !== null
                    ? ` | entities=${spike.entities}${spike.topDim ? `(${spike.topDim}:${spike.topDimCount})` : ""}`
                    : "";
                const where = playerCoords.length ? playerCoords.join(", ") : "no players";
                console.warn(
                    `[LoadStone] Severe spike: ${mspt.toFixed(1)}ms (${Math.min(20, tps).toFixed(1)} TPS)${entInfo} | ${where}`,
                );
            }
            if (onSpikeAlert && now - lastSpikeAlertAt >= SPIKE_ALERT_COOLDOWN_MS) {
                lastSpikeAlertAt = now;
                try {
                    onSpikeAlert(spike);
                } catch {}
            }
        }

        if (onWindow) {
            try {
                onWindow({ now, tick, tps, mspt });
            } catch {}
        }

        winStart = now;
        winTicks = 0;
        winMs = 0;
    }, 1);
}
