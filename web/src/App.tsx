// AgentPocket dashboard — an AI agent wallet on Aevum testnet.
// Connect a wallet, fund a pocket, issue scoped session keys to agents,
// watch them pay for services, and revoke a key in one click.
// Written fresh for AgentPocket (Vite + React + viem, no wallet SDKs).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseSignature,
  type Address,
} from "viem";
import {
  AEVUM_CHAIN_ID,
  AEVUM_FORK_CHAIN_ID,
  CHAINS,
  EXPLORER,
  TUSD8_ADDRESS,
  addressUrl,
  aevumChain,
  aevumForkChain,
  countdown,
  fmtUsd8,
  getLogsChunked,
  parseUsd8,
  plainError,
  pocketAbi,
  shortAddr,
  tusd8Abi,
  txUrl,
} from "./lib/aevum";

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
      on?: (event: string, cb: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, cb: (...args: unknown[]) => void) => void;
    };
  }
}

function chainFor(id: number) {
  return id === AEVUM_FORK_CHAIN_ID ? aevumForkChain : aevumChain;
}

type KeyRow = {
  id: number;
  agent: Address;
  totalCap: bigint;
  perPaymentCap: bigint;
  spent: bigint;
  expiry: bigint;
  revoked: boolean;
  payees: Address[];
  usable: boolean;
  reason: string;
};

type ActivityRow = {
  kind: string;
  summary: string;
  txHash: string;
  block: bigint;
};

const eventAbi = (name: string) =>
  pocketAbi.find((e) => e.type === "event" && (e as { name?: string }).name === name) as never;

function isAddress(v: string): v is Address {
  return /^0x[0-9a-fA-F]{40}$/.test(v.trim());
}

export default function App() {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number>(AEVUM_CHAIN_ID);
  const [pocket, setPocket] = useState<string>(
    () =>
      import.meta.env.VITE_POCKET_ADDRESS ??
      localStorage.getItem("agentpocket:pocket") ??
      "",
  );
  const [deployBlock, setDeployBlock] = useState<string>(
    () => import.meta.env.VITE_DEPLOY_BLOCK ?? localStorage.getItem("agentpocket:deployBlock") ?? "0",
  );
  const [balance, setBalance] = useState<bigint | null>(null);
  const [owner, setOwner] = useState<Address | null>(null);
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [payees, setPayees] = useState<{ address: Address; name: string }[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [fundAmount, setFundAmount] = useState("10");
  const [fundMode, setFundMode] = useState<"approve" | "permit">("permit");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [keyAgent, setKeyAgent] = useState("");
  const [keyCap, setKeyCap] = useState("1");
  const [keyPerPayment, setKeyPerPayment] = useState("0.10");
  const [keyHours, setKeyHours] = useState("24");
  const [keyPayees, setKeyPayees] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [payeeAddr, setPayeeAddr] = useState("");

  const publicClient = useMemo(() => {
    try {
      return createPublicClient({
        chain: chainFor(chainId),
        transport: http(chainFor(chainId).rpcUrls.default.http[0]),
      });
    } catch {
      return null;
    }
  }, [chainId]);

  const walletClient = useMemo(() => {
    if (!account || !window.ethereum) return null;
    try {
      return createWalletClient({
        account,
        chain: chainFor(chainId),
        transport: custom(window.ethereum),
      });
    } catch {
      return null;
    }
  }, [account, chainId]);

  const pocketAddr: Address | null = isAddress(pocket) ? (pocket.trim() as Address) : null;
  const isOwner = account !== null && owner !== null && account.toLowerCase() === owner.toLowerCase();

  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (!publicClient || !pocketAddr || refreshing.current) return;
    refreshing.current = true;
    setLoading(true);
    try {
      const [bal, own, nextId] = await Promise.all([
        publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "pocketBalance" }),
        publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "owner" }),
        publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "nextKeyId" }),
      ]);
      setError(null);
      setBalance(bal as bigint);
      setOwner(own as Address);
      const ids = Array.from({ length: Number(nextId as bigint) - 1 }, (_, i) => i + 1);
      const rows: KeyRow[] = await Promise.all(
        ids.map(async (id) => {
          const [k, payeesList, status] = await Promise.all([
            publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "keyOf", args: [BigInt(id)] }),
            publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "keyPayeesOf", args: [BigInt(id)] }),
            publicClient.readContract({ address: pocketAddr, abi: pocketAbi, functionName: "keyStatus", args: [BigInt(id)] }),
          ]);
          const kk = k as { agent: Address; totalCap: bigint; perPaymentCap: bigint; spent: bigint; expiry: bigint; revoked: boolean };
          const st = status as [boolean, string];
          return {
            id,
            agent: kk.agent,
            totalCap: kk.totalCap,
            perPaymentCap: kk.perPaymentCap,
            spent: kk.spent,
            expiry: kk.expiry,
            revoked: kk.revoked,
            payees: payeesList as Address[],
            usable: st[0],
            reason: st[1],
          };
        }),
      );
      setKeys(rows);
      const reg = (await publicClient.readContract({
        address: pocketAddr,
        abi: pocketAbi,
        functionName: "registeredPayees",
      })) as Address[];
      const named = await Promise.all(
        reg.map(async (a) => ({
          address: a,
          name: (await publicClient.readContract({
            address: pocketAddr,
            abi: pocketAbi,
            functionName: "payeeName",
            args: [a],
          })) as string,
        })),
      );
      setPayees(named);
      // Activity: all pocket events from the deploy block in ONE chunked pass
      // (Aevum caps eth_getLogs at 1,000 blocks; one pass per event type was
      // 6x the requests and never finished once the chain advanced).
      const from = BigInt(deployBlock || "0");
      const kinds = ["PocketFunded", "KeyCreated", "KeyRevoked", "AgentPaid", "Withdrawn", "PayeeRegistered"];
      const logs = (await getLogsChunked(publicClient, {
        address: pocketAddr,
        events: kinds.map((k) => eventAbi(k)),
        fromBlock: from,
      })) as {
        eventName: string;
        args: Record<string, unknown>;
        transactionHash: string;
        blockNumber: bigint;
      }[];
      const rows2: ActivityRow[] = logs.map((l) => ({
        kind: l.eventName,
        summary: describeEvent(l.eventName, l.args),
        txHash: l.transactionHash,
        block: l.blockNumber,
      }));
      rows2.sort((a, b) => Number(b.block - a.block));
      setActivity(rows2.slice(0, 30));
    } catch (e) {
      setError(plainError(e));
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [publicClient, pocketAddr, deployBlock]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (pocketAddr) localStorage.setItem("agentpocket:pocket", pocketAddr);
  }, [pocketAddr]);
  useEffect(() => {
    localStorage.setItem("agentpocket:deployBlock", deployBlock);
  }, [deployBlock]);

  async function connect() {
    if (!window.ethereum) {
      setError("No wallet found. Install MetaMask or Rabby, then try again.");
      return;
    }
    setError(null);
    try {
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as string[];
      const id = Number(await window.ethereum.request({ method: "eth_chainId" }));
      setAccount(accounts[0] as Address);
      setChainId(id);
    } catch (e) {
      setError(plainError(e));
    }
  }

  async function switchChain(id: number) {
    if (!window.ethereum) return;
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: `0x${id.toString(16)}` }],
      });
      setChainId(id);
    } catch (e: unknown) {
      const err = e as { code?: number };
      if (err?.code === 4902) {
        const c = CHAINS.find((x) => x.id === id)!;
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: `0x${id.toString(16)}`,
              chainName: c.name,
              nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
              rpcUrls: [c.rpc],
              blockExplorerUrls: c.explorer ? [c.explorer] : [],
            },
          ],
        });
        setChainId(id);
      } else {
        setError(plainError(e));
      }
    }
  }

  async function write(label: string, fn: (w: NonNullable<typeof walletClient>) => Promise<string>) {
    if (!walletClient || !account) {
      setError("Connect your wallet first.");
      return;
    }
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const hash = await fn(walletClient);
      setNotice(`Sent — waiting for confirmation…`);
      await publicClient!.waitForTransactionReceipt({ hash: hash as `0x${string}` });
      setNotice(`Confirmed: ${hash}`);
      await refresh();
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(null);
    }
  }

  async function fund() {
    if (!pocketAddr) return;
    const amount = parseUsd8(fundAmount);
    if (amount === null || amount <= 0n) {
      setError("Enter a valid amount, e.g. 10 or 0.5.");
      return;
    }
    if (fundMode === "approve") {
      await write("fund", async (w) => {
        await w.writeContract({
          address: TUSD8_ADDRESS,
          abi: tusd8Abi,
          functionName: "approve",
          args: [pocketAddr, amount],
          type: "legacy",
        });
        return w.writeContract({
          address: pocketAddr,
          abi: pocketAbi,
          functionName: "deposit",
          args: [amount],
          type: "legacy",
        });
      });
      return;
    }
    // Gasless approval: sign an EIP-2612 permit, then deposit in the same flow.
    await write("fund", async (w) => {
      const nonce = (await publicClient!.readContract({
        address: TUSD8_ADDRESS,
        abi: tusd8Abi,
        functionName: "nonces",
        args: [account!],
      })) as bigint;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const sig = await w.signTypedData({
        account: account!,
        domain: { name: "tUSD8", version: "2", chainId, verifyingContract: TUSD8_ADDRESS },
        types: {
          Permit: [
            { name: "owner", type: "address" },
            { name: "spender", type: "address" },
            { name: "value", type: "uint256" },
            { name: "nonce", type: "uint256" },
            { name: "deadline", type: "uint256" },
          ],
        },
        primaryType: "Permit",
        message: { owner: account!, spender: pocketAddr, value: amount, nonce, deadline },
      });
      const { r, s, v } = parseSignature(sig);
      if (v === undefined) throw new Error("Could not split the permit signature.");
      return w.writeContract({
        address: pocketAddr,
        abi: pocketAbi,
        functionName: "depositWithPermit",
        args: [amount, deadline, Number(v), r, s],
        type: "legacy",
      });
    });
  }

  async function createKey() {
    if (!pocketAddr) return;
    const totalCap = parseUsd8(keyCap);
    const perPayment = parseUsd8(keyPerPayment);
    const hours = Number(keyHours);
    const payeeList = keyPayees.split(",").map((s) => s.trim()).filter(Boolean);
    if (!isAddress(keyAgent)) return setError("Enter the agent's wallet address (0x…).");
    if (totalCap === null || perPayment === null || perPayment > totalCap)
      return setError("Check the caps: per-payment must be smaller than the total cap.");
    if (!Number.isFinite(hours) || hours <= 0) return setError("Expiry must be a number of hours above 0.");
    if (payeeList.length === 0 || payeeList.some((p) => !isAddress(p)))
      return setError("Add at least one allowlisted payee address (comma-separated).");
    const expiry = BigInt(Math.floor(Date.now() / 1000) + hours * 3600);
    await write("create key", (w) =>
      w.writeContract({
        address: pocketAddr,
        abi: pocketAbi,
        functionName: "createKey",
        args: [keyAgent as Address, totalCap, perPayment, expiry, payeeList as Address[]],
        type: "legacy",
      }),
    );
  }

  return (
    <div className="wrap">
      <header>
        <h1>AgentPocket</h1>
        <p className="sub">
          An AI agent wallet on Aevum testnet. Fund a pocket, give an agent a scoped session key —
          a spend cap, a per-payment cap, an expiry and an allowlist — and watch it pay for services
          on its own. Revoke in one click.
        </p>
      </header>

      <section className="card bar">
        <div>
          {account ? (
            <span>
              Connected: <code>{shortAddr(account)}</code> ·{" "}
              {CHAINS.find((c) => c.id === chainId)?.name ?? `chain ${chainId}`}
            </span>
          ) : (
            <span>Not connected — connect a wallet to manage a pocket.</span>
          )}
        </div>
        <div className="row">
          <select value={chainId} onChange={(e) => switchChain(Number(e.target.value))} disabled={!account}>
            {CHAINS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button onClick={connect} disabled={!!account}>
            {account ? "Connected" : "Connect wallet"}
          </button>
        </div>
      </section>

      {error && <div className="alert error">{error}</div>}
      {notice && (
        <div className="alert ok">
          {notice}{" "}
          {notice.startsWith("Confirmed:") && (
            <a href={txUrl(notice.slice("Confirmed: ".length))} target="_blank" rel="noreferrer">
              view on explorer
            </a>
          )}
        </div>
      )}

      <section className="card">
        <h2>Pocket</h2>
        <label>
          Pocket contract address
          <input
            value={pocket}
            onChange={(e) => setPocket(e.target.value)}
            placeholder="0x… (deployed AgentPocket)"
          />
        </label>
        <label>
          Deploy block (activity scan starts here — set it to your deploy block to scan fast)
          <input value={deployBlock} onChange={(e) => setDeployBlock(e.target.value)} inputMode="numeric" />
        </label>
        {pocketAddr && (
          <p className="muted">
            <a href={addressUrl(pocketAddr)} target="_blank" rel="noreferrer">
              {pocketAddr}
            </a>{" "}
            · owner: {owner ? shortAddr(owner) : "…"} {isOwner && "(you)"}
          </p>
        )}
        <div className="big">
          Balance: <strong>{balance === null ? "…" : `${fmtUsd8(balance)} tUSD8`}</strong>
          {loading && <span className="muted"> (refreshing…)</span>}
        </div>
        {pocketAddr && !isOwner && account && (
          <p className="muted">You are not the pocket owner — funding works, but keys, revoke and withdraw are owner-only.</p>
        )}
      </section>

      <section className="card">
        <h2>Fund &amp; withdraw</h2>
        <div className="row">
          <input value={fundAmount} onChange={(e) => setFundAmount(e.target.value)} placeholder="Amount (tUSD8)" />
          <select value={fundMode} onChange={(e) => setFundMode(e.target.value as "approve" | "permit")}>
            <option value="permit">Gasless approval (permit)</option>
            <option value="approve">Standard approve + deposit</option>
          </select>
          <button onClick={fund} disabled={!account || !pocketAddr || busy !== null}>
            {busy === "fund" ? "Working…" : "Fund pocket"}
          </button>
        </div>
        <div className="row">
          <input value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} placeholder="Withdraw amount (tUSD8)" />
          <button
            disabled={!account || !pocketAddr || !isOwner || busy !== null}
            onClick={() => {
              const amount = parseUsd8(withdrawAmount);
              if (amount === null || amount <= 0n) return setError("Enter a valid amount.");
              write("withdraw", (w) =>
                w.writeContract({ address: pocketAddr!, abi: pocketAbi, functionName: "withdraw", args: [amount], type: "legacy" }),
              );
            }}
          >
            {busy === "withdraw" ? "Working…" : "Withdraw unspent"}
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Session keys</h2>
        {keys.length === 0 ? (
          <p className="muted">No keys yet. Create one below — the agent can only spend inside its limits.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Agent</th>
                <th>Spent / cap</th>
                <th>Per payment</th>
                <th>Expires</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.id}</td>
                  <td title={k.agent}>{shortAddr(k.agent)}</td>
                  <td>
                    {fmtUsd8(k.spent)} / {fmtUsd8(k.totalCap)}
                  </td>
                  <td>{fmtUsd8(k.perPaymentCap)}</td>
                  <td>{countdown(k.expiry, Date.now())}</td>
                  <td>{k.usable ? "active" : k.reason}</td>
                  <td>
                    <button
                      disabled={!isOwner || k.revoked || busy !== null}
                      onClick={() =>
                        write("revoke", (w) =>
                          w.writeContract({ address: pocketAddr!, abi: pocketAbi, functionName: "revokeKey", args: [BigInt(k.id)], type: "legacy" }),
                        )
                      }
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h3>Create a key</h3>
        <div className="grid">
          <label>
            Agent address
            <input value={keyAgent} onChange={(e) => setKeyAgent(e.target.value)} placeholder="0x…" />
          </label>
          <label>
            Total cap (tUSD8)
            <input value={keyCap} onChange={(e) => setKeyCap(e.target.value)} />
          </label>
          <label>
            Per-payment cap (tUSD8)
            <input value={keyPerPayment} onChange={(e) => setKeyPerPayment(e.target.value)} />
          </label>
          <label>
            Expires in (hours)
            <input value={keyHours} onChange={(e) => setKeyHours(e.target.value)} inputMode="numeric" />
          </label>
          <label className="wide">
            Allowlisted payees (comma-separated addresses)
            <input
              value={keyPayees}
              onChange={(e) => setKeyPayees(e.target.value)}
              placeholder="0x…, 0x…"
            />
          </label>
        </div>
        <button onClick={createKey} disabled={!account || !pocketAddr || !isOwner || busy !== null}>
          {busy === "create key" ? "Working…" : "Create session key"}
        </button>
      </section>

      <section className="card">
        <h2>Payees</h2>
        {payees.length === 0 ? (
          <p className="muted">No payees registered yet.</p>
        ) : (
          <ul>
            {payees.map((p) => (
              <li key={p.address}>
                <strong>{p.name}</strong> — <code>{shortAddr(p.address)}</code>{" "}
                <a href={addressUrl(p.address)} target="_blank" rel="noreferrer">
                  explorer
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <input value={payeeName} onChange={(e) => setPayeeName(e.target.value)} placeholder="Name, e.g. weather-data-feed" />
          <input value={payeeAddr} onChange={(e) => setPayeeAddr(e.target.value)} placeholder="Address 0x…" />
          <button
            disabled={!account || !pocketAddr || !isOwner || busy !== null}
            onClick={() => {
              if (!payeeName.trim()) return setError("Give the payee a name.");
              if (!isAddress(payeeAddr)) return setError("Enter a valid payee address.");
              write("register payee", (w) =>
                w.writeContract({
                  address: pocketAddr!,
                  abi: pocketAbi,
                  functionName: "registerPayee",
                  args: [payeeName.trim(), payeeAddr.trim() as Address],
                  type: "legacy",
                }),
              );
            }}
          >
            {busy === "register payee" ? "Working…" : "Register payee"}
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Activity</h2>
        {activity.length === 0 ? (
          <p className="muted">No on-chain activity found from the deploy block yet.</p>
        ) : (
          <ul className="activity">
            {activity.map((a, i) => (
              <li key={`${a.txHash}-${i}`}>
                <span className="kind">{a.kind}</span> {a.summary}{" "}
                <a href={txUrl(a.txHash)} target="_blank" rel="noreferrer">
                  tx
                </a>{" "}
                <span className="muted">#{a.block.toString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="muted">
        AgentPocket — Aevum Builder Challenge #1. Chain {chainId} ·{" "}
        <a href={EXPLORER} target="_blank" rel="noreferrer">
          Aevum explorer
        </a>{" "}
        · contracts are Shanghai-safe, legacy transactions, logs read in ≤1,000-block chunks.
      </footer>
    </div>
  );
}

function describeEvent(kind: string, args: Record<string, unknown>): string {
  const fmt = (v: unknown) => fmtUsd8(v as bigint);
  switch (kind) {
    case "PocketFunded":
      return `${shortAddr(String(args.funder))} funded ${fmt(args.amount)} tUSD8`;
    case "KeyCreated":
      return `key #${String(args.keyId)} → agent ${shortAddr(String(args.agent))}, cap ${fmt(args.totalCap)}, per-payment ${fmt(args.perPaymentCap)}`;
    case "KeyRevoked":
      return `key #${String(args.keyId)} revoked`;
    case "AgentPaid":
      return `key #${String(args.keyId)} paid ${fmt(args.amount)} tUSD8 to ${shortAddr(String(args.payee))} — “${String(args.memo ?? "")}”`;
    case "Withdrawn":
      return `withdrew ${fmt(args.amount)} tUSD8 to ${shortAddr(String(args.to))}`;
    case "PayeeRegistered":
      return `payee “${String(args.name)}” registered → ${shortAddr(String(args.payee))}`;
    default:
      return kind;
  }
}
