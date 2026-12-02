# Simulation tests

`external/Screeps-Simulation` is pinned as a git submodule. The local engine
binary can be downloaded by its runner, or built with Rust (`cargo build
--release`) when a Rust toolchain is available.

The project uses plain `.sim.mjs` cases so it does not depend on Node's
TypeScript stripping:

```sh
./sim/run.sh
```

What the case does:

- `sim/build-plan-bot.cjs` injects `modules/strategy_outerInvaderPlan.js` into
  a small Screeps bundle;
- `sim/plan.sim.mjs` creates the E58S29 pair (pure 3RA + T1 hybrid) in a local
  room;
- the bot calls `OuterInvaderPlan.choose`, asserts the
  `boosted-hybrid-pair-kiter` result, capacity ≤ 2300 and RA/HEAL parts.

Generated `sim/fixtures/outer-plan-bot.js` is ignored; regenerate after changing
the plan module. The simulator runs locally and is not uploaded to Screeps.
