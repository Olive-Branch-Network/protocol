// scripts/governance/timelock_batch_helper.js
// Multi-call Timelock scheduleBatch / executeBatch Safe JSONs (several calls executed
// atomically, in order, as one operation), taking { targets, calldatas, label }. Builds on
// timelock_safe_helper.js, which since December 2026 has its own scheduleMany/executeMany
// taking { calls, label, slug }: the two are not interchangeable. The V9.3.2 and V9.4 release
// scripts use this one. Both write Safe transaction files only; nothing here sends a call.
"use strict";
const { ethers } = require("ethers");
const crypto = require("crypto");
const path = require("path");
const addrs = require("./addresses");
const { buildSafeJson, writeJson, outDir } = require("./timelock_safe_helper");

const iface = new ethers.Interface([
  "function scheduleBatch(address[] targets, uint256[] values, bytes[] data, bytes32 predecessor, bytes32 salt, uint256 delay) external",
  "function executeBatch(address[] targets, uint256[] values, bytes[] payloads, bytes32 predecessor, bytes32 salt) external payable",
]);
const PREDECESSOR = ethers.ZeroHash;

function computeOpId(targets, values, datas, salt) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["address[]", "uint256[]", "bytes[]", "bytes32", "bytes32"],
      [targets, values, datas, PREDECESSOR, salt]
    )
  );
}

/** Returns { salt, opId, outFile }. */
function scheduleMany({ targets, calldatas, label }) {
  if (!targets.length || targets.length !== calldatas.length) throw new Error("targets/calldatas mismatch");
  const salt   = "0x" + crypto.randomBytes(32).toString("hex");
  const values = targets.map(() => BigInt(0));
  const opId   = computeOpId(targets, values, calldatas, salt);
  const scheduleData = iface.encodeFunctionData("scheduleBatch", [
    targets, values, calldatas, PREDECESSOR, salt, addrs.TIMELOCK_DELAY,
  ]);
  const outFile = path.join(outDir(), `${new Date().toISOString().slice(0, 10)}-${label}-schedule.json`);
  writeJson(outFile, buildSafeJson(
    `OBN ${label} — Timelock schedule`,
    `Timelock.scheduleBatch (${targets.length} calls): ${label}. opId: ${opId}`,
    addrs.TIMELOCK,
    scheduleData,
  ));
  console.log(`\n✅ Schedule Safe JSON: ${outFile}`);
  console.log(`   Import into Safe Transaction Builder, sign with 2-of-3, execute.`);
  console.log(`\n📋 Save for execute step (needed in 24h):`);
  console.log(`   export SALT="${salt}"`);
  console.log(`   export OP_ID="${opId}"`);
  console.log(`\n   Monitor: OP_ID=${opId} node scripts/governance/timelock_countdown.js`);
  return { salt, opId, outFile };
}

/** Verifies opId against SALT before writing. Returns { outFile }. */
function executeMany({ targets, calldatas, label }) {
  const salt = process.env.SALT;
  const opId = process.env.OP_ID;
  if (!salt || !/^0x[a-fA-F0-9]{64}$/.test(salt))
    throw new Error("❌ SALT env var missing or invalid — copy it from the schedule step");
  if (!opId || !/^0x[a-fA-F0-9]{64}$/.test(opId))
    throw new Error("❌ OP_ID env var missing or invalid — copy it from the schedule step");
  const values   = targets.map(() => BigInt(0));
  const computed = computeOpId(targets, values, calldatas, salt);
  if (computed.toLowerCase() !== opId.toLowerCase())
    throw new Error(`❌ opId mismatch — parameters don't match the schedule step.\n   Computed: ${computed}\n   Expected: ${opId}`);
  console.log(`✅ opId verified: ${opId}`);
  const executeData = iface.encodeFunctionData("executeBatch", [targets, values, calldatas, PREDECESSOR, salt]);
  const outFile = path.join(outDir(), `${new Date().toISOString().slice(0, 10)}-${label}-execute.json`);
  writeJson(outFile, buildSafeJson(
    `OBN ${label} — Timelock execute`,
    `Timelock.executeBatch (${targets.length} calls): ${label}. opId: ${opId}`,
    addrs.TIMELOCK,
    executeData,
  ));
  console.log(`\n✅ Execute Safe JSON: ${outFile}`);
  console.log(`   Import into Safe Transaction Builder, sign with 2-of-3, execute.`);
  return { outFile };
}

module.exports = { scheduleMany, executeMany, computeOpId };
