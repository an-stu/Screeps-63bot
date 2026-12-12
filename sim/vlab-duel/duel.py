"""Run a disposable copy of the vlab training world. Never edit the source snapshot."""

import argparse
import hashlib
import json
import os
import pathlib
import signal
import socket
import subprocess
import time

P = pathlib.Path
parser = argparse.ArgumentParser()
parser.add_argument("snapshot", type=P)
parser.add_argument("payload", type=P)
parser.add_argument(
    "scenario", choices=["a2", "a4", "r1", "r4", "w2", "hold2", "hold4"]
)
parser.add_argument("out", type=P)
parser.add_argument("--ticks", type=int, default=1300)
parser.add_argument("--port", type=int, default=23650)
parser.add_argument(
    "--save-at",
    type=int,
    help="save the first complete autosave at or after this relative tick",
)
parser.add_argument("--training", type=P, default=P.home() / "vlab-training")
parser.add_argument(
    "--rally",
    type=P,
    help="hold4 only: resume a fully boosted Swarm at its requested assembly tiles",
)
args = parser.parse_args()
home, target = "W8N6", "W8N8"
defense = args.scenario.startswith("hold")
for port in (args.port, args.port + 1):
    with socket.socket() as s:
        s.bind(("127.0.0.1", port))
out = args.out.resolve()
out.mkdir(mode=0o700)
server = args.snapshot.resolve().parent
train = args.training
db = json.loads((args.rally or args.snapshot).read_text())
cols = {c["name"]: c for c in db["collections"]}


def data(k):
    return cols[k]["data"]


def keep(k, f):
    rows = [o for o in data(k) if f(o)]
    for i, o in enumerate(rows, 1):
        o["$loki"] = i
    cols[k].update(
        data=rows,
        maxId=len(rows),
        idIndex=list(range(1, len(rows) + 1)),
        binaryIndices={},
    )


env = data("env")[0]["data"]
start = int(env["gameTime"])
env["tickRate"] = 25
for row in data("env"):
    for key in list(row["data"]):
        if key.startswith(("auth", "userOnline:", "roomVisual:")):
            del row["data"][key]
a, b = [
    next(u["_id"] for u in data("users") if u.get("username") == name)
    for name in ["TrainDelta", "OvermindBot"]
]
keep("users", lambda u: u["_id"] in (a, b, "2", "3"))
for u in data("users"):
    for key in ["email", "salt", "password", "authTouched"]:
        u.pop(key, None)
    if u["_id"] in (a, b):
        u.update(cpu=100, cpuAvailable=10000, active=10000)
for k in (
    "users.console",
    "users.tokens",
    "users.notifications",
    "users.intents",
    "rooms.intents",
):
    keep(k, lambda o: False)
keep("users.code", lambda o: o["user"] in (a, b))
our = json.loads(args.payload.read_text())["modules"]
adapter = json.loads((train / "63bot-private-modules.json").read_text())
for k in ["algo_wasm_PriorityQueue", "algo_wasm_priorityqueue"]:
    our[k] = adapter[k]
our["main_mount"] = our["main_mount"].replace(
    'global.WHO_AM_I = "an_w"', 'global.WHO_AM_I = "TrainDelta"'
)
om = (train / "overmind-main.js").read_bytes()
assert (
    hashlib.sha256(om).hexdigest()
    == "e78ad3c8e58a955163fc81adf6be1d584c881081a6b0a78156d519f202b5a4b8"
)
for code in data("users.code"):
    code["modules"] = our if code["user"] == a else {"main": om.decode()}
ma, mb = [json.loads(env["memory:" + uid]) for uid in (a, b)]
if args.rally:
    if args.scenario != "hold4":
        raise SystemExit("Only a Swarm may use a rally checkpoint")
    occupied = set()
    for o in data("rooms.objects"):
        if o["type"] != "creep" or o.get("user") != b:
            continue
        mem = mb["creeps"].get(o["name"], {})
        if not mem.get("swarm") or mem.get("overlord") != "destroyW8N6W8N8>destroy":
            continue
        x, y, room = mem["_go"]["state"][4:7]
        assert room != home and (x, y, room) not in occupied
        assert (
            all(p.get("boost", "").startswith("X") for p in o["body"])
            and len(o["body"]) == 50
        )
        terrain = next(t["terrain"] for t in data("rooms.terrain") if t["room"] == room)
        assert not int(terrain[50 * y + x]) & 1
        assert not any(
            v["room"] == room and v["x"] == x and v["y"] == y and v["type"] != "road"
            for v in data("rooms.objects")
        )
        occupied.add((x, y, room))
        o.update(x=x, y=y, room=room, interRoom=None, fatigue=0)
        del mem["_go"]
    assert len(occupied) == 4 and len({r for _, _, r in occupied}) == 1
    env["memory:" + b] = json.dumps(mb)
    print("rally", sorted(occupied), flush=True)
else:
    ma["flags"] = {}
    ma["cpuFeatures"].update(combat=True, visual=False)
    ma["trainingHome"] = home
    ma.pop("codeHealth", None)
    ma.pop("trainingSquad", None)
    name = "destroyW8N6W8N8"
    if defense:
        ma["rooms"][home]["meleeDefense"] = dict(
            enabled=True,
            safeZone=dict(minX=2, maxX=26, minY=5, maxY=26),
            retreat=[11, 14],
            sectors=dict(
                north=dict(post=[8, 8], tiles=[[x, 8] for x in range(3, 11)]),
                east=dict(post=[24, 20], tiles=[[24, y] for y in range(19, 22)]),
                south=dict(post=[16, 24], tiles=[[x, 24] for x in range(15, 18)]),
            ),
        )
        mb["flags"][name] = dict(colony=target, amount=1, persistent=True)
    else:
        mb["flags"].pop(name, None)
    keep("rooms.flags", lambda o: o["user"] == b and o["room"] != home)

    def flag(user, room, entry):
        row = dict(
            user=user,
            room=room,
            data=entry,
            _id=os.urandom(12).hex(),
            meta=dict(revision=0, created=int(time.time() * 1000), version=0),
        )
        data("rooms.flags").append(row)

    if defense:
        flag(
            b,
            home,
            name + "~1~" + ("1" if args.scenario == "hold4" else "4") + "~11~14",
        )
    else:
        flag(a, home, args.scenario + "~1~1~12~14")
        flag(a, target, "targetRoom~3~4~25~25")
    keep("rooms.flags", lambda o: True)

    def wanted(o):
        uid = o.get("user")
        if uid and uid not in (a, b, "2", "3"):
            return o["type"] == "controller"
        if o["type"] == "creep":
            if uid == a and ma["creeps"].get(o["name"], {}).get("role") in (
                "team",
                "meleeSentry",
            ):
                return False
            if (
                uid == b
                and mb["creeps"].get(o["name"], {}).get("overlord") == name + ">destroy"
            ):
                return False
        return True

    keep("rooms.objects", wanted)
    objs = data("rooms.objects")
    for uid, m in [(a, ma), (b, mb)]:
        names = {
            o["name"] for o in objs if o.get("user") == uid and o["type"] == "creep"
        }
        m["creeps"] = {n: c for n, c in m["creeps"].items() if n in names}
        for o in objs:
            if o.get("user") != uid:
                continue
            t = o["type"]
            if t == "spawn" and (o.get("spawning") or {}).get("name") not in names:
                o["spawning"] = None
            if t in ("tower", "spawn", "extension"):
                o["store"]["energy"] = o["storeCapacityResource"]["energy"]
            if t in ("storage", "terminal"):
                o["store"] = {"energy": 600000 if t == "storage" else 50000}
                o["store"].update(
                    {
                        x: 30000 if t == "storage" else 12000
                        for x in ("XUH2O", "XKHO2", "XZH2O", "XZHO2", "XLHO2", "XGHO2")
                    }
                )
            if t == "controller":
                assert not o.get("safeMode") and not o.get("safeModeAvailable")
        env["memory:" + uid] = json.dumps(m)
        assert sum(o["type"] == "tower" and o.get("user") == uid for o in objs) == 6
        assert sum(o["type"] == "spawn" and o.get("user") == uid for o in objs) == 3
    for o in objs:
        if o["type"] == "controller" and o.get("user") not in (a, b):
            o.pop("user", None)
            o["level"] = 0
(out / "db.json").write_text(json.dumps(db, ensure_ascii=False))
(out / "node_modules").symlink_to(server / "node_modules")
(out / "assets").mkdir()
(out / "mods.json").write_text(
    json.dumps(
        dict(
            mods=[
                str(server / "mods" / mod)
                for mod in ("screepsmod-nosteam.js", "screepsmod-shard-name.js")
            ]
            + [str(P(__file__).resolve().with_name("observe.js"))],
            bots={},
        )
    )
)
(out / ".screepsrc").write_text(
    f"""steam_api_key = local
port = {args.port}
host = 127.0.0.1
cli_port = {args.port+1}
cli_host = 127.0.0.1
runners_cnt = 1
runner_threads = 1
processors_cnt = 1
logdir = logs
modfile = mods.json
assetdir = assets
db = db.json
log_console = false
storage_disabled = false
restart_interval = 0
"""
)
(out / "match.json").write_text(
    json.dumps(
        dict(
            scenario=args.scenario,
            start=start,
            ticks=args.ticks,
            rally=bool(args.rally),
            payload=hashlib.sha256(args.payload.read_bytes()).hexdigest(),
            opponent=hashlib.sha256(om).hexdigest(),
        )
    )
)
print(out, args.scenario, start, flush=True)
with (out / "launcher.log").open("w") as log:
    child = subprocess.Popen(
        ["screeps", "start"],
        cwd=out,
        env={**os.environ, "SHARD_NAME": "shard2"},
        stdout=log,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    try:
        deadline = time.monotonic() + max(90, args.ticks * 1.5)
        path = out / "logs/engine_main.log"
        while time.monotonic() < deadline and child.poll() is None:
            time.sleep(0.3)
            if (out / "STOP").exists():
                break
            if path.exists():
                with path.open("rb") as stream:
                    stream.seek(max(0, path.stat().st_size - 400))
                    tail = stream.read().decode(errors="replace")
                ticks = [
                    int(l.split()[-1])
                    for l in tail.splitlines()
                    if "Game time set to" in l and l.split()[-1].isdigit()
                ]
                if args.save_at and ticks and ticks[-1] >= start + args.save_at:
                    # db.json may be in the middle of an autosave. Save only
                    # a complete document with a confirmed engine timestamp.
                    try:
                        raw = (out / "db.json").read_bytes()
                        save = json.loads(raw)
                        state = next(
                            c for c in save["collections"] if c["name"] == "env"
                        )
                        saved_tick = int(state["data"][0]["data"]["gameTime"])
                        if saved_tick >= start + args.save_at:
                            (out / "checkpoint.json").write_bytes(raw)
                            print("checkpoint", saved_tick, flush=True)
                            args.save_at = None
                    except (
                        json.JSONDecodeError,
                        UnicodeDecodeError,
                        FileNotFoundError,
                    ):
                        pass
                if ticks and ticks[-1] >= start + args.ticks:
                    print("done", ticks[-1], flush=True)
                    break
        else:
            raise SystemExit("check launcher and engine logs")
    finally:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGTERM)
            child.wait(timeout=12)
