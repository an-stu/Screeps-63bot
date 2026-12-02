#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
node "$ROOT/sim/build-plan-bot.cjs"
export SCREEPS_SIM_BIN="${SCREEPS_SIM_BIN:-$HOME/.cache/screeps-sim/v0.1.0/linux-x64-gnu/bin/screeps-sim-linux-x64-gnu-0.1.0}"
cd "$ROOT/external/Screeps-Simulation"
node bin/screeps-sim.mjs test "$ROOT/sim/plan.sim.mjs" --verbose
