// AgentPocket demo on a local fork of Aevum testnet (chain 440050, http://127.0.0.1:8555).
//
// WARNING: uses anvil's public test keys. Fork only — never on the real testnet.
// Run: 1) anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8555
//      2) node demo-fork.mjs
//
// Flow: deploy -> fund owner with tUSD8 (minter impersonation, fork only) -> owner deposits
// 10 -> registers the weather feed -> creates a session key for the agent (cap 1, per-payment
// 0.10, 24h) -> agent pays 0.10 for a data feed -> agent tries 2.00 (reverts: per-payment cap)
// -> owner revokes the key -> agent's next tick skips (revoked) and a direct pay reverts.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pocketAbi, tusd8Abi } from "./src/abi.mjs";
import {
  AEVUM_FORK_CHAIN_ID,
  FORK_RPC,
  TUSD8_ADDRESS,
  TUSD8_MASTER_MINTER,
  txUrl,
  addressUrl,
} from "./src/aevum.mjs";
import { runOnce } from "./src/runner.mjs";

const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // anvil #0
const AGENT_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // anvil #1
const FEED = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // anvil #2
const ONE = 1_000_000n; // 1 tUSD8 (6 decimals)

const chain = {
  id: AEVUM_FORK_CHAIN_ID,
  name: "Aevum fork (local)",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [FORK_RPC] } },
  testnet: true,
};

const publicClient = createPublicClient({ chain, transport: http(FORK_RPC) });
const owner = privateKeyToAccount(OWNER_KEY);
const agent = privateKeyToAccount(AGENT_KEY);
const ownerClient = createWalletClient({ account: owner, chain, transport: http(FORK_RPC) });
const agentClient = createWalletClient({ account: agent, chain, transport: http(FORK_RPC) });

const step = (n, text) => console.log(`\n=== ${n}. ${text} ===`);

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
  // Fresh ledger per demo run, so the "already paid this period" guard never fires spuriously.
  rmSync(new URL("./demo-ledger.json", import.meta.url), { force: true });
  const chainId = await publicClient.getChainId();
  if (chainId !== AEVUM_FORK_CHAIN_ID) throw new Error(`not on the fork (chain ${chainId})`);

  step(1, "Deploy AgentPocket");
  const artifact = JSON.parse(
    readFileSync(new URL("../contracts/out/AgentPocket.sol/AgentPocket.json", import.meta.url), "utf8"),
  );
  const deployHash = await ownerClient.deployContract({
    abi: pocketAbi,
    bytecode: artifact.bytecode.object,
    args: [TUSD8_ADDRESS],
    type: "legacy",
  });
  const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
  const pocket = deployReceipt.contractAddress;
  console.log("deploy tx:", txUrl(deployHash));
  console.log("pocket:", pocket);

  step(2, "Fund the owner with tUSD8 (minter impersonation — fork only)");
  await publicClient.request({ method: "anvil_setBalance", params: [TUSD8_MASTER_MINTER, "0x56BC75E2D63100000"] });
  await publicClient.request({ method: "anvil_impersonateAccount", params: [TUSD8_MASTER_MINTER] });
  const minterClient = createWalletClient({ account: TUSD8_MASTER_MINTER, chain, transport: http(FORK_RPC) });
  await minterClient.writeContract({
    address: TUSD8_ADDRESS,
    abi: tusd8Abi,
    functionName: "configureMinter",
    args: [TUSD8_MASTER_MINTER, 1_000_000_000_000_000n],
    type: "legacy",
  });
  await minterClient.writeContract({
    address: TUSD8_ADDRESS,
    abi: tusd8Abi,
    functionName: "mint",
    args: [owner.address, 100n * ONE],
    type: "legacy",
  });
  await publicClient.request({ method: "anvil_stopImpersonatingAccount", params: [TUSD8_MASTER_MINTER] });
  console.log("owner tUSD8:", await publicClient.readContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "balanceOf", args: [owner.address] }));

  step(3, "Owner deposits 10 tUSD8 into the pocket");
  await ownerClient.writeContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "approve", args: [pocket, 10n * ONE], type: "legacy" });
  const depositHash = await ownerClient.writeContract({ address: pocket, abi: pocketAbi, functionName: "deposit", args: [10n * ONE], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: depositHash });
  console.log("deposit tx:", txUrl(depositHash));

  step(4, "Owner registers the weather feed and creates a session key for the agent");
  const regHash = await ownerClient.writeContract({ address: pocket, abi: pocketAbi, functionName: "registerPayee", args: ["weather-data-feed", FEED], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: regHash });
  const keyHash = await ownerClient.writeContract({
    address: pocket,
    abi: pocketAbi,
    functionName: "createKey",
    args: [agent.address, ONE, ONE / 10n, BigInt(Math.floor(Date.now() / 1000) + 86400), [FEED]],
    type: "legacy",
  });
  const keyReceipt = await publicClient.waitForTransactionReceipt({ hash: keyHash });
  console.log("createKey tx:", txUrl(keyHash));
  const keyId = 1n; // first key
  console.log("key status:", await publicClient.readContract({ address: pocket, abi: pocketAbi, functionName: "keyStatus", args: [keyId] }));

  step(5, "Agent pays 0.10 tUSD8 for the data feed");
  const demoRules = [{ id: "weather-feed", service: "weather-data-feed", payee: FEED, amount: "100000", intervalSeconds: 3600, maxPayments: 10, memo: "weather-data-feed", keyId: 1 }];
  writeFileSync(new URL("./demo-rules.json", import.meta.url), JSON.stringify(demoRules, null, 2));
  const results = await runOnce({
    rpcUrl: FORK_RPC,
    chainId: AEVUM_FORK_CHAIN_ID,
    pocketAddress: pocket,
    keyId: 1,
    rulesPath: new URL("./demo-rules.json", import.meta.url).pathname,
    ledgerPath: new URL("./demo-ledger.json", import.meta.url).pathname,
    agentPrivateKey: AGENT_KEY,
  });
  console.log("agent run:", JSON.stringify(results));
  const ledger = JSON.parse(readFileSync(new URL("./demo-ledger.json", import.meta.url), "utf8"));
  const paid = Object.values(ledger.payments).find((p) => p.txHash);
  console.log("payment tx:", paid ? txUrl(paid.txHash) : "(none)");
  console.log("feed balance:", await publicClient.readContract({ address: TUSD8_ADDRESS, abi: tusd8Abi, functionName: "balanceOf", args: [FEED] }));
  console.log("key spent:", (await publicClient.readContract({ address: pocket, abi: pocketAbi, functionName: "keyOf", args: [keyId] })).spent.toString());

  step(6, "Agent tries a 2.00 tUSD8 payment — over the per-payment cap");
  await expectRevert("over-cap pay", () =>
    publicClient.simulateContract({
      address: pocket,
      abi: pocketAbi,
      functionName: "pay",
      args: [keyId, FEED, 2n * ONE, "too big"],
      account: agent.address,
    }), "PerPaymentCapExceeded");

  step(7, "Owner revokes the key");
  const revokeHash = await ownerClient.writeContract({ address: pocket, abi: pocketAbi, functionName: "revokeKey", args: [keyId], type: "legacy" });
  await publicClient.waitForTransactionReceipt({ hash: revokeHash });
  console.log("revoke tx:", txUrl(revokeHash));
  console.log("key status:", await publicClient.readContract({ address: pocket, abi: pocketAbi, functionName: "keyStatus", args: [keyId] }));

  step(8, "Agent's next tick skips (revoked) and a direct pay reverts");
  const results2 = await runOnce({
    rpcUrl: FORK_RPC,
    chainId: AEVUM_FORK_CHAIN_ID,
    pocketAddress: pocket,
    keyId: 1,
    rulesPath: new URL("./demo-rules.json", import.meta.url).pathname,
    ledgerPath: new URL("./demo-ledger.json", import.meta.url).pathname,
    agentPrivateKey: AGENT_KEY,
  });
  console.log("agent run after revoke:", JSON.stringify(results2));
  await expectRevert("pay after revoke", () =>
    publicClient.simulateContract({
      address: pocket,
      abi: pocketAbi,
      functionName: "pay",
      args: [keyId, FEED, ONE / 10n, "after revoke"],
      account: agent.address,
    }), "AlreadyRevoked");

  console.log("\n=== Demo complete ===");
  console.log("pocket:", pocket);
  console.log("payment tx:", paid ? txUrl(paid.txHash) : "(none)");
  console.log("revoke tx:", txUrl(revokeHash));
  console.log("Note: tx links point at the real Aevum explorer, which does not index the local fork —");
  console.log("on the real testnet the same hashes resolve there. Fork receipts are in demo-ledger.json.");
}

main().catch((e) => {
  console.error("demo failed:", e);
  process.exit(1);
});
