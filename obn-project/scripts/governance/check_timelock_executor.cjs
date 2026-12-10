// scripts/governance/check_timelock_executor.cjs
//
// Read-only check of who may execute Timelock operations on Base. It loads no .env file, holds
// no key and sends no transaction.
//
//   node scripts/governance/check_timelock_executor.cjs            report the state
//   node scripts/governance/check_timelock_executor.cjs --require  exit 1 unless only the Safe executes
//   node scripts/governance/check_timelock_executor.cjs --rpc <https url>
//
// The rule (owner, 2026-12-10): only the Operator Safe executes Timelock operations. Run this
// before the Safe file governance-operations/2026-12-10-timelock-executor-safe-only.json is
// signed, after it is executed, and before any other Timelock file is issued or signed.
"use strict";

const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

const SAFE = "0x066e2FABb036deab7DC58bAde428F819AC3542DD";
const TIMELOCK = "0x86396526286769ace21982E798Df5eef2389f51c";
const FILE = path.join(__dirname, "..", "..", "..", "governance-operations", "2026-12-10-timelock-executor-safe-only.json");
const ROLES = {
  admin: ethers.ZeroHash,
  proposer: ethers.id("PROPOSER_ROLE"),
  executor: ethers.id("EXECUTOR_ROLE"),
  canceller: ethers.id("CANCELLER_ROLE"),
};
const TIMELOCK_ABI = [
  "function hasRole(bytes32,address) view returns (bool)",
  "function getMinDelay() view returns (uint256)",
  "function grantRole(bytes32,address)",
  "function revokeRole(bytes32,address)",
];
const SAFE_ABI = ["function getOwners() view returns (address[])", "function getThreshold() view returns (uint256)"];

function option(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : process.argv[at + 1] ?? "";
}

async function main() {
  const url = option("--rpc") ?? "https://mainnet.base.org";
  if (!/^https:\/\//.test(url)) throw new Error("--rpc must be an https address.");
  const provider = new ethers.JsonRpcProvider(url, 8453, { staticNetwork: true });
  const chainId = BigInt(await provider.send("eth_chainId", []));
  if (chainId !== 8453n) throw new Error(`This endpoint answers for chain ${chainId}, not Base (8453).`);
  const block = await provider.getBlock("finalized");
  const at = { blockTag: block.number };
  const timelock = new ethers.Contract(TIMELOCK, TIMELOCK_ABI, provider);
  const safe = new ethers.Contract(SAFE, SAFE_ABI, provider);

  const owners = await safe.getOwners(at);
  const threshold = await safe.getThreshold(at);
  const who = { "address(0), which means anyone": ethers.ZeroAddress, "the Safe": SAFE, "the Timelock itself": TIMELOCK };
  owners.forEach((owner, i) => { who[`Safe signer ${i + 1} (${owner})`] = owner; });

  console.log(`Base, finalized block ${block.number} (${new Date(block.timestamp * 1000).toISOString()})`);
  console.log(`Timelock ${TIMELOCK}, minimum delay ${await timelock.getMinDelay(at)} seconds`);
  console.log(`Safe ${SAFE}: ${threshold} of ${owners.length} signers\n`);
  const holds = {};
  for (const [role, id] of Object.entries(ROLES)) {
    holds[role] = [];
    for (const [name, address] of Object.entries(who)) {
      if (await timelock.hasRole(id, address, at)) holds[role].push(name);
    }
    console.log(`${role.padEnd(9)} held by: ${holds[role].join("; ") || "none of the addresses checked"}`);
  }
  console.log("\nOnly the addresses listed above were checked. A role granted to another address does not");
  console.log("show here: the Timelock's RoleGranted and RoleRevoked events on the block explorer do.");

  const open = holds.executor.includes("address(0), which means anyone");
  const safeHolds = holds.executor.includes("the Safe");
  const others = holds.executor.filter((name) => name !== "the Safe" && name !== "address(0), which means anyone");
  const safeOnly = !open && safeHolds && others.length === 0;

  // The Safe file, when present: same bytes as the two calls, and what they would do now.
  if (fs.existsSync(FILE)) {
    const file = JSON.parse(fs.readFileSync(FILE, "utf8"));
    const expected = [
      timelock.interface.encodeFunctionData("grantRole", [ROLES.executor, SAFE]),
      timelock.interface.encodeFunctionData("revokeRole", [ROLES.executor, ethers.ZeroAddress]),
    ];
    const same = file.chainId === "8453" && file.meta?.createdFromSafeAddress === SAFE && file.transactions?.length === 2 &&
      file.transactions.every((tx, i) => tx.to === TIMELOCK && tx.value === "0" && tx.data === expected[i]);
    console.log(`\nSafe file ${path.basename(FILE)}: ${same ? "holds exactly the two expected calls" : "DOES NOT MATCH the expected calls"}`);
    if (!same) process.exitCode = 1;
    if (same && !safeOnly) {
      for (const [i, tx] of file.transactions.entries()) {
        try {
          await provider.call({ from: SAFE, to: tx.to, data: tx.data, ...at });
          console.log(`  call ${i + 1} sent by the Safe: would succeed`);
        } catch (error) {
          console.log(`  call ${i + 1} sent by the Safe: WOULD FAIL (${error.shortMessage ?? error.message})`);
          process.exitCode = 1;
        }
      }
    }
  }

  console.log("");
  if (safeOnly) console.log("STATE: only the Safe executes Timelock operations.");
  else if (open) console.log("STATE: OPEN. Any wallet can execute a ready Timelock operation.");
  else console.log(`STATE: UNEXPECTED. Executor role held by: ${holds.executor.join("; ") || "nobody checked"}.`);
  if (process.argv.includes("--require") && !safeOnly) process.exitCode = 1;
}

main().catch((error) => { console.error(error.shortMessage ?? error.message); process.exitCode = 1; });
