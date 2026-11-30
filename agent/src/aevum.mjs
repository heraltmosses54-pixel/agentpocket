// QDay Aevum testnet facts (chain config, addresses, explorer).
// Written fresh for AgentPocket from the public network details.
export const AEVUM_CHAIN_ID = 44005;
export const AEVUM_FORK_CHAIN_ID = 440050;
export const AEVUM_RPC = "https://rpc-test.qday.info";
export const FORK_RPC = "http://127.0.0.1:8555";
export const EXPLORER = "https://explorer-test.qday.info";
export const TUSD8_ADDRESS = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;
// tUSD8 master minter — only usable on a local fork, where anyone can impersonate it.
export const TUSD8_MASTER_MINTER = "0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1";

export function txUrl(hash) {
  return `${EXPLORER}/tx/${hash}`;
}

export function addressUrl(address) {
  return `${EXPLORER}/address/${address}`;
}
