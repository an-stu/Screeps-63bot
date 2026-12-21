/**
 * dash() 控制台详情必须是原生 <details>/<summary>。
 *
 * 官方客户端用 Angular ng-bind-html（innerHTML 赋值）渲染 console.logUnsafe 的 HTML，
 * 内嵌 <script> 永远不会执行。v0.35.0 把可点击的 <details> 换成了内嵌脚本浮层，
 * 结果玩家只看到表格外壳，悬停和点击都没有详情。负对照：把实现换回带 <script>
 * 的 hoverDetails，下面「no <script>」断言必须失败。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/helper_consoleDashboard.js"), "utf8");

class FakeStore {
    constructor(amounts) { Object.assign(this, amounts); }
    getUsedCapacity(resourceType) {
        if (resourceType === undefined) return Object.values(this).reduce((sum, value) => sum + value, 0);
        return this[resourceType] || 0;
    }
    getCapacity() { return 1000000; }
}

function makeCreep(name, roomName, role, task) {
    return {
        name,
        spawning: false,
        ticksToLive: 900,
        memory: { roomName, role, tasks: task ? [task] : [] },
        store: { getUsedCapacity: () => 50, getCapacity: () => 250 },
    };
}

function makeRoom(name, level) {
    return {
        name,
        controller: { my: true, level, progress: 500, progressTotal: 1000 },
        storage: { store: new FakeStore({ energy: 100000, power: 50 }) },
        terminal: { store: new FakeStore({ energy: 5000, ops: 20 }) },
        factory: { store: new FakeStore({ composite: 100 }) },
        energyAvailable: 600,
        energyCapacityAvailable: 1300,
        find: () => [],
    };
}

function createSandbox({ withLogUnsafe = true, creeps = [] } = {}) {
    const output = [];
    const roomA = makeRoom("W31N55", 8);
    const roomB = makeRoom("E49S31", 6);
    const sandbox = {
        Game: {
            time: 1000,
            cpu: { limit: 20, bucket: 9000, getUsed: () => 3.25 },
            creeps: Object.fromEntries(creeps.map(creep => [creep.name, creep])),
            powerCreeps: {},
            rooms: { W31N55: roomA, E49S31: roomB },
        },
        Memory: { codeHealth: { averageCpu: 2.5, errorCount: 1, lastErrorTick: 990 } },
        HelperCpuUsed: {
            longTermSummary: () => ({ last1000: { average: 1.5 }, last10000: { average: 1.2 } }),
            profileSummary: () => ({ rooms: { W31N55: { average: 1.234 }, E49S31: { average: 0.5 } } }),
        },
        isCpuFeatureEnabled: () => true,
        RUNTIME_PROFILE: { uploadedModules: 85, restoredSnapshotModules: 69, intentionallyExcluded: [] },
        CPU_FEATURES: { market: true, combat: true },
        FIND_HOSTILE_CREEPS: "hostile",
        RESOURCE_ENERGY: "energy",
        RESOURCE_POWER: "power",
        RESOURCE_OPS: "ops",
        console: withLogUnsafe ? { logUnsafe: html => output.push(html) } : {},
        Logger: { log: (...args) => output.push(args) },
    };
    sandbox.global = sandbox;
    vm.runInNewContext(source, sandbox);
    return { sandbox, output };
}

function countTags(html, tag) {
    const open = (html.match(new RegExp(`<${tag}[\\s>]`, "g")) || []).length;
    const close = (html.match(new RegExp(`</${tag}>`, "g")) || []).length;
    assert.equal(open, close, `<${tag}> tags must be balanced in dashboard HTML`);
    return open;
}

{
    const creeps = [
        makeCreep("alpha", "W31N55", "harvester", { taskName: "harvest", roomName: "W31N55", id: "src1", x: 10, y: 20, regFun: "moveTo" }),
        makeCreep("beta", "W31N55", "hauler", { taskName: "deliver", roomName: "W31N55", id: "sp1", x: 11, y: 21, regFun: "fillExt" }),
        makeCreep("gamma", "E49S31", "builder", { taskName: "build", roomName: "E49S31", id: "cs1", x: 12, y: 22, regFun: "build" }),
    ];
    const { sandbox, output } = createSandbox({ creeps });

    const overviewResult = sandbox.dash();
    assert.equal(overviewResult, "dashboard rendered");
    assert.equal(output.length, 1, "dash() must emit exactly one rich console message");
    const overviewHtml = output[0];
    assert.ok(!/<script|\son\w+\s*=/i.test(overviewHtml), "dashboard HTML must not rely on scripts or inline event handlers (innerHTML never executes scripts)");
    assert.ok(countTags(overviewHtml, "details") === 3 && countTags(overviewHtml, "summary") === 3,
        "overview must disclose both room secondary details and the modules panel with native <details>");
    assert.ok(overviewHtml.includes("Modules &amp; feature gates") && overviewHtml.includes("uploaded") && overviewHtml.includes("enabled: market"),
        "modules details must be visible inside the collapsible element");
    assert.ok(overviewHtml.includes("Terminal 5.0k | Power 50 | OPS 20") && overviewHtml.includes("Roles harvester:1"),
        "room summary details must contain the secondary resources and role/task counts");
    assert.ok(overviewHtml.includes("1.234") && overviewHtml.includes("click a room name"),
        "room CPU and usage hint must stay on the overview");

    output.length = 0;
    const detailResult = sandbox.dash("W31N55");
    assert.equal(detailResult, "dashboard rendered: W31N55");
    assert.equal(output.length, 1);
    const detailHtml = output[0];
    assert.ok(!/<script|\son\w+\s*=/i.test(detailHtml), "room detail HTML must not rely on scripts or inline event handlers");
    assert.ok(countTags(detailHtml, "details") === 4 && countTags(detailHtml, "summary") === 4,
        "room detail must disclose each creep task plus both resource/task sections");
    assert.ok(detailHtml.includes("Creep task details (2)") && detailHtml.includes("Resource details (4 types)"),
        "collapsed sections must be real <details> whose content is already in the DOM");
    assert.ok(detailHtml.includes("room W31N55 · id src1 · pos 10,20 · register moveTo"),
        "creep task details must be present for click-to-expand");
    assert.ok(detailHtml.includes("harvester") && detailHtml.includes("composite"),
        "role and resource tables must be rendered in the detail view");

    output.length = 0;
    const missing = sandbox.dash("NOWHERE");
    assert.equal(missing, "dashboard rendered: NOWHERE");
    assert.ok(typeof output[0] === "string" && output[0].includes("No vision for NOWHERE") && !/<script/i.test(output[0]),
        "rooms without vision must render a plain no-vision panel");
}

{
    const hostile = [
        makeCreep("evil", "W31N55", "<img src=x onerror=alert(1)>", { taskName: "</summary><script>alert(1)</script>", id: "<b>x</b>" }),
    ];
    const { sandbox, output } = createSandbox({ creeps: hostile });
    sandbox.dash();
    sandbox.dash("W31N55");
    for (const html of output) {
        assert.ok(!/<script/i.test(html) && !/<img/i.test(html) && !/<b>x<\/b>/.test(html),
            "dynamic creep/task values must stay HTML-escaped even inside details markup");
        assert.ok(html.includes("&lt;img") || html.includes("&lt;/summary&gt;"),
            "escaped dynamic values must still be visible to the user");
    }
}

{
    const { sandbox, output } = createSandbox({ withLogUnsafe: false, creeps: [makeCreep("solo", "W31N55", "miner", { taskName: "harvest" })] });
    assert.equal(sandbox.dash(), "dashboard rendered");
    assert.equal(output.length, 1);
    assert.equal(output[0][0], "Console");
    assert.ok(typeof output[0][1] === "string" && !/<[a-z]/i.test(output[0][1]),
        "servers without console.logUnsafe must fall back to stripped plain text");
}

console.log("console dashboard checks passed");
