// Shared sim-only measurement (source drain, home inflow, spawn ticks).
module.exports = String.raw`
function __simRoomStats(roomName) {
    var room = Game.rooms[roomName];
    if (!room) return null;
    var out = {sources: {}, store: 0};
    (room.find(FIND_SOURCES) || []).forEach(function (s) { out.sources[s.id] = s.energy; });
    (room.find(FIND_STRUCTURES) || []).forEach(function (s) {
        if (s.structureType === STRUCTURE_CONTAINER) out.store += s.store.getUsedCapacity(RESOURCE_ENERGY);
    });
    (room.find(FIND_DROPPED_RESOURCES) || []).forEach(function (r) {
        if (r.resourceType === RESOURCE_ENERGY) out.store += r.amount;
    });
    return out;
}
function __simMeasure() {
    try {
        var sim = Memory.__sim;
        if (!sim) return;
        var m = Memory.__simMetrics || (Memory.__simMetrics =
            {ticks: 0, harvested: 0, inflow: 0, spawnTicks: 0, maxCreeps: 0, remoteStore: {}, lastSource: {}, lastHome: {}});
        m.ticks++;
        (sim.remoteRooms || []).forEach(function (name) {
            var now = __simRoomStats(name);
            if (!now) return;
            var prev = m.lastSource[name];
            if (prev) {
                (Object.keys(now.sources) || []).forEach(function (id) {
                    if (prev[id] !== undefined && now.sources[id] < prev[id]) m.harvested += prev[id] - now.sources[id];
                });
            }
            m.lastSource[name] = now.sources;
            m.remoteStore[name] = now.store;
        });
        (sim.homeRooms || []).forEach(function (name) {
            var room = Game.rooms[name];
            if (!room) return;
            var total = 0;
            [room.storage, room.terminal].forEach(function (s) { if (s) total += s.store.getUsedCapacity(RESOURCE_ENERGY); });
            var prev = m.lastHome[name];
            if (prev !== undefined && total > prev) m.inflow += total - prev;
            m.lastHome[name] = total;
        });
        Object.values(Game.spawns || {}).forEach(function (s) { if (s.spawning) m.spawnTicks++; });
        m.maxCreeps = Math.max(m.maxCreeps, Object.keys(Game.creeps || {}).length);
    } catch (e) { /* measurement must never break the bot */ }
}
function __simShims() {
    var g = (typeof global !== "undefined" && global) || this;
    var sim = (typeof Memory !== "undefined" && Memory.__sim) || null;
    if (!sim || g.__simShimApplied || !sim.harFlags) return;
    g.__simShimApplied = true;
    if (g.ManagerFlags && typeof g.ManagerFlags.getFlagsByPrefix === "function") {
        var fake = sim.harFlags.map(function (f) {
            return {
                name: f.name,
                pos: {roomName: f.roomName, x: f.x === undefined ? 25 : f.x, y: f.y === undefined ? 25 : f.y},
                memory: f.memory || {},
            };
        });
        var orig = g.ManagerFlags.getFlagsByPrefix.bind(g.ManagerFlags);
        g.ManagerFlags.getFlagsByPrefix = function (prefix) {
            if (prefix === "har") return fake;
            return orig(prefix);
        };
    }
}
`;
