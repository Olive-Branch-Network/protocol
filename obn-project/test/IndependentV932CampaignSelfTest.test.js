"use strict";
// Detection power of the independent campaign. The contract is never changed: instead a named
// fault is planted in the MODEL, so model and contract disagree exactly where a contract with
// that fault would disagree with the intended rules. Each fault must be caught.
const { expect } = require("chai");
const { network } = require("hardhat");
const L = require("./IndependentV932CampaignLib.test.js");
const { runCampaign } = require("./IndependentV932CampaignDriver.test.js");

const FAULTS = [
  ["split", "staker share 88.01% instead of 88%"],
  ["phase", "rate of the first phase applied across later phase boundaries"],
  ["charityTreasury", "pool charity's 10% sent to the treasury instead of the pool's wallet"],
  ["batchRounding", "multi-pool claims split the summed gross once instead of per pool"],
  ["claimNoAccrue", "claim settles without accruing the pool to the current time"],
  ["autoTwice", "a second auto-claim of the same pool in the same month is allowed"],
  ["migrateDebt", "migrateBootstrap drops the reward debt (pays entitlement twice)"],
  ["forfeitPays", "forceExitUserToSelf(..., false) still pays the pending rewards"],
  // reopened build (c2318b136): the closed paths
  ["lockStillOpen", "setLockedAmount still reachable on V9.3.2 (fund or operator can lock or raise a lock)"],
  ["fundCanSeed", "the charityFund address can still seed a pool on V9.3.2"],
];
const SEED = Number(process.env.CAMPAIGN_SELFTEST_SEED || 93299);
const OPS = Number(process.env.CAMPAIGN_SELFTEST_OPS || 900);

describe("Independent V9.3.2 campaign: detection self-test (faults planted in the model only)", function () {
  this.timeout(0);
  before(async function () {
    expect(network.name).to.equal("hardhat");
    await L.assertFrozen();
  });
  afterEach(function () { L.setModelFault(""); });
  for (const [fault, what] of FAULTS) {
    it(`detects: ${what}`, async function () {
      L.setModelFault(fault);
      let caught = null;
      try { await runCampaign({ seed: SEED, ops: OPS, variant: "A" }); } catch (e) { caught = e; }
      L.setModelFault("");
      expect(caught, `fault ${fault} was not detected in ${OPS} steps of seed ${SEED}`).to.not.equal(null);
      const msg = String(caught.message);
      const opLine = (msg.match(/op #\d+ \([^\n]*/) || msg.match(/seed \d+[^\n]*/) || [""])[0];
      console.log(`      ${fault}: ${msg.split("\n")[0].slice(0, 170)}`);
      if (opLine) console.log(`        at ${opLine.slice(0, 170)}`);
    });
  }
  it("control: the same seed without a planted fault passes", async function () {
    await runCampaign({ seed: SEED, ops: OPS, variant: "A" });
  });
  after(async function () { await L.assertFrozen(); });
});
