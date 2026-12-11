// 二人小队（f2team）必须能离开出兵房：
// WarTeamFlag 的搬旗条件原来只认 4 人 checkSquare，2 只爬永远不满足，
// 旗子一直留在家里，a2 命令一条都执行不了（训练服实测）。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "war_teamFlag.js"), "utf8")
    .replace(/\r\n/g, "\n");

function load() {
    const moves = [];
    const target = {pos: {x: 25, y: 25, roomName: "W8N8"}};
    const flag = {
        name: "f2team_test", room: {my: true}, memory: {}, _creeps: [{}, {}],
        setPosition(p) { moves.push(p); },
        remove() {},
    };
    const ctx = {
        console: {log() {}},
        Game: {
            time: 100,
            flags: {targetRoom: target},
            getObjectById: () => ({}),
        },
        ManagerFlags: {
            getFlagsByPrefix: n => n === "f2team" ? [flag] : [],
            hasPrefix: () => false,
            hasAnyPrefix: () => false,
        },
        ManageTeam: {
            checkSquare: () => false,
            execCalTarget() {},
        },
        Creep: function () {},
        UtilsTask: {taskData: () => ({})},
        ManagerCreeps: {calcBodyPart: x => x},
        StationLab: {},
        Logger: {log() {}, warning() {}, info() {}},
        Memory: {flags: {}},
        _: {values: x => Object.values(x || {}), keys: x => Object.keys(x || {})},
    };
    ctx.global = ctx;
    vm.runInNewContext(`
Array.prototype.head = function () { return this[0]; };
Array.prototype.contains = function (v) { return this.indexOf(v) >= 0; };
` + src, ctx, {filename: "war_teamFlag.js"});
    return {ctx, flag, moves, target};
}

{
    const {ctx, flag, moves, target} = load();
    ctx.WarTeamFlag.exec();
    assert.equal(moves.length, 1, "两只爬到齐后 f2team 旗必须搬到目标房");
    assert.equal(moves[0], target.pos);
    assert.equal(flag.memory.creeps, undefined, "不该伪造记忆");
}

{
    // 只有一只：不搬
    const {ctx, flag, moves} = load();
    flag._creeps = [{}];
    ctx.WarTeamFlag.exec();
    assert.equal(moves.length, 0, "缺员时不搬家");
}

console.log("war-team-f2-flag: passed");
