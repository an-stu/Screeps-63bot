#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
node "$ROOT/sim/build-plan-bot.cjs"
cd "$ROOT/external/Screeps-Simulation"
node bin/screeps-sim.mjs test "$ROOT/sim/plan.sim.mjs"
