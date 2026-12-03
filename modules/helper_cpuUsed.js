/**
 *
 * HelperCpuUsed.show()
 *
 *
 */
global.cpuEcharts=(divName,data,data2)=>{
    return `
<div id="${divName}" style="height: 400px;width:1200px;color:#000"/>
<script>
eval($.ajax({url:"https://fastly.jsdelivr.net/npm/echarts@5/dist/echarts.min.js",async:false}).responseText);
function showCpuUsed(divName,data,data2){
var chartDom = document.getElementById(divName);
var myChart = echarts.init(chartDom, 'dark');

data = data.map(e=>e>0?e:0);
if(data[0]>data[data.length-1]*1.3){
    data = data.slice(1);
    data2 = data2.slice(1);
}

var option = {
  xAxis: {
    type: 'category'
  },
  yAxis: {
    type: 'value'
  },
  tooltip: {
    trigger: 'axis',
    axisPointer: {
      type: 'cross',
      animation: false
    }
  },
  yAxis: [
    {
      name: 'cpuUsed',
      type: 'value'
    },
    {
      name: 'bucket',
      max: 10000,
      min:0,
      type: 'value'
    }
  ],
  dataZoom: [
    {
      show: true
    }
  ],
  animation:false,
  series: [
    {
      data: data,
      type: 'line'
    },
    {
      data: data2,
      yAxisIndex: 1,
      type: 'line'
    }
  ]
};

option.backgroundColor= '#2b2b2b';
myChart.setOption(option);
};
var data = ${JSON.stringify(data)};
var data2 = ${JSON.stringify(data2)};
showCpuUsed('${divName}',data,data2)
</script>
`.replace(/[\r\n]/g, "")
// .replace("script>","c>")
}
// smooth: true,
// step: 'middle',

/**
 * Low-overhead CPU sampler.
 *
 * Sampling every tick and repeatedly slicing a 20,000-item array creates
 * avoidable allocations and garbage-collection work. Keep a small ring buffer
 * instead; sorting the ring into chronological order is only needed when the
 * user explicitly asks for a chart.
 */
let pro={
    sampleInterval: 5,
    maxSamples: 600,
    longTermBucketTicks: 100,
    // 50 桶 = 最近 5000 tick 的趋势足以判断收支方向；100 桶会让
    // Memory.cpuTelemetry 多占 ~5KB，而整份 Memory 每 tick 都要序列化。
    longTermMaxBuckets: 50,
    cpu: new Array(600),
    bucket: new Array(600),
    cursor: 0,
    size: 0,
    shouldRun(interval, offset = 0) {
        return (Game.time + offset) % interval === 0;
    },
    series(data) {
        if (this.size < this.maxSamples) return data.slice(0, this.size);
        return data.slice(this.cursor).concat(data.slice(0, this.cursor));
    },
    average(data, count = 20) {
        let samples = Math.min(count, this.size);
        if (!samples) return 0;
        let total = 0;
        for (let i = 0; i < samples; i++) {
            let index = (this.cursor - 1 - i + this.maxSamples) % this.maxSamples;
            total += data[index] || 0;
        }
        return total / samples;
    },
    recordLongTerm(cpu) {
        let telemetry = Memory.cpuTelemetry;
        if(!telemetry || telemetry.version != 1){
            telemetry = Memory.cpuTelemetry = {
                version: 1,
                startTick: Game.time,
                lastTick: 0,
                samples: 0,
                sum: 0,
                min: cpu,
                max: cpu,
                overLimit: 0,
                bucketStart: Game.cpu.bucket,
                bucketEnd: Game.cpu.bucket,
                buckets: []
            };
        }
        if(telemetry.lastTick == Game.time)return;
        telemetry.lastTick = Game.time;
        telemetry.samples++;
        telemetry.sum += cpu;
        telemetry.min = Math.min(telemetry.min, cpu);
        telemetry.max = Math.max(telemetry.max, cpu);
        if(cpu > Game.cpu.limit)telemetry.overLimit++;
        telemetry.bucketEnd = Game.cpu.bucket;

        let id = Math.floor(Game.time / pro.longTermBucketTicks);
        let bucket = telemetry.buckets[telemetry.buckets.length - 1];
        if(!bucket || bucket.id != id){
            bucket = {id:id, samples:0, sum:0, max:0, overLimit:0};
            telemetry.buckets.push(bucket);
            // 一次裁到位。原来只 shift 一个：数组长度只会「push 到 N+1 再减回 N」，
            // 所以一旦它已经超长（比如历史上限从 100 调到 50 之前攒下的），就
            // 永远收敛不回上限。线上正卡在 100 桶（上限 50），多占约 4.7KB，
            // 而整份 Memory 每 tick 都要序列化一遍。
            if(telemetry.buckets.length > pro.longTermMaxBuckets){
                telemetry.buckets.splice(0, telemetry.buckets.length - pro.longTermMaxBuckets);
            }
        }
        bucket.samples++;
        bucket.sum += cpu;
        bucket.max = Math.max(bucket.max, cpu);
        if(cpu > Game.cpu.limit)bucket.overLimit++;
    },
    longTermSummary() {
        let telemetry = Memory.cpuTelemetry;
        if(!telemetry || !telemetry.samples)return {};
        let aggregate = count => {
            let samples = 0, sum = 0, max = 0, overLimit = 0;
            for(let index=telemetry.buckets.length-1;index>=0 && samples<count;index--){
                let bucket = telemetry.buckets[index];
                samples += bucket.samples;
                sum += bucket.sum;
                max = Math.max(max, bucket.max);
                overLimit += bucket.overLimit;
            }
            return {samples:samples, average:samples?sum/samples:0, max:max, overLimit:overLimit};
        };
        return {
            startTick: telemetry.startTick,
            samples: telemetry.samples,
            average: telemetry.sum / telemetry.samples,
            min: telemetry.min,
            max: telemetry.max,
            overLimit: telemetry.overLimit,
            bucketDelta: telemetry.bucketEnd - telemetry.bucketStart,
            last1000: aggregate(1000),
            last10000: aggregate(10000)
        };
    },
    recordProfile(profile) {
        if (!profile) return;
        let telemetry = Memory.cpuModuleTelemetry;
        if (!telemetry || telemetry.version != 1) {
            telemetry = Memory.cpuModuleTelemetry = {
                version: 1, startTick: Game.time, lastTick: 0, samples: 0,
                lastRoomPrune: 0, phases: {}, roles: {}, rooms: {}
            };
        }
        if (telemetry.lastTick == Game.time) return;
        telemetry.lastTick = Game.time;
        telemetry.samples++;
        let add = (target, key, value) => {
            if (typeof value != "number" || !Number.isFinite(value)) return;
            let item = target[key] = target[key] || {sum:0, max:0, samples:0};
            item.sum += value;
            item.max = Math.max(item.max, value);
            item.samples++;
            item.last = value;
        };
        for (let key of ["init", "registration", "commands", "rooms", "flagStrategies", "unitTasks", "optional", "afterWork"])
            add(telemetry.phases, key, profile[key]);
        for (let key in profile.unitRoles || {}) add(telemetry.roles, key, profile.unitRoles[key]);

        // Observer vision can make a different highway room visible every
        // profile tick. Persisting all of those one-shot timings bloats
        // Memory and makes the dashboard less useful. Owned rooms are always
        // visible and are the only rooms whose long-term management CPU is
        // actionable.
        for (let key in profile.roomDetails || {}) {
            let room = Game.rooms && Game.rooms[key];
            if (room && room.my) add(telemetry.rooms, key, profile.roomDetails[key]);
        }
        if (Game.time - (telemetry.lastRoomPrune || 0) >= 1000) {
            for (let key in telemetry.rooms) {
                let room = Game.rooms && Game.rooms[key];
                if (!room || !room.my) delete telemetry.rooms[key];
            }
            telemetry.lastRoomPrune = Game.time;
        }
    },
    profileSummary() {
        let telemetry = Memory.cpuModuleTelemetry;
        if (!telemetry || !telemetry.samples) return {};
        let summarize = source => {
            let output = {};
            for (let key in source) {
                let item = source[key];
                output[key] = {average:item.sum / item.samples, max:item.max, last:item.last, samples:item.samples};
            }
            return output;
        };
        return {
            startTick: telemetry.startTick,
            lastTick: telemetry.lastTick,
            samples: telemetry.samples,
            phases: summarize(telemetry.phases),
            roles: summarize(telemetry.roles),
            rooms: summarize(telemetry.rooms),
        };
    },
    renewAccountUnlock() {
        const hour = 60 * 60 * 1000;
        const day = 24 * hour;
        const threeDays = 3 * day;

        let diagnostic = Memory.cpuUnlockRenewal;
        if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic)) {
            diagnostic = Memory.cpuUnlockRenewal = {
                checkedAt: null,
                expiresAt: null,
                stock: 0,
                state: "idle",
                lastAttemptAt: null,
                lastSuccessAt: null,
                result: null
            };
        } else {
            // Keep this account-level note deliberately small and primitive-only.
            // In particular, never carry arbitrary values (such as credentials)
            // through this diagnostic object.
            for (let key in diagnostic) {
                if (key !== "checkedAt" && key !== "expiresAt" && key !== "stock" && key !== "state"
                    && key !== "lastAttemptAt" && key !== "lastSuccessAt" && key !== "result") delete diagnostic[key];
            }
            if (!Number.isFinite(diagnostic.checkedAt)) diagnostic.checkedAt = null;
            if (!Number.isFinite(diagnostic.expiresAt)) diagnostic.expiresAt = null;
            if (!Number.isFinite(diagnostic.stock) || diagnostic.stock < 0) diagnostic.stock = 0;
            if (!Number.isFinite(diagnostic.lastAttemptAt)) diagnostic.lastAttemptAt = null;
            if (!Number.isFinite(diagnostic.lastSuccessAt)) diagnostic.lastSuccessAt = null;
            if (!Number.isFinite(diagnostic.result) && diagnostic.result !== "exception" && diagnostic.result !== "unknown")
                diagnostic.result = null;
            const state = diagnostic.state;
            if (state !== "idle" && state !== "disabled" && state !== "wrong_shard" && state !== "unsupported"
                && state !== "pending" && state !== "subscription" && state !== "not_due" && state !== "no_stock"
                && state !== "cooldown" && state !== "retry_wait" && state !== "failed" && state !== "renewed")
                diagnostic.state = "idle";
        }

        if (!Game.shard || Game.shard.name !== "shard3" || Game.shard.ptr) {
            diagnostic.state = "wrong_shard";
            return diagnostic;
        }
        if (Memory.autoCpuUnlock === false) {
            if (diagnostic.state !== "pending") diagnostic.state = "disabled";
            return diagnostic;
        }

        const now = Date.now();
        if (!Number.isFinite(now)) {
            diagnostic.state = "unsupported";
            return diagnostic;
        }
        if (diagnostic.checkedAt !== null && now - diagnostic.checkedAt < hour) return diagnostic;

        // A persisted pending attempt means the process may have stopped after
        // the API accepted it but before its result was saved. Never risk charging
        // the shared account twice to resolve that ambiguity.
        if (diagnostic.state === "pending") return diagnostic;

        diagnostic.checkedAt = now;
        const cpu = Game.cpu;
        if (!cpu || typeof cpu.unlock !== "function" || typeof cpu.unlocked !== "boolean") {
            diagnostic.state = "unsupported";
            return diagnostic;
        }

        const resourceKey = typeof RESOURCE_CPU_UNLOCK !== "undefined" ? RESOURCE_CPU_UNLOCK : "cpuUnlock";
        const rawStock = Game.resources && Game.resources[resourceKey];
        const stock = typeof rawStock === "number" && Number.isFinite(rawStock) ? rawStock : 0;
        diagnostic.stock = Math.max(0, stock);

        const unlockTime = cpu.unlockedTime;
        const hasExpiry = typeof unlockTime === "number" && Number.isFinite(unlockTime);
        diagnostic.expiresAt = hasExpiry ? unlockTime : null;
        if (cpu.unlocked === true && !hasExpiry) {
            diagnostic.state = "subscription";
            return diagnostic;
        }

        const expired = cpu.unlocked === false && !hasExpiry;
        if (!expired && (!hasExpiry || unlockTime >= now + threeDays)) {
            diagnostic.state = "not_due";
            return diagnostic;
        }

        if (stock < 1) {
            diagnostic.state = "no_stock";
            return diagnostic;
        }

        if (diagnostic.lastSuccessAt !== null
            && (now < diagnostic.lastSuccessAt || now - diagnostic.lastSuccessAt < day)) {
            diagnostic.state = "cooldown";
            return diagnostic;
        }
        const retryDelay=diagnostic.result === "exception" || diagnostic.result === "unknown" ? day : hour;
        if (diagnostic.lastAttemptAt !== null
            && (now < diagnostic.lastAttemptAt || now - diagnostic.lastAttemptAt < retryDelay)) {
            diagnostic.state = "retry_wait";
            return diagnostic;
        }

        // Persist the lock before making the consumable API call. A reset between
        // this point and recording the return value leaves a conservative pending
        // record rather than allowing a duplicate purchase on the next tick.
        diagnostic.lastAttemptAt = now;
        diagnostic.state = "pending";
        diagnostic.result = null;

        let result;
        try {
            result = cpu.unlock();
        } catch (error) {
            diagnostic.state = "failed";
            diagnostic.result = "exception";
            return diagnostic;
        }

        const ok = typeof OK !== "undefined" ? OK : 0;
        diagnostic.result = typeof result === "number" && Number.isFinite(result) ? result : "unknown";
        if (result === ok) {
            diagnostic.lastSuccessAt = now;
            diagnostic.state = "renewed";
        } else {
            diagnostic.state = "failed";
        }
        return diagnostic;
    },
    show(){
        let output = cpuEcharts(Game.time, this.series(this.cpu), this.series(this.bucket));
        if (typeof console.logUnsafe == "function") console.logUnsafe(output);
        else Logger.log("CPU", "CPU samples: " + this.size + ", average: " + this.average(this.cpu, this.size).toFixed(2));
    },
    exec (){
        if (!this.shouldRun(this.sampleInterval)) return;
        this.cpu[this.cursor] = Game.cpu.getUsed();
        this.bucket[this.cursor] = Game.cpu.bucket;
        this.cursor = (this.cursor + 1) % this.maxSamples;
        this.size = Math.min(this.size + 1, this.maxSamples);
    }
}

global.HelperCpuUsed=pro;

// if(cpu15t.length==15){
//     let avg = 0;
//     let pow2 = 0;
//     let pow3 = 0;
//     let max = cpu15t[0]
//     let min = cpu15t[0]
//     for(let i=0;i<15;i++){
//         let num = cpu15t[i];
//         max = Math.max(max,num)
//         min = Math.min(min,num)
//         avg += num;
//         pow2 += num*num;
//         pow3 += num*num*num;
//     }
//     avg/=15
//     pow2/=15
//     pow3/=15
//     let sigma = Math.sqrt(pow2 - avg*avg)
//     let skew = (pow3 - 3*avg*sigma*sigma - avg*avg*avg)/(sigma*sigma*sigma)
//     log(max,min,avg,sigma,skew)
