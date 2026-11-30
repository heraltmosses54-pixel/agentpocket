// AgentPocket LIVE demo on the real Aevum testnet (chain 44005).
//
// Run: node demo-live.mjs   (from agent/)
// Owner key is read from the deployer wallet file — never printed.
// The pocket is already deployed (see README); this script funds it, creates a
// session key, pays through the agent runner, proves the cap + revoke guards,
// and writes every real tx hash to demo-live-ledger.json.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { pocketAbi, tusd8Abi } from "./src/abi.mjs";
import {
  AEVUM_CHAIN_ID,
  AEVUM_RPC,
  TUSD8_ADDRESS,
  txUrl,
  addressUrl,
} from "./src/aevum.mjs";
import { runOnce } from "./src/runner.mjs";

const POCKET = "0x2aed2d5EE0aAde062D56cEa71B09A34Ca6B1BB7e";
const ONE = 1_000_000n; // 1 tUSD8 (6 decimals)
const LEDGER_PATH = new URL("./demo-live-ledger.json", import.meta.url);
const RULES_PATH = new URL("./demo-live-rules.json", import.meta.url);

const OWNER_KEY = JSON.parse(
  readFileSync("/home/hatch/workspace/wallets/agentpocket-deployer.json", "utf8"),
).data[0].private_key;
const AGENT_KEY = generatePrivateKey();
const FEED_KEY = generatePrivateKey();
const FEED = privateKeyToAccount(FEED_KEY).address;

const chain = {
  id: AEVUM_CHAIN_ID,
  name: "Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC] } },
  testnet: true,
};

const publicClient = createPublicClient({ chain, transport: http(AEVUM_RPC) });
const owner = privateKeyToAccount(OWNER_KEY);
const agent = privateKeyToAccount(AGENT_KEY);
const ownerClient = createWalletClient({ account: owner, chain, transport: http(AEVUM_RPC) });
const agentClient = createWalletClient({ account: agent, chain, transport: http(AEVUM_RPC) });

const step = (n, text) => console.log(`\n=== ${n}. ${text} ===`);
const ledger = { pocket: POCKET, owner: owner.address, agent: agent.address, feed: FEED, steps: {} };

async function expectRevert(label, fn, needle) {
  try {
    await fn();
    console.log(`${label}: UNEXPECTED — call did NOT revert`);
    process.exitCode = 1;
  } catch (err) {
    const full = String(err?.message ?? err);
    const ok = needle ? full.includes(needle) : true;
    console.log(`${label}: reverted as expected${ok ? "" : " (unexpected reason)"} — ${full.split("\n").slice(0, 3).join(" | ").slice(0, 220)}`);
    if (!ok) process.exitCode = 1;
  }
}

async function main() {
  rmSync(LEDGER_PATH, { force: true });
  const chainId = await publicClient.getChainId();
  if (chainId !== AEVUM_CHAIN_ID) throw new Error(`not on Aevum testnet (chain ${chainId})`);
  console.log("pocket:", POCKET);
  console.log("owner:", owner.address);
  console.log("agent:", agent.address);
  console.log("feed:", FEED);

  step(1, "Fund the agent wallet with 0.05 tQDAY for gas");
  const fundHash = await ownerClient.sendTransaction({ to: agent.address, value: 50_000_000_000_000_000n, type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: fundHash });
  console.log("fund tx:", txUrl(fundHash));
  ledger.steps.fundAgent = fundHash;

  step(2, "Owner deposits 2 tUSD8 into the pocket");
  const approveHash = await ownerClient.writeContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "approve", args: [POCKET, 2n * ONE], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });
  const depositHash = await ownerClient.writeContract({ address: POCKET, abi: pocketAbi, functionName: "deposit", args: [2n * ONE], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: depositHash });
  console.log("deposit tx:", txUrl(depositHash));
  ledger.steps.deposit = depositHash;
  console.log("pocket tUSD8:", (await publicClient.readContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "balanceOf", args: [POCKET] })).toString());

  step(3, "Owner registers the weather feed and creates a session key for the agent");
  const regHash = await ownerClient.writeContract({ address: POCKET, abi: pocketAbi, functionName: "registerPayee", args: ["weather-data-feed", FEED], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: regHash });
  ledger.steps.registerPayee = regHash;
  const keyHash = await ownerClient.writeContract({
    address: POCKET,
    abi: pocketAbi,
    functionName: "createKey",
    args: [agent.address, ONE, ONE / 10n, BigInt(Math.floor(Date.now() / 1000) + 86400), [FEED]],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: keyHash });
  console.log("createKey tx:", txUrl(keyHash));
  ledger.steps.createKey = keyHash;
  const keyId = 1n; // first key on this fresh contract
  console.log("key status:", await publicClient.readContract({ address: POCKET, abi: pocketAbi, functionName: "keyStatus", args: [keyId] }));

  step(4, "Agent pays 0.10 tUSD8 for the data feed (via the runner)");
  const demoRules = [{ id: "weather-feed", service: "weather-data-feed", payee: FEED, amount: "100000", intervalSeconds: 3600, maxPayments: 10, memo: "weather-data-feed", keyId: 1 }];
  writeFileSync(RULES_PATH, JSON.stringify(demoRules, null, 2));
  const results = await runOnce({
    rpcUrl: AEVUM_RPC,
    chainId: AEVUM_CHAIN_ID,
    pocketAddress: POCKET,
    keyId: 1,
    rulesPath: RULES_PATH.pathname,
    ledgerPath: LEDGER_PATH.pathname,
    agentPrivateKey: AGENT_KEY,
  });
  console.log("agent run:", JSON.stringify(results));
  const liveLedger = JSON.parse(readFileSync(LEDGER_PATH, "utf8"));
  const paid = Object.values(liveLedger.payments || {}).find((p) => p.txHash);
  console.log("payment tx:", paid ? txUrl(paid.txHash) : "(none)");
  if (paid) ledger.steps.payment = paid.txHash;
  console.log("feed balance:", (await publicClient.readContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "balanceOf", args: [FEED] })).toString());
  console.log("key spent:", (await publicClient.readContract({ address: POCKET, abi: pocketAbi, functionName: "keyOf", args: [keyId] })).spent.toString());

  step(5, "Agent tries a 2.00 tUSD8 payment — over the per-payment cap");
  await expectRevert("over-cap pay", () =>
    publicClient.simulateContract({
      address: POCKET,
      abi: pocketAbi,
      functionName: "pay",
      args: [keyId, FEED, 2n * ONE, "too big"],
      account: agent.address,
    }), "PerPaymentCapExceeded");

  step(6, "Owner revokes the key");
  const revokeHash = await ownerClient.writeContract({ address: POCKET, abi: pocketAbi, functionName: "revokeKey", args: [keyId], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: revokeHash });
  console.log("revoke tx:", txUrl(revokeHash));
  ledger.steps.revoke = revokeHash;
  console.log("key status:", await publicClient.readContract({ address: POCKET, abi: pocketAbi, functionName: "keyStatus", args: [keyId] }));

  step(7, "Agent's next tick skips (revoked) and a direct pay reverts");
  const results2 = await runOnce({
    rpcUrl: AEVUM_RPC,
    chainId: AEVUM_CHAIN_ID,
    pocketAddress: POCKET,
    keyId: 1,
    rulesPath: RULES_PATH.pathname,
    ledgerPath: LEDGER_PATH.pathname,
    agentPrivateKey: AGENT_KEY,
  });
  console.log("agent run after revoke:", JSON.stringify(results2));
  await expectRevert("pay after revoke", () =>
    publicClient.simulateContract({
      address: POCKET,
      abi: pocketAbi,
      functionName: "pay",
      args: [keyId, FEED, ONE / 10n, "after revoke"],
      account: agent.address,
    }), "AlreadyRevoked");

  const DEPLOY_TX = "0x28b97063cf5fd84ff2aa984bec6dedced7127c36d025dfcefbda40a0871967a5";
  ledger.steps.deploy = DEPLOY_TX;
  ledger.explorer = { pocket: addressUrl(POCKET), deployTx: txUrl(DEPLOY_TX) };
  writeFileSync(new URL("./demo-live-summary.json", import.meta.url), JSON.stringify(ledger, null, 2));
  console.log("\n=== Live demo complete ===");
  console.log("pocket:", POCKET);
  console.log("payment tx:", ledger.steps.payment ? txUrl(ledger.steps.payment) : "(none)");
  console.log("revoke tx:", txUrl(revokeHash));
  console.log("summary: agent/demo-live-summary.json");
}

main().catch((e) => {
  console.error("live demo failed:", e);
  process.exit(1);
});
