# AgentPocket — demo script (3–5 min)

For the Aevum Builder Challenge Demo Day (top 5, live call) and the submission video.
Run the fork demo first (`agent/demo-fork.mjs`, see below) so every beat is rehearsed with
real transactions; on the real testnet the same steps produce explorer-resolvable hashes.

## The pitch (30 seconds)

"AI agents need to pay for things — data, APIs, small services. But handing an agent your
wallet key is reckless: one compromised key or one runaway loop drains everything. AgentPocket
is an AI agent wallet with least-privilege limits built in. The owner funds a pocket and gives
the agent a scoped session key — a spend cap, a per-payment cap, an expiry, and an allowlist.
The agent pays on its own inside those limits, and the owner can revoke the key in one click.
Every payment is on-chain and auditable."

## Walkthrough beats (one line each — show the dashboard + the terminal)

1. **The pocket (30s):** dashboard shows the pocket funded with 10 tUSD8. "The owner funds it
   once — with a gasless permit approval, no separate approve transaction."
2. **The key (45s):** create a session key for the agent — cap 1 tUSD8, per-payment cap 0.10,
   24-hour expiry, allowlist: the weather-data feed. "The agent can only ever pay this feed,
   ten cents at a time, for one day."
3. **The agent pays (45s):** the agent's rule fires; it checks the key on-chain, simulates,
   sends. Show the payment tx on the explorer and the feed's balance going up by 0.10.
   "No human in the loop — the agent decided, the contract enforced."
4. **The guard rails (60s, the core of the demo):**
   - The agent tries a 2.00 payment → the transaction **reverts `PerPaymentCapExceeded()`**.
     "The cap is enforced by the contract, not by trusting the agent."
   - The owner revokes the key in one click → the agent's next tick skips with
     `key 1 not usable (revoked)`, and a direct payment **reverts `AlreadyRevoked()`**.
     "One click, and the agent can't spend another cent."
5. **The audit trail (30s):** the activity feed — every funding, key, payment and revoke as an
   on-chain event with explorer links. "Everything the agent did is right here, verifiable."
6. **Close (15s):** "AgentPocket: agents that pay for themselves, inside limits you set.
   Next: mainnet, multi-token pockets, and a reusable agent SDK."

## Live fork demo (rehearsal — exact commands, exit 0)

```bash
# terminal 1: local copy of Aevum (chain 440050)
anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8555

# terminal 2: the whole flow, end to end
cd agent && npm install && node demo-fork.mjs
```

Expected output (latest run 2026-11-30): pocket `0x9a9f2ccfde556a7e9ff0848998aa4a0cfd8863ae`;
agent pays 0.10, tx `0xc2efb9beaf8b15603b80c0b6f9102fdd562838812ccfaaf61d64d66369f45c27`;
over-cap pay reverts `PerPaymentCapExceeded()`; revoke tx
`0x8bf693d6747aa6b9f039fb01dca6ffabdd4f329b6f534042c04c70b3eef5f947`;
pay-after-revoke reverts `AlreadyRevoked()`.

Note: these are fork transactions — they do not resolve on the public explorer (it does not
index the local fork). On the real testnet, run the same steps with the deployed pocket and
the hashes will resolve at `https://explorer-test.qday.info/tx/<hash>`.

## Live testnet demo — DONE 2026-11-30 (`agent/demo-live.mjs`, exit 0)

Pocket `0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e` (block 4,499,524). Re-run the same flow
any time with:

```bash
cd agent && node demo-live.mjs   # uses the deployed pocket; reads the owner key from the wallet file
```

For a manual run instead:

```bash
cd ../web && npm install && npm run dev   # VITE_POCKET_ADDRESS / VITE_DEPLOY_BLOCK already set in web/.env.local
# in another terminal:
cd ../agent && AGENT_PRIVATE_KEY=0x... node src/runner.mjs --config agent.config.json --once
```
