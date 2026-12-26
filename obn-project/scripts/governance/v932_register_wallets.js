"use strict";
// V9.3.2 keeps two on-chain records that start empty for wallets from before the upgrade:
//   - the list of wallets with auto-claim on: registerAutoClaimWallets(address[])
//   - the pools each wallet is staked in:     syncStakedPools(address[])
// Both functions are open to anyone and only write what contract state already shows, so
// any funded account can send the calldata printed here; it needs no Timelock or Safe.
//
// Read-only: takes candidate wallets, checks each one against contract state at one block,
// and prints the wallets still to register or sync with the calldata for each call. Nothing
// is signed or broadcast. A wrong or incomplete candidate list cannot record anything false;
// it can only leave a wallet out, and the script can be rerun.
// First activation leaves unsynced old stakes incomplete. After a rollback even a complete
// record may be wrong. A file-only run cannot verify recovery, even with CHECK_RECORDS.
//
// The list is checked both ways: a wallet is printed when it is opted in but not listed, or
// listed with consent off (possible only after a period on V9.3.1). Every listed wallet is
// checked, whether or not it is among the candidates.
//
// CHECK_RECORDS=true compares the whole pool record of every candidate and every listed
// wallet with its balances and prints every wallet whose record differs, complete or not,
// staked or not. Required after a return from a
// rollback, when records marked complete can be out of date. Without it, only wallets with
// a stake and an incomplete record are printed, which is all a first upgrade needs.
//
// It also prints a third call that is not new in V9.3.2 and can be sent on V9.3.1 as well:
//   - batchBootstrap(address[]) for wallets that staked before V9.3 and have not deposited,
//     withdrawn or voted since. Such a wallet has no voting checkpoint yet, and its first
//     deposit, withdrawal or vote reads every pool to write one: cheap at 11 pools, about
//     1.2M gas at 300 (measured in the 23 December 2026 audit), which the app's card flow
//     would refuse. Sending it now, while there are few pools, removes that cost for good.
//
// READ_BLOCK=latest reads at the chain head instead of the last finalized block (the
// default). Use it straight after the upgrade executes, before that block is finalized.
//
//   npx hardhat run --no-compile scripts/governance/v932_register_wallets.js --network base
//
// After a return set REPAIR_FROM_BLOCK to the FIRST rollback execution block since the
// last verified repair. This enables whole-record checks and adds all stake, wallet-change
// and consent participants through the read block, including both boundaries. Keep the same
// start until the final verification. Use a logs provider with full coverage of this range.
//
// Candidates are the union of whichever of these files are given. Together they should hold
// every wallet with a stake (for the pool records) and every opted-in wallet:
//   ANALYTICS_STATE  the analytics worker's state.json; wallets are read from its balances
//   AUTOCLAIM_STATE  the claim worker's journal (state.json); wallets are read from its users
//   WALLETS_FILE     a JSON array of addresses
// With no files or repair block, only consent events are scanned, from START_BLOCK (default 51788354,
// the V9.3.1 upgrade block), which finds opted-in wallets but not other stakers. Base
// produces about 432,000 blocks a day, so that scan is tens of thousands of requests.
//   LOG_RPC_URL (explicit HTTPS Base endpoint required for all log scans)
//   LOG_RANGE (default 100), LOG_CONCURRENCY (default 4, capped at 16)
//   WALLETS_PER_CALL overrides the batch sizes. By default a sync call is sized to stay near
//   8M gas, because syncing one wallet reads every pool (measured: about 80,000 gas per
//   wallet at 11 pools and 816,000 at 300), and a registration call lists up to 100 wallets.
//   An override that could not fit in one transaction is refused.
const fs = require("fs");
const { STAKING_PROXY } = require("./v932_release");
const { registrationImplementation, checkSnapshot, reviewHistory } = require("./v932_repair_history");

// Gas planned for one sync call, and a generous model of what one wallet's sync costs.
const SYNC_CALL_GAS = 8_000_000;
const syncGasPerWallet = pools => 70_000 + 2_800 * pools;
// No printed call may be planned above this, well under Base's 16,777,216 per transaction.
const MAX_CALL_GAS = 14_000_000;
const REGISTER_GAS_PER_WALLET = 60_000; // measured: about 48,400
const WORD_POOLS = 240;
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const ABI = [
  "function version() view returns (string)",
  "function autoClaimPreference(address) view returns (bool enabled, uint256 nonce)",
  "function autoClaimWalletCount() view returns (uint256)",
  "function autoClaimWalletAt(uint256) view returns (address)",
  "function registerAutoClaimWallets(address[] users)",
  "function activePoolCount(address) view returns (uint256)",
  "function stakedPools(address user, uint256 index) view returns (bool complete, uint256 bits)",
  "function syncStakedPools(address[] users)",
  "function poolLength() view returns (uint256)",
  "function userAmount(uint256 pid, address user) view returns (uint256)",
  "function checkpointCount(address user) view returns (uint256)",
  "function batchBootstrap(address[] users)",
];

async function planRegistration(ethers, env, readFile = fs.readFileSync) {
  const repair = env.REPAIR_FROM_BLOCK !== undefined;
  if (env.CHECK_RECORDS !== undefined && !["true", "false"].includes(env.CHECK_RECORDS)) throw new Error("Invalid CHECK_RECORDS");
  if (repair && env.CHECK_RECORDS === "false") throw new Error("A return requires CHECK_RECORDS=true");
  const CHECK_RECORDS = repair || env.CHECK_RECORDS === "true";
  const READ_BLOCK = env.READ_BLOCK || "finalized";
  const WALLETS_PER_CALL = env.WALLETS_PER_CALL ? Number(env.WALLETS_PER_CALL) : undefined;
  if ((await ethers.provider.getNetwork()).chainId !== 8453n) throw new Error("Base mainnet required");
  if (!["finalized", "latest"].includes(READ_BLOCK)) throw new Error("READ_BLOCK must be finalized or latest");
  if (WALLETS_PER_CALL !== undefined && !(Number.isSafeInteger(WALLETS_PER_CALL) && WALLETS_PER_CALL >= 1)) {
    throw new Error("WALLETS_PER_CALL must be a whole number of at least 1");
  }
  const staking = new ethers.Contract(STAKING_PROXY, ABI, ethers.provider);
  const multicall = new ethers.Contract(MULTICALL3, [
    "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
  ], ethers.provider);
  const snapshot = await ethers.provider.getBlock(READ_BLOCK);
  if (!snapshot || !ethers.isHexString(snapshot.hash, 32)) throw new Error("Missing read block");
  const tip = snapshot.number;
  const version = await staking.version({ blockTag: tip });
  const implementation = await registrationImplementation(ethers.provider, version, tip);
  const live = version === "9.3.2";
  if (repair && !live) throw new Error("Wait for the V9.3.2 return before running repair");

  const json = name => JSON.parse(readFile(env[name], "utf8"));
  const fromFiles = [
    ...(env.ANALYTICS_STATE ? Object.keys(json("ANALYTICS_STATE").balances).map(key => key.split(":")[1]) : []),
    ...(env.AUTOCLAIM_STATE ? Object.keys(json("AUTOCLAIM_STATE").users) : []),
    ...(env.WALLETS_FILE ? json("WALLETS_FILE") : []),
  ];
  const sources = ["ANALYTICS_STATE", "AUTOCLAIM_STATE", "WALLETS_FILE"].filter(name => env[name]);
  let history = null;
  if (repair || !sources.length) {
    history = await reviewHistory(ethers, env, snapshot, implementation, repair);
    sources.push(repair ? "rollbackHistory" : "events");
  }
  const source = sources.join("+");
  const candidates = [...new Set([...fromFiles, ...(history?.wallets ?? [])].map(address => ethers.getAddress(address)))];

  const encode = (fn, args) => staking.interface.encodeFunctionData(fn, args);
  const decode = (fn, data) => staking.interface.decodeFunctionResult(fn, data);
  async function readAll(calls, read) {
    const out = [];
    for (let i = 0; i < calls.length; i += 200) {
      const results = await multicall.aggregate3.staticCall(calls.slice(i, i + 200).map(callData =>
        ({ target: STAKING_PROXY, allowFailure: false, callData })), { blockTag: tip });
      if (results.length !== Math.min(200, calls.length - i) || results.some(r => !r.success)) {
        throw new Error("Incomplete Multicall response");
      }
      for (const result of results) out.push(read(result.returnData));
    }
    return out;
  }

  const pools = Number(await staking.poolLength({ blockTag: tip }));

  // The list, both ways: every candidate and every listed wallet must be listed exactly
  // when its consent is on. registerAutoClaimWallets adds or removes to match.
  let listed = new Set();
  if (live) {
    const count = Number(await staking.autoClaimWalletCount({ blockTag: tip }));
    listed = new Set(await readAll(
      Array.from({ length: count }, (_, i) => encode("autoClaimWalletAt", [i])),
      data => decode("autoClaimWalletAt", data)[0]));
    if (listed.size !== count) throw new Error("Duplicate wallet in auto-claim list");
  }
  const listable = [...new Set([...candidates, ...listed])];
  const enabled = await readAll(
    listable.map(user => encode("autoClaimPreference", [user])),
    data => decode("autoClaimPreference", data)[0]);
  const toAdd = listable.filter((user, i) => enabled[i] && !listed.has(user));
  const toRemove = listable.filter((user, i) => !enabled[i] && listed.has(user));
  const toRegister = [...toAdd, ...toRemove];

  // The pool records.
  const checked = live && CHECK_RECORDS ? listable : candidates;
  const poolCounts = await readAll(
    checked.map(user => encode("activePoolCount", [user])),
    data => decode("activePoolCount", data)[0]);
  const stakers = checked.filter((_, i) => poolCounts[i] > 0n);
  // Stakers from before V9.3 that still have no voting checkpoint (valid on every version).
  const checkpoints = await readAll(
    stakers.map(user => encode("checkpointCount", [user])),
    data => decode("checkpointCount", data)[0]);
  const toBootstrap = stakers.filter((_, i) => checkpoints[i] === 0n);
  let unsynced = stakers;
  if (live && !CHECK_RECORDS) {
    // Wallets with a stake whose record is not complete. A wallet with no stake needs no
    // sync after a first upgrade: its record completes by itself on its next deposit.
    const complete = await readAll(
      stakers.map(user => encode("stakedPools", [user, 0])),
      data => decode("stakedPools", data)[0]);
    unsynced = stakers.filter((_, i) => !complete[i]);
  } else if (live) {
    // Every candidate and listed wallet, staked or not: the whole record against the balances.
    const words = Math.max(1, Math.ceil(pools / WORD_POOLS));
    const calls = [];
    for (const user of listable) {
      for (let word = 0; word < words; word++) calls.push(encode("stakedPools", [user, word]));
      for (let pid = 0; pid < pools; pid++) calls.push(encode("userAmount", [pid, user]));
    }
    const raw = await readAll(calls, data => data);
    let next = 0;
    unsynced = listable.filter((user, i) => {
      let complete = false, held = 0, matches = true;
      const bits = [];
      for (let word = 0; word < words; word++) {
        const result = decode("stakedPools", raw[next++]);
        complete = result[0];
        bits.push(result[1]);
      }
      for (let pid = 0; pid < pools; pid++) {
        const has = decode("userAmount", raw[next++])[0] > 0n;
        if (has) held++;
        const recorded = (bits[Math.floor(pid / WORD_POOLS)] >> BigInt(pid % WORD_POOLS) & 1n) === 1n;
        if (recorded !== has) matches = false;
      }
      if (BigInt(held) !== poolCounts[i]) throw new Error("activePoolCount differs from balances for " + user);
      const used = pools === 0 ? 0 : (pools - 1) % WORD_POOLS + 1;
      if (bits.at(-1) >> BigInt(used)) matches = false;
      return !matches || (held > 0 && !complete);
    });
  }

  await checkSnapshot(ethers.provider, snapshot);
  const summary = { block: tip, blockHash: snapshot.hash, readBlock: READ_BLOCK, version, implementation,
    source, candidates: candidates.length, checkedWallets: checked.length,
    coverage: repair ? "declared-rollback-range" : "candidates-only", history,
    optedIn: enabled.filter(Boolean).length, listed: listed.size,
    toRegister: toRegister.length, toAdd: toAdd.length, toRemove: toRemove.length,
    stakers: stakers.length, checkedWholeRecords: live && CHECK_RECORDS, toSync: unsynced.length,
    toBootstrap: toBootstrap.length };
  const perSyncCall = WALLETS_PER_CALL ?? Math.max(1, Math.min(50, Math.floor(SYNC_CALL_GAS / syncGasPerWallet(pools))));
  const perRegisterCall = WALLETS_PER_CALL ?? 100;
  if (perSyncCall * syncGasPerWallet(pools) > MAX_CALL_GAS) throw new Error(`${perSyncCall} wallet(s) per sync call cannot fit in one transaction at ${pools} pools`);
  if (perRegisterCall * REGISTER_GAS_PER_WALLET > MAX_CALL_GAS) throw new Error(`WALLETS_PER_CALL=${perRegisterCall} is too many for one registration call`);
  const sizing = { pools, walletsPerSyncCall: perSyncCall, walletsPerRegisterCall: perRegisterCall };
  const calls = [];
  for (const [fn, wallets, size] of [["registerAutoClaimWallets", toRegister, perRegisterCall], ["syncStakedPools", unsynced, perSyncCall], ["batchBootstrap", toBootstrap, perSyncCall]]) {
    for (let i = 0; i < wallets.length; i += size) {
      const batch = wallets.slice(i, i + size);
      calls.push({ call: fn, to: STAKING_PROXY, value: "0", wallets: batch, data: encode(fn, [batch]) });
    }
  }
  return { summary, sizing, calls };
}

async function main() {
  const { summary, sizing, calls } = await planRegistration(require("hardhat").ethers, process.env);
  console.log(JSON.stringify(summary));
  if (summary.version === "9.3.1") {
    console.log("V9.3.2 is not live. Only batchBootstrap can be sent at this block. Rerun after activation.");
  } else if (summary.coverage === "candidates-only") {
    console.warn("Candidate check only. After a rollback, rerun with REPAIR_FROM_BLOCK set to the earliest unrepaired rollback block.");
  }
  console.log(JSON.stringify(sizing));
  for (const call of calls) console.log(JSON.stringify(call));
}

module.exports = { planRegistration };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
