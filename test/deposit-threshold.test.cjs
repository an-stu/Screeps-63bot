/**
 * Deposit 采集上限（用户 2026-10-09：「减少采集 deposit、提高效率」）。
 *
 * `lastCooldown` 是**已挖掉的刻度**（0 = 刚出现，越大越接近耗尽）。上限 60→40（10-09）→70（10-20），
 * 并且改成**读取时判 Memory**，这样 `Memory.marketSettings.depositMaxCooldown`
 * 改完立刻生效，不必等下一次重传代码。
 *
 * 只切出常量块跑（和 market-phase.test.cjs 同一手法），不加载整个模块 ——
 * strategy_deposits.js 的顶层还有一堆只有游戏里才有的依赖。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/strategy_deposits.js"), "utf8");

const start = source.indexOf("let MAX_COOL_DOWM_DEFAULT");
const end = source.indexOf("let AVOID_ROOMS");
assert.ok(start > 0 && end > start, "MAX_COOL_DOWM_DEFAULT / AVOID_ROOMS 必须都在源码里");
const block = source.slice(start, end);

function load({ shard = "shard3", marketSettings = {} } = {}) {
    const ctx = {
        console,
        Game: { shard: { name: shard } },
        Memory: { marketSettings },
        global: null,
    };
    ctx.global = ctx;
    // `let` 在 VM 里是脚本作用域的，显式挂到 context 上才能读到
    vm.runInNewContext(block + "\n__maxCoolDown = maxCoolDown;\n__boostCoolDown = boostCoolDown;",
        ctx, { filename: "deposits-consts.js" });
    return ctx;
}

{
    // ① shard3 缺省 = 70（10-20 由 40 上调）
    const ctx = load();
    assert.equal(ctx.__maxCoolDown(), 70, "shard3 的 deposit 采集上限必须是 70");

    // ② shard2 按用户 2026-12-07 定为 100；shard1/shard0 保持原值
    assert.equal(load({ shard: "shard2" }).__maxCoolDown(), 100, "shard2 的采集上限是 100");
    assert.equal(load({ shard: "shard1" }).__maxCoolDown(), 120, "shard1 不受影响");
    assert.equal(load({ shard: "shard0" }).__maxCoolDown(), 120, "shard0 不受影响");
    assert.equal(load({ shard: "shardX" }).__maxCoolDown(), 50, "未知 shard 走兜底 50");

    // ③ Memory 覆盖
    assert.equal(load({ marketSettings: { depositMaxCooldown: 25 } }).__maxCoolDown(), 25,
        "Memory.marketSettings.depositMaxCooldown 覆盖 shard 缺省");

    // ④ **活读**：改 Memory 立刻生效，不需要重传代码/重载模块
    const live = load({ marketSettings: {} });
    assert.equal(live.__maxCoolDown(), 70, "起始 70");
    live.Memory.marketSettings.depositMaxCooldown = 15;
    assert.equal(live.__maxCoolDown(), 15, "改 Memory 后立刻变 15（证明不是加载时固化的常量）");
    live.Memory.marketSettings.depositMaxCooldown = 0;
    assert.equal(live.__maxCoolDown(), 70, "设 0/非法值 → 回落到 shard 缺省");

    // ⑤ boost 阈值必须**和采集上限同源**，不能落在可达范围之外（用户 10-10 指示）。
    //    原来写死 90，而采集闸在 80（现在 60）就关了 ⇒ `lastCooldown > 90` 恒假，
    //    deposit 采集爬从来没被 boost 过，准备的 boost 资源也从来没花出去。
    const b = load();
    assert.equal(b.__boostCoolDown(), 35, "shard3 缺省 = maxCoolDown()/2 = 35");
    assert.ok(b.__boostCoolDown() < b.__maxCoolDown(),
        "boost 点必须**严格小于**采集上限，否则永远触发不到（这就是原来那个死代码）");
    // 跟着采集上限走：调上限时 boost 点自动跟着变
    assert.equal(load({ marketSettings: { depositMaxCooldown: 80 } }).__boostCoolDown(), 40,
        "采集上限调到 80 → boost 点跟着变 40");
    assert.equal(load({ marketSettings: { depositBoostCooldown: 12 } }).__boostCoolDown(), 12,
        "boost 点可单独覆盖");

    // ⑥ 调用点必须全部走 maxCoolDown()，不能留硬编码的上限
    //    断言前先剥掉**行注释和块注释**：说明「为什么删掉旧写法/旧常量」的注释里会
    //    原样引用它们（`/** ... *\/` 里写了 `lastCooldown > 90` 恒假），
    //    只剥 `//` 会漏掉块注释 —— 这正是第一次跑这条断言踩的坑。
    const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(!/\bMAX_COOL_DOWM\b/.test(codeOnly.replace(/MAX_COOL_DOWM_DEFAULT/g, "")),
        "不应再残留裸的 MAX_COOL_DOWM 引用（旧常量已改名）");
    assert.ok(codeOnly.includes("maxCoolDown()"), "判定点必须用 maxCoolDown()");
    // boost 断言必须落在**调用点**上：只查常量值抓不到「常量对、但用的时候写死了别的数」
    // 10-20：boost 判据改为「deposit 剩余寿命」（原来 lastCooldown > boostCoolDown() 在 spawn 时刻
    // 永远达不到：团队开局就派满、采集爬寿命 1500 又比任务长 ⇒ boost 从未触发过）。
    assert.ok(/remainLife\s*>\s*\(flag\.memory\.pathTime \|\| 0\)\s*\*\s*2\s*\+\s*600/.test(codeOnly),
        "boost 判定点必须按 deposit 剩余寿命（remainLife）判断");
    assert.ok(!/lastCooldown\s*>\s*boostCoolDown\(\)/.test(codeOnly),
        "旧的 lastCooldown > boostCoolDown() 判据不得再用于决定 boost");
    assert.ok(!/lastCooldown\s*>\s*90\b/.test(codeOnly),
        "不该再有写死的 boost 阈值 90（那样 boost 永远不会触发）");
    // 「派新队」与「续派补员」两道闸必须同源。原来续派会再加 offset
    // （walkableAroundCnt*10-10，最多 +20），把刚下调的阈值又抬回去 ——
    // 实测把派新队降到 40 后，45/56/57 的三个任务照旧在补员。
    assert.ok(!/lastCooldown\s*<\s*maxCoolDown\(\)\s*\+/.test(codeOnly),
        "续派闸不能再用 offset 放宽上限");
    assert.ok(!/let offset = Math\.min\(flag\.memory\.walkableAroundCnt/.test(codeOnly),
        "offset 只用来定在岗只数，不该再参与「挖多久」");
}

// ⑤ boost 必须受 Memory 开关控制，且**默认关闭**（用户 10-20 要求关掉这个功能）
//    注意：必须在**剥掉注释的源码**上断言 —— 注释里也提到了这个开关名。
{
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(/let boostEnabled = !!\(Memory\.marketSettings && Memory\.marketSettings\.depositBoost === true\)/.test(stripped),
        "boost 必须由 Memory.marketSettings.depositBoost 开关控制");
    assert.ok(/let needBoost = boostEnabled &&/.test(stripped),
        "needBoost 必须先过开关：默认（未设）必须是 false，不能默认开启");
}

// ⑥ 超限/失效任务：撤旗 + 清掉所有关联任务（用户 2026-12-07）
{
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    const clean = /cleanFlag\(\) \{[\s\S]*?\n    \},/.exec(stripped)?.[0] || "";
    assert.ok(clean.includes("sendDepositCreepHome(creep)") && clean.includes("task.flagName === flag.name")
        && clean.includes("flag.remove()"),
        "超限/失效 deposit 必须撤旗并把关联爬送回家（旧逻辑为在岗爬保留旗子）");
    assert.ok(!/if \(!active\(/.test(clean), "不得保留旧的 active 检查分支");
}

console.log("deposit harvest threshold checks passed");
