# External tools (git submodules)

These repositories are development/operations tools. They are **not** included
in `deploy/core-payload.json` and never run inside the Screeps VM.

## Screeps-Simulation

- Upstream: https://github.com/KurohaneKaoruko/Screeps-Simulation
- License: **ISC** — can be used as a development/test dependency.
- Pinned commit: `47c0cc811c9113a75c2b1ccdc3b52c58b0a87af2`
- Local use:
  ```sh
  cd external/Screeps-Simulation
  cargo build --release
  node bin/screeps-sim.mjs doctor
  ```
  Node must support `.sim.mjs`/`.sim.js`; this checkout's `.sim.ts` loader
  requires a Node with native TS stripping (the current WSL Node may reject it,
  so project simulations use plain `.sim.mjs`).

## ScreepsDashboard

- Upstream: https://github.com/KurohaneKaoruko/ScreepsDashboard
- License: **GPL-3.0** — keep it as an external referenced application.
  Do not copy its source into `modules/` or the deployed Screeps payload.
- Pinned commit: `3da5585fdecbe836a3f9a04b407d4b7e7e609059`
- It is a React/Tauri web/desktop dashboard; it cannot execute inside the
  Screeps runtime (no DOM). Use it independently with its own token/login.
- The in-game equivalent is our own `modules/helper_roomPanel.js`
  (`panel("ROOM")`), which draws a native RoomVisual summary.

## Clone

```sh
git clone --recurse-submodules https://github.com/an-stu/Screeps-63bot.git
```

If the parent repository is already cloned:

```sh
git submodule update --init --recursive
```
