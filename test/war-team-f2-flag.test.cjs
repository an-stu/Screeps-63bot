// 二人/四人小队搬旗下发：
// 旧逻辑只认 4 人 checkSquare，f2team 永远不搬；f4team 减员到 2~3 也永远不搬。
// 两只以上到齐就应该把旗子搬到目标房，残队/二人队才能执行战斗命令。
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
    const mk = (name, n) => ({
        name, room: {my: true}, memory: {}, _creeps: Array.from({length: n}, () => ({})),
        setPosition(p) { moves.push([name, p]); }, remove() {},
    });
    const f2 = mk("f2team_test", 2);
    const f4 = mk("f4team_test", 4);
    const ctx = {
        console: {log() {}},
        Game: {time: 100, flags: {targetRoom: target}, getObjectById: () => ({})},
        ManagerFlags: {
            getFlagsByPrefix: n => n === "f2team" ? [f2] : n === "f4team" ? [f4] : [],
            hasPrefix: () => false,
            hasAnyPrefix: () => false,
        },
        ManageTeam: {checkSquare: () => false, execCalTarget() {}, execCalDamage() {}},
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
    return {ctx, moves, target, f2, f4};
}

{
    const {ctx, moves, target} = load();
    ctx.WarTeamFlag.exec();
    assert.equal(moves.length, 2, "f2team 和完整 f4team 都应搬到目标房");
    assert.deepEqual(moves.map(m => m[1]), [target.pos, target.pos]);
}

{
    // f4 减员到 2：仍然搬旗
    const {ctx, moves, target, f4} = load();
    f4._creeps = [{}, {}];
    ctx.WarTeamFlag.exec();
    assert.equal(moves.length, 2, "f4 残队（2 只）也应搬旗执行目标");
    assert.equal(moves[1][1], target.pos);
}

{
    // 缺员：不搬
    const {ctx, moves, f2, f4} = load();
    f2._creeps = [{}];
    f4._creeps = [{}];
    ctx.WarTeamFlag.exec();
    assert.equal(moves.length, 0, "只有一只活着时不搬家");
}

console.log("war-team-f2-flag: passed");
