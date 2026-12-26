"use strict";

// Offline receipt and eth_call fixtures. No Hardhat config, network or signer.
const assert = require("node:assert/strict");
const { ethers } = require("ethers");
const { STAKING_PROXY, TIMELOCK, OPERATOR_SAFE } = require("../scripts/governance/v932_release");
const { checkReturnPhases, checkReturnQueue } = require("../scripts/governance/v932_repair_history");
const { DEPLOYED_AT } = require("../scripts/governance/timelock_history.cjs");

const hash = n => ethers.toBeHex(n, 32);
const block = n => ({ number: n, timestamp: 1700000000 + n, hash: hash(n) });
const end = DEPLOYED_AT + 6;
const snapshot = block(end);

describe("return emission phases", () => {
  const abi = new ethers.Interface(["function phases(uint256) view returns(uint256,uint256,uint256)"]);
  const phases = () => [1000n, 750n, 500n, 250n, 125n, 300n].map((bps, i) => {
    const start = 1757119859n + BigInt(i) * 63072000n;
    return [start, start + 63072000n, bps];
  });
  function check(rows) {
    return checkReturnPhases({
      async getStorage(address, slot, tag) {
        assert.deepEqual([address, slot, tag], [STAKING_PROXY, 4, end]);
        return hash(rows.length);
      },
      async call(tx) {
        assert.equal(tx.to, STAKING_PROXY);
        assert.equal(tx.blockTag, end);
        const [i] = abi.decodeFunctionData("phases", tx.data);
        if (!rows[i]) throw Error("phase read failed");
        return abi.encodeFunctionResult("phases", rows[i]);
      },
    }, end);
  }
  it("reads all original and appended phases at the same block", async () => {
    assert.equal((await check(phases().slice(0, 5))).length, 5);
    assert.equal((await check(phases()))[5].bps, "300");
  });
  for (const [name, change, message] of [
    ["missing schedule", a => a.splice(4), /Missing original/],
    ["altered initial rate", a => a[1][2]--, /Original emission/],
    ["above-bound rate on old code", a => a[5][2] = 1001n, /Invalid emission/],
    ["gap", a => a[5][0]++, /Invalid emission/],
    ["zero duration", a => a[5][1] = a[5][0], /Invalid emission/],
    ["end at uint256 maximum", a => a[5][1] = ethers.MaxUint256, /Invalid emission/],
    ["truncated read", a => a[5] = null, /phase read failed/],
  ]) {
    it("rejects " + name, async () => {
      const rows = phases();
      change(rows);
      await assert.rejects(check(rows), message);
    });
  }
});

const abi = new ethers.Interface([
  "event RoleGranted(bytes32 indexed role,address indexed account,address indexed sender)",
  "event CallScheduled(bytes32 indexed id,uint256 indexed index,address target,uint256 value,bytes data,bytes32 predecessor,uint256 delay)",
  "event Cancelled(bytes32 indexed id)",
  "function hasRole(bytes32,address) view returns (bool)",
  "function getRoleAdmin(bytes32) view returns (bytes32)",
  "function getMinDelay() view returns (uint256)",
  "function getTimestamp(bytes32) view returns (uint256)",
  "function isOperationPending(bytes32) view returns (bool)",
  "function isOperationReady(bytes32) view returns (bool)",
  "function isOperationDone(bytes32) view returns (bool)",
]);
function fixture() {
  const roles = new Map([
    [ethers.ZeroHash, [TIMELOCK, OPERATOR_SAFE]],
    [ethers.id("TIMELOCK_ADMIN_ROLE"), [TIMELOCK]],
    ...["EXECUTOR_ROLE", "PROPOSER_ROLE", "CANCELLER_ROLE"].map(r => [ethers.id(r), [OPERATOR_SAFE]]),
  ]);
  const rows = [], states = {}, ranges = [];
  const env = { LOG_RPC_URL: "https://logs.invalid", TIMELOCK_LOG_RANGE: "3", OP_ID: hash(77) };
  function emit(n, name, ...args) {
    rows.push({ ...abi.encodeEventLog(abi.getEvent(name), args), index: rows.length, address: TIMELOCK,
      blockHash: hash(n), blockNumber: n, transactionHash: hash(rows.length + 1), removed: false });
  }
  for (const [role, accounts] of roles) {
    for (const a of accounts) emit(DEPLOYED_AT, "RoleGranted", role, a, OPERATOR_SAFE);
  }
  function schedule(id = env.OP_ID, state = "ready", n = end - 4) {
    emit(n, "CallScheduled", id, 0, STAKING_PROXY, 0, "0x11223344", ethers.ZeroHash, 86400);
    states[id] = state;
  }
  const logs = {
    getNetwork: async () => ({ chainId: 8453n }),
    getBlock: async n => block(n),
    async getLogs({ fromBlock, toBlock, address }) {
      ranges.push([fromBlock, toBlock]);
      assert.equal(address, TIMELOCK);
      return rows.filter(r => r.blockNumber >= fromBlock && r.blockNumber <= toBlock).reverse();
    },
    destroy() { this.closed = true; },
  };
  const provider = {
    getBlock: async n => block(n === "latest" ? end + 2 : n),
    async call(tx) {
      assert.equal(tx.blockTag, end);
      assert.equal(tx.to, TIMELOCK);
      const { name, args } = abi.parseTransaction(tx);
      const [key, account] = args;
      const state = states[key];
      const result = {
        hasRole: roles.get(key)?.includes(account) ?? false,
        getRoleAdmin: ethers.ZeroHash, getMinDelay: 86400n,
        getTimestamp: state === "cancelled" ? 0n : 1700000000n,
        isOperationReady: state === "ready",
        isOperationPending: state === "waiting" || state === "ready",
        isOperationDone: state === "done",
      };
      return abi.encodeFunctionResult(name, [result[name]]);
    },
  };
  const eth = { provider, JsonRpcProvider: class { constructor(url) {
    assert.equal(url, env.LOG_RPC_URL);
    return logs;
  } } };
  return { env, rows, roles, logs, ranges, emit, schedule,
    check: action => checkReturnQueue(eth, env, snapshot, action) };
}

describe("return Timelock queue", () => {
  it("checks the full interval from deployment and the tail after the snapshot", async () => {
    const f = fixture();
    assert.deepEqual((await f.check("schedule")).openIds, []);
    assert.deepEqual(f.ranges, [[end-6, end-4], [end-3, end-1], [end, end], [end+1, end+2]]);
    assert.equal(f.logs.closed, true);
  });
  it("refuses even the intended operation when checking or scheduling a new return", async () => {
    const f = fixture();
    f.schedule();
    for (const a of ["check", "schedule"]) await assert.rejects(f.check(a), /Unexpected open/);
  });
  it("allows exactly the ready operation at execution, including after a cancellation and reschedule", async () => {
    const f = fixture();
    f.schedule();
    f.emit(end - 3, "Cancelled", f.env.OP_ID);
    f.schedule(f.env.OP_ID, "ready", end - 1);
    assert.deepEqual((await f.check("execute")).openIds, [f.env.OP_ID]);
  });
  it("allows a genuinely cancelled operation before scheduling", async () => {
    const f = fixture();
    f.schedule(f.env.OP_ID, "cancelled");
    f.emit(end - 2, "Cancelled", f.env.OP_ID);
    assert.deepEqual((await f.check("check")).openIds, []);
  });
  it("refuses a logged extra proposer even when hasRole agrees with the logs", async () => {
    const f = fixture();
    const role = ethers.id("PROPOSER_ROLE");
    const extra = ethers.getAddress(ethers.toBeHex(77, 20));
    f.roles.get(role).push(extra);
    f.emit(end - 3, "RoleGranted", role, extra, OPERATOR_SAFE);
    await assert.rejects(f.check("schedule"), /Unexpected Timelock roles/);
  });
  it("refuses an unknown Timelock event with an otherwise clean history", async () => {
    const f = fixture();
    f.rows.push({ address: TIMELOCK, blockNumber: end - 1, blockHash: hash(end - 1),
      transactionHash: hash(123), index: 0, removed: false,
      topics: [ethers.id("UnrecognizedEvent(uint256)")], data: hash(1) });
    await assert.rejects(f.check("schedule"), /inconsistent history/);
  });
  for (const [name, change, reason] of [
    ["no ready operation", () => {}, /only open/],
    ["missing id", f => delete f.env.OP_ID, /OP_ID/],
    ["waiting operation", f => f.schedule(f.env.OP_ID, "waiting"), /only open/],
    ["wrong operation", f => f.schedule(hash(99)), /only open/],
    ["competing operation", f => { f.schedule(); f.schedule(hash(99), "waiting"); }, /only open/],
    ["log and state disagree", f => f.schedule(f.env.OP_ID, "done"), /inconsistent history/],
    ["role drift", f => { f.schedule(); f.roles.get(ethers.id("EXECUTOR_ROLE")).push(ethers.ZeroAddress); }, /roles/],
    ["tail change", f => { f.schedule(); f.schedule(hash(99), "waiting", end + 1); }, /after activity/],
    ["missing endpoint", f => delete f.env.LOG_RPC_URL, /LOG_RPC_URL/],
    ["wrong chain", f => f.logs.getNetwork = async () => ({ chainId: 1n }), /Base mainnet/],
    ["incomplete range", f => f.logs.getLogs = async () => null, /Missing Timelock/],
    ["noncanonical log", f => f.rows[0].blockHash = hash(1234), /hash mismatch/],
    ["duplicate index", f => f.rows.push(f.rows[0]), /Duplicate Timelock/],
  ]) {
    it("refuses " + name, async () => {
      const f = fixture();
      change(f);
      await assert.rejects(f.check("execute"), reason);
    });
  }
});
