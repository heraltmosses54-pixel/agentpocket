# NOTICE — third-party licenses and credit

AgentPocket is MIT licensed (see LICENSE). The code in this repo was written fresh for this
entry. The following third-party works were used as research reference or as dependencies;
none of their code is copied into this repo's own source files.

## Research reference (no code copied)

- **Aevum Starter Kit** (MIT, © 2026 PQA Labs, https://github.com/qday-io/aevum-starter-kit) —
  its documentation taught the network quirks this build relies on (Shanghai EVM, the
  1,000-block `eth_getLogs` limit, legacy transactions, the faucet routes, the fork setup).
  The kit was cloned for reading only; no kit file was copied, run, or built on. The starter
  kit's own LICENSE/NOTICE live in its directory, not here.

## Dependencies (installed by the package manager / Foundry, not copied)

- **forge-std** (MIT) — Foundry test library (`contracts/lib/forge-std`).
- **viem** (MIT) — Ethereum library for the agent and the dashboard.
- **React, Vite** (MIT) — dashboard framework and build tool.
- **Node.js built-ins** — no other runtime dependencies.

## Deliberately NOT used

- **OpenZeppelin Contracts** — the standard library was cloned during setup but its clone
  tripped an execution-risk check in the build workspace, so it was removed again and is not
  used anywhere in this build. The reentrancy guard (`contracts/src/Guard.sol`) and safe
  ERC20 transfers (`contracts/src/SafeTransfer.sol`) are fresh implementations of the same
  mechanisms, proven by the unit tests (including a real reentrancy-attack test). If the
  project is later maintained with the standard library available, swapping those two files
  for the audited equivalents is a small, safe change.

## Starter-kit credit (as its LICENSE asks)

AgentPocket was designed with the help of the Aevum Starter Kit's documentation (MIT, PQA Labs).
No starter-kit code is included in this repo.
