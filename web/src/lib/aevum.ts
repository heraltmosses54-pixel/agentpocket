// Aevum chain config, AgentPocket ABI and helpers. Written fresh for AgentPocket.
import { parseAbi, defineChain, type Address, type PublicClient, type AbiEvent } from "viem";

export const AEVUM_CHAIN_ID = 44005;
export const AEVUM_FORK_CHAIN_ID = 440050;
export const AEVUM_RPC =
  (import.meta.env.VITE_AEVUM_RPC as string | undefined) ?? "https://rpc-test.qday.info";
export const FORK_RPC = "http://127.0.0.1:8555";
export const EXPLORER = "https://explorer-test.qday.info";
export const TUSD8_ADDRESS: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;
export const MAX_LOG_RANGE = 1000n;

export const aevumChain = defineChain({
  id: AEVUM_CHAIN_ID,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: EXPLORER } },
  testnet: true,
});

export const aevumForkChain = defineChain({
  id: AEVUM_FORK_CHAIN_ID,
  name: "Aevum fork (local)",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [FORK_RPC] } },
  testnet: true,
});

export function txUrl(hash: string) {
  return `${EXPLORER}/tx/${hash}`;
}
export function addressUrl(address: string) {
  return `${EXPLORER}/address/${address}`;
}

export const CHAINS = [
  { id: AEVUM_CHAIN_ID, name: "Aevum testnet", rpc: AEVUM_RPC, explorer: EXPLORER },
  { id: AEVUM_FORK_CHAIN_ID, name: "Aevum fork (local)", rpc: FORK_RPC, explorer: "" },
] as const;

export const pocketAbi = parseAbi([
  "constructor(address token_)",
  "function token() view returns (address)",
  "function owner() view returns (address)",
  "function nextKeyId() view returns (uint256)",
  "function deposit(uint256 amount)",
  "function depositWithPermit(uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  "function createKey(address agent, uint256 totalCap, uint256 perPaymentCap, uint256 expiry, address[] payees) returns (uint256)",
  "function revokeKey(uint256 keyId)",
  "function pay(uint256 keyId, address payee, uint256 amount, string memo)",
  "function withdraw(uint256 amount)",
  "function registerPayee(string name, address payee)",
  "function keyOf(uint256 keyId) view returns ((address agent, uint256 totalCap, uint256 perPaymentCap, uint256 spent, uint256 expiry, bool revoked))",
  "function keyPayeesOf(uint256 keyId) view returns (address[])",
  "function isPayeeAllowed(uint256 keyId, address payee) view returns (bool)",
  "function pocketBalance() view returns (uint256)",
  "function remainingCap(uint256 keyId) view returns (uint256)",
  "function registeredPayees() view returns (address[] memory)",
  "function payeeName(address payee) view returns (string)",
  "function payeeByName(string name) view returns (address)",
  "function keyStatus(uint256 keyId) view returns (bool usable, string reason)",
  "event PocketFunded(address indexed funder, uint256 amount)",
  "event KeyCreated(uint256 indexed keyId, address indexed agent, uint256 totalCap, uint256 perPaymentCap, uint256 expiry, address[] payees)",
  "event KeyRevoked(uint256 indexed keyId)",
  "event AgentPaid(uint256 indexed keyId, address indexed agent, address indexed payee, uint256 amount, string memo)",
  "event Withdrawn(address indexed to, uint256 amount)",
  "event PayeeRegistered(string name, address indexed payee)",
  "error NotOwner()",
  "error NotKeyAgent()",
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error EmptyName()",
  "error InvalidCap()",
  "error InvalidExpiry()",
  "error EmptyAllowlist()",
  "error KeyNotFound()",
  "error AlreadyRevoked()",
  "error KeyExpired()",
  "error PerPaymentCapExceeded()",
  "error TotalCapExceeded()",
  "error PayeeNotAllowed()",
  "error InsufficientPocketBalance()",
  "error PayeeAlreadyRegistered()",
  "error NameTaken()",
  "error ReentrantCall()",
  "error TransferFailed()",
]);

export const tusd8Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function nonces(address owner) view returns (uint256)",
]);

export function fmtUsd8(raw: bigint): string {
  const whole = raw / 1_000_000n;
  const frac = raw % 1_000_000n;
  return `${whole.toString()}.${frac.toString().padStart(6, "0").replace(/0+$/, "") || "0"}`;
}

export function parseUsd8(text: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}

export function countdown(expiry: bigint, now: number): string {
  const secs = Number(expiry) - Math.floor(now / 1000);
  if (secs <= 0) return "expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}

export function shortAddr(a: string): string {
  return a.length > 13 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/** Plain-language version of a contract revert, for the UI. */
export function plainError(err: unknown): string {
  const msg = String((err as { shortMessage?: string })?.shortMessage ?? (err as Error)?.message ?? err);
  const map: [RegExp, string][] = [
    [/PerPaymentCapExceeded/, "Over the per-payment cap for this key."],
    [/TotalCapExceeded/, "Over the key's total spend cap."],
    [/AlreadyRevoked/, "This key was already revoked."],
    [/KeyExpired/, "This key has expired."],
    [/PayeeNotAllowed/, "That payee is not on this key's allowlist."],
    [/NotKeyAgent/, "Only the key's agent can make this payment."],
    [/NotOwner/, "Only the pocket owner can do that."],
    [/InsufficientPocketBalance/, "The pocket doesn't hold enough to cover this."],
    [/KeyNotFound/, "No key with that id exists."],
    [/User rejected/, "You rejected the transaction in your wallet."],
    [/insufficient funds/, "Not enough gas token (tQDAY) in your wallet."],
  ];
  for (const [re, text] of map) if (re.test(msg)) return text;
  return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
}

/**
 * eth_getLogs over any range, split into <=1,000-block requests (Aevum's limit).
 * Written fresh for AgentPocket (same approach as the starter kit's helper, reimplemented).
 */
export async function getLogsChunked(
  client: PublicClient,
  { address, event, events, fromBlock, toBlock }: {
    address: Address;
    event?: AbiEvent;
    events?: AbiEvent[];
    fromBlock: bigint;
    toBlock?: bigint;
  },
) {
  const end = toBlock ?? (await client.getBlockNumber());
  const ranges: [bigint, bigint][] = [];
  for (let start = fromBlock; start <= end; start += MAX_LOG_RANGE) {
    ranges.push([start, start + MAX_LOG_RANGE - 1n > end ? end : start + MAX_LOG_RANGE - 1n]);
  }
  // Fetch chunks with bounded concurrency: a sequential scan from the deploy
  // block is hundreds of requests once the chain has advanced, which left the
  // activity feed loading for minutes.
  const CONCURRENCY = 12;
  const perRange: unknown[][] = new Array(ranges.length);
  let next = 0;
  async function worker() {
    while (next < ranges.length) {
      const i = next++;
      const [from, to] = ranges[i];
      const filter = events ? { events } : { event };
      perRange[i] = (await client.getLogs({
        address,
        ...filter,
        fromBlock: from,
        toBlock: to,
      } as never)) as unknown[];
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, worker));
  return perRange.flat();
}
