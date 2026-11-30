# AgentPocket

**An AI agent wallet on Aevum testnet.** The owner funds a pocket with tUSD8 and gives an
agent a *scoped session key* — a spend cap, a per-payment cap, an expiry, and an allowlist of
payees. The agent pays for services autonomously inside those limits. The owner can revoke the
key in one click, and every payment is on-chain and auditable.

Entry for **Aevum Builder Challenge #1** (DoraHacks, QDay).
Deadline: **Fri Dec 11, 2026, 15:00 WIB**. Demo Day Dec 15 (top 5, live 3–5 min call).
Prizes: $1,500 USDT — 1st $800 / 2nd $500 / 3rd $200.

> **Status (2026-11-30):** contract + agent + dashboard are built and fully tested on a local
> fork of Aevum (35 Foundry tests green, end-to-end demo exit 0) — and **deployed LIVE on the
> Aevum testnet on 2026-11-30** (see [On-chain evidence](#on-chain-evidence)): pocket
> [`0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e`](https://explorer-test.qday.info/address/0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e),
> full live demo flow verified on testnet (`agent/demo-live.mjs`, exit 0). Dashboard builds and
> serves with the live pocket wired in (`web/.env.local`).

## The problem

AI agents need to pay for things — API calls, data feeds, small services — but giving an agent
your wallet key is reckless: a compromised key, a runaway loop, or a prompt-injection can drain
everything. Existing Aevum entries solve *pay-per-request* (x402 checkouts, escrow); none give
an agent a **standing wallet with least-privilege limits**.

AgentPocket is that wallet. The owner sets the blast radius in advance (cap, per-payment cap,
expiry, allowlist) and the contract enforces it on every payment. The agent never holds the
owner's key.

## Architecture

```
contracts/src/AgentPocket.sol   (fresh, authored for this entry)
  - deposit() / depositWithPermit()   owner funds the pocket (permit = EIP-2612, gasless approval)
  - createKey(agent, totalCap, perPaymentCap, expiry, payees[])  owner only
  - revokeKey(keyId)                  owner only, instant
  - pay(keyId, payee, amount, memo)   session-key agent only; enforces cap / per-payment cap /
                                      expiry / allowlist / not-revoked
  - withdraw(amount)                  owner only, unspent funds back
  - registerPayee(name, address)      in-contract name -> address mapping
  - events: PocketFunded, KeyCreated, KeyRevoked, AgentPaid, Withdrawn, PayeeRegistered
  - Shanghai-safe, storage-based reentrancy guard, safe ERC20 transfers (see Security)

agent/                          (Node + viem, fresh)
  - rules.json: [{ service, payee, amount, intervalSeconds, maxPayments }]
  - runner: poll loop; per due rule, reads key state on-chain, simulates, sends a legacy tx,
    waits for the receipt, logs the hash + explorer URL
  - idempotency: local ledger (ruleId + period -> txHash) so restarts never double-pay
  - retries with backoff; holds ONLY the session key, never the owner key

web/                            (Vite + React + viem, fresh)
  - dashboard: balance, keys with spent/remaining + expiry countdown, tx history via a
    chunked log reader (<=1,000 blocks per call), explorer links, revoke buttons
  - fund (approve or gasless permit), withdraw, key creation form, payee registry
  - network switcher: Aevum testnet / local fork; HTTPS polling (no WebSocket RPC)
```

## Quickstart

You need [Node 22+](https://nodejs.org), [pnpm](https://pnpm.io/installation) or npm, and
[Foundry](https://book.getfoundry.sh/getting-started/installation) (`foundryup`).

```bash
# Contracts: build, Shanghai-opcode check, unit tests, fork tests (real tUSD8, no funds needed)
cd contracts
forge build
node ../tools/check-shanghai.mjs out
forge test --no-match-path 'test/fork/*'
forge test --match-path 'test/fork/*' --fork-url aevum --evm-version shanghai

# End-to-end demo on a local copy of Aevum (fork chain 440050, port 8555)
anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8555
cd ../agent && npm install && node demo-fork.mjs

# Agent (needs a pocket + key; see agent/agent.config.example.json)
AGENT_PRIVATE_KEY=0x... node src/runner.mjs --config agent.config.json --once
AGENT_PRIVATE_KEY=0x... node src/runner.mjs --config agent.config.json --watch

# Web dashboard
cd ../web && npm install && npm run dev   # http://localhost:5173
```

## Network details

| | |
|---|---|
| Network | QDay Aevum Testnet |
| Chain ID | `44005` |
| RPC | `https://rpc-test.qday.info` (HTTPS only, no WebSocket) |
| Explorer | https://explorer-test.qday.info |
| Gas token | tQDAY (18 decimals), ~1 gwei |
| EVM version | **Shanghai** |
| tUSD8 | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483), 6 decimals, EIP-2612 `permit`, EIP-3009, EIP-712 domain `name: "tUSD8"`, `version: "2"` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

## Testnet deploy — DONE 2026-11-30

Deployer wallet (fresh, test-only): **`0xA13CfD90E96FCD137ac4d53B5Cc69Ea8ac7eac5B`**.
Its key is stored at `~/workspace/wallets/agentpocket-deployer.json` (600 perms, never committed,
never shared) — the address is all the faucet needs.

1. ✅ Faucet claimed 2026-11-30 14:03 WIB via Discord `/faucet` (QDay Discord, react ✅ in
   `#verify` first) — **1 tQDAY + 5 tUSD8** received. tQDAY tx
   [`0x9f04dc2043c29d8a8b1c2a2f2fcb3b1527bb684418cf509b1b6d2aef40510189`](https://explorer-test.qday.info/tx/0x9f04dc2043c29d8a8b1c2a2f2fcb3b1527bb684418cf509b1b6d2aef40510189),
   tUSD8 tx
   [`0x69884bc042b69205b7c9a2ef004d9b34ba7ac31a6bd85e127c8e5890cfe8f5`](https://explorer-test.qday.info/tx/0x69884bc042b69205b7c9a2ef004d9b34ba7ac31a6bd85e127c8e5890cfe8f5).
   Balance verified on-chain before deploying: 1.0000 tQDAY, 5 tUSD8.
2. Import the deployer key into Foundry's keystore (once):
   `cast wallet import aevum-deployer --interactive`
   (the live deploy was run with `--private-key` from the wallet file instead; same key.)
3. ✅ Deployed 2026-11-30:
   `cd contracts && forge script script/Deploy.s.sol --rpc-url aevum --broadcast --legacy --account aevum-deployer`
   → AgentPocket at
   **`0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e`** (block 4,499,524), deploy tx
   [`0x28b97063cf5fd84ff2aa984bec6dedced7127c36d025dfcefbda40a0871967a5`](https://explorer-test.qday.info/tx/0x28b97063cf5fd84ff2aa984bec6dedced7127c36d025dfcefbda40a0871967a5),
   gas 1,739,600 @ 1 gwei ≈ 0.00174 tQDAY. Owner = deployer.
4. ✅ `VITE_POCKET_ADDRESS=0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e` and
   `VITE_DEPLOY_BLOCK=4499524` set in `web/.env.local`; `npm run build` passes and the
   dashboard serves the live pocket. Agent + dashboard run against the real testnet.

## On-chain evidence

**Live testnet (2026-11-30, `agent/demo-live.mjs`, exit 0)** — full flow on the real Aevum
testnet (chain 44005), real tUSD8, all hashes resolvable on
https://explorer-test.qday.info. Full run in `agent/demo-live-summary.json`.

| Step | Evidence |
|---|---|
| Pocket deployed | [`0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e`](https://explorer-test.qday.info/address/0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e) (block 4,499,524) |
| Deploy tx | [`0x28b97063cf5fd84ff2aa984bec6dedced7127c36d025dfcefbda40a0871967a5`](https://explorer-test.qday.info/tx/0x28b97063cf5fd84ff2aa984bec6dedced7127c36d025dfcefbda40a0871967a5) |
| Agent wallet funded 0.05 tQDAY (gas) | [`0x19c8202109462f37145ec23138d9270eb4d1e1cab324527c278e0c6fcd139a21`](https://explorer-test.qday.info/tx/0x19c8202109462f37145ec23138d9270eb4d1e1cab324527c278e0c6fcd139a21) |
| Owner deposits 2 tUSD8 | [`0xaa4ac456754d08199b27b9befc36ae7c55c92655d7a780e534779a45a87ed9ae`](https://explorer-test.qday.info/tx/0xaa4ac456754d08199b27b9befc36ae7c55c92655d7a780e534779a45a87ed9ae) |
| Payee registered (weather-data-feed) | [`0x3140e74d6e59ddcaac10b2861fd4f1aaa70a05f27fdc5e660917af31eb7164a8`](https://explorer-test.qday.info/tx/0x3140e74d6e59ddcaac10b2861fd4f1aaa70a05f27fdc5e660917af31eb7164a8) |
| Key #1 created (cap 1, per-payment 0.10, 24h) | [`0x18d3b81cb8f64297d4943bfec32de9a63546ae3be42694134fc18d6ac64cda3e`](https://explorer-test.qday.info/tx/0x18d3b81cb8f64297d4943bfec32de9a63546ae3be42694134fc18d6ac64cda3e) |
| Agent pays 0.10 for weather-data-feed | [`0x7e44a51b89ed7e837144cbbf781dd0257fe4151f6c04841ae541ca171ba1bcd0`](https://explorer-test.qday.info/tx/0x7e44a51b89ed7e837144cbbf781dd0257fe4151f6c04841ae541ca171ba1bcd0) |
| Agent tries 2.00 | **reverts `PerPaymentCapExceeded()`** |
| Owner revokes key #1 | [`0x7ed1ed090611d3e8a3488deabe3ceb97b01ff8717fd06078bbe0a8813e292588`](https://explorer-test.qday.info/tx/0x7ed1ed090611d3e8a3488deabe3ceb97b01ff8717fd06078bbe0a8813e292588) |
| Agent's next tick | skips: `key 1 not usable (revoked)` |
| Agent pays after revoke | **reverts `AlreadyRevoked()`** |

Demo agent: `0x81B7A812b1a8de37b5FaCB6D5BA5a084129c9466` (fresh throwaway, funded 0.05 tQDAY
for gas). Demo payee: `0x1F77a00f384EBEeb591200505DcfB142C5336335`. Pocket still holds
1.9 tUSD8 after the demo (2 deposited − 0.10 paid); key #1 is revoked, as the demo
intended — a fresh key can be created from the dashboard for the demo video.

**Local fork demo (2026-11-30, `agent/demo-fork.mjs`, exit 0)** — full flow on a local copy of
Aevum (chain 440050), real tUSD8 state:

| Step | Evidence |
|---|---|
| Pocket deployed | `0x9a9f2ccfde556a7e9ff0848998aa4a0cfd8863ae` |
| Owner deposits 10 tUSD8 | tx `0xbc3d9b3a…` (see `agent/demo-ledger.json` for the full run) |
| Key #1 created (cap 1, per-payment 0.10, 24h) | tx `0x2b2b2c0b…` |
| Agent pays 0.10 for weather-data-feed | tx `0xc2efb9beaf8b15603b80c0b6f9102fdd562838812ccfaaf61d64d66369f45c27` |
| Agent tries 2.00 | **reverts `PerPaymentCapExceeded()`** |
| Owner revokes key #1 | tx `0x8bf693d6747aa6b9f039fb01dca6ffabdd4f329b6f534042c04c70b3eef5f947` |
| Agent's next tick | skips: `key 1 not usable (revoked)` |
| Agent pays after revoke | **reverts `AlreadyRevoked()`** |

These hashes are fork transactions — they do not resolve on the public explorer (the explorer
does not index the local fork). The same flow on the real testnet is in the live table above
(`agent/demo-live.mjs`, exit 0), with resolvable hashes.

## Agent

Config (`agent/agent.config.json`, see `agent.config.example.json`):

| Field | Meaning |
|---|---|
| `rpcUrl` / `chainId` | Aevum testnet (`44005`) or the local fork (`440050`) |
| `pocketAddress` | Deployed AgentPocket |
| `keyId` | The session key the agent holds (default, overridable per rule) |
| `rulesPath` / `ledgerPath` | Rules file and idempotency ledger |
| `pollIntervalMs` | `--watch` tick interval (default 60,000) |

Rules (`agent/rules.json`): one entry per service — `id`, `service`, `payee`, `amount`
(smallest units, string), `intervalSeconds`, `maxPayments`, `memo`, `keyId`.

The agent key comes from the environment only: `AGENT_PRIVATE_KEY`. It is the **session key's**
key, never the owner's. The runner checks key state on-chain before every payment, simulates
before sending, sends legacy (type 0) transactions, waits for receipts, and records every
payment in the ledger so a restart never double-pays a period.

## Web dashboard

Env (`web/.env.local`, see `web/.env.example`):

| Variable | Meaning |
|---|---|
| `VITE_POCKET_ADDRESS` | Deployed AgentPocket |
| `VITE_DEPLOY_BLOCK` | Block the pocket was deployed at (activity scan starts here) |

`npm run dev` serves the dashboard. Connect with MetaMask/Rabby; the header switches between
Aevum testnet and the local fork. The dashboard never sees the owner's key — it only signs what
the connected wallet approves.

## Security model

- **Least privilege:** a session key can only pay its allowlisted payees, up to its per-payment
  cap and total cap, before its expiry. Nothing else.
- **Instant revocation:** `revokeKey` takes effect in one transaction; the agent's next tick
  reads the revoked state on-chain and skips.
- **The agent never holds the owner's key.** The owner key only ever signs funding/key/revoke/
  withdraw transactions from the owner's own wallet.
- **Reentrancy guard + safe ERC20 transfers** are implemented fresh in `contracts/src/Guard.sol`
  and `contracts/src/SafeTransfer.sol` (same mechanisms as the standard library). They are
  hand-rolled because the standard library clone tripped an execution-risk check in the build
  workspace; the guard is proven by `test_reentrancyBlocked` (a malicious token that calls back
  into `pay()` mid-transfer) and the transfer helpers by tests with false-returning and
  no-return (USDT-style) tokens.
- **Simulate before send:** the agent simulates every payment; a revert means "do not send".
- **Audit trail:** every funding, key, payment, revoke and withdrawal is an on-chain event,
  readable in ≤1,000-block chunks.

## Constraints (Aevum quirks, all handled)

- Shanghai EVM only — `evm_version = "shanghai"` in `foundry.toml`, plus
  `tools/check-shanghai.mjs` which fails the build on Cancun-only opcodes (it strips the solc
  metadata trailer first, so it never false-positives on hash bytes).
- `eth_getLogs` max 1,000 blocks — `getLogsChunked` in the agent and the dashboard.
- No WebSocket RPC — HTTPS polling everywhere.
- Legacy (type 0) transactions for scripts and the agent.
- Explorer contract verification is not working — the README carries addresses + the exact
  commit instead.
- ERC-8004 registry is in internal testing, not open for this challenge — the payee
  name-to-address mapping lives in our own contract instead.

## Roadmap

- **Now:** faucet-funded testnet deploy → live demo txs → demo video → submit (Dec 11).
- **Next:** pocket fee (a small % the owner opts into, funding the service), multi-token pockets,
  a reusable agent SDK package (the runner as an npm module), and the QDay mainnet builder
  program (Feb mainnet).
- **Business model:** agents paying for APIs/data autonomously is a real, growing need; a
  pocket fee on volume + mainnet program placement is the path. Audience: agent builders,
  creators automating micro-payments, small shops automating supplier payments.

## Repo layout

```
contracts/            Foundry project (AgentPocket, mocks, unit + fork tests, deploy script)
agent/                Node + viem agent runner, rules, fork demo
web/                  Vite + React + viem dashboard
tools/                Shanghai-opcode checker
DESIGN.md             Design doc + judging-criteria mapping (in the parent repo dir)
DEMO.md               Demo video script + live demo steps
SELF_JUDGE.md         Self-judge vs all 8 criteria
NOTICE.md             Third-party licenses and credit
```

## Licenses and credit

MIT — see [LICENSE](LICENSE). This repo is built fresh for AgentPocket; the Aevum Starter Kit
(MIT, PQA Labs) was used as **research reference only** (its docs taught the network quirks:
Shanghai, the 1,000-block log limit, legacy txs, the faucet routes) — no kit code is copied
into this repo. See [NOTICE.md](NOTICE.md).
