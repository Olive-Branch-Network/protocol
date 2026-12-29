"use strict";

const { ethers } = require("ethers");
const { setTimeout: delay } = require("node:timers/promises");
const { STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, TIMELOCK,
  AUTOCLAIM_EXECUTOR, assertCandidateDeployed } = require("./v932_release");

const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
// Field 5 of the ERC-7201 obn.storage.MonthlyAutoClaim namespace.
const AUTO_CLAIM_UPGRADE_MONTH_SLOT = "0xc6b51576401e3082bd2c422154b886102daceff435e21128d4554e98c947de05";
const events = new ethers.Interface([
  "event AutoClaimPreferenceChanged(address indexed user, bool enabled, uint256 consentNonce)",
  "event Deposit(address indexed user, uint256 indexed pid, uint256 amount)",
  "event Withdraw(address indexed user, uint256 indexed pid, uint256 amount)",
  "event CharityWalletUpdated(uint256 indexed pid, address indexed oldWallet, address indexed newWallet)",
  "event LockedAmountSet(uint256 indexed pid, address indexed user, uint256 amount)",
  "event Upgraded(address indexed implementation)",
]);

function positiveInteger(name, value) {
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(name + " must be a positive whole number");
  }
  return Number(value);
}

// Read at the same block as registration. A return without activation can still say 9.3.1.
async function registrationImplementation(provider, version, blockTag) {
  const word = await provider.getStorage(STAKING_PROXY, IMPLEMENTATION_SLOT, blockTag);
  const address = ethers.getAddress(ethers.dataSlice(word, 12));
  if (address === STAKING_BASELINE && version === "9.3.1") return address;
  if (version !== "9.3.2" || address === STAKING_BASELINE) {
    throw new Error("Unexpected staking version / implementation pair: " + version + " at " + address);
  }
  await assertCandidateDeployed(provider, "OBNStakingPoolsV932", address, { blockTag });
  if (BigInt(await provider.getStorage(STAKING_PROXY, AUTO_CLAIM_UPGRADE_MONTH_SLOT, blockTag)) === 0n) {
    throw new Error("Missing staking activation month. Verify activation before planning registration.");
  }
  return address;
}

async function checkSnapshot(provider, snapshot) {
  const block = await provider.getBlock(snapshot.number);
  if (!block || block.number !== snapshot.number || !ethers.isHexString(snapshot.hash, 32) || block.hash !== snapshot.hash) {
    throw new Error("Block hash mismatch or missing snapshot at " + snapshot.number);
  }
}

async function getRange(provider, filter, signal) {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try { return await provider.getLogs(filter); }
    catch (error) {
      if (attempt === 6) throw error;
      await delay(500 * 2 ** attempt, undefined, { signal });
    }
  }
}

// A single inclusive range also covers any intermediate returns and repeated rollbacks.
// Boundary events constrain the operator's choice of start but cannot prove it is early
// enough, or that an RPC delivered every log. Membership is checked separately by storage.
async function scanCandidates({ provider, logs, snapshot, implementation, repair, env }) {
  const fromBlock = repair
    ? positiveInteger("REPAIR_FROM_BLOCK", env.REPAIR_FROM_BLOCK)
    : positiveInteger("START_BLOCK", env.START_BLOCK ?? "51788354");
  if (fromBlock > snapshot.number) throw new Error((repair ? "REPAIR_FROM_BLOCK" : "START_BLOCK") + " is after the read block");
  const range = positiveInteger("LOG_RANGE", env.LOG_RANGE ?? "100");
  const concurrency = positiveInteger("LOG_CONCURRENCY", env.LOG_CONCURRENCY ?? "4");
  const names = ["AutoClaimPreferenceChanged"];
  if (repair) names.push("Deposit", "Withdraw", "CharityWalletUpdated", "LockedAmountSet", "Upgraded");
  const topics = [names.map(name => events.getEvent(name).topicHash)];
  if ((await logs.getNetwork()).chainId !== 8453n) throw new Error("Base mainnet required for logs");
  await checkSnapshot(logs, snapshot);
  const wallets = new Set(), upgrades = [], lockKeys = new Map();
  function noteLockKey(pid, wallet) {
    wallets.add(wallet);
    lockKeys.set(pid + ":" + wallet, { pid: String(pid), wallet });
  }
  const controller = new AbortController();
  let next = fromBlock;
  async function worker() {
    while (!controller.signal.aborted && next <= snapshot.number) {
      const start = next, end = Math.min(start + range - 1, snapshot.number);
      next = end + 1;
      const found = await getRange(logs, { address: STAKING_PROXY, topics, fromBlock: start, toBlock: end }, controller.signal);
      if (!Array.isArray(found)) throw new Error("Missing staking logs for blocks " + start + " to " + end);
      for (const log of found) {
        if (log.removed || ethers.getAddress(log.address) !== STAKING_PROXY ||
            !Number.isSafeInteger(log.blockNumber) || log.blockNumber < start || log.blockNumber > end ||
            !Number.isSafeInteger(log.index) || log.index < 0 || !ethers.isHexString(log.blockHash, 32) ||
            (log.blockNumber === snapshot.number && log.blockHash !== snapshot.hash)) {
          throw new Error("Inconsistent staking log in blocks " + start + " to " + end);
        }
        const event = events.parseLog(log);
        if (!event || !names.includes(event.name)) throw new Error("Unexpected staking event");
        if (event.name === "Upgraded") {
          upgrades.push({ block: log.blockNumber, index: log.index, hash: log.blockHash, implementation: event.args.implementation });
        } else if (event.name === "CharityWalletUpdated") {
          noteLockKey(event.args.pid, event.args.oldWallet);
          noteLockKey(event.args.pid, event.args.newWallet);
        } else if (event.name === "LockedAmountSet") {
          noteLockKey(event.args.pid, event.args.user);
        } else {
          wallets.add(event.args.user);
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, 16) }, worker));
  } finally {
    controller.abort();
  }
  await checkSnapshot(logs, snapshot);
  if (repair) {
    upgrades.sort((a, b) => a.block - b.block || a.index - b.index);
    if (upgrades[0]?.block !== fromBlock || upgrades[0].implementation !== STAKING_BASELINE) {
      throw new Error("REPAIR_FROM_BLOCK must be the first unrepaired rollback block with Upgraded to the V9.3.1 baseline");
    }
    if (upgrades.at(-1).implementation !== implementation) {
      throw new Error("Upgrade history does not end on the observed implementation");
    }
    const reviewed = new Set([implementation]);
    for (const [i, upgrade] of upgrades.entries()) {
      await checkSnapshot(provider, { number: upgrade.block, hash: upgrade.hash });
      const previous = upgrades[i - 1];
      if (previous && previous.block === upgrade.block && previous.index === upgrade.index) {
        throw new Error("Duplicate upgrade log index");
      }
      if ((upgrade.implementation === STAKING_BASELINE) !== (i % 2 === 0)) {
        throw new Error("Unexpected implementation sequence in rollback history");
      }
      if (!reviewed.has(upgrade.implementation) && upgrade.implementation !== STAKING_BASELINE) {
        await assertCandidateDeployed(provider, "OBNStakingPoolsV932", upgrade.implementation, { blockTag: snapshot.number });
        reviewed.add(upgrade.implementation);
      }
    }
  }
  return { fromBlock, toBlock: snapshot.number, upgrades, wallets: [...wallets].sort(),
    lockKeys: [...lockKeys.keys()].sort().map(key => lockKeys.get(key)) };
}

// Check every lock touched and both sides of every wallet change, even if the wallet
// was later restored. A lock predating the scan and never touched needs a prior census.
async function checkWindowLocks(ethers, keys, blockTag) {
  const staking = new ethers.Contract(STAKING_PROXY, [
    "function getPoolInfo(uint256) view returns(address,uint256)",
    "function lockedAmount(uint256,address) view returns(uint256)",
    "function userAmount(uint256,address) view returns(uint256)",
  ], ethers.provider);
  const current = new Map();
  for (const { pid, wallet } of keys) {
    const lock = await staking.lockedAmount(pid, wallet, { blockTag });
    if (lock === 0n) continue;
    if (!current.has(pid)) current.set(pid, (await staking.getPoolInfo(pid, { blockTag }))[0]);
    if (current.get(pid) !== wallet || lock > await staking.userAmount(pid, wallet, { blockTag })) {
      throw new Error("Unexpected lock in pool " + pid + " at " + wallet + " at block " + blockTag +
        ". Investigate the position before proceeding. A record sync cannot change a lock.");
    }
  }
}

function logProvider(eth, env) {
  const url = env.LOG_RPC_URL?.trim();
  if (!url || !URL.canParse(url) || new URL(url).protocol !== "https:") {
    throw new Error("LOG_RPC_URL (HTTPS) is required for a history scan");
  }
  return new eth.JsonRpcProvider(url, 8453, { batchMaxCount: 1, cacheTimeout: -1 });
}

// Both reviewed layouts put the dynamic phases array length at slot 4. Reading
// that length prevents an RPC error on phases(i) from looking like end of data.
async function checkReturnPhases(provider, blockTag) {
  const length = BigInt(await provider.getStorage(STAKING_PROXY, 4, blockTag));
  const staking = new ethers.Contract(STAKING_PROXY, [
    "function phases(uint256) view returns (uint256 start,uint256 end,uint256 bps)",
  ], provider);
  // Existing phases are append-only. See the reviewed fork evidence, phaseBound.livePhases.
  const initialRates = [1000n, 750n, 500n, 250n, 125n];
  if (length < BigInt(initialRates.length)) throw new Error("Missing original emission phases");
  let previousEnd = 1757119859n;
  const phases = [];
  for (let i = 0n; i < length; ++i) {
    const { start, end, bps } = await staking.phases(i, { blockTag });
    if (start !== previousEnd || end <= start || end === ethers.MaxUint256 || bps > 1000n) {
      throw new Error("Invalid emission phase " + i + " (check dates, continuity and the 1000 bps bound)");
    }
    if (i < initialRates.length && (bps !== initialRates[i] || end - start !== 63072000n)) {
      throw new Error("Original emission phase changed at " + i);
    }
    phases.push({ start: String(start), end: String(end), bps: String(bps) });
    previousEnd = end;
  }
  return phases;
}

// Include operations scheduled before the rollback. Restrict execution to the
// one ready return id, independently bound to the batch and salt by the caller.
async function checkReturnQueue(eth, env, snapshot, action) {
  const { DEPLOYED_AT, reconcileTimelock } = require("./timelock_history.cjs");
  if (!["check", "schedule", "execute"].includes(action)) throw new Error("Unexpected return action");
  if (action === "execute" && !ethers.isHexString(env.OP_ID, 32)) throw new Error("OP_ID is required");
  if (!Number.isSafeInteger(snapshot.number) || snapshot.number < DEPLOYED_AT) throw new Error("Invalid return snapshot");
  const width = positiveInteger("TIMELOCK_LOG_RANGE", env.TIMELOCK_LOG_RANGE ?? "10000");
  const logs = logProvider(eth, env);
  try {
    if ((await logs.getNetwork()).chainId !== 8453n) throw new Error("Base mainnet required for Timelock logs");
    await checkSnapshot(logs, snapshot);
    const records = [];
    const signal = new AbortController().signal;
    for (let from = DEPLOYED_AT; from <= snapshot.number; from += width) {
      const to = Math.min(from + width - 1, snapshot.number);
      const rows = await getRange(logs, { address: TIMELOCK, fromBlock: from, toBlock: to }, signal);
      if (!Array.isArray(rows)) throw new Error("Missing Timelock logs");
      for (const row of rows) {
        if (row.removed || ethers.getAddress(row.address) !== TIMELOCK || !ethers.isHexString(row.blockHash, 32) ||
            !Number.isSafeInteger(row.blockNumber) || row.blockNumber < from || row.blockNumber > to ||
            !Number.isSafeInteger(row.index) || row.index < 0) throw new Error("Inconsistent Timelock log");
        records.push(row);
      }
    }
    records.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
    const blocks = new Map();
    for (const [i, row] of records.entries()) {
      const prior = records[i - 1];
      if (prior?.blockNumber === row.blockNumber && prior.index === row.index) throw new Error("Duplicate Timelock log");
      if (!blocks.has(row.blockNumber)) blocks.set(row.blockNumber, (await eth.provider.getBlock(row.blockNumber)).hash);
      if (blocks.get(row.blockNumber) !== row.blockHash) throw new Error("Timelock log block hash mismatch");
    }
    const result = await reconcileTimelock(eth.provider, records, snapshot.number);
    if (result.disagreements.length || result.unknown.length || !result.expectedOnly) {
      throw new Error("Unexpected Timelock roles or inconsistent history. Reconcile timelock_history.cjs before proceeding.");
    }
    const open = result.open;
    if (action === "execute") {
      if (open.length !== 1 || open[0].state !== "ready" || open[0].id !== env.OP_ID.toLowerCase()) {
        throw new Error("The exact ready return must be the only open Timelock operation");
      }
    } else if (open.length) {
      throw new Error("Unexpected open Timelock operation(s): " + open.map(op => op.id).join(", "));
    }
    await checkSnapshot(logs, snapshot);
    await checkSnapshot(eth.provider, snapshot);
    // The deployment-to-snapshot scan can take minutes. Any later Timelock
    // activity invalidates this result, including a role or delay change.
    const latest = await eth.provider.getBlock("latest");
    if (latest.number < snapshot.number) throw new Error("Return head moved backwards");
    await checkSnapshot(logs, latest);
    for (let from = snapshot.number + 1; from <= latest.number; from += width) {
      const rows = await getRange(logs, { address: TIMELOCK, fromBlock: from,
        toBlock: Math.min(latest.number, from + width - 1) }, signal);
      if (!Array.isArray(rows) || rows.length) throw new Error("Recheck Timelock history after activity or incomplete logs during the scan");
    }
    await checkSnapshot(logs, latest);
    await checkSnapshot(eth.provider, latest);
    return { latest, operationsChecked: result.list.length, openIds: open.map(op => op.id) };
  } finally {
    logs.destroy();
  }
}

async function reviewHistory(ethers, env, snapshot, implementation, repair) {
  const provider = ethers.provider;
  const logs = logProvider(ethers, env);
  try {
    const history = await scanCandidates({ provider, logs, snapshot, implementation, repair, env });
    if (repair) await checkWindowLocks(ethers, history.lockKeys, snapshot.number);
    return history;
  } finally {
    logs.destroy();
  }
}

async function checkReturnHistory(ethers, env, snapshot) {
  const staking = new ethers.Contract(STAKING_PROXY, ["function version() view returns(string)"], ethers.provider);
  const version = await staking.version({ blockTag: snapshot.number });
  if (version !== "9.3.1") throw new Error("Return preflight requires staking version 9.3.1");
  const implementation = await registrationImplementation(ethers.provider, version, snapshot.number);
  const history = await reviewHistory(ethers, env, snapshot, implementation, true);
  await checkSnapshot(ethers.provider, snapshot);
  return history;
}

// Check one canonical block before returning and after either switch. The legacy
// charity getter is meaningful only while v9.3.1 is running. The two expected
// addresses come from the preflight so a changed proxy invalidates that plan.
async function checkRecoveryState(provider, snapshot, stakingImpl, lensImpl) {
  const blockTag = snapshot.number;
  const at = { blockTag };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  for (const [proxy, expected] of [[STAKING_PROXY, stakingImpl], [LENS_PROXY, lensImpl]]) {
    const word = await provider.getStorage(proxy, IMPLEMENTATION_SLOT, blockTag);
    if (!same(word, ethers.zeroPadValue(expected, 32))) throw new Error("Implementation changed at " + proxy);
  }
  const baseline = same(stakingImpl, STAKING_BASELINE);
  if (!baseline) await assertCandidateDeployed(provider, "OBNStakingPoolsV932", stakingImpl, at);
  if (!same(lensImpl, LENS_BASELINE)) await assertCandidateDeployed(provider, "OBNStakingLens", lensImpl, at);
  const staking = new ethers.Contract(STAKING_PROXY, [
    "function owner() view returns(address)", "function version() view returns(string)",
    "function autoClaimExecutor() view returns(address)", "function currentAutoClaimMonth() view returns(uint256)",
    "function poolLength() view returns(uint256)", "function charityAccrued(uint256) view returns(uint256)",
  ], provider);
  const lens = new ethers.Contract(LENS_PROXY, [
    "function owner() view returns(address)", "function stakingPools() view returns(address)",
  ], provider);
  if (!same(await staking.owner(at), TIMELOCK) || !same(await lens.owner(at), TIMELOCK)) throw new Error("Unexpected owner");
  if (!same(await lens.stakingPools(at), STAKING_PROXY)) throw new Error("Unexpected Lens wiring");
  if (!same(await staking.autoClaimExecutor(at), AUTOCLAIM_EXECUTOR)) throw new Error("Unexpected autoclaim executor");
  const version = await staking.version(at);
  if (version !== (baseline ? "9.3.1" : "9.3.2")) throw new Error("Unexpected staking version " + version + " at " + stakingImpl);
  const upgradeMonth = BigInt(await provider.getStorage(STAKING_PROXY, AUTO_CLAIM_UPGRADE_MONTH_SLOT, blockTag));
  const month = await staking.currentAutoClaimMonth(at);
  const utc = new Date(snapshot.timestamp * 1000);
  if (month !== BigInt(utc.getUTCFullYear() * 12 + utc.getUTCMonth() + 1)) throw new Error("Chain month differs from the block timestamp");
  if (baseline ? upgradeMonth !== 0n : upgradeMonth === 0n || upgradeMonth > month) {
    throw new Error("Unexpected activation month " + upgradeMonth + " for " + version + " in " + month);
  }
  if (baseline) {
    const count = await staking.poolLength(at);
    for (let pid = 0n; pid < count; pid++) {
      if (await staking.charityAccrued(pid, at) !== 0n) throw new Error("Nonzero legacy charity bucket at pool " + pid);
    }
  }
  await checkSnapshot(provider, snapshot);
  return { version, month, upgradeMonth };
}

module.exports = { AUTO_CLAIM_UPGRADE_MONTH_SLOT, registrationImplementation, checkSnapshot, reviewHistory, checkReturnHistory, checkRecoveryState,
  checkReturnPhases, checkReturnQueue };
