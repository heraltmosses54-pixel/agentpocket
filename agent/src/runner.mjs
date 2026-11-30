// AgentPocket agent runner.
//
// The agent holds ONLY a scoped session key — never the owner's key. On each tick it
// checks every rule, and for each due rule it:
//   1. reads the key state on-chain (usable? cap left? expiry? payee allowlisted?),
//   2. checks the local idempotency ledger (rule + period) so restarts never double-pay,
//   3. simulates the pay() call first (a revert here means "do not send"),
//   4. sends a legacy (type 0) transaction and waits for the receipt,
//   5. records the tx hash in the ledger and logs the explorer URL.
//
// Usage:
//   AGENT_PRIVATE_KEY=0x... node src/runner.mjs --config agent.config.json --once
//   AGENT_PRIVATE_KEY=0x... node src/runner.mjs --config agent.config.json --watch
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbiItem } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pocketAbi } from "./abi.mjs";
import { AEVUM_CHAIN_ID, AEVUM_FORK_CHAIN_ID, AEVUM_RPC, FORK_RPC, txUrl } from "./aevum.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString();
const log = (...args) => console.log(`[${stamp()}]`, ...args);

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadLedger(path) {
  if (!existsSync(path)) return { payments: {} };
  try {
    return loadJson(path);
  } catch {
    return { payments: {} };
  }
}

function saveLedger(path, ledger) {
  writeFileSync(path, JSON.stringify(ledger, null, 2) + "\n");
}

// A rule fires at most once per period bucket: period = floor(now / intervalSeconds).
function periodOf(rule, nowSeconds) {
  return Math.floor(nowSeconds / rule.intervalSeconds);
}

async function attemptRule({ publicClient, walletClient, pocket, rule, ledger, ledgerPath }) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const period = periodOf(rule, nowSeconds);
  const ledgerKey = `${rule.id}:${period}`;
  const keyId = BigInt(rule.keyId);
  const amount = BigInt(rule.amount);

  // 1. On-chain key-state checks first — the contract is the source of truth, and a
  //    revoked/expired key should be reported as such (not hidden behind "already paid").
  const [usable, reason] = await publicClient.readContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "keyStatus",
    args: [keyId],
  });
  if (!usable) {
    log(`rule ${rule.id}: key ${rule.keyId} not usable (${reason}), skipping`);
    return "skipped";
  }
  const allowed = await publicClient.readContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "isPayeeAllowed",
    args: [keyId, rule.payee],
  });
  if (!allowed) {
    log(`rule ${rule.id}: payee ${rule.payee} is not on the key allowlist, skipping`);
    return "skipped";
  }
  const remaining = await publicClient.readContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "remainingCap",
    args: [keyId],
  });
  if (remaining < amount) {
    log(`rule ${rule.id}: remaining cap ${remaining} < amount ${amount}, skipping`);
    return "skipped";
  }
  const balance = await publicClient.readContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "pocketBalance",
  });
  if (balance < amount) {
    log(`rule ${rule.id}: pocket balance ${balance} < amount ${amount}, skipping`);
    return "skipped";
  }

  // 2. Idempotency: one payment per rule per period, so restarts never double-pay.
  if (ledger.payments[ledgerKey]) {
    log(`rule ${rule.id}: already paid this period (${ledgerKey}), skipping`);
    return "skipped";
  }
  if ((ledger.payments[rule.id]?.count ?? 0) >= (rule.maxPayments ?? Infinity)) {
    log(`rule ${rule.id}: maxPayments reached, skipping`);
    return "skipped";
  }

  // 3. Simulate first — a revert here means "do not send".
  const { request } = await publicClient.simulateContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "pay",
    args: [keyId, rule.payee, amount, rule.memo ?? rule.service],
    account: walletClient.account,
  });

  // 4. Send (legacy tx — Aevum's safest choice) and wait for the receipt.
  const hash = await walletClient.writeContract({ ...request, type: "legacy" });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`tx ${hash} reverted on-chain`);
  }

  // 5. Record in the ledger so a restart never double-pays this period.
  ledger.payments[ledgerKey] = {
    txHash: hash,
    blockNumber: receipt.blockNumber.toString(),
    amount: amount.toString(),
    paidAt: new Date().toISOString(),
    service: rule.service,
  };
  ledger.payments[rule.id] = {
    ...(ledger.payments[rule.id] ?? {}),
    count: (ledger.payments[rule.id]?.count ?? 0) + 1,
  };
  saveLedger(ledgerPath, ledger);
  log(`rule ${rule.id}: paid ${amount} to ${rule.payee} (${rule.service}) — ${txUrl(hash)}`);
  return "paid";
}

async function runOnce(config) {
  const chainId = config.chainId;
  const chain = {
    id: chainId,
    name: chainId === AEVUM_FORK_CHAIN_ID ? "Aevum fork (local)" : "QDay Aevum Testnet",
    nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
    testnet: true,
  };
  const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) });
  const account = privateKeyToAccount(config.agentPrivateKey);
  const walletClient = createWalletClient({ account, chain, transport: http(config.rpcUrl) });
  const rules = loadJson(config.rulesPath);
  const ledger = loadLedger(config.ledgerPath);
  log(`agent ${account.address} on chain ${chainId}, pocket ${config.pocketAddress}`);
  const results = {};
  for (const rule of rules) {
    // Retries with backoff for transient RPC errors only — a contract revert is final.
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        results[rule.id] = await attemptRule({
          publicClient,
          walletClient,
          pocket: config.pocketAddress,
          rule: { ...rule, keyId: rule.keyId ?? config.keyId },
          ledger,
          ledgerPath: config.ledgerPath,
        });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        const msg = String(err?.message ?? err);
        if (/revert|PerPaymentCap|TotalCap|KeyRevoked|KeyExpired|PayeeNotAllowed|NotKeyAgent/i.test(msg)) {
          log(`rule ${rule.id}: contract refused the payment (${msg.split("\n")[0]}), not retrying`);
          results[rule.id] = "refused";
          lastError = null;
          break;
        }
        log(`rule ${rule.id}: attempt ${attempt} failed (${msg.split("\n")[0]}), retrying...`);
        await sleep(1000 * attempt);
      }
    }
    if (lastError) {
      log(`rule ${rule.id}: failed after retries: ${String(lastError.message ?? lastError).split("\n")[0]}`);
      results[rule.id] = "error";
    }
  }
  return results;
}

function parseArgs(argv) {
  const args = { config: "agent.config.json", once: false, watch: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--config") args.config = argv[++i];
    else if (argv[i] === "--once") args.once = true;
    else if (argv[i] === "--watch") args.watch = true;
  }
  return args;
}

const isMain = process.argv[1]?.endsWith("runner.mjs");
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const raw = loadJson(args.config);
  const config = {
    rpcUrl: raw.rpcUrl ?? (raw.chainId === AEVUM_FORK_CHAIN_ID ? FORK_RPC : AEVUM_RPC),
    chainId: raw.chainId ?? AEVUM_CHAIN_ID,
    pocketAddress: raw.pocketAddress,
    keyId: raw.keyId,
    rulesPath: raw.rulesPath ?? "rules.json",
    ledgerPath: raw.ledgerPath ?? "ledger.json",
    agentPrivateKey: process.env.AGENT_PRIVATE_KEY,
  };
  if (!config.pocketAddress) throw new Error("config is missing pocketAddress");
  if (!config.agentPrivateKey) throw new Error("set AGENT_PRIVATE_KEY (the session-key agent's key, never the owner's)");
  if (args.watch) {
    const intervalMs = raw.pollIntervalMs ?? 60_000;
    log(`watching every ${intervalMs}ms (Ctrl+C to stop)`);
    for (;;) {
      await runOnce(config).catch((e) => log("tick failed:", String(e?.message ?? e).split("\n")[0]));
      await sleep(intervalMs);
    }
  } else {
    const results = await runOnce(config);
    log("done:", JSON.stringify(results));
  }
}

export { runOnce };
