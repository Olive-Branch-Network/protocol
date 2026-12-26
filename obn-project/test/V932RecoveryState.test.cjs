"use strict";

// Local eth_call fixture for the read-only verification and return checks.
const assert = require("node:assert/strict");
const { ethers } = require("ethers");
const { STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, AUTOCLAIM_EXECUTOR, TIMELOCK, CANDIDATES } =
  require("../scripts/governance/v932_release");
const { checkRecoveryState, AUTO_CLAIM_UPGRADE_MONTH_SLOT } = require("../scripts/governance/v932_repair_history");
const staking = require("../artifacts/contracts/StakingPoolsV932.sol/OBNStakingPoolsV932.json");
const lens = require("../artifacts/contracts/OBNStakingLens.sol/OBNStakingLens.json");
const implSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const block = { number: 77, hash: ethers.toBeHex(77, 32), timestamp: Date.UTC(2027, 0, 1) / 1000 };
const month = 2027n * 12n + 1n;
function deployed(artifact, address) {
  let code = artifact.deployedBytecode;
  for (const start of CANDIDATES[artifact.contractName].immutables) {
    const i = 2 + start * 2;
    code = code.slice(0, i) + ethers.zeroPadValue(address, 32).slice(2) + code.slice(i + 64);
  }
  return code;
}

function fixture(next = false, newLens = true) {
  const s = next ? ethers.getAddress(ethers.toBeHex(111, 20)) : STAKING_BASELINE;
  const l = newLens ? ethers.getAddress(ethers.toBeHex(222, 20)) : LENS_BASELINE;
  const values = { version: next ? "9.3.2" : "9.3.1", owner: TIMELOCK, autoClaimExecutor: AUTOCLAIM_EXECUTOR,
    stakingPools: STAKING_PROXY, currentAutoClaimMonth: month, poolLength: 3n };
  const f = { values, activation: next ? month : 0n, snapshot: block, buckets: [0n, 0n, 0n], read: [],
    staking: s, lens: l, stakingCode: next ? deployed(staking, s) : null, lensCode: newLens ? deployed(lens, l) : null };
  const tag = n => assert.equal(n, block.number);
  const provider = {
    async getBlock(n) { tag(n); return f.snapshot; },
    async getStorage(address, slot, n) {
      tag(n);
      if (slot === AUTO_CLAIM_UPGRADE_MONTH_SLOT) {
        assert.equal(address, STAKING_PROXY);
        return ethers.toBeHex(f.activation, 32);
      }
      assert.equal(slot, implSlot);
      return ethers.zeroPadValue(address === STAKING_PROXY ? f.staking : f.lens, 32);
    },
    async getCode(address, n) {
      tag(n);
      return address === s ? f.stakingCode : f.lensCode;
    },
    async call(tx) {
      tag(tx.blockTag);
      assert.ok([STAKING_PROXY, LENS_PROXY].includes(tx.to));
      const abi = new ethers.Interface(tx.to === STAKING_PROXY ? staking.abi : lens.abi);
      const { name, args } = abi.parseTransaction(tx);
      if (name === "charityAccrued") {
        f.read.push(Number(args[0]));
        return abi.encodeFunctionResult(name, [f.buckets[Number(args[0])]]);
      }
      return abi.encodeFunctionResult(name, [values[name]]);
    },
  };
  f.check = () => checkRecoveryState(provider, block, s, l);
  return f;
}

describe("v9.3.2 return preflight and verification", function () {
  for (const retained of [true, false]) {
    it("reads each legacy bucket after rollback with " + (retained ? "retained" : "baseline") + " Lens", async () => {
      const f = fixture(false, retained);
      assert.deepEqual(await f.check(), { version: "9.3.1", month, upgradeMonth: 0n });
      assert.deepEqual(f.read, [0, 1, 2]);
    });
  }
  it("accepts activation before a year rollover and never relies on the synthetic zero getter", async () => {
    const f = fixture(true);
    assert.equal((await f.check()).upgradeMonth, month);
    f.activation = month - 1n;
    assert.equal((await f.check()).upgradeMonth, month - 1n);
    assert.deepEqual(f.read, []);
  });
  for (const [label, next, change, message] of [
    ["retained activation on rollback", false, f => f.activation = month, /activation month/],
    ["absent activation", true, f => f.activation = 0n, /activation month/],
    ["future activation", true, f => f.activation = month + 1n, /activation month/],
    ["inconsistent clock", true, f => f.values.currentAutoClaimMonth++, /block timestamp/],
    ["old version label", true, f => f.values.version = "9.3.1", /staking version/],
    ["changed owner", false, f => f.values.owner = ethers.ZeroAddress, /owner/],
    ["wrong executor", false, f => f.values.autoClaimExecutor = ethers.ZeroAddress, /executor/],
    ["wrong wiring", true, f => f.values.stakingPools = TIMELOCK, /wiring/],
    ["changed implementation", false, f => f.staking = LENS_BASELINE, /Implementation changed/],
    ["changed Lens", true, f => f.lens = LENS_BASELINE, /Implementation changed/],
    ["unexpected retained Lens code", false, f => f.lensCode = "0x", /reviewed build/],
    ["unexpected staking code", true, f => f.stakingCode = "0x", /reviewed build/],
    ["last pool carries charity", false, f => f.buckets[2] = 1n, /bucket at pool 2/],
    ["block replacement", true, f => f.snapshot = { ...block, hash: ethers.ZeroHash }, /Block hash/],
  ]) {
    it("refuses " + label, async () => {
      const f = fixture(next);
      change(f);
      await assert.rejects(f.check(), message);
    });
  }
});
