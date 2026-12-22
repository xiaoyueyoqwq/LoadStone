// On-demand event-rate probe. Zero subscriptions while idle.

import { world, system } from "@minecraft/server";

const MAX_TYPE_KEYS = 64;
const OTHER_KEY = "(other)";

let active = null;

function bumpBounded(map, key) {
    if (map.has(key)) {
        map.set(key, map.get(key) + 1);
    } else if (map.size < MAX_TYPE_KEYS) {
        map.set(key, 1);
    } else {
        map.set(OTHER_KEY, (map.get(OTHER_KEY) ?? 0) + 1);
    }
}

function sortedEntriesDesc(map) {
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}

export function isProbeActive() {
    return active !== null;
}

export function stopProbe(reason = "stopped") {
    if (!active) return null;
    const state = active;
    active = null;

    if (state.timeoutId !== undefined) {
        try {
            system.clearRun(state.timeoutId);
        } catch {}
    }

    for (const { signal, handler } of state.subscriptions) {
        try {
            signal.unsubscribe(handler);
        } catch {}
    }

    const elapsedSec = Math.max(0.1, (Date.now() - state.startedAt) / 1000);
    const report = {
        reason,
        elapsedSec,
        counts: { ...state.counts },
        unavailable: state.unavailable.slice(),
        topSpawns: sortedEntriesDesc(state.spawnTypes).slice(0, 3),
        topDeaths: sortedEntriesDesc(state.deathTypes).slice(0, 3),
    };

    if (state.onFinish) {
        try {
            state.onFinish(report);
        } catch {}
    }
    return report;
}

export function startProbe(durationSec, onFinish) {
    if (active) {
        const left = Math.max(0, Math.ceil((active.endsAt - Date.now()) / 1000));
        return { ok: false, reason: `A probe is already running (${left}s left).` };
    }

    const clampedSec = Math.min(120, Math.max(5, Math.round(durationSec)));
    const state = {
        startedAt: Date.now(),
        endsAt: Date.now() + clampedSec * 1000,
        durationSec: clampedSec,
        counts: {
            entitySpawn: 0,
            entityLoad: 0,
            entityDie: 0,
            entityHurt: 0,
            explosion: 0,
            pistonActivate: 0,
            projectileHit: 0,
        },
        spawnTypes: new Map(),
        deathTypes: new Map(),
        subscriptions: [],
        unavailable: [],
        timeoutId: undefined,
        onFinish,
    };

    const specs = [
        [
            "entitySpawn",
            world.afterEvents?.entitySpawn,
            ev => {
                state.counts.entitySpawn += 1;
                try {
                    const id = ev?.entity?.typeId;
                    if (id) bumpBounded(state.spawnTypes, id);
                } catch {}
            },
        ],
        [
            "entityLoad",
            world.afterEvents?.entityLoad,
            () => {
                state.counts.entityLoad += 1;
            },
        ],
        [
            "entityDie",
            world.afterEvents?.entityDie,
            ev => {
                state.counts.entityDie += 1;
                try {
                    const id = ev?.deadEntity?.typeId;
                    if (id) bumpBounded(state.deathTypes, id);
                } catch {}
            },
        ],
        [
            "entityHurt",
            world.afterEvents?.entityHurt,
            () => {
                state.counts.entityHurt += 1;
            },
        ],
        [
            "explosion",
            world.afterEvents?.explosion,
            () => {
                state.counts.explosion += 1;
            },
        ],
        [
            "pistonActivate",
            world.afterEvents?.pistonActivate,
            () => {
                state.counts.pistonActivate += 1;
            },
        ],
        [
            "projectileHitBlock",
            world.afterEvents?.projectileHitBlock,
            () => {
                state.counts.projectileHit += 1;
            },
        ],
        [
            "projectileHitEntity",
            world.afterEvents?.projectileHitEntity,
            () => {
                state.counts.projectileHit += 1;
            },
        ],
    ];

    for (const [name, signal, handler] of specs) {
        if (!signal || typeof signal.subscribe !== "function") {
            state.unavailable.push(name);
            continue;
        }
        try {
            signal.subscribe(handler);
            state.subscriptions.push({ signal, handler });
        } catch {
            state.unavailable.push(name);
        }
    }

    state.timeoutId = system.runTimeout(() => {
        stopProbe("complete");
    }, clampedSec * 20);

    active = state;
    return { ok: true, durationSec: clampedSec, unavailable: state.unavailable.slice() };
}
