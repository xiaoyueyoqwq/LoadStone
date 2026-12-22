// Tick-anchored TPS / MSPT rolling-window sampler and spike tracker.
// Anchors on system.currentTick because runInterval fires on wall-clock schedule
// while system.currentTick counts actual game ticks.

import { world, system } from "@minecraft/server";
import { getLastSnapshot } from "./scanner.js";

const WINDOW_DEFS = [
    ["5s", 5],
    ["10s", 10],
    ["1m", 60],
    ["5m", 300],
    ["15m", 900],
];

const MAX_HISTORY_MS = 900 * 1000;
const MAX_SAMPLES = 900;
const MAX_SPIKES = 10;
const SPIKE_ALERT_COOLDOWN_MS = 5000;
const SEVERE_LOG_THRESHOLD_MS = 100;
const SEVERE_LOG_COOLDOWN_MS = 60 * 1000;
const WARMUP_WINDOWS = 2;

// Fixed-size O(1) ring buffer to avoid Array.shift() and per-second allocations.
const samples = new Array(MAX_SAMPLES);
for (let i = 0; i < MAX_SAMPLES; i++) {
    samples[i] = { ts: 0, ticks: 0, ms: 0, mspt: 0 };
}
let sampleHead = 0;
let sampleCount = 0;
const recentSpikes = [];

let lastTick = system.currentTick;
let lastMs = Date.now();
let winStart = lastMs;
let winTicks = 0;
let winMs = 0;

let intervalId = undefined;

let spikeThresholdMs = 60;
let worstSpike = null;
let lastSpikeAlertAt = 0;
let lastSevereLogAt = 0;
let totalSpikeCount = 0;
let warmupRemaining = WARMUP_WINDOWS;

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

    for (let i = 0; i < sampleCount; i++) {
        const idx = (sampleHead - 1 - i + MAX_SAMPLES) % MAX_SAMPLES;
        const s = samples[idx];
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

        const slot = samples[sampleHead];
        slot.ts = now;
        slot.ticks = winTicks;
        slot.ms = elapsed;
        slot.mspt = mspt;
        sampleHead = (sampleHead + 1) % MAX_SAMPLES;
        if (sampleCount < MAX_SAMPLES) sampleCount += 1;

        let players = [];
        try {
            players = world.getAllPlayers();
        } catch {}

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
                const playerCoords = [];
                const maxLogPlayers = Math.min(players.length, 12);
                for (let i = 0; i < maxLogPlayers; i++) {
                    try {
                        const p = players[i];
                        const loc = p.location;
                        const dim = p.dimension.id.replace("minecraft:", "");
                        playerCoords.push(`${p.name}@${dim}(${Math.floor(loc.x)},${Math.floor(loc.z)})`);
                    } catch {}
                }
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
                    onSpikeAlert(spike, players);
                } catch {}
            }
        }

        if (onWindow) {
            try {
                onWindow({ now, tick, tps, mspt, players });
            } catch {}
        }

        winStart = now;
        winTicks = 0;
        winMs = 0;
    }, 1);
}
