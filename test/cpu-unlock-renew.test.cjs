const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const THREE_DAYS = 3 * DAY;
const source = fs.readFileSync(path.join(__dirname, "../modules/helper_cpuUsed.js"), "utf8");

function load(options = {}) {
    const {
        now = 1_800_000_000_000,
        shard = "shard3",
        unlocked = false,
        stock = 1,
        resources = null,
        includeUnlock = true,
        results = [0],
        memory = {},
        tick = 8_000_000
    } = options;
    const unlockedTime = Object.prototype.hasOwnProperty.call(options, "unlockedTime")
        ? options.unlockedTime : now + DAY;
    let clockNow = now;
    let calls = 0;
    const cpu = {unlocked, unlockedTime};
    if (includeUnlock) {
        cpu.unlock = () => {
            const result = results[Math.min(calls, results.length - 1)];
            calls += 1;
            if (result instanceof Error) throw result;
            return result;
        };
    }
    const context = {
        Memory: memory,
        Game: {
            time: tick,
            shard: {name: shard},
            cpu,
            resources: resources || {cpuUnlock: stock},
            rooms: {}
        },
        Date: {now: () => clockNow},
        OK: 0,
        console: {log() {}}
    };
    context.global = context;
    vm.runInNewContext(source, context);
    return {
        context,
        get calls() { return calls; },
        setNow(value) { clockNow = value; },
        setStock(value) { context.Game.resources.cpuUnlock = value; }
    };
}

// First invocation after a runtime reset checks immediately, independent of
// Game.time, and consumes no more than one card for a successful call.
{
    const now = 1_800_000_000_000;
    const f = load({now, unlockedTime: now + THREE_DAYS - 1});
    const diagnostic = f.context.HelperCpuUsed.renewAccountUnlock();
    assert.equal(f.calls, 1);
    assert.equal(diagnostic.checkedAt, now);
    assert.equal(diagnostic.expiresAt, now + THREE_DAYS - 1);
    assert.equal(diagnostic.stock, 1);
    assert.equal(diagnostic.lastAttemptAt, now);
    assert.equal(diagnostic.lastSuccessAt, now);
    assert.equal(diagnostic.result, 0);
    assert.equal(diagnostic.state, "renewed");

    f.setNow(now + HOUR);
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "cooldown");
    assert.equal(f.calls, 1, "a successful unlock must not be followed by another within 24 hours");
    f.setNow(now + DAY);
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(f.calls, 2, "a new card may be used once the 24-hour success interval has elapsed");
}

// Exactly three days is not eligible; strictly less than three days is.
{
    const now = 1_800_100_000_000;
    const f = load({now, unlockedTime: now + THREE_DAYS});
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "not_due");
    assert.equal(f.calls, 0);
    f.setNow(now + HOUR);
    f.context.Game.cpu.unlockedTime = now + HOUR + THREE_DAYS - 1;
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(f.calls, 1);
}

// Missing inventory is a no-op, while a failed API result is retried no sooner
// than an hour and a persisted pending attempt blocks an ambiguous repeat.
{
    const now = 1_800_200_000_000;
    const f = load({now, stock: 0, unlockedTime: now + DAY});
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "no_stock");
    assert.equal(f.calls, 0);
    f.setStock(1);
    f.setNow(now + HOUR - 1);
    f.context.HelperCpuUsed.renewAccountUnlock();
    assert.equal(f.calls, 0, "the hourly wall-clock throttle must persist across ticks");
    f.setNow(now + HOUR);
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(f.calls, 1);

    const failed = load({now, unlockedTime: now + DAY, results: [-6, 0]});
    assert.equal(failed.context.HelperCpuUsed.renewAccountUnlock().state, "failed");
    assert.equal(failed.context.Memory.cpuUnlockRenewal.result, -6);
    failed.setNow(now + HOUR - 1);
    failed.context.HelperCpuUsed.renewAccountUnlock();
    assert.equal(failed.calls, 1);
    failed.setNow(now + HOUR);
    assert.equal(failed.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(failed.calls, 2);

    const pending = load({
        now,
        unlockedTime: now + DAY,
        memory: {cpuUnlockRenewal: {
            checkedAt: now - DAY,
            expiresAt: now + DAY,
            stock: 1,
            state: "pending",
            lastAttemptAt: now - DAY,
            lastSuccessAt: null,
            result: null,
            token: "must be discarded"
        }}
    });
    assert.equal(pending.context.HelperCpuUsed.renewAccountUnlock().state, "pending");
    assert.equal(pending.calls, 0, "stale pending state must prevent a duplicate API call after reset");
    assert.equal("token" in pending.context.Memory.cpuUnlockRenewal, false, "diagnostic must remain bounded and credential-free");
}

// The account-level API is guarded to shard3, the explicit off switch, and
// supported runtime metadata. Permanent subscription metadata is never charged.
{
    const now = 1_800_300_000_000;
    for (const shard of ["shard2", "shard1", "shard0", "ptr"]) {
        const f = load({now, shard, unlockedTime: now - 1});
        assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "wrong_shard");
        assert.equal(f.calls, 0);
    }
    const ptr = load({now, unlockedTime: now - 1});
    ptr.context.Game.shard.ptr = true;
    assert.equal(ptr.context.HelperCpuUsed.renewAccountUnlock().state, "wrong_shard");
    assert.equal(ptr.calls, 0);

    const disabled = load({now, unlockedTime: now - 1, memory: {autoCpuUnlock: false}});
    assert.equal(disabled.context.HelperCpuUsed.renewAccountUnlock().state, "disabled");
    assert.equal(disabled.calls, 0);

    const subscription = load({now, unlocked: true, unlockedTime: undefined});
    assert.equal(subscription.context.HelperCpuUsed.renewAccountUnlock().state, "subscription");
    assert.equal(subscription.calls, 0);

    const expired = load({now, unlocked: false, unlockedTime: undefined});
    assert.equal(expired.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(expired.context.Memory.cpuUnlockRenewal.expiresAt, null);
    assert.equal(expired.calls, 1, "false unlocked plus absent expiry means expired");

    const noApi = load({now, includeUnlock: false});
    assert.equal(noApi.context.HelperCpuUsed.renewAccountUnlock().state, "unsupported");
    assert.equal(noApi.calls, 0);

    const noBooleanMetadata = load({now});
    delete noBooleanMetadata.context.Game.cpu.unlocked;
    assert.equal(noBooleanMetadata.context.HelperCpuUsed.renewAccountUnlock().state, "unsupported");
    assert.equal(noBooleanMetadata.calls, 0);
}

// Respect the runtime resource constant when present, otherwise use cpuUnlock.
{
    const now = 1_800_400_000_000;
    const f = load({now, unlockedTime: now + DAY, resources: {customUnlock: 2}});
    f.context.RESOURCE_CPU_UNLOCK = "customUnlock";
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "renewed");
    assert.equal(f.context.Memory.cpuUnlockRenewal.stock, 2);
    assert.equal(f.calls, 1);
}

// Do not persist thrown exception text; it could contain arbitrary runtime data.
{
    const now = 1_800_500_000_000;
    const f = load({now, unlockedTime: now + DAY, results: [new Error("secret token text")]});
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "failed");
    assert.equal(f.context.Memory.cpuUnlockRenewal.result, "exception");
    assert.equal(JSON.stringify(f.context.Memory.cpuUnlockRenewal).includes("secret"), false);
    f.setNow(now + HOUR);
    assert.equal(f.context.HelperCpuUsed.renewAccountUnlock().state, "retry_wait");
    assert.equal(f.calls, 1, "an ambiguous API failure must not consume a second card on the same day");
}

console.log("CPU unlock renewal checks passed");
