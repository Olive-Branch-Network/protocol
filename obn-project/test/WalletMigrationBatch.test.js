// WalletMigrationBatch.test.js
//
// Proves the four-call Timelock batch used to move a nonprofit pool to a new wallet
// against the deployed staking implementation (StakingPoolsV931, reached through the
// V9.3 -> V9.3.1 upgrade path, owner = TimelockController as in production):
//   1. staking.forceExitUserToSelf(pid, newWallet, true)
//   2. staking.migrateBootstrap(pid, oldWallet, newWallet)
//   3. extend.setApprovedNonprofit(newWallet, true)
//   4. extend.setApprovedNonprofit(oldWallet, false)
// Call 1 clears any stake held by the new wallet at execution time, so a deposit made
// for the new wallet while the operation waits in the Timelock no longer blocks call 2.
//
// The Timelock is deployed under the rule of 2026-12-10: only the Safe executes. The batch is
// scheduled and executed by the Safe; no other wallet can choose the moment of execution.

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { stakingUnderTest } = require("./helpers/stakingUnderTest");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 24 * 3600;
const PID = 1n;
const BOOT = ethers.parseEther("250000");

async function fixture() {
  const [deployer, safe, oldWallet, newWallet, stranger, staker, otherCharity,
    treasury, fund, operator, executor] = await ethers.getSigners();

  const Token = await ethers.getContractFactory("OBNToken");
  const token = await upgrades.deployProxy(Token, [deployer.address, ethers.parseEther("1000000000"),
    deployer.address, deployer.address, deployer.address, deployer.address, deployer.address], { kind: "uups" });

  const Old = await ethers.getContractFactory(V93);
  const old = await upgrades.deployProxy(Old, [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(old.target);
  await old.addPool(otherCharity.address); // pid 0
  await old.addPool(oldWallet.address);    // pid 1, the pool being migrated

  for (const s of [fund, staker, stranger, newWallet]) {
    await token.transfer(s.address, ethers.parseEther("1000000"));
    await token.connect(s).approve(old.target, ethers.MaxUint256);
  }
  // Locked bootstrap at the old wallet, made before the V9.3 migration (no checkpoint yet).
  await old.connect(fund).charityFundBootstrap(PID, BOOT, oldWallet.address);
  await old.connect(staker).deposit(PID, ethers.parseEther("5000"));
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

  const ctx = { deployer, safe, oldWallet, newWallet, stranger, staker, treasury, fund, operator,
    token, staking, timelock, extend };
  await runBatch(ctx, [[extend, "setApprovedNonprofit", [oldWallet.address, true]]], "approve-old");
  await time.increase(30 * DAY);
  return ctx;
}

function encode(calls) {
  return {
    targets: calls.map(([c]) => c.target),
    values: calls.map(() => 0n),
    payloads: calls.map(([c, fn, args]) => c.interface.encodeFunctionData(fn, args)),
  };
}

async function schedule(ctx, calls, label) {
  const b = encode(calls);
  const salt = ethers.id(label);
  await ctx.timelock.connect(ctx.safe).scheduleBatch(b.targets, b.values, b.payloads, ethers.ZeroHash, salt, DAY);
  return { ...b, salt, id: await ctx.timelock.hashOperationBatch(b.targets, b.values, b.payloads, ethers.ZeroHash, salt) };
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

function migrationCalls(ctx, withForceExit = true) {
  const { staking, extend, oldWallet, newWallet } = ctx;
  const calls = [
    [staking, "migrateBootstrap", [PID, oldWallet.address, newWallet.address]],
    [extend, "setApprovedNonprofit", [newWallet.address, true]],
    [extend, "setApprovedNonprofit", [oldWallet.address, false]],
  ];
  if (withForceExit) calls.unshift([staking, "forceExitUserToSelf", [PID, newWallet.address, true]]);
  return calls;
}

async function snapshot(ctx) {
  const { staking, token, oldWallet, newWallet } = ctx;
  return {
    amtOld: await staking.userAmount(PID, oldWallet.address),
    debtOld: await staking.userRewardDebt(PID, oldWallet.address),
    lockOld: await staking.lockedAmount(PID, oldWallet.address),
    amtNew: await staking.userAmount(PID, newWallet.address),
    poolStaked: (await staking.getPoolInfo(PID))[1],
    globalStaked: await staking.globalTotalStaked(),
    newTokens: await token.balanceOf(newWallet.address),
  };
}

function logsFrom(receipt, contract, name) {
  return receipt.logs
    .filter((l) => l.address === contract.target)
    .map((l) => { try { return contract.interface.parseLog(l); } catch { return null; } })
    .filter((p) => p && p.name === name);
}

async function expectMigrated(ctx, before, receipt) {
  const { staking, extend, timelock, token, oldWallet, newWallet } = ctx;
  expect(before.amtOld).to.be.gt(0n);

  // Position moved exactly: amount, lock and reward debt (so pending rewards) are the old wallet's.
  expect(await staking.userAmount(PID, newWallet.address)).to.equal(before.amtOld);
  expect(await staking.lockedAmount(PID, newWallet.address)).to.equal(before.lockOld);
  expect(await staking.userRewardDebt(PID, newWallet.address)).to.equal(before.debtOld);
  expect(await staking.userAmount(PID, oldWallet.address)).to.equal(0n);
  expect(await staking.lockedAmount(PID, oldWallet.address)).to.equal(0n);
  expect(await staking.userRewardDebt(PID, oldWallet.address)).to.equal(0n);
  const acc = await staking.accRewardPerShare(PID);
  const pendingNew = (before.amtOld * acc) / 10n ** 12n - before.debtOld;
  expect(pendingNew).to.be.gt(0n);
  expect((await staking.userAmount(PID, newWallet.address)) * acc / 10n ** 12n
    - (await staking.userRewardDebt(PID, newWallet.address))).to.equal(pendingNew);

  // Pool charity is the new wallet; the extend whitelist follows.
  expect((await staking.getPoolInfo(PID))[0]).to.equal(newWallet.address);
  expect(await extend.approvedNonprofit(newWallet.address)).to.equal(true);
  expect(await extend.approvedNonprofit(oldWallet.address)).to.equal(false);

  // Whatever the new wallet held before execution left the pool and went back to it.
  expect((await staking.getPoolInfo(PID))[1]).to.equal(before.poolStaked - before.amtNew);
  expect(await staking.globalTotalStaked()).to.equal(before.globalStaked - before.amtNew);
  expect(await token.balanceOf(newWallet.address)).to.be.gte(before.newTokens + before.amtNew);

  // Voting-power bookkeeping follows the position.
  expect(await staking.totalStakedByUser(newWallet.address)).to.equal(before.amtOld);
  expect(await staking.totalStakedByUser(oldWallet.address)).to.equal(0n);
  expect(await staking.getPastVotingPower(newWallet.address, receipt.blockNumber)).to.equal(before.amtOld);
  expect(await staking.getPastVotingPower(oldWallet.address, receipt.blockNumber)).to.equal(0n);
  expect(await staking.activePoolCount(newWallet.address)).to.equal(1n);
  expect(await staking.activePoolCount(oldWallet.address)).to.equal(0n);

  // Events: four CallExecuted, exactly one CharityWalletUpdated(pid, old, new).
  expect(logsFrom(receipt, timelock, "CallExecuted")).to.have.length(4);
  const updated = logsFrom(receipt, staking, "CharityWalletUpdated");
  expect(updated).to.have.length(1);
  expect(updated[0].args.pid).to.equal(PID);
  expect(updated[0].args.oldWallet).to.equal(oldWallet.address);
  expect(updated[0].args.newWallet).to.equal(newWallet.address);
}

describe("Wallet migration: four-call Timelock batch on StakingPoolsV931", function () {
  it("clean destination: call 1 is a no-op and the batch migrates the pool", async function () {
    const ctx = await loadFixture(fixture);
    const op = await schedule(ctx, migrationCalls(ctx), "clean");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    expect(before.amtNew).to.equal(0n);
    const receipt = await (await execute(ctx, op)).wait();
    const withdraws = logsFrom(receipt, ctx.staking, "Withdraw");
    expect(withdraws).to.have.length(0);
    await expectMigrated(ctx, before, receipt);
  });

  it("dust deposited for the destination by a stranger after scheduling is returned and the batch succeeds", async function () {
    const ctx = await loadFixture(fixture);
    const op = await schedule(ctx, migrationCalls(ctx), "dust");
    await ctx.staking.connect(ctx.stranger).depositFor(PID, 1n, ctx.newWallet.address);
    await time.increase(DAY);
    const before = await snapshot(ctx);
    expect(before.amtNew).to.equal(1n);
    const receipt = await (await execute(ctx, op)).wait();
    const withdraws = logsFrom(receipt, ctx.staking, "Withdraw");
    expect(withdraws).to.have.length(1);
    expect(withdraws[0].args.user).to.equal(ctx.newWallet.address);
    expect(withdraws[0].args.amount).to.equal(1n);
    await expectMigrated(ctx, before, receipt);
  });

  it("destination with its own earlier stake: stake and rewards are paid out, then the batch migrates", async function () {
    const ctx = await loadFixture(fixture);
    const own = ethers.parseEther("1000");
    await ctx.staking.connect(ctx.newWallet).deposit(PID, own);
    await ctx.staking.connect(ctx.newWallet).deposit(0, own); // stake in another pool is untouched
    const op = await schedule(ctx, migrationCalls(ctx), "own-stake");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    expect(before.amtNew).to.equal(own);
    const oldTokens = await ctx.token.balanceOf(ctx.oldWallet.address);
    const receipt = await (await execute(ctx, op)).wait();

    // Rewards of the exited stake were minted with the 88/10/1/1 split; the 10% went to the
    // pool charity at that moment, i.e. the OLD wallet (call 1 runs before call 2).
    const claims = logsFrom(receipt, ctx.staking, "Claim");
    expect(claims).to.have.length(1);
    expect(claims[0].args.user).to.equal(ctx.newWallet.address);
    expect(await ctx.token.balanceOf(ctx.newWallet.address)).to.equal(before.newTokens + own + claims[0].args.amountUser);
    const charity = logsFrom(receipt, ctx.staking, "CharityDistributed");
    expect(charity).to.have.length(1);
    expect(await ctx.token.balanceOf(ctx.oldWallet.address)).to.equal(oldTokens + charity[0].args.amount);

    // Pool 0 stake of the new wallet stays; adjust the voting-power expectations accordingly.
    expect(await ctx.staking.userAmount(0, ctx.newWallet.address)).to.equal(own);
    expect(await ctx.staking.userAmount(PID, ctx.newWallet.address)).to.equal(before.amtOld);
    expect(await ctx.staking.lockedAmount(PID, ctx.newWallet.address)).to.equal(before.lockOld);
    expect(await ctx.staking.userRewardDebt(PID, ctx.newWallet.address)).to.equal(before.debtOld);
    expect(await ctx.staking.totalStakedByUser(ctx.newWallet.address)).to.equal(before.amtOld + own);
    expect((await ctx.staking.getPoolInfo(PID))[0]).to.equal(ctx.newWallet.address);
    expect((await ctx.staking.getPoolInfo(PID))[1]).to.equal(before.poolStaked - own);
    expect(logsFrom(receipt, ctx.staking, "CharityWalletUpdated")).to.have.length(1);
    expect(logsFrom(receipt, ctx.timelock, "CallExecuted")).to.have.length(4);
  });

  // V9.3.1: the charity fund address alone can lock the destination's stake. V9.3.2: nobody can (the fund
  // is no longer a caller; setLockedAmount and depositForWithLock are gone). Either way call 1 clears it.
  it("a lock on the destination: only the charity fund on V9.3.1, nobody on V9.3.2, and call 1 clears it", async function () {
    const ctx = await loadFixture(fixture);
    const { staking, stranger, operator, fund, newWallet } = ctx;
    const op = await schedule(ctx, migrationCalls(ctx), "lock");
    await staking.connect(stranger).depositFor(PID, 1000n, newWallet.address);
    await expect(staking.connect(operator).charityFundBootstrap(PID, 1000n, newWallet.address))
      .to.be.revertedWith("not pool charity");
    if (process.env.STAKING_UNDER_TEST === "V932") {
      for (const gone of ["depositForWithLock", "setLockedAmount"]) expect(staking.interface.getFunction(gone), gone).to.equal(null);
      const lock = new ethers.Interface(["function setLockedAmount(uint256,address,uint256)"]).encodeFunctionData("setLockedAmount", [PID, newWallet.address, 1000n]);
      for (const who of [stranger, operator, fund]) await expect(who.sendTransaction({ to: staking.target, data: lock })).to.be.reverted;
      await expect(staking.connect(fund).charityFundBootstrap(PID, 1000n, newWallet.address)).to.be.revertedWith("Only charityFund");
      expect(await staking.lockedAmount(PID, newWallet.address)).to.equal(0n);
    } else {
      await expect(staking.connect(stranger).setLockedAmount(PID, newWallet.address, 1000n))
        .to.be.revertedWith("Only charityFund");
      await expect(staking.connect(operator).setLockedAmount(PID, newWallet.address, 1000n))
        .to.be.revertedWith("operator: only pool charity");
      await expect(staking.connect(fund).depositForWithLock(PID, 1000n, newWallet.address))
        .to.be.revertedWith("not pool charity");
      await staking.connect(fund).setLockedAmount(PID, newWallet.address, 1000n);
      expect(await staking.lockedAmount(PID, newWallet.address)).to.equal(1000n);
    }
    await time.increase(DAY);
    const before = await snapshot(ctx);
    const receipt = await (await execute(ctx, op)).wait();
    await expectMigrated(ctx, before, receipt);
  });

  it("still migrates when the pool was shut down while the operation waited", async function () {
    const ctx = await loadFixture(fixture);
    const op = await schedule(ctx, migrationCalls(ctx), "shutdown");
    await ctx.staking.connect(ctx.stranger).depositFor(PID, 1n, ctx.newWallet.address);
    await runBatch(ctx, [[ctx.staking, "shutdownPool", [PID]]], "shutdown-op");
    const before = await snapshot(ctx);
    const receipt = await (await execute(ctx, op)).wait();
    await expectMigrated(ctx, before, receipt);
  });

  it("only the Safe executes the migration: a stranger, the old wallet and the new wallet are refused", async function () {
    const ctx = await loadFixture(fixture);
    const op = await schedule(ctx, migrationCalls(ctx), "safe-only");
    await time.increase(DAY);
    const before = await snapshot(ctx);
    const role = ethers.id("EXECUTOR_ROLE");
    expect(await ctx.timelock.hasRole(role, ethers.ZeroAddress)).to.equal(false);
    for (const caller of [ctx.stranger, ctx.oldWallet, ctx.newWallet, ctx.deployer]) {
      await expect(execute(ctx, op, caller))
        .to.be.revertedWithCustomError(ctx.timelock, "AccessControlUnauthorizedAccount")
        .withArgs(caller.address, role);
    }
    expect((await ctx.staking.getPoolInfo(PID))[0]).to.equal(ctx.oldWallet.address);
    expect(await ctx.timelock.isOperationReady(op.id)).to.equal(true);
    const receipt = await (await execute(ctx, op, ctx.safe)).wait();
    await expectMigrated(ctx, before, receipt);
  });

  it("negative control: the three-call batch reverts after a dust deposit", async function () {
    const ctx = await loadFixture(fixture);
    const op = await schedule(ctx, migrationCalls(ctx, false), "three-call");
    await ctx.staking.connect(ctx.stranger).depositFor(PID, 1n, ctx.newWallet.address);
    await time.increase(DAY);
    await expect(execute(ctx, op)).to.be.revertedWith("newNonprofit already staked");
    expect((await ctx.staking.getPoolInfo(PID))[0]).to.equal(ctx.oldWallet.address);
    expect(await ctx.timelock.isOperationReady(op.id)).to.equal(true);
  });
});
