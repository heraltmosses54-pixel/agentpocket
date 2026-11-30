// Minimal Shanghai-opcode check for compiled contracts. Written fresh for AgentPocket.
// Walks the deployed bytecode, skipping PUSH data, and fails if it finds Cancun-only opcodes:
//   MCOPY 0x27, TLOAD 0x5c, TSTORE 0x5d, BLOBHASH 0x49, BLOBBASEFEE 0x4a.
// Usage: node tools/check-shanghai.mjs contracts/out
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const BANNED = new Map([
  [0x27, "MCOPY"],
  [0x5c, "TLOAD"],
  [0x5d, "TSTORE"],
  [0x49, "BLOBHASH"],
  [0x4a, "BLOBBASEFEE"],
]);

const outDir = process.argv[2] ?? "contracts/out";
let failures = 0;

// solc appends a CBOR metadata trailer to the runtime code (a2 64 'ipfs' ... 00 33).
// Its bytes are data, not opcodes: strip it before scanning, or random hash bytes
// (e.g. 0x5c, 0x49) would false-positive. The last 2 bytes are the metadata length.
function stripMetadata(bytes) {
  if (bytes.length < 2) return bytes;
  const metaLen = bytes.readUInt16BE(bytes.length - 2);
  const cut = bytes.length - 2 - metaLen;
  if (metaLen > 0 && cut >= 0) return bytes.subarray(0, cut);
  return bytes;
}

function checkArtifact(path) {
  const json = JSON.parse(readFileSync(path, "utf8"));
  const hex = json.deployedBytecode?.object;
  if (!hex || hex === "0x") return;
  const bytes = stripMetadata(Buffer.from(hex.slice(2), "hex"));
  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op >= 0x60 && op <= 0x7f) {
      i += op - 0x5f; // skip PUSH1..PUSH32 data
      continue;
    }
    if (BANNED.has(op)) {
      console.error(`FAIL ${path}: found ${BANNED.get(op)} (0x${op.toString(16)}) at byte ${i}`);
      failures++;
    }
  }
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (entry.name.endsWith(".json")) checkArtifact(p);
  }
}

if (!existsSync(outDir)) {
  console.error(`out dir not found: ${outDir} (run forge build first)`);
  process.exit(1);
}
walk(outDir);
if (failures > 0) {
  console.error(`${failures} Cancun-only opcode(s) found — contracts are NOT Shanghai-safe.`);
  process.exit(1);
}
console.log("Shanghai check passed: no Cancun-only opcodes in deployed bytecode.");
