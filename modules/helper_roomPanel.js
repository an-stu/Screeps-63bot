/**
 * Compact in-game RoomVisual dashboard.
 *
 *   panel("W31N55")  // pin the panel in that room
 *   panel()          // turn it off
 *
 * The panel is redrawn every tick only while Memory.roomPanel is set. It is
 * deliberately independent of external web dashboards: React/Tauri cannot run
 * inside the Screeps VM, so this is a native RoomVisual summary of the same
 * operational data (CPU, bucket, rooms, energy, hostiles, errors).
 */
const PANEL_MEMORY = "roomPanel";

function compactNumber(value) {
    value = Number(value || 0);
    if (Math.abs(value) >= 1000000) return (value / 1000000).toFixed(2) + "M";
    if (Math.abs(value) >= 1000) return (value / 1000).toFixed(1) + "k";
    return String(Math.round(value * 10) / 10);
}

function roomEnergy(room) {
    let total = 0;
    for (let object of [room.storage, room.terminal, room.factory]) {
        if (object) total += object.store.getUsedCapacity(RESOURCE_ENERGY) || 0;
    }
    return total;
}

function roleSummary(roomName) {
    let counts = {};
    for (let creep of Object.values(Game.creeps)) {
        if (creep.memory && creep.memory.roomName === roomName)
            counts[creep.memory.role || "unknown"] = (counts[creep.memory.role || "unknown"] || 0) + 1;
    }
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b))
        .slice(0, 6).map(role => role + ":" + counts[role]).join(" ");
}

let pro = {
    render() {
        if (!isCpuFeatureEnabled("visual")) return false;
        let cfg = Memory[PANEL_MEMORY];
        if (!cfg) return false;
        let health = Memory.codeHealth || {};
        let rooms = Object.values(Game.rooms)
            .filter(r => r.controller && r.controller.my)
            .sort((a, b) => a.name.localeCompare(b.name));
        let targets;
        if (cfg.all) targets = rooms;
        else if (Array.isArray(cfg.rooms)) targets = cfg.rooms.map(name => Game.rooms[name]).filter(Boolean);
        else targets = [Game.rooms[cfg.room]].filter(Boolean);
        targets = targets.filter(room => room.controller && room.controller.my);
        if (!targets.length) return false;
        let ownCreeps = Object.values(Game.creeps);
        for (let room of targets) {
            let hostiles = room.find(FIND_HOSTILE_CREEPS);
            let lines = [
                "TICK " + Game.time + "  CPU " + Game.cpu.getUsed().toFixed(1) + "/" + Game.cpu.limit
                    + "  bucket " + Game.cpu.bucket,
                "GCL " + Game.gcl.level + "  GPL " + Game.gpl.level + "  creeps " + ownCreeps.length
                    + "  errors " + (health.errorCount || 0),
                room.name + "  RCL" + room.controller.level
                    + "  " + (room.controller.level === 8 ? 100 : Math.floor(room.controller.progress / room.controller.progressTotal * 100)) + "%"
                    + "  storage " + compactNumber(roomEnergy(room))
                    + "  hive " + compactNumber(room.energyAvailable) + "/" + compactNumber(room.energyCapacityAvailable),
                "hostiles " + hostiles.length + "  spawns " + room.spawn.length
                    + "  downgrade " + (room.controller.ticksToDowngrade || 0)
                    + "  roles " + (roleSummary(room.name) || "-"),
            ];
            // Every panel carries the same compact empire strip; the selected
            // room is highlighted above it. Keep the strip bounded for CPU.
            for (let other of rooms.slice(0, 8)) {
                let enemy = other.find(FIND_HOSTILE_CREEPS).length;
                lines.push(other.name + " R" + other.controller.level
                    + " E" + compactNumber(roomEnergy(other))
                    + " S" + (other.storage ? compactNumber(other.storage.store.getUsedCapacity(RESOURCE_ENERGY)) : "-")
                    + " C" + other.creeps().length
                    + (enemy ? " H" + enemy : ""));
            }
            let visual = new RoomVisual(room.name);
            let height = 0.8 + lines.length * 0.58;
            visual.rect(0.4, 0.4, 30, height, {
                fill: "#0f172a", opacity: 0.82, stroke: "#38bdf8", strokeWidth: 0.08,
            });
            lines.forEach((line, index) => visual.text(line, 0.8, 1.0 + index * 0.58, {
                align: "left", color: index < 4 ? "#e5e7eb" : "#94a3b8", font: 0.48, opacity: 0.95,
            }));
        }
        return targets.length;
    },
    show(roomName) {
        if (!roomName) {
            delete Memory[PANEL_MEMORY];
            return "room panel off";
        }
        if (roomName === "all" || roomName === true) {
            Memory[PANEL_MEMORY] = {all: true};
            let count = pro.render();
            return count ? "room panel: all " + count + " owned rooms" : "room panel: no owned-room vision";
        }
        if (Array.isArray(roomName)) {
            Memory[PANEL_MEMORY] = {rooms: roomName.slice()};
            let count = pro.render();
            return count ? "room panel: " + count + " rooms" : "room panel: no owned-room vision";
        }
        if (!Game.rooms[roomName] || !Game.rooms[roomName].controller || !Game.rooms[roomName].controller.my)
            return "room panel: no owned-room vision for " + roomName;
        Memory[PANEL_MEMORY] = {room: roomName};
        return pro.render() ? "room panel: " + roomName : "room panel: visual disabled";
    },
};

global.HelperRoomPanel = pro;
global.panel = roomName => pro.show(roomName);
global.panel.help = 'panel("all") shows every owned room; panel("W31N55") one room; panel() turns it off.';
