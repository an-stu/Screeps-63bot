"""Verify two-player server results from the recorder, without reading account data."""

import argparse
from collections import Counter
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument(
    "scenario", choices=["r1", "a2", "w2", "a4", "r4", "hold2", "hold4"]
)
parser.add_argument("out", type=Path)
args = parser.parse_args()
scenario, out = args.scenario, args.out
match = json.loads((out / "match.json").read_text())
if match["scenario"] != scenario:
    raise SystemExit("Scenario does not match recording")
rally = bool(match.get("rally"))


def read(name):
    path = out / (name + ".jsonl")
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line]


frames, status, errors, opponent = map(read, ("frames", "status", "errors", "opponent"))
if not frames or not status:
    raise SystemExit("Missing room or player observations")
start = frames[0]["tick"]
home, target = "W8N6", "W8N8"
hold = scenario.startswith("hold")
expected = int(scenario[-1])
ours = {n: role for s in status for n, role, _ in s["teams"]}
attackers, spawned, tower_hits, damage = set(), set(), 0, 0
first_squad = set()
sentry_hits = 0
deaths = {}
seen_by_id = {}
losses = Counter()
first = {}
boosted_here = set()
minimum_hp = {}
by_room = {home: [], target: []}


def mark(key, tick):
    first.setdefault(key, tick - start)


for f in frames:
    tick, room = f["tick"], f["room"]
    if room in by_room:
        by_room[room].append(f)
    for name, x, y, hp, boost, spawning, actions, uid in f["units"]:
        seen_by_id[uid] = name
        if boost == 50 and ours.get(name) == "meleeSentry":
            mark("sentryBoosted", tick)
        attacking = (
            name.startswith(("zergling_", "transfuser_"))
            if hold
            else ours.get(name) == "team"
        )
        if not attacking:
            continue
        if spawning:
            spawned.add(uid)
        if room == (home if hold else target):
            if not hold or name.startswith("zergling_"):
                attackers.add(uid)
            mark("entered", tick)
            if boost == 50:
                boosted_here.add(uid)
                if len(first_squad) < expected:
                    first_squad.add(uid)
            minimum_hp[uid] = min(hp, minimum_hp.get(uid, hp))
    if room != (home if hold else target):
        continue
    tower_hits += sum(bool(t[4]) for t in f["towers"])
    for event in f["events"]:
        if event["event"] == 2:
            losses[event["data"]["type"]] += 1
            if event["objectId"] in first_squad:
                deaths[event["objectId"]] = tick - start
        if (
            event["event"] == 1
            and ours.get(seen_by_id.get(event["objectId"])) == "meleeSentry"
        ):
            sentry_hits += 1
            mark("sentryHit", tick)
        if (
            event["event"] == 1
            and event["objectId"] in attackers
            and event["data"]["damage"] > 0
        ):
            damage += event["data"]["damage"]
            mark("firstHit", tick)
    if not f["towers"]:
        mark("towersDown", tick)
    if not f["spawns"]:
        mark("spawnsDown", tick)

if not all(by_room.values()):
    raise SystemExit("Missing observations for a base")
last = min(by_room[r][-1]["tick"] for r in by_room)
deployed = boosted_here if rally else boosted_here & spawned


def core(f):
    return len(f["towers"]) == 6 and len(f["spawns"]) == 3 and len(f["cores"]) == 2


checks = {
    "versions": len({s["version"] for s in status if s.get("version")}) == 1,
    "start": match["start"] == start,
    "errors": not errors
    and not any(s.get("errors") for s in status)
    and not any((s.get("lastError") or 0) >= start for s in opponent),
    "coverage": all(
        [f["tick"] for f in fs if f["tick"] <= last] == list(range(start, last + 1))
        for fs in by_room.values()
    )
    and len(status) >= last - start + 1
    and len(opponent) >= last - start + 1,
    "initial": all(core(fs[0]) for fs in by_room.values()),
    "noSafeMode": not any(f["safe"] for f in frames),
    "home": all(core(f) for f in by_room[home]),
    "contact": len(deployed) >= expected and damage > 0 and tower_hits > 0,
}
if hold:
    fallen = attackers & first_squad & deployed & deaths.keys()
    checks["repelled"] = len(fallen) >= expected // 2 and not any(
        u[-1] in attackers for f in by_room[home][-50:] for u in f["units"]
    )
else:
    checks["breached"] = len(by_room[target]) >= 50 and all(
        not f["spawns"] and not f["towers"] for f in by_room[target][-50:]
    )
    checks["survived"] = (
        len(first_squad & deployed & {u[-1] for u in by_room[target][-1]["units"]})
        == expected
    )
result = dict(
    scenario=scenario,
    versions=sorted({s["version"] for s in status if s.get("version")}),
    start=start,
    ticks=last - start + 1,
    payload=match.get("payload"),
    opponent=match.get("opponent"),
    attackUnitDeaths=sorted(t for uid, t in deaths.items() if uid in attackers),
    supportDeaths=sorted(t for uid, t in deaths.items() if uid not in attackers),
    sentryHits=sentry_hits,
    homeCore=dict(
        towers=len(by_room[home][-1]["towers"]),
        spawns=len(by_room[home][-1]["spawns"]),
        stores=len(by_room[home][-1]["cores"]),
    ),
    first=first,
    fullBoostInTarget=len(deployed),
    rally=rally,
    lowestAttackUnitHP=min(minimum_hp.values(), default=None),
    towerShots=tower_hits,
    attackDamage=damage,
    lossesInTarget=dict(losses),
    failed=[k for k, v in checks.items() if not v],
)
print(json.dumps(result, ensure_ascii=False))
if not all(checks.values()):
    raise SystemExit(1)
