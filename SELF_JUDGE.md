# AgentPocket — self-judge vs the 8 DoraHacks criteria

Scored 2026-11-30, after the build, before submitting. Each criterion 1–5, judged honestly
against the strongest visible entries (AutoTasker Hub, x402-aevum, AevumAgentEscrow — all with
real testnet transactions). No numeric weights are published, so all 8 are treated as equal.

| # | Criterion | Score | Evidence |
|---|---|---|---|
| 1 | User experience & presentation | 3 | Dashboard built (fund via permit/approve, keys table with countdown, one-click revoke, payee registry, activity feed, plain-language errors, network switcher). **Not yet verified in a live browser with a wallet** — `vite build` passes, but no click-through has been run. |
| 2 | Demo clear & well-structured | 3 | `agent/demo-fork.mjs` runs the full flow end to end, exit 0, with both reverts shown live and tx hashes recorded (see README §On-chain evidence). **But it runs on a local fork, not the real testnet** — the criterion asks for verifiable on-chain activity, and fork hashes do not resolve on the explorer. |
| 3 | Comprehensive documentation | 4 | README (architecture, env vars, testnet addresses, reproduction steps, constraints, roadmap), DEMO.md (video script + live steps), DESIGN.md (rubric mapping). Missing only the real testnet addresses, which land after the faucet-funded deploy. |
| 4 | Innovation & originality | 4 | A session-key agent wallet is a distinct lane from the visible entries (x402 pay-per-request routers, job escrow). In-contract payee registry + autonomous rule-based payments are creative agentic mechanics, not a template checkout. |
| 5 | Technical quality & platform integration | 4 | Scoped session keys + spending limits + payee-registry identity; Shanghai-safe (opcode checker green); chunked logs; HTTPS polling; legacy txs; retries/idempotency/async confirmations; permit funding; 35 Foundry tests green (32 unit + 3 fork vs real tUSD8). Minus one: the reentrancy guard and safe-transfer helpers are hand-rolled, not the audited standard library (the library clone tripped an execution-risk check in the build workspace) — the guard is proven by a real reentrancy-attack test instead. |
| 6 | Real-world utility & market potential | 4 | Agents paying for APIs/data autonomously is a real, growing need; clear audience (agent builders, creators automating micro-payments); viable path (pocket fee + QDay mainnet builder program). |
| 7 | Safety, trust & controls | 5 | The entry's strongest criterion — it is the whole product. Least-privilege keys (cap, per-payment cap, expiry, allowlist), instant revocation, the agent never holds the owner's key, simulate-before-send, full on-chain event audit trail. Both edge cases are demonstrated live (cap revert, revoke revert). |
| 8 | Ecosystem contribution | 4 | MIT; modular (Pocket contract, agent runner, UI components are each reusable); starter kit credited in README + NOTICE. A standalone reusable SDK package would make this a 5 — roadmap item. |

**Average: 3.9 / 5.**

## Weakest criteria — what would fix them

Criteria **1 and 2 (both 3/5)** share one root cause: **no live testnet deployment yet**,
which needs the Discord faucet (a Heralt step — the deployer address is ready:
`0xA13CfD90E96FCD137ac4d53B5Cc69Ea8ac7eac5B`). Once funded:

- **Criterion 2 → 4/5:** deploy to the real testnet, re-run the demo flow there, and record the
  explorer-resolvable tx hashes in the README. The demo script already supports it (same
  steps, real RPC).
- **Criterion 1 → 4/5:** run the dashboard in a live browser against the deployed pocket with
  a real wallet (connect → fund via permit → create key → revoke), and fix whatever the
  click-through finds.

What was fixed in this build round (before calling it done): the demo's reproducibility —
`DEMO.md` now carries exact commands, expected outputs and the recorded fork hashes, and the
agent's tick order was fixed so a revoked key is reported as revoked (not hidden behind the
"already paid" idempotency skip). The fork demo exits 0 with both reverts decoding to their
named errors (`PerPaymentCapExceeded()`, `AlreadyRevoked()`).

## vs the visible competitors

- **AutoTasker Hub** (x402 router, real revenue on-chain): beats us on live evidence today;
  we beat it on the session-key/caps/revoke story, which is what criteria 5 and 7 name.
- **x402-aevum** (clean 402 flow, green tests): beats us on demo polish; we beat it on
  standing-wallet mechanics vs pay-per-request.
- **AevumAgentEscrow** (closest to agent payments, real end-to-end): beats us on live
  testnet evidence; we beat it on scope (a wallet, not a single-job escrow) and on safety
  controls.

Once the testnet deploy lands, the live-evidence gap closes and the session-key story is the
differentiator. Until then the honest scores above stand.
