// SeedReturnBatch.test.js
//
// Proves the Timelock batch built by scripts/governance/gen_safe_returnSeed.js, the last
// step of closing a nonprofit pool, against the deployed staking implementation
// (StakingPoolsV931, reached through the V9.3 -> V9.3.1 upgrade path, owner = Timelock):
//   1. staking.claimFor(pid, nonprofit)
//   2. staking.forceExitUserToSelf(pid, reserve, true)
//   3. staking.migrateBootstrap(pid, nonprofit, reserve)
//   4. staking.forceExitUserToSelf(pid, reserve, true)
//   5. staking.removePool(pid)
//   6. extend.setApprovedNonprofit(nonprofit, false)
//
// forceExitUserToSelf can only pay the staker's own wallet, so a direct force exit of the
// seed pays the leaving nonprofit (last test). The batch moves the seed to the reserve
// wallet first. The reserve wallet is the Safe, as in production.
//
// The Timelock follows the rule of 2026-12-10: only the Safe executes.

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { stakingUnderTest } = require("./helpers/stakingUnderTest");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { buildCalls } = require("../scripts/governance/gen_safe_returnSeed");
const { computeOpId } = require("../scripts/governance/timelock_safe_helper");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 24 * 3600;
const PID = 1;
const SEED = ethers.parseEther("1000000");
const STAKE = ethers.parseEther("5000");

async function fixture() {
  const [deployer, safe, nonprofit, stranger, staker, otherCharity,
    treasury, fund, operator, executor] = await ethers.getSigners();

  const Token = await ethers.getContractFactory("OBNToken");
  const token = await upgrades.deployProxy(Token, [deployer.address, ethers.parseEther("1000000000"),
    deployer.address, deployer.address, deployer.address, deployer.address, deployer.address], { kind: "uups" });

  const Old = await ethers.getContractFactory(V93);
  const old = await upgrades.deployProxy(Old, [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(old.target);
  await old.addPool(otherCharity.address); // pid 0
  await old.addPool(nonprofit.address);    // pid 1, the pool being closed

  for (const s of [fund, staker, stranger, safe]) {
    await token.transfer(s.address, ethers.parseEther("2000000"));
    await token.connect(s).approve(old.target, ethers.MaxUint256);
  }
  await old.connect(fund).charityFundBootstrap(PID, SEED, nonprofit.address);
  await old.connect(staker).deposit(PID, STAKE);
  await old.connect(staker).deposit(0, ethers.parseEther("1000"));
  await old.migrateV93(treasury.address, fund.address, operator.address);
  await old.batchBootstrap([staker.address]);

  const New = await ethers.getContractFactory("OBNStakingPoolsV931");
  const deployed = await upgrades.upgradeProxy(old.target, New, {
    call: { fn: "initializeV931", args: [executor.address] },
  });
  expect(await deployed.version()).to.equal("9.3.1");
  const staking = await stakingUnderTest(deployed); // V9.3.1, or V9.3.2 with STAKING_UNDER_TEST=V932

  const Timelock = await ethers.getContractFactory("OBNTimeLock");
  const timelock = await Timelock.deploy(DAY, [safe.address], [safe.address], ethers.ZeroAddress);
  const Extend = await ethers.getContractFactory("ExtendOliveBranch");
  const extend = await Extend.deploy(token.target, timelock.target);
  await staking.transferOwnership(timelock.target);

  const ctx = { deployer, safe, nonprofit, stranger, staker, treasury, fund, operator,
    token, staking, timelock, extend, reserve: safe };
  await runBatch(ctx, raw([[extend, "setApprovedNonprofit", [nonprofit.address, true]]]), "approve");
  expect(await staking.lockedAmount(PID, nonprofit.address)).to.equal(SEED);
  await time.increase(30 * DAY);
  return ctx;
}

// [[contract, fn, args]] -> [{ target, calldata }]
function raw(calls) {
  return calls.map(([c, fn, args]) => ({ target: c.target, calldata: c.interface.encodeFunctionData(fn, args) }));
}

function seedCalls(ctx, opts = {}) {
  return buildCalls({
    staking: ctx.staking.target,
    extend: ctx.extend.target,
    pid: PID,
    nonprofit: ctx.nonprofit.address,
    reserve: ctx.reserve.address,
    ...opts,
  });
}

async function schedule(ctx, calls, label) {
  const targets = calls.map((c) => c.target);
  const values = calls.map(() => 0n);
  const payloads = calls.map((c) => c.calldata);
  const salt = ethers.id(label);
  await ctx.timelock.connect(ctx.safe).scheduleBatch(targets, values, payloads, ethers.ZeroHash, salt, DAY);
  const id = await ctx.timelock.hashOperationBatch(targets, values, payloads, ethers.ZeroHash, salt);
  return { targets, values, payloads, salt, id };
}

function execute(ctx, op, from) {
  return ctx.timelock.connect(from || ctx.safe)
    .executeBatch(op.targets, op.values, op.payloads, ethers.ZeroHash, op.salt);
}

async function runBatch(ctx, calls, label) {
  const op = await schedule(ctx, calls, label);
  await time.increase(DAY);
  return (await execute(ctx, op)).wait();
}

function shutdown(ctx) {
  return runBatch(ctx, raw([[ctx.staking, "shutdownPool", [PID]]]), "shutdown");
}

async function snapshot(ctx) {
  const { staking, token, nonprofit, reserve, staker } = ctx;
  const info = await staking.getPoolInfo(PID);
  return {
    nonprofitTokens: await token.balanceOf(nonprofit.address),
    reserveTokens: await token.balanceOf(reserve.address),
    stakerTokens: await token.balanceOf(staker.address),
    reserveStake: await staking.userAmount(PID, reserve.address),
    stakerStake: await staking.userAmount(PID, staker.address),
    charityWallet: info[0],
    poolStaked: info[1],
    globalStaked: await staking.globalTotalStaked(),
  };
}

function logsFrom(receipt, contract, name) {
  return receipt.logs
    .filter((l) => l.address === contract.target)
    .map((l) => { try { return contract.interface.parseLog(l); } catch { return null; } })
    .filter((p) => p && p.name === name);
}

async function expectSeedGone(ctx) {
  const { staking, nonprofit, reserve } = ctx;
  for (const who of [nonprofit.address, reserve.address]) {
    expect(await staking.userAmount(PID, who)).to.equal(0n);
    expect(await staking.lockedAmount(PID, who)).to.equal(0n);
    expect(await staking.userRewardDebt(PID, who)).to.equal(0n);
    expect(await staking.totalStakedByUser(who)).to.equal(0n);
    expect(await staking.activePoolCount(who)).to.equal(0n);
  }
}

describe("Seed return: Timelock batch from gen_safe_returnSeed.js on StakingPoolsV931", function () {
  it("builds the six calls in order, and the flags drop the optional ones", async function () {
    const ctx = await loadFixture(fixture);
    const names = (calls) => calls.map((c) => c.description.split("(")[0]);
    expect(names(seedCalls(ctx))).to.deep.equal([
      "claimFor", "forceExitUserToSelf", "migrateBootstrap", "forceExitUserToSelf",
      "removePool", "setApprovedNonprofit",
    ]);
    expect(names(seedCalls(ctx, { claim: false, remove: false, revokeApproval: false }))).to.deep.equal([
      "forceExitUserToSelf", "migrateBootstrap", "forceExitUserToSelf",
    ]);
    const calls = seedCalls(ctx);
    expect(calls.slice(0, 5).every((c) => c.target === ctx.staking.target)).to.equal(true);
    expect(calls[5].target).to.equal(ctx.extend.target);
    expect(() => buildCalls({ staking: ctx.staking.target, extend: ctx.extend.target, pid: PID,
      nonprofit: ctx.nonprofit.address, reserve: ctx.nonprofit.address })).to.throw(/different/);
  });

  it("the helper's operation id is the Timelock's own id for the batch", async function () {
    const ctx = await loadFixture(fixture);
    const calls = seedCalls(ctx);
    const op = await schedule(ctx, calls, "op-id");
    expect(computeOpId(op.targets, op.values, op.payloads, op.salt)).to.equal(op.id);
  });

  it("returns the seed to the reserve wallet, pays the nonprofit its rewards and removes the pool", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, token, extend, timelock, nonprofit, reserve, staker, treasury } = ctx;
    await shutdown(ctx);
    await staking.connect(staker).withdraw(PID, STAKE);

    const op = await schedule(ctx, seedCalls(ctx), "close");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    expect(before.poolStaked).to.equal(SEED);

    // Only the Safe can execute.
    await expect(execute(ctx, op, ctx.stranger)).to.be.reverted;
    const receipt = await (await execute(ctx, op)).wait();

    // The reserve wallet received exactly the seed, nothing else.
    expect(await token.balanceOf(reserve.address)).to.equal(before.reserveTokens + SEED);

    // The nonprofit received its earned rewards (staker share and the pool's 10%), not the seed.
    const claims = logsFrom(receipt, staking, "Claim");
    expect(claims).to.have.length(1);
    expect(claims[0].args.user).to.equal(nonprofit.address);
    const charity = logsFrom(receipt, staking, "CharityDistributed").reduce((s, l) => s + l.args.amount, 0n);
    const paid = (await token.balanceOf(nonprofit.address)) - before.nonprofitTokens;
    expect(paid).to.equal(claims[0].args.amountUser + charity);
    expect(paid).to.be.gt(0n);
    expect(paid).to.be.lt(SEED);

    await expectSeedGone(ctx);
    const info = await staking.getPoolInfo(PID);
    expect(info[1]).to.equal(0n);
    expect(info[0]).to.equal(treasury.address);
    expect(await staking.poolFullyRemoved(PID)).to.equal(true);
    expect(await staking.globalTotalStaked()).to.equal(before.globalStaked - SEED);
    expect(await extend.approvedNonprofit(nonprofit.address)).to.equal(false);
    expect(await staking.getPastVotingPower(reserve.address, receipt.blockNumber)).to.equal(0n);
    expect(logsFrom(receipt, timelock, "CallExecuted")).to.have.length(6);
  });

  it("a staker still in the pool: the whole operation reverts and nothing moves", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, extend, nonprofit } = ctx;
    await shutdown(ctx);
    const op = await schedule(ctx, seedCalls(ctx), "not-empty");
    await time.increase(DAY);
    const before = await snapshot(ctx);

    await expect(execute(ctx, op)).to.be.revertedWith("Pool not empty");

    const after = await snapshot(ctx);
    expect(after).to.deep.equal(before);
    expect(await staking.userAmount(PID, nonprofit.address)).to.equal(SEED);
    expect(await staking.lockedAmount(PID, nonprofit.address)).to.equal(SEED);
    expect(await staking.poolFullyRemoved(PID)).to.equal(false);
    expect(await extend.approvedNonprofit(nonprofit.address)).to.equal(true);
  });

  it("without removal: the seed returns, the remaining staker is untouched and the pool stays", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, token, reserve, staker } = ctx;
    await shutdown(ctx);
    const op = await schedule(ctx, seedCalls(ctx, { remove: false }), "keep-pool");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    await (await execute(ctx, op)).wait();

    expect(await token.balanceOf(reserve.address)).to.equal(before.reserveTokens + SEED);
    await expectSeedGone(ctx);
    const info = await staking.getPoolInfo(PID);
    expect(info[0]).to.equal(reserve.address);
    expect(info[1]).to.equal(STAKE);
    expect(await staking.userAmount(PID, staker.address)).to.equal(STAKE);
    expect(await staking.poolFullyRemoved(PID)).to.equal(false);

    // The staker can still leave, and the pool can then be removed.
    await staking.connect(staker).withdraw(PID, STAKE);
    await runBatch(ctx, raw([[staking, "removePool", [PID]]]), "remove-later");
    expect(await staking.poolFullyRemoved(PID)).to.equal(true);
  });

  it("without the claim: the nonprofit receives nothing and the pending rewards go to the reserve wallet", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, token, nonprofit, reserve, staker } = ctx;
    await shutdown(ctx);
    await staking.connect(staker).withdraw(PID, STAKE);
    const op = await schedule(ctx, seedCalls(ctx, { claim: false }), "no-claim");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    const receipt = await (await execute(ctx, op)).wait();

    expect(await token.balanceOf(nonprofit.address)).to.equal(before.nonprofitTokens);
    const claims = logsFrom(receipt, staking, "Claim");
    expect(claims).to.have.length(1);
    expect(claims[0].args.user).to.equal(reserve.address);
    expect(await token.balanceOf(reserve.address)).to.be.gt(before.reserveTokens + SEED);
    await expectSeedGone(ctx);
    expect(await staking.poolFullyRemoved(PID)).to.equal(true);
  });

  it("a stake the reserve wallet already holds in the pool is returned to it and does not block the move", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, token, reserve, staker } = ctx;
    const own = ethers.parseEther("1000");
    await staking.connect(reserve).deposit(PID, own);
    await shutdown(ctx);
    await staking.connect(staker).withdraw(PID, STAKE);

    // Without call 2 the move would revert.
    const bare = raw([[staking, "migrateBootstrap", [PID, ctx.nonprofit.address, reserve.address]]]);
    const blocked = await schedule(ctx, bare, "blocked");
    const op = await schedule(ctx, seedCalls(ctx), "own-stake");
    await time.increase(DAY);
    await expect(execute(ctx, blocked)).to.be.revertedWith("newNonprofit already staked");

    const before = await snapshot(ctx);
    expect(before.reserveStake).to.equal(own);
    await (await execute(ctx, op)).wait();

    expect(await token.balanceOf(reserve.address)).to.be.gte(before.reserveTokens + own + SEED);
    await expectSeedGone(ctx);
    expect(await staking.poolFullyRemoved(PID)).to.equal(true);
  });

  it("for contrast: a direct force exit of the seed pays the nonprofit's own wallet", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, token, nonprofit, reserve } = ctx;
    await shutdown(ctx);
    const before = await snapshot(ctx);
    await runBatch(ctx, raw([[staking, "forceExitUserToSelf", [PID, nonprofit.address, true]]]), "direct");

    expect(await token.balanceOf(nonprofit.address)).to.be.gt(before.nonprofitTokens + SEED);
    expect(await token.balanceOf(reserve.address)).to.equal(before.reserveTokens);
    expect(await staking.lockedAmount(PID, nonprofit.address)).to.equal(0n);
  });
});
