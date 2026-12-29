"use strict";
// The wallet-migration and seed-return batch tests run against the deployed staking version
// (V9.3.1) by default. STAKING_UNDER_TEST=V932 runs the same tests one version on: the proxy
// is upgraded once more, through the V9.3.2 release's own activation call. The portal pins
// the staking implementation it was reviewed against and asks for this review on an upgrade.
const { ethers, upgrades } = require("hardhat");

async function stakingUnderTest(staking) {
  const wanted = process.env.STAKING_UNDER_TEST;
  if (!wanted) return staking;
  if (wanted !== "V932") throw new Error("STAKING_UNDER_TEST must be V932 or unset");
  const next = await upgrades.upgradeProxy(staking.target, await ethers.getContractFactory("OBNStakingPoolsV932"), {
    call: { fn: "initializeV932" },
  });
  if (await next.version() !== "9.3.2") throw new Error("V9.3.2 was not activated");
  return next;
}

module.exports = { stakingUnderTest };
