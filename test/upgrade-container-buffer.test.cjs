const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const raw = fs.readFileSync(path.join(root, "modules/station_upgrade.js"), "utf8").replace(/\r\n/g, "\n");

// ── 升级容器必须作为常备缓冲，不被「link 有能量」卡住 ────────────────────────
//
// 2026-11-05 实测 W26N58：4 只 upgrader（52 work）站在 link(7,6)=582 与
// cont(8,6)=0 旁边挨饿，2 只 carrier 一空一满载 1200 却没有任务 ——
// 旧逻辑把容器填充塞进「link 完全空」分支，link 非空时容器永不补，
// link 抽空后要等 transformLink 链条慢慢单发 ⇒ 出现 0/tick 空转窗口。
// Overmind 的 Controller Manager：专用 upgrader + 控制器旁容器常备缓冲。

const method=raw.match(/\n {4}generatorFillEnergyTask\(roomName, carryCap\) \{[\s\S]*?\n {4}\}/)?.[0];
assert.ok(method,"升级站必须提供容器补能任务");
const room={name:"W26N58",used:{}};
const structure=(id,energy)=>({id,store:{energy,isEmpty(){return this.energy===0;}}});
const objects={container:structure("container",0),link:structure("link",582),center:structure("center",0)};
const memory={};
const ctx={Game:{rooms:{[room.name]:room},getObjectById:id=>objects[id]},Memory:{rooms:{[room.name]:memory}},
    StationCarry:{stationName:"stationCarry"},STRUCTURE_CONTAINER:"container",STRUCTURE_LINK:"link",RESOURCE_ENERGY:"energy",
    UtilsTask:{task:o=>({target:o.id})}};
vm.runInNewContext(`const pro={stationName:"stationUpgrade",nukeUpgradePaused:()=>false,${method}};this.fill=pro.generatorFillEnergyTask;`,ctx);
const fill=(name=room.name)=>Array.from(ctx.fill(name,1200),t=>t.target);
assert.deepEqual(fill(),[],"站点尚未初始化时不抛错");
memory.stationUpgrade={container:"container",link:"link"};
assert.deepEqual(fill(room),["container"],"controller link 有能量时仍应补空容器");
objects.container.store.energy=950;
room.used.container=250;
assert.deepEqual(fill(),[],"已预订能量和车容量使窗口满 2000 时不重复排任务");
objects.link.store.energy=0;
assert.deepEqual(fill(),[],"无中心站 Memory 时安全等待");
memory.stationCarry={link:"center"};
assert.deepEqual(fill(),["center"],"升级 link 和中心 link 都空时保留中心补能");

console.log("upgrade container buffer checks passed");
