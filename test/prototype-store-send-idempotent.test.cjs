// StructureTerminal.send 包装必须幂等：模块被重复执行时不能把 $send
// 指回包装器自身（否则 send → $send → send 无限递归）。
//
// 2026-12-03 线上（shard2）：`crossShardSupply` 每 tick 报
//   RangeError: Maximum call stack size exceeded
//     at StructureTerminal.send [as $send] (prototype_store:75:21)
// 根因：旧实现 `$send = send; send = wrapper` 没有幂等闸，任何重复执行都会
// 让 $send 变成 wrapper 自己。本测试把模块源码在同一 VM context 里跑两遍，
// 断言 send 仍能正常返回 OK；负对照里内联旧实现，重复执行必须递归爆栈。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/prototype_store.js"), "utf8");

function makeCtx() {
    const ctx = {
        console: {log() {}},
        OK: 0,
        ERR_TIRED: -4,
        RESOURCE_ENERGY: "energy",
        CREEP_LIFE_TIME: 1500,
    };
    ctx.StructureTerminal = function StructureTerminal() {};
    ctx.StructureTerminal.prototype.send = function (res, amount, room, desc) {
        this.lastSend = [res, amount, room, desc];
        return ctx.OK;
    };
    ctx.Store = function Store() {};
    ctx.Store.prototype.getFreeCapacity = () => 0;
    ctx.Store.prototype.getCapacity = () => 0;
    ctx.global = ctx;
    vm.createContext(ctx);
    return ctx;
}

// ① 正对照：模块源码连续执行两次，send 仍然只有一个包装层，正常返回 OK。
{
    const ctx = makeCtx();
    vm.runInContext(source, ctx, {filename: "prototype_store.js"});
    vm.runInContext(source, ctx, {filename: "prototype_store.js (reload)"});
    const terminal = new ctx.StructureTerminal();
    assert.equal(terminal.send("energy", 100, "W1N1", "test"), ctx.OK,
        "重复加载后 terminal.send 必须正常返回（幂等闸生效）");
    assert.deepEqual(terminal.lastSend, ["energy", 100, "W1N1", "test"],
        "底层原生 send 必须被真正调用到");
    // 同一 tick 第二次发送仍被 _send 挡住（原包装语义不变）
    assert.equal(terminal.send("energy", 100, "W1N1"), ctx.ERR_TIRED,
        "同一 terminal 同一 tick 第二次 send 仍返回 ERR_TIRED");
}

// ② 负对照：旧实现（无幂等闸）重复执行两次 ⇒ send 必然栈溢出。
{
    const ctx = makeCtx();
    const legacy = `
StructureTerminal.prototype.$send = StructureTerminal.prototype.send
StructureTerminal.prototype.send = function (...e) {
    if(this._send)return ERR_TIRED;
    let code = this.$send(...e)
    if(code==OK)this._send = true;
    return code;
}`;
    vm.runInContext(legacy, ctx, {filename: "legacy-1"});
    vm.runInContext(legacy, ctx, {filename: "legacy-2"});
    const terminal = new ctx.StructureTerminal();
    assert.throws(() => terminal.send("energy", 100, "W1N1"),
        /Maximum call stack size exceeded|RangeError/,
        "负对照：旧实现重复执行必须递归爆栈（证明幂等闸是必要的）");
}

console.log("prototype_store send idempotency checks passed");
