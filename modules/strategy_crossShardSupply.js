// One-way supplies: the hub on either side is selected by room-route distance,
// never by where the cargo happens to be. Other rooms use their local terminals.
const ORIGIN = "shard3";
const DESTINATION = "shard2";
const SNAPSHOT_INTERVAL = 100;
const ROUTE_TTL = 500;
const SNAPSHOT_MAX_AGE = 30 * 60 * 1000;
const BATCH = 1250;
const MIN_BATCH = 250;
const MAX_COURIERS = 3;
const TERMINAL_HEADROOM = BATCH * MAX_COURIERS;
const MAX_RECENT_RECEIPTS = 24;
// 跨片能量：目标片每房储能低于 targetPerRoom 时，按缺口折算电池进口
// （工厂解压 50 battery -> 500 energy，即 1 battery = 10 energy）。
// 显式开关 Memory.crossShardEnergy.enabled === true（两片都要开）。
const ENERGY_TARGET_PER_ROOM = 400000;
const ENERGY_MIN_DEFICIT = 50000;
const FACTORY_BARS = ["utrium_bar","lemergium_bar","keanium_bar","zynthium_bar"];
const COMPRESSED_INPUTS = new Set([...FACTORY_BARS,"ghodium_melt"]);
const LOCAL_BALANCE = ["LH","LH2O","GH2O","GH",...COMPRESSED_INPUTS];
const PORTALS = {
    E50S30: {shard3:[15,5], shard2:[42,27]},
    E40S30: {shard3:[14,8], shard2:[30,37]},
    E50S20: {shard3:[22,5], shard2:[4,15]},
    W30N50: {shard3:[30,8], shard2:[4,21]},
};

// [resource, target per developed room, reserve in each shard3 room, priority].
// Energy is deliberately omitted: 1,250 per crossing is not useful for bulk energy.
// Factory and power-spawn buffers count only rooms that can actually consume them.
const POLICIES = [
    // The normal builder/upgrader code uses T1/T2. Keep T3 as a small
    // reserve rather than displacing the boosts those creeps actually use.
    ["LH2O", 1200, 3000, 6], ["GH2O", 1500, 3000, 6],
    ["LH", 1200, 3000, 5], ["GH", 2500, 3000, 5],
    ...["XZHO2","XLHO2","XGHO2","XKHO2","XUH2O","XZH2O"]
        .map(r => [r, 900, 3000, 4]),
    ...["XLH2O","XGH2O","XUHO2","XKH2O"]
        .map(r => [r, 900, 3000, 3]),
    ["L", 3000, 3000, 4], ["G", 1800, 3000, 4],
    ...["H","O","U","K","Z","X"].map(r => [r, 3000, 3000, 3]),
    ["OH", 1200, 1200, 3],
    // Import finished factory inputs instead of using scarce shard2 factory
    // cycles to compress raw minerals. The bars also feed level-0 products.
    ...FACTORY_BARS.map(r => [r, 1500, 1500, 4, "factory"]),
    ["ghodium_melt", 1000, 1500, 4, "factory", [3,5]],
    ["ops", 1200, 2000, 2], ["power", 1800, 3000, 2, "powerSpawn"],
    ...["battery","alloy","wire","cell","condensate","composite","crystal","liquid",
        "oxidant","reductant","purifier"]
        .map(r => [r, 1000, 1000, 1, "factory"]),
];
const POLICY = Object.fromEntries(POLICIES.map(row => [row[0], row]));
const routeCache = {};

function state() {
    return Memory.crossShardSupply || (Memory.crossShardSupply = {});
}

function rooms() {
    return ManagerRooms.getNormalRoom().filter(room => room.my && room.terminal?.my && room.terminal.isActive());
}

function stock(room, resource) {
    return (room.terminal?.store[resource] || 0) + (room.storage?.store[resource] || 0);
}

function free(terminal) {
    return terminal.store.getFreeCapacity();
}

function eligible(room, rule) {
    if (!rule[4]) return true;
    const structure = room[rule[4]];
    return !!structure?.my && structure.isActive() && (!rule[5] || rule[5].includes(structure.level));
}

function findPortal(name, shard, peer) {
    const visible = Game.rooms[name];
    if (!visible) {
        const [x, y] = PORTALS[name][shard];
        return {x, y};
    }
    const portal = visible.find(FIND_STRUCTURES).find(s => s.structureType === STRUCTURE_PORTAL
        && s.destination?.shard === peer && s.destination.room === name
        && (s.ticksToDecay == null || s.ticksToDecay > 500));
    return portal ? {x:portal.pos.x, y:portal.pos.y} : null;
}

function nearestHub(name, terminals) {
    const avoided = Array.isArray(Memory.betterMoveAvoidRooms) ? Memory.betterMoveAvoidRooms : [];
    const signature = terminals.map(r => r.name).sort().join(",") + "|" + avoided.join(",");
    const cached = routeCache[name];
    if (cached && cached.signature === signature && Game.time - cached.tick < ROUTE_TTL) return cached.hub;
    const candidates = terminals.map(room => ({
        room:room.name, lower:Game.map.getRoomLinearDistance(name, room.name),
    })).sort((a,b) => a.lower - b.lower || a.room.localeCompare(b.room));
    let hub;
    for (const {room, lower} of candidates) {
        if (hub && lower > hub.distance) break;
        const route = Game.map.findRoute(room, name, {routeCallback: candidate => {
            const seen = Game.rooms[candidate];
            return (seen?.controller?.owner && !seen.controller.my)
                || (avoided.includes(candidate) && !seen?.my) ? Infinity : 1;
        }});
        if (!Array.isArray(route)) continue;
        if (!hub || route.length < hub.distance || route.length === hub.distance && room < hub.room) {
            hub = {room, distance:route.length};
        }
    }
    routeCache[name] = {tick:Game.time, signature, hub};
    return hub;
}

function gateways(terminals, shard, peer) {
    const result = {};
    for (const name of Object.keys(PORTALS)) {
        const pos = findPortal(name, shard, peer);
        if (!pos) continue;
        const hub = nearestHub(name, terminals);
        if (hub) result[name] = {...hub, ...pos};
    }
    return result;
}

function selectPair(local, remote) {
    let best;
    for (const portal of Object.keys(local).sort()) {
        const from = local[portal], to = remote?.[portal];
        if (!to || !Number.isFinite(to.distance) || typeof to.room !== "string") continue;
        const distance = from.distance + to.distance;
        if (!best || distance < best.distance) best = {portal, from, to, distance};
    }
    return best;
}

function energyTargetPerRoom() {
    const value = Number(Memory.crossShardEnergy && Memory.crossShardEnergy.targetPerRoom);
    return Number.isFinite(value) && value > 0 ? value : ENERGY_TARGET_PER_ROOM;
}

function energyBatteryDemand(terminals) {
    if (!Memory.crossShardEnergy || Memory.crossShardEnergy.enabled !== true) return 0;
    if (!terminals || !terminals.length) return 0;
    const energy = terminals.reduce((sum, room) => sum
        + (room.storage && room.storage.store ? room.storage.store[RESOURCE_ENERGY] || 0 : 0)
        + (room.terminal && room.terminal.store ? room.terminal.store[RESOURCE_ENERGY] || 0 : 0), 0);
    const configured = Number(Memory.crossShardEnergy.minDeficit);
    const minDeficit = Number.isFinite(configured) && configured > 0 ? configured : ENERGY_MIN_DEFICIT;
    const deficit = terminals.length * energyTargetPerRoom() - energy;
    return deficit >= minDeficit ? Math.floor(deficit / 10) : 0;
}

function demands(terminals) {
    const result = [];
    for (const row of POLICIES) {
        const [resource, target, , weight] = row;
        const wanted = terminals.filter(room => eligible(room, row)).length * target;
        const current = terminals.reduce((n, room) => n + stock(room, resource), 0);
        const shortage = wanted - current;
        if (shortage >= MIN_BATCH) result.push({resource, shortage, score:weight * shortage / wanted});
    }
    // 能量缺口折算成电池需求，并且排在所有普通补给之前（缺能优先级最高）。
    const batteryNeed = energyBatteryDemand(terminals);
    if (batteryNeed >= MIN_BATCH) {
        let row = result.find(entry => entry.resource === RESOURCE_BATTERY);
        if (row) {
            row.shortage = Math.max(row.shortage, batteryNeed);
            row.score = row.shortage;
        } else {
            result.push({resource: RESOURCE_BATTERY, shortage: batteryNeed, score: batteryNeed});
        }
    }
    // Finished commodities are opportunistic; compressed inputs compete on
    // actual shortfall alongside raw minerals because they avoid compression.
    const optional = row => POLICY[row.resource][4] === "factory" && !COMPRESSED_INPUTS.has(row.resource) ? 1 : 0;
    const sorted = result.sort((a,b) => optional(a) - optional(b)
        || b.score - a.score || a.resource.localeCompare(b.resource));
    // 缺能电池需求必须排最前：排序对它不适用（它带着 factory 门禁却是最高优先）。
    if (batteryNeed >= MIN_BATCH) {
        const index = sorted.findIndex(entry => entry.resource === RESOURCE_BATTERY);
        if (index > 0) sorted.unshift(sorted.splice(index, 1)[0]);
    }
    return sorted;
}

function readIntel() {
    const intel = ManagerCrossShard.shardData[DESTINATION]?.[ManagerCrossShard.SUPPLY_INTEL_KEY];
    return intel && Array.isArray(intel.demand) && Number.isFinite(intel.at)
        && Date.now() - intel.at < SNAPSHOT_MAX_AGE ? intel : null;
}

function send(from, to, resource, limit, headroom, description = "cross-shard supply") {
    const terminal = from.terminal;
    if (terminal.cooldown || terminal._send) return 0;
    const space = Math.max(0, free(to.terminal) - headroom - (to._crossShardSupplyIncoming || 0));
    const amount = Math.floor(StrategyResourceBalance.freightBudget(from, to.name, resource, Math.min(
        limit, terminal.store[resource] || 0, space
    )));
    if (amount < MIN_BATCH || terminal.send(resource, amount, to.name, description) !== OK) return 0;
    to._crossShardSupplyIncoming = (to._crossShardSupplyIncoming || 0) + amount;
    return amount;
}

function stage(gateway, terminals, rule, wanted) {
    const [resource, , reserve] = rule;
    const need = wanted - Math.max(0, stock(gateway, resource) - reserve);
    if (need < MIN_BATCH) return 0;
    const donors = terminals.filter(room => room !== gateway && stock(room, resource) > reserve
            && (room.terminal.store[resource] || 0) >= MIN_BATCH)
        .sort((a,b) => Game.map.getRoomLinearDistance(a.name, gateway.name)
            - Game.map.getRoomLinearDistance(b.name, gateway.name) || a.name.localeCompare(b.name));
    for (const donor of donors) {
        const sent = send(donor, gateway, resource, Math.min(need, stock(donor, resource) - reserve), TERMINAL_HEADROOM);
        if (sent) return sent;
    }
    return 0;
}

function samePair(job, pair) {
    return job.sourceRoom === pair.from.room && job.targetRoom === pair.to.room
        && job.returnRoom === pair.portal && job.path?.[0]?.x === pair.from.x
        && job.path[0].y === pair.from.y;
}

function netShortage(local, intel, resource) {
    const shortage = intel?.demand.find(row => row.resource === resource)?.shortage || 0;
    // Inventory snapshots already count older deliveries. Debit only those
    // received since the snapshot, without counting the same stock twice.
    const pending = (local?.recentReceipts || []).reduce((n, r) =>
        n + (r.resource === resource && r.at >= intel?.at ? r.amount : 0), 0);
    return Math.max(0,shortage - pending);
}

function noteReceipt(local, resource, amount, at) {
    let receipts = local.recentReceipts || (local.recentReceipts = []);
    receipts.push({resource, amount, at});
    if (receipts.length > MAX_RECENT_RECEIPTS) receipts.splice(0, receipts.length - MAX_RECENT_RECEIPTS);
}

function supplyJob(pair, rule) {
    return {supply:true, lifetime:true, originShard:ORIGIN, sourceRoom:pair.from.room, targetShard:DESTINATION,
        targetRoom:pair.to.room, returnRoom:pair.portal, resource:rule[0], reserve:rule[2],
        batch:BATCH, maxInFlight:1, delivered:0, enabled:true, inFlight:{},
        path:[{shard:ORIGIN, roomName:pair.portal, x:pair.from.x, y:pair.from.y}]};
}

// Selection is made only on the origin shard. The caller transfers the
// existing lease before another courier can select this resource.
function nextAssignment(current) {
    const local = Memory.crossShardSupply;
    if (Game.shard.name !== ORIGIN || local?.enabled === false) return null;
    const intel = readIntel();
    if (!intel) return {wait:true};
    const route = local?.route, end = intel.gateways?.[current.returnRoom];
    if (!route || route.portal !== current.returnRoom || route.from !== current.sourceRoom
        || route.to !== current.targetRoom || end?.room !== current.targetRoom) return null;
    if (end.free < TERMINAL_HEADROOM) return {wait:true};
    const source = Game.rooms[current.sourceRoom], point = (current.path?.path || current.path)?.[0];
    if (!source?.my || !source.terminal?.my || !source.terminal.isActive() || !point) return null;
    const pair = {portal:route.portal, from:{room:route.from, x:point.x, y:point.y}, to:end};
    const shipments = Memory.crossShardHauls || {};
    const busy = new Set(Object.values(shipments).filter(job => job?.originShard === ORIGIN
        && (Object.keys(job.inFlight || {}).length || (!job.supply && job.enabled !== false
            && !job.done && job.amount > (job.delivered || 0)))).map(job => job.resource));
    const staged = [];
    for (const {resource} of intel.demand) {
        const rule = POLICY[resource];
        if (!rule || current.resource === resource || busy.has(resource)
            || intel.at <= (local.recheckAfter?.[resource] || 0)) continue;
        const want = Math.min(BATCH, netShortage(local,intel,resource));
        if (want < MIN_BATCH) continue;
        const key = "supply:" + resource, queued = shipments[key];
        if (queued && (!queued.supply || queued.enabled === false || !samePair(queued,pair))) continue;
        const job = queued && !queued.done ? queued : supplyJob(pair,rule);
        const oneStore = Math.max(source.terminal.store[resource] || 0, source.storage?.store[resource] || 0);
        if (Math.min(want, stock(source,resource) - rule[2], oneStore) >= MIN_BATCH) return {key,job};
        staged.push({rule,want,key,job});
    }
    // Prefer an immediate load over staging other stock from the same shard.
    if (staged.length) {
        const terminals = rooms();
        for (const {rule,want,key,job} of staged) {
            if (stage(source,terminals,rule,want) >= MIN_BATCH) return {key,job};
        }
        if (staged.some(({rule:[resource,,reserve]}) => terminals.some(room => room !== source
            && Math.min(stock(room,resource)-reserve,room.terminal.store[resource]||0)>=MIN_BATCH)))
            return {wait:true};
    }
    return null;
}

function reconcile(local, terminals, intel) {
    if (!intel) { delete local.route; return; }
    const pair = selectPair(gateways(terminals, ORIGIN, DESTINATION), intel?.gateways);
    if (!pair) { delete local.route; return; }
    local.route = {portal:pair.portal, from:pair.from.room, to:pair.to.room, distance:pair.distance};
    const [source, shipments] = [Game.rooms[pair.from.room], Memory.crossShardHauls || (Memory.crossShardHauls = {})];
    for (const [key, job] of Object.entries(shipments)) {
        if (!job?.supply || Object.keys(job.inFlight || {}).length) continue;
        if (job.done || job.enabled === false || !samePair(job,pair) || netShortage(local,intel,job.resource) < MIN_BATCH)
            delete shipments[key];
    }
    const active = Object.values(shipments).filter(job => job && job.originShard === ORIGIN
        && (Object.keys(job.inFlight || {}).length || (job.enabled !== false && !job.done
            && (job.supply || job.amount > (job.delivered || 0)))));
    const underway = active.filter(job => job.supply);
    // If the nearest ends changed, finish crossing with the cargo already loaded;
    // no new trips on the old route and no simultaneous trips on two routes.
    for (const job of underway) {
        if (!samePair(job, pair)) job.enabled = false;
    }
    if (underway.some(job => !samePair(job, pair))) return;
    let staged = false;
    for (const job of underway) {
        if (!job.supply || job.enabled === false) continue;
        const rule = POLICY[job.resource];
        if (rule && !staged) {
            staged = stage(source, terminals, rule, Math.min(BATCH,netShortage(local,intel,job.resource))) > 0;
        }
    }
    if (pair.to.free < TERMINAL_HEADROOM || !source.spawn?.length) return;
    const cap = courierCap();
    const busyResources = new Set(active.map(job => job.resource));
    let spare = cap - active.length;
    for (const {resource} of intel.demand) {
        if (spare <= 0) break;
        const rule = POLICY[resource];
        const shortage = netShortage(local,intel,resource);
        if (!rule || busyResources.has(resource) || intel.at <= (local.recheckAfter?.[resource] || 0)
            || !(shortage >= MIN_BATCH)) continue;
        const batch = Math.floor(Math.min(BATCH, shortage) / 50) * 50;
        if (stock(source, resource) - rule[2] < batch) {
            if (!staged) staged = stage(source, terminals, rule, batch) > 0;
            continue; // Only spawn after the terminal send actually arrived.
        }
        const key = "supply:" + resource;
        shipments[key] = supplyJob(pair,rule);
        busyResources.add(resource);
        spare--;
    }
}

function distribute(terminals, incoming) {
    let transferred = false;
    for (const [gatewayName, cargo] of Object.entries(incoming)) {
        const gateway = terminals.find(room => room.name === gatewayName);
        if (!gateway) { delete incoming[gatewayName]; continue; }
        for (const [resource, entry] of Object.entries(cargo)) {
            const rule = POLICY[resource];
            if (!rule || entry.amount < MIN_BATCH || Game.time - entry.tick > 1500) { delete cargo[resource]; continue; }
            const total = terminals.reduce((n, room) => n + stock(room, resource), 0);
            const keep = eligible(gateway, rule) ? Math.min(rule[1], Math.ceil(total / terminals.length)) : 0;
            const have = Math.min(entry.amount, stock(gateway, resource) - keep, gateway.terminal.store[resource] || 0);
            if (have < MIN_BATCH) continue;
            const targets = terminals.filter(room => room !== gateway && eligible(room, rule))
                .map(room => ({room, need:rule[1] - stock(room, resource)}))
                .filter(x => x.need >= MIN_BATCH)
                .sort((a,b) => b.need - a.need || Game.map.getRoomLinearDistance(gatewayName,a.room.name)
                    - Game.map.getRoomLinearDistance(gatewayName,b.room.name) || a.room.name.localeCompare(b.room.name));
            if (!targets.length) { delete cargo[resource]; continue; }
            for (const {room, need} of targets) {
                const sent = send(gateway, room, resource, Math.min(have, need), TERMINAL_HEADROOM);
                if (sent) { entry.amount -= sent; transferred = true; break; }
            }
        }
        if (!Object.keys(cargo).length) delete incoming[gatewayName];
    }
    return transferred;
}

// Global sufficiency must not leave a room without its everyday boost or a
// factory without bars. Use one within-shard send on the snapshot cadence;
// cargo already tracked by distribute() is reserved for that path.
function balanceLocalSupply(terminals, incoming) {
    for (const resource of LOCAL_BALANCE) {
        const rule = POLICY[resource];
        const target = rule[1];
        const balances = terminals.map(room => {
            const held = stock(room, resource);
            const reserved = eligible(room,rule) ? target : 0;
            const committed = incoming?.[room.name]?.[resource]?.amount || 0;
            return {room, need:reserved - held, spare:Math.min(room.terminal.store[resource] || 0,
                held - reserved - committed)};
        });
        const donors = balances.filter(b => b.spare >= MIN_BATCH
            && !b.room.terminal.cooldown && !b.room.terminal._send);
        if (!donors.length) continue;
        const repair = room => resource === "LH" && global.StationDefense?.repairWorkerBoost?.(room) === true;
        const targets = balances.filter(b => b.need >= MIN_BATCH).sort((a,b) =>
            Number(repair(b.room)) - Number(repair(a.room)) || b.need - a.need
            || a.room.name.localeCompare(b.room.name));
        for (const to of targets) {
            const ranked = donors.map(b => ({...b,distance:Game.map.getRoomLinearDistance(b.room.name,to.room.name)}))
                .sort((a,b) => a.distance - b.distance || b.spare - a.spare || a.room.name.localeCompare(b.room.name));
            const description = COMPRESSED_INPUTS.has(resource) ? "local bar balance" : "local boost balance";
            for (const from of ranked) if (send(from.room,to.room,resource,
                Math.min(BATCH,from.spare,to.need),TERMINAL_HEADROOM,description)) return;
        }
    }
}

function courierCap() {
    const configured = Number(Memory.crossShardHaulMaxInFlight);
    return Number.isFinite(configured) && configured >= 1
        ? Math.min(MAX_COURIERS, Math.floor(configured)) : MAX_COURIERS;
}

global.StrategyCrossShardSupply = {
    exec() {
        const shard = Game.shard.name;
        if ((shard !== ORIGIN && shard !== DESTINATION) || Game.time % 20) return;
        const local = state();
        if (local.enabled === false) {
            if (shard === DESTINATION && Game.time % SNAPSHOT_INTERVAL === 0)
                ManagerCrossShard.publishSupplyIntel({at:Date.now(), gateways:{}, demand:[]});
            return;
        }
        if (shard === DESTINATION) {
            const scheduled = Game.time % SNAPSHOT_INTERVAL === 0;
            const publish = scheduled || !ManagerCrossShard.localShardData?.[ManagerCrossShard.SUPPLY_INTEL_KEY];
            const incoming = local.incoming && Object.keys(local.incoming).length ? local.incoming : null;
            const terminals = publish || incoming ? rooms() : null;
            if (publish) {
                const ends = gateways(terminals, DESTINATION, ORIGIN);
                for (const hub of Object.values(ends)) hub.free = free(Game.rooms[hub.room].terminal);
                ManagerCrossShard.publishSupplyIntel({at:Date.now(), gateways:ends, demand:demands(terminals),
                    couriers:Object.values(Game.creeps).filter(c => c.memory.role === "crossShardHauler"
                        && c.memory.tasks?.some(t => t.supply)).map(c => c.name)});
            }
            const delivered = incoming && distribute(terminals,incoming);
            if (scheduled && !delivered) balanceLocalSupply(terminals,incoming);
        } else {
            const intel = readIntel();
            if (Game.time % SNAPSHOT_INTERVAL === 0 || (!local.route && intel && local.lastIntelAt !== intel.at)) {
                local.lastIntelAt = intel?.at;
                reconcile(local, rooms(), intel);
            }
        }
    },
    loadLimit(job) {
        const local = Memory.crossShardSupply;
        const intel = readIntel();
        const end = intel?.gateways?.[job.returnRoom];
        if (job.enabled === false || job.done || local?.enabled === false || local?.route?.portal !== job.returnRoom
            || local.route.from !== job.sourceRoom || local.route.to !== job.targetRoom
            || end?.room !== job.targetRoom || end.free < TERMINAL_HEADROOM) return 0;
        // 用户 2026-12-04：**一定要搬满**。只要目标还有缺口，每趟就按满编
        // 批量（1250）装载，不按缺口裁剪 —— 「只缺 500 就搬 500」会让管道
        // 永远贴着缺口跑、一直缺。出发房存量不够时由下游
        // availableStock / withdraw 的 min() 自然减量。
        return netShortage(local,intel,job.resource) > 0 ? BATCH : 0;
    },
    nextAssignment,
    wantsAnotherLoad(resource) {
        const intel = readIntel();
        return Memory.crossShardSupply?.enabled !== false
            && (!intel || netShortage(Memory.crossShardSupply,intel,resource) >= MIN_BATCH);
    },
    recordReceipt(resource, amount, at) {
        noteReceipt(state(),resource,amount,at);
    },
    /** 目标片能量缺口（折算电池数）：仅 shard2 且开关打开时非 0。 */
    energyDeficit() {
        if (Game.shard.name !== DESTINATION) return 0;
        return energyBatteryDemand(rooms());
    },
    /** 源片工厂/供给用：目标片当前还需要多少 battery（无 intel 时为 0）。 */
    batteryExportNeed() {
        if (Game.shard.name !== ORIGIN || !Memory.crossShardEnergy
            || Memory.crossShardEnergy.enabled !== true) return 0;
        const intel = readIntel();
        if (!intel) return 0;
        return netShortage(state(), intel, RESOURCE_BATTERY);
    },
    energyBatteryDemand,
    courierCap,
    courierSeen(name) {
        return !!Game.creeps[name] || !!readIntel()?.couriers?.includes(name);
    },
    recordDelivery(room, resource, amount) {
        const local = state();
        const incoming = local.incoming || (local.incoming = {});
        const cargo = incoming[room] || (incoming[room] = {});
        const entry = cargo[resource] || (cargo[resource] = {amount:0});
        entry.amount += amount;
        entry.tick = Game.time;
        noteReceipt(local,resource,amount,Date.now());
    },
};
