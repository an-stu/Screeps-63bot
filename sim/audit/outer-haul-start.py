"""Summarize one isolated vlab sk_lab.py run with a single remote room."""
import argparse
import json
from pathlib import Path


def rows(folder, name):
    with (folder / (name + ".jsonl")).open() as stream:
        for line in stream:
            yield json.loads(line)


def summarize(folder):
    config = json.loads((folder / "config.json").read_text())
    (target,) = config["targets"]
    remote = target["room"]
    start, ticks = config["start"], config["ticks"]
    carriers = set()
    paved = {}
    for sample in rows(folder, "mem"):
        carriers.update(name for name, task in sample["creeps"].items()
                        if task[0] == "outerHarvestEnergyCarrier" and task[2] == remote)
        for station in sample["rooms"].get(remote, {}).get("sources", {}).values():
            if station.get("road"):
                paved.setdefault(station["x"], sample["t"] - start)

    fleet, ids, docks, transfers = {}, set(), {}, []
    busy = harvested = cost = roads = 0
    seen = set()
    for frame in rows(folder, "frames"):
        t = frame["t"] - start
        if not 0 <= t < ticks:
            continue
        room = frame["r"]
        seen.add((t, room))
        if room == remote:
            for _, x, y, energy, _ in frame["containers"]:
                docks.setdefault(f"{x},{y}", t)
                busy += energy >= 1900
            harvested += sum(e[3] for e in frame["events"] if e[0] == 5 and e[3])
            roads = frame["roads"]
        for creep in frame["creeps"]:
            name, body = creep[0], creep[7]
            if name not in carriers:
                continue
            ids.add(creep[-1])
            if name not in fleet:
                cost += 100 * body.get("work", 0) + 50 * (body["move"] + body["carry"])
                fleet[name] = dict(spawn=t, body=body)
            if room == remote:
                fleet[name].setdefault("entered", t)
        if room == config["home"]:
            # EVENT_TRANSFER from fleet members. The single destination
            # in these runs is the home storage.
            transfers.extend((t, e[2], e[3]) for e in frame["events"]
                             if e[0] == 12 and e[1] in ids and e[3])
    if len(seen) != ticks * 2:
        raise ValueError("Expected a frame per tick for both home and mine")
    if len({dest for _, dest, _ in transfers}) > 1:
        raise ValueError("Check delivery destinations before counting warehouse energy")
    delivered = sum(amount for _, _, amount in transfers)
    return dict(run=folder.name, ticks=ticks, frames=len(seen), docks=docks,
                harvested=harvested, first_delivery=transfers[0][0] if transfers else None,
                delivered=delivered, carrier_cost=cost, after_carrier_cost=delivered-cost,
                roads=roads, paved=paved, almost_full_container_ticks=busy, fleet=fleet)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="+", type=Path)
    for run in parser.parse_args().runs:
        print(json.dumps(summarize(run), ensure_ascii=False))
