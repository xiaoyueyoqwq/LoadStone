// Generator-based entity / chunk / item scanners using system.runJob
// to spread JS aggregation across ticks and avoid Watchdog timeouts.

import { world, system } from "@minecraft/server";

const ALL_DIMENSIONS = ["overworld", "nether", "the_end"];
const BATCH_SIZE = 150;
const SCAN_COOLDOWN_MS = 3000;

let activeScan = false;
let lastScanEndedAt = 0;
let lastSnapshot = null;

export function getLastSnapshot() {
    return lastSnapshot;
}

export function isScanActive() {
    return activeScan;
}

export function refreshEntityCountsFast() {
    if (activeScan) return lastSnapshot;
    const startMs = Date.now();
    const dimTotals = {};
    let totalEntities = 0;

    for (const dimId of ALL_DIMENSIONS) {
        try {
            const count = world.getDimension(dimId).getEntities().length;
            dimTotals[dimId] = count;
            totalEntities += count;
        } catch {
            dimTotals[dimId] = 0;
        }
    }

    lastSnapshot = {
        ts: Date.now(),
        dimArg: "all",
        dimTotals,
        totalEntities,
        skipped: 0,
        durationMs: Date.now() - startMs,
    };
    return lastSnapshot;
}

export function normalizeDimensionArg(raw) {
    if (!raw) return "all";
    const s = String(raw).toLowerCase().trim();
    if (s === "all" || s === "*") return "all";
    if (s === "overworld" || s === "o" || s === "ow" || s === "minecraft:overworld") return "overworld";
    if (s === "nether" || s === "n" || s === "the_nether" || s === "minecraft:nether") return "nether";
    if (s === "the_end" || s === "end" || s === "e" || s === "minecraft:the_end") return "the_end";
    return null;
}

function resolveDimensionIds(dimArg) {
    return dimArg === "all" ? ALL_DIMENSIONS : [dimArg];
}

function checkCanStart() {
    if (activeScan) {
        return { ok: false, reason: "A scan is already running. Please wait for it to finish." };
    }
    const waitMs = SCAN_COOLDOWN_MS - (Date.now() - lastScanEndedAt);
    if (waitMs > 0) {
        return { ok: false, reason: `Scanner cooling down (${(waitMs / 1000).toFixed(1)}s left).` };
    }
    return { ok: true };
}

function beginScan() {
    activeScan = true;
}

function endScan() {
    activeScan = false;
    lastScanEndedAt = Date.now();
}

function sortedEntriesDesc(map) {
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}

function* chunkHotspotJob(dimArg, limit, onDone, onError) {
    const startMs = Date.now();
    const dimIds = resolveDimensionIds(dimArg);
    const dimTotals = {};
    const buckets = [];
    let totalEntities = 0;
    let skipped = 0;

    try {
        for (const dimId of dimIds) {
            let dim;
            try {
                dim = world.getDimension(dimId);
            } catch {
                dimTotals[dimId] = 0;
                continue;
            }

            let entities;
            try {
                entities = dim.getEntities();
            } catch {
                dimTotals[dimId] = 0;
                continue;
            }

            const chunkMap = new Map();
            let dimCount = 0;
            let processed = 0;

            for (const entity of entities) {
                try {
                    if (!entity.isValid) {
                        skipped += 1;
                    } else {
                        const loc = entity.location;
                        const cx = Math.floor(loc.x / 16);
                        const cz = Math.floor(loc.z / 16);
                        const key = `${cx},${cz}`;
                        let bucket = chunkMap.get(key);
                        if (!bucket) {
                            bucket = { dimId, cx, cz, total: 0, types: new Map() };
                            chunkMap.set(key, bucket);
                        }
                        bucket.total += 1;
                        const typeId = entity.typeId;
                        bucket.types.set(typeId, (bucket.types.get(typeId) ?? 0) + 1);
                        dimCount += 1;
                        totalEntities += 1;
                    }
                } catch {
                    skipped += 1;
                }

                processed += 1;
                if (processed >= BATCH_SIZE) {
                    processed = 0;
                    yield;
                }
            }

            dimTotals[dimId] = dimCount;
            for (const bucket of chunkMap.values()) {
                buckets.push(bucket);
            }
            yield;
        }

        buckets.sort((a, b) => b.total - a.total);
        const topChunks = buckets.slice(0, limit).map(b => ({
            dimId: b.dimId,
            cx: b.cx,
            cz: b.cz,
            centerX: b.cx * 16 + 8,
            centerZ: b.cz * 16 + 8,
            total: b.total,
            topTypes: sortedEntriesDesc(b.types).slice(0, 3),
        }));

        const durationMs = Date.now() - startMs;
        lastSnapshot = {
            ts: Date.now(),
            dimArg,
            dimTotals,
            totalEntities,
            skipped,
            durationMs,
        };

        endScan();
        onDone({ dimArg, dimTotals, totalEntities, skipped, durationMs, topChunks });
    } catch (err) {
        endScan();
        onError(err);
    }
}

function* droppedItemsJob(dimArg, limit, onDone, onError) {
    const startMs = Date.now();
    const dimIds = resolveDimensionIds(dimArg);
    const byItem = new Map();
    const chunkTotals = new Map();
    let totalStacks = 0;
    let totalAmount = 0;
    let skipped = 0;

    try {
        for (const dimId of dimIds) {
            let dim;
            try {
                dim = world.getDimension(dimId);
            } catch {
                continue;
            }

            let items;
            try {
                items = dim.getEntities({ type: "minecraft:item" });
            } catch {
                continue;
            }

            let processed = 0;
            for (const entity of items) {
                try {
                    if (!entity.isValid) {
                        skipped += 1;
                    } else {
                        const itemComp = entity.getComponent("minecraft:item");
                        const stack = itemComp?.itemStack;
                        const itemId = stack?.typeId ?? "unknown";
                        const amount = stack?.amount ?? 1;

                        let entry = byItem.get(itemId);
                        if (!entry) {
                            entry = { id: itemId, stacks: 0, amount: 0 };
                            byItem.set(itemId, entry);
                        }
                        entry.stacks += 1;
                        entry.amount += amount;
                        totalStacks += 1;
                        totalAmount += amount;

                        const loc = entity.location;
                        const cx = Math.floor(loc.x / 16);
                        const cz = Math.floor(loc.z / 16);
                        const cKey = `${dimId}|${cx},${cz}`;
                        let cb = chunkTotals.get(cKey);
                        if (!cb) {
                            cb = { dimId, cx, cz, stacks: 0, amount: 0 };
                            chunkTotals.set(cKey, cb);
                        }
                        cb.stacks += 1;
                        cb.amount += amount;
                    }
                } catch {
                    skipped += 1;
                }

                processed += 1;
                if (processed >= BATCH_SIZE) {
                    processed = 0;
                    yield;
                }
            }
            yield;
        }

        const topItems = Array.from(byItem.values())
            .sort((a, b) => b.amount - a.amount)
            .slice(0, limit);

        const topChunk = Array.from(chunkTotals.values())
            .sort((a, b) => b.stacks - a.stacks)[0] ?? null;

        endScan();
        onDone({
            dimArg,
            totalStacks,
            totalAmount,
            skipped,
            durationMs: Date.now() - startMs,
            topItems,
            topChunk: topChunk
                ? {
                    ...topChunk,
                    centerX: topChunk.cx * 16 + 8,
                    centerZ: topChunk.cz * 16 + 8,
                }
                : null,
        });
    } catch (err) {
        endScan();
        onError(err);
    }
}

function* playerDensityJob(radius, limit, onDone, onError) {
    const startMs = Date.now();
    const results = [];

    try {
        let players = [];
        try {
            players = world.getAllPlayers();
        } catch {}

        for (const player of players) {
            try {
                if (!player.isValid) continue;
                const dim = player.dimension;
                const loc = player.location;
                const nearby = dim.getEntities({ location: loc, maxDistance: radius });
                const types = new Map();
                let count = 0;

                let processed = 0;
                for (const e of nearby) {
                    try {
                        if (!e.isValid || e.typeId === "minecraft:player") continue;
                        count += 1;
                        types.set(e.typeId, (types.get(e.typeId) ?? 0) + 1);
                    } catch {}
                    processed += 1;
                    if (processed >= BATCH_SIZE) {
                        processed = 0;
                        yield;
                    }
                }

                results.push({
                    name: player.name,
                    dimId: dim.id,
                    x: Math.floor(loc.x),
                    y: Math.floor(loc.y),
                    z: Math.floor(loc.z),
                    count,
                    topTypes: sortedEntriesDesc(types).slice(0, 3),
                });
            } catch {}
            yield;
        }

        results.sort((a, b) => b.count - a.count);
        endScan();
        onDone({
            radius,
            playerCount: players.length,
            durationMs: Date.now() - startMs,
            topPlayers: results.slice(0, limit),
        });
    } catch (err) {
        endScan();
        onError(err);
    }
}

function* entityTypesJob(dimArg, limit, onDone, onError) {
    const startMs = Date.now();
    const dimIds = resolveDimensionIds(dimArg);
    const dimTotals = {};
    const typeMap = new Map();
    const typeDimsMap = new Map();
    let totalEntities = 0;
    let skipped = 0;

    try {
        for (const dimId of dimIds) {
            let dim;
            try {
                dim = world.getDimension(dimId);
            } catch {
                dimTotals[dimId] = 0;
                continue;
            }

            let entities;
            try {
                entities = dim.getEntities();
            } catch {
                dimTotals[dimId] = 0;
                continue;
            }

            let dimCount = 0;
            let processed = 0;
            for (const entity of entities) {
                try {
                    if (!entity.isValid) {
                        skipped += 1;
                    } else {
                        const typeId = entity.typeId;
                        typeMap.set(typeId, (typeMap.get(typeId) ?? 0) + 1);
                        let byDim = typeDimsMap.get(typeId);
                        if (!byDim) {
                            byDim = new Map();
                            typeDimsMap.set(typeId, byDim);
                        }
                        byDim.set(dimId, (byDim.get(dimId) ?? 0) + 1);
                        dimCount += 1;
                        totalEntities += 1;
                    }
                } catch {
                    skipped += 1;
                }

                processed += 1;
                if (processed >= BATCH_SIZE) {
                    processed = 0;
                    yield;
                }
            }

            dimTotals[dimId] = dimCount;
            yield;
        }

        const topTypes = sortedEntriesDesc(typeMap)
            .slice(0, limit)
            .map(([typeId, count]) => ({
                typeId,
                count,
                dims: sortedEntriesDesc(typeDimsMap.get(typeId) ?? new Map()),
            }));
        const durationMs = Date.now() - startMs;
        lastSnapshot = {
            ts: Date.now(),
            dimArg,
            dimTotals,
            totalEntities,
            skipped,
            durationMs,
        };

        endScan();
        onDone({
            dimArg,
            dimTotals,
            totalEntities,
            uniqueTypes: typeMap.size,
            skipped,
            durationMs,
            topTypes,
        });
    } catch (err) {
        endScan();
        onError(err);
    }
}

export function startChunkHotspotScan(opts) {
    const gate = checkCanStart();
    if (!gate.ok) return gate;
    beginScan();
    system.runJob(chunkHotspotJob(opts.dimArg, opts.limit, opts.onDone, opts.onError));
    return { ok: true };
}

export function startEntityTypesScan(opts) {
    const gate = checkCanStart();
    if (!gate.ok) return gate;
    beginScan();
    system.runJob(entityTypesJob(opts.dimArg, opts.limit, opts.onDone, opts.onError));
    return { ok: true };
}

export function startDroppedItemScan(opts) {
    const gate = checkCanStart();
    if (!gate.ok) return gate;
    beginScan();
    system.runJob(droppedItemsJob(opts.dimArg, opts.limit, opts.onDone, opts.onError));
    return { ok: true };
}

export function startPlayerDensityScan(opts) {
    const gate = checkCanStart();
    if (!gate.ok) return gate;
    beginScan();
    system.runJob(playerDensityJob(opts.radius, opts.limit, opts.onDone, opts.onError));
    return { ok: true };
}
