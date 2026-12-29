"use strict";
// Offline, no Hardhat initialization or RPC. Run with the installed Mocha CLI.
const assert = require("node:assert/strict");
const { ethers } = require("ethers");
const { planRegistration } = require("../scripts/governance/v932_register_wallets");
const { checkReturnHistory } = require("../scripts/governance/v932_repair_history");
const { STAKING_PROXY, STAKING_BASELINE, CANDIDATES } = require("../scripts/governance/v932_release");
const artifact = require("../artifacts/contracts/StakingPoolsV932.sol/OBNStakingPoolsV932.json");
const abi = new ethers.Interface(artifact.abi);
const address = i => ethers.getAddress(ethers.toBeHex(i, 20));
const [impl, x, y, z, t] = [1, 2, 3, 4, 5].map(address);
let runtime = artifact.deployedBytecode;
for (const start of CANDIDATES.OBNStakingPoolsV932.immutables) {
  const offset = 2 + start * 2;
  runtime = runtime.slice(0, offset) + ethers.zeroPadValue(impl, 32).slice(2) + runtime.slice(offset + 64);
}
const block = number => ({ number, hash: ethers.toBeHex(number, 32) });
const state = (held = [], bits = [], complete = true, enabled = false) => ({ held, bits, complete, enabled });

function fixture() {
  const env = { LOG_RPC_URL: "https://logs.invalid", REPAIR_FROM_BLOCK: "10", LOG_RANGE: "2", LOG_CONCURRENCY: "1",
    ANALYTICS_STATE: "analytics", AUTOCLAIM_STATE: "worker", WALLETS_FILE: "extra" };
  const files = { analytics: { balances: {} }, worker: { users: {} }, extra: [] };
  const rows = {}, logs = [], ranges = [];
  const chain = { version: "9.3.2", impl, runtime, month: 24324, pools: 3, listed: [], locks: {}, current: x };
  const tip = block(16);
  function emit(n, name, ...args) {
    logs.push({ ...abi.encodeEventLog(abi.getEvent(name), args), index: logs.length,
      address: STAKING_PROXY, removed: false, blockNumber: n, blockHash: block(n).hash });
  }
  emit(10, "Upgraded", STAKING_BASELINE);
  emit(16, "Upgraded", impl);
  const provider = {
    getNetwork: async () => ({ chainId: 8453n }),
    getBlock: async n => typeof n === "number" ? block(n) : tip,
    getStorage: async (proxy, slot, n) => {
      assert.equal(proxy, STAKING_PROXY);
      assert.equal(n, tip.number);
      if (slot === "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc") return ethers.zeroPadValue(chain.impl, 32);
      assert.equal(slot, "0xc6b51576401e3082bd2c422154b886102daceff435e21128d4554e98c947de05");
      return ethers.toBeHex(chain.month, 32);
    },
    getCode: async (a, n) => { assert.equal(n, tip.number); assert.equal(a, impl); return chain.runtime; },
  };
  const history = {
    destroy() {},
    getNetwork: provider.getNetwork, getBlock: provider.getBlock,
    getLogs: async ({ address: target, fromBlock, toBlock, topics }) => {
      assert.equal(target, STAKING_PROXY);
      ranges.push([fromBlock, toBlock]);
      return logs.filter(l => l.blockNumber >= fromBlock && l.blockNumber <= toBlock && topics[0].includes(l.topics[0])).reverse();
    },
  };
  class Contract {
    constructor(target, schema) { this.interface = new ethers.Interface(schema); }
    async version({ blockTag }) { assert.equal(blockTag, tip.number); return chain.version; }
    async poolLength() { return BigInt(chain.pools); }
    async autoClaimWalletCount() { return BigInt(chain.listed.length); }
    async lockedAmount(pid, user, { blockTag }) {
      assert.equal(blockTag, tip.number);
      return chain.locks[pid + ":" + user] ?? 0n;
    }
    async getPoolInfo(pid, { blockTag }) {
      assert.equal(blockTag, tip.number);
      return [chain.current, 10n];
    }
    async userAmount(pid, user, { blockTag }) {
      assert.equal(blockTag, tip.number);
      return rows[user]?.held.includes(Number(pid)) ? 10n : 0n;
    }
    aggregate3 = { staticCall: async (calls, { blockTag }) => {
      assert.equal(blockTag, tip.number);
      assert.ok(calls.length <= 200);
      return calls.map(call => {
        assert.equal(call.target, STAKING_PROXY);
        assert.equal(call.allowFailure, false);
        const { name, args: [a, b] } = abi.parseTransaction({ data: call.callData });
        const row = rows[name === "userAmount" ? b : a] ?? state();
        let result;
        switch (name) {
          case "autoClaimWalletAt": result = [chain.listed[Number(a)]]; break;
          case "autoClaimPreference": result = [row.enabled, 1]; break;
          case "activePoolCount": result = [row.count ?? row.held.length]; break;
          case "checkpointCount": result = [1]; break;
          case "userAmount": result = [Number(row.held.includes(Number(a)))]; break;
          case "stakedPools": result = [row.complete, row.bits.reduce((bits, pid) =>
            Math.floor(pid / 240) === Number(b) ? bits | (1n << BigInt(pid % 240)) : bits, 0n)]; break;
          default: throw Error(name);
        }
        return { success: true, returnData: abi.encodeFunctionResult(name, result) };
      });
    } };
  }
  const rpc = { ...ethers, provider, Contract, JsonRpcProvider: class { constructor() { return history; } } };
  const run = () => planRegistration(rpc, env, key => JSON.stringify(files[key]));
  const preflight = () => checkReturnHistory(rpc, env, tip);
  return { env, files, chain, rows, emit, logs, ranges, provider, history, run, preflight };
}

function decoded(plan, fn) {
  return plan.calls.filter(c => c.call === fn).flatMap(c => {
    assert.equal(c.to, STAKING_PROXY);
    assert.equal(c.value, "0");
    return Array.from(abi.decodeFunctionData(fn, c.data)[0]);
  });
}

describe("V9.3.2 wallet registration and return coverage", function () {
  it("uses the real ethers bindings and decodes the entire read batch at one fixed block", async () => {
    const f = fixture();
    f.emit(11, "Withdraw", x, 0, 2);
    const multi = new ethers.Interface([
      "function aggregate3((address,bool,bytes)[]) view returns ((bool,bytes)[])",
    ]);
    const answers = {
      version: ["9.3.2"], poolLength: [1], autoClaimWalletCount: [0],
      autoClaimPreference: [false, 2], activePoolCount: [0], stakedPools: [true, 1], userAmount: [0],
    };
    const answer = data => {
      const { name } = abi.parseTransaction({ data });
      return abi.encodeFunctionResult(name, answers[name]);
    };
    f.provider.call = async tx => {
      assert.equal(tx.blockTag, 16);
      if (tx.to === STAKING_PROXY) return answer(tx.data);
      assert.equal(tx.to.toLowerCase(), "0xca11bde05977b3631167028862be2a173976ca11");
      const [calls] = multi.decodeFunctionData("aggregate3", tx.data);
      return multi.encodeFunctionResult("aggregate3", [calls.map(([target, allowFailure, data]) => {
        assert.equal(target, STAKING_PROXY);
        assert.equal(allowFailure, false);
        return [true, answer(data)];
      })]);
    };
    const bindings = { ...ethers, provider: f.provider, JsonRpcProvider: class { constructor() { return f.history; } } };
    const plan = await planRegistration(bindings, { REPAIR_FROM_BLOCK: "10", LOG_RPC_URL: f.env.LOG_RPC_URL });
    assert.deepEqual(decoded(plan, "syncStakedPools"), [x]);
    assert.equal(plan.summary.blockHash, block(16).hash);
    assert.equal(plan.summary.implementation, impl);
    assert.equal(plan.summary.readBlock, "finalized");
  });

  it("recovers an exited, unlisted wallet absent from every file, then verifies the repaired state", async () => {
    const f = fixture();
    f.rows[x] = state([], [0]);
    f.emit(10, "Withdraw", x, 0, 12);
    const before = await f.run();
    assert.equal(before.summary.checkedWholeRecords, true);
    assert.deepEqual(f.ranges, [[10, 11], [12, 13], [14, 15], [16, 16]]);
    assert.deepEqual(decoded(before, "syncStakedPools"), [x]);
    f.rows[x] = state();
    const after = await f.run();
    assert.equal(after.summary.toSync, 0);
    assert.equal(after.summary.candidates, 1);
  });

  it("includes earlier rollback windows, migration endpoints, forced exits and the last boundary", async () => {
    const f = fixture();
    f.emit(11, "CharityWalletUpdated", 0, x, y);
    f.emit(12, "Upgraded", impl);
    f.emit(14, "Upgraded", STAKING_BASELINE);
    f.emit(15, "Withdraw", z, 2, 13);
    f.emit(16, "Deposit", t, 2, 5);
    f.rows[x] = state([], [0]);
    f.rows[y] = state([0], [], false);
    f.rows[z] = state([], [2], false);
    f.rows[t] = state([2], []);
    const plan = await f.run();
    assert.equal(plan.summary.history.upgrades.length, 4);
    assert.deepEqual(decoded(plan, "syncStakedPools").sort(), [x, y, z, t].sort());
  });

  it("adds preference-only changes, checks listed wallets and removes a stale listing", async () => {
    const f = fixture();
    f.chain.listed = [y];
    f.rows[y] = state([], [1]);
    f.rows[x] = state([], [], false, true);
    f.emit(14, "AutoClaimPreferenceChanged", x, true, 1);
    const plan = await f.run();
    assert.deepEqual(decoded(plan, "registerAutoClaimWallets"), [x, y]);
    assert.deepEqual(decoded(plan, "syncStakedPools"), [y]);
    assert.equal(plan.summary.toRemove, 1);
  });

  it("unions all file sources, deduplicates top-ups, compares membership across words and after reentry", async () => {
    const f = fixture();
    f.chain.pools = 242;
    f.files.analytics.balances["0:" + x] = "10";
    f.files.worker.users[y] = true;
    f.files.extra = [z, x];
    f.rows[x] = state([0], [0]);
    f.rows[y] = state([240], [1]);
    f.rows[z] = state([2], [1, 2]);
    f.emit(11, "Deposit", x, 0, 2);
    f.emit(12, "Deposit", x, 0, 3);
    const plan = await f.run();
    assert.equal(plan.summary.candidates, 3);
    assert.deepEqual(decoded(plan, "syncStakedPools").sort(), [y, z].sort());
  });

  it("does not require files or rely on chronological RPC delivery", async () => {
    const f = fixture();
    for (const name of ["ANALYTICS_STATE", "AUTOCLAIM_STATE", "WALLETS_FILE"]) delete f.env[name];
    f.env.LOG_RANGE = "50";
    f.emit(11, "Withdraw", x, 1, 23);
    f.rows[x] = state([], [1]);
    assert.deepEqual(decoded(await f.run(), "syncStakedPools"), [x]);
  });

  it("keeps the file-only first upgrade and pre-upgrade preview offline from the log service", async () => {
    const f = fixture();
    delete f.env.REPAIR_FROM_BLOCK;
    f.files.extra = [x];
    f.rows[x] = state([1], [], false);
    assert.equal((await f.run()).summary.toSync, 1);
    f.chain.impl = STAKING_BASELINE;
    f.chain.version = "9.3.1";
    f.chain.month = 0;
    const preview = await f.run();
    assert.equal(preview.summary.checkedWholeRecords, false);
    assert.equal(preview.summary.history, null);
    assert.deepEqual(f.ranges, []);
  });

  it("retains the original consent-only scan when no files or repair range are supplied", async () => {
    const f = fixture();
    for (const key of Object.keys(f.env)) delete f.env[key];
    f.env.START_BLOCK = "10";
    f.env.LOG_RPC_URL = "https://logs.invalid";
    f.emit(11, "Withdraw", x, 1, 1);
    f.emit(12, "AutoClaimPreferenceChanged", y, true, 1);
    f.rows[y] = state([], [], false, true);
    const plan = await f.run();
    assert.equal(plan.summary.candidates, 1);
    assert.deepEqual(decoded(plan, "registerAutoClaimWallets"), [y]);
  });

  it("rejects invalid ranges, inconsistent settings and missing rollback or return boundaries", async () => {
    for (const [key, value] of [["REPAIR_FROM_BLOCK", "0"], ["REPAIR_FROM_BLOCK", "17"], ["REPAIR_FROM_BLOCK", "11"],
      ["LOG_RANGE", "0"], ["LOG_CONCURRENCY", "-1"], ["CHECK_RECORDS", "false"]]) {
      const f = fixture();
      f.env[key] = value;
      await assert.rejects(f.run(), /REPAIR_FROM_BLOCK|LOG_RANGE|LOG_CONCURRENCY|CHECK_RECORDS/);
    }
    const f = fixture();
    f.logs.pop();
    await assert.rejects(f.run(), /return|upgrade/i);
  });

  it("refuses a changed snapshot, removed logs, or an inconsistent logs provider", async () => {
    const f = fixture();
    f.history.getBlock = async () => block(99);
    await assert.rejects(f.run(), /block|snapshot/i);
    const g = fixture();
    g.logs[0].removed = true;
    await assert.rejects(g.run(), /log/i);
    const h = fixture();
    h.provider.getBlock = async n => block(typeof n === "number" ? 17 : 16);
    await assert.rejects(h.run(), /block|snapshot/i);
    const i = fixture();
    i.history.getNetwork = async () => ({ chainId: 1n });
    await assert.rejects(i.run(), /chain|Base/i);
  });

  it("refuses label-only activation, wrong implementation, unknown version and duplicate listings", async () => {
    for (const update of [{ month: 0 }, { version: "9.3.1" }, { version: "9.4" },
      { runtime: runtime.slice(0, -2) + "ff" }, { listed: [y, y] }]) {
      const f = fixture();
      Object.assign(f.chain, update);
      await assert.rejects(f.run(), /activation|version|implementation|reviewed|duplicate/i);
    }
  });

  it("stops on a count inconsistency even for a listed-only wallet", async () => {
    const f = fixture();
    f.chain.listed = [x];
    f.rows[x] = { ...state([0, 1], [0], true, true), count: 1 };
    await assert.rejects(f.run(), /activePoolCount/);
  });

  it("requires an explicit HTTPS log endpoint for history and repair but not a file-only preview", async () => {
    for (const url of [undefined, "", "   ", "http://plain.invalid", "junk"]) {
      const f = fixture();
      f.env.LOG_RPC_URL = url;
      await assert.rejects(f.run(), /LOG_RPC_URL/);
      f.chain.version = "9.3.1";
      f.chain.impl = STAKING_BASELINE;
      await assert.rejects(f.preflight(), /LOG_RPC_URL/);
      assert.deepEqual(f.ranges, []);
    }
  });

  it("refuses a stray lock on a temporarily selected wallet, both before and after return", async () => {
    const f = fixture();
    f.logs.pop();
    f.chain.impl = STAKING_BASELINE;
    f.chain.version = "9.3.1";
    f.rows[x] = state([0], [0]);
    f.rows[y] = state([0], [0]);
    f.chain.locks["0:" + x] = 10n;
    f.emit(11, "CharityWalletUpdated", 0, x, y);
    f.emit(12, "LockedAmountSet", 0, y, 5);
    f.emit(13, "CharityWalletUpdated", 0, y, x);
    f.chain.locks["0:" + y] = 5n;
    await assert.rejects(f.preflight(), /Unexpected lock/);
    f.chain.impl = impl;
    f.chain.version = "9.3.2";
    f.emit(16, "Upgraded", impl);
    await assert.rejects(f.run(), /Unexpected lock/);
    f.chain.locks["0:" + y] = 0n;
    assert.equal((await f.run()).summary.history.lockKeys.length, 2);
  });

  it("checks lock-only and wallet-change-only keys and accepts a cleared position", async () => {
    for (const event of ["LockedAmountSet", "CharityWalletUpdated"]) {
      const f = fixture();
      f.logs.pop();
      f.chain.impl = STAKING_BASELINE;
      f.chain.version = "9.3.1";
      if (event === "LockedAmountSet") f.emit(11, event, 0, y, 2);
      else f.emit(11, event, 0, y, x);
      f.chain.locks["0:" + y] = 2n;
      await assert.rejects(f.preflight(), /Unexpected lock/);
      f.chain.locks["0:" + y] = 0n;
      assert.ok((await f.preflight()).wallets.includes(y));
    }
  });

  it("rejects a lock above stake, a missing return scan start or an unexpected intervening implementation", async () => {
    const f = fixture();
    f.logs.pop();
    f.chain.impl = STAKING_BASELINE;
    f.chain.version = "9.3.1";
    f.chain.locks["0:" + x] = 11n;
    f.rows[x] = state([0], [0]);
    f.emit(12, "LockedAmountSet", 0, x, 11);
    await assert.rejects(f.preflight(), /Unexpected lock/);
    delete f.env.REPAIR_FROM_BLOCK;
    await assert.rejects(f.preflight(), /REPAIR_FROM_BLOCK/);
    const g = fixture();
    g.emit(12, "Upgraded", STAKING_BASELINE);
    await assert.rejects(g.run(), /implementation sequence/);
  });

  it("treats file-only checks as scoped even when full comparison is requested", async () => {
    const f = fixture();
    delete f.env.REPAIR_FROM_BLOCK;
    f.env.CHECK_RECORDS = "true";
    f.rows[x] = state([], [0]);
    f.emit(12, "Withdraw", x, 0, 2);
    const scoped = await f.run();
    assert.equal(scoped.summary.toSync, 0);
    assert.equal(scoped.summary.coverage, "candidates-only");
    f.env.REPAIR_FROM_BLOCK = "10";
    f.env.LOG_CONCURRENCY = "4";
    const recovered = await f.run();
    assert.equal(recovered.summary.toSync, 1);
    assert.deepEqual(recovered.summary.history.wallets, [x]);
  });

  it("rejects a missing range result, wrong boundary hash, mixed versions or a partially finalized return", async () => {
    const f = fixture();
    f.history.getLogs = async () => null;
    await assert.rejects(f.run(), /Missing staking logs/);
    const g = fixture();
    g.logs[0].blockHash = block(9).hash;
    await assert.rejects(g.run(), /hash mismatch/);
    const h = fixture();
    h.chain.impl = STAKING_BASELINE;
    await assert.rejects(h.preflight(), /version/);
    h.chain.version = "9.3.1";
    await assert.rejects(h.run(), /Wait for the V9.3.2 return/);
  });
});
