"use strict";

// Offline regression for the economic and state effects of a rollback. The second
// delegated call is deliberately outside the operator procedure in runbook Step 7.
const { expect } = require("chai");
const { ethers, upgrades, network, artifacts } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { CANDIDATES, rollbackData, returnData } = require("../scripts/governance/v932_release");
const amount = ethers.parseEther;

async function fixture() {
  expect(network.name).to.equal("hardhat");
  expect(network.config.forking?.enabled).not.to.equal(true);
  const [owner, executor, user, charity, other, treasury, fund] = await ethers.getSigners();
  const factory = name => ethers.getContractFactory(name);
  const artifact = await artifacts.readArtifact("OBNStakingPoolsV932");
  expect(ethers.keccak256(artifact.deployedBytecode)).to.equal(CANDIDATES.OBNStakingPoolsV932.runtimeHash);
  const token = await upgrades.deployProxy(await factory("OBNToken"),
    [owner.address, amount("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const initial = await upgrades.deployProxy(await factory("contracts/StakingPoolsV93.sol:OBNStakingPools"),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(initial.target);
  for (const wallet of [charity, other]) await initial.addPool(wallet.address);
  await initial.migrateV93(treasury.address, fund.address, owner.address);
  const old = await upgrades.upgradeProxy(initial.target, await factory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });
  const legacy = await upgrades.erc1967.getImplementationAddress(old.target);
  const date = new Date((await time.latest()) * 1000);
  await time.increaseTo(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 3) / 1000);
  await token.transfer(user.address, amount("1000"));
  for (const who of [owner, user]) await token.connect(who).approve(initial.target, ethers.MaxUint256);
  const next = await upgrades.upgradeProxy(old.target, await factory("OBNStakingPoolsV932"),
    { call: { fn: "initializeV932", args: [] } });
  const candidate = await upgrades.erc1967.getImplementationAddress(next.target);
  await next.charityFundBootstrap(0, amount("50"), charity.address);
  const adjusted = await (await next.connect(user).adjustStakes([0, 1], [amount("100"), amount("30")])).wait();
  await next.connect(user).setAutoClaimEnabled(true);
  const month = await next.currentAutoClaimMonth();
  return { token, old, next, user, charity, treasury, fund, executor, month, adjusted,
    rollback: () => next.upgradeToAndCall(legacy, rollbackData),
    reactivate: () => old.upgradeToAndCall(candidate, returnData) };
}

describe("v9.3.2 rollback accounting", function () {
  this.timeout(120000);
  it("a second delegated settlement equals an ordinary claim at that timestamp, using only the change in accrued rewards", async () => {
    const { token, old, next, user, charity, treasury, fund, executor, month, rollback, reactivate } = await loadFixture(fixture);
    const u = user.address;
    const read = async s => Promise.all([s.userRewardDebt(0, u), s.totalClaimedByUser(u),
      s.charityContributedByUserInPool(0, u), s.totalCharityContributedByUser(u), s.totalCharityMintedByPool(0),
      ...[user, charity, treasury, fund].map(w => token.balanceOf(w.address)), token.totalSupply(),
      s.userAmount(0, u), s.globalTotalStaked(), token.balanceOf(s.target)]);
    const claim = s => s.connect(executor).autoClaimFor([0], u, month, 1);
    await time.increase(86400);
    await claim(next);
    const before = await read(next);
    expect(before[1]).to.be.greaterThan(0n);
    expect(await next.lastAutoClaimMonth(0, u)).to.equal(month);
    await expect(claim(next)).to.be.revertedWithCustomError(next, "NoClaimableRewards");
    await rollback();
    expect(await old.lastAutoClaimMonth(0, u)).to.equal(0n);
    expect(await read(old)).to.deep.equal(before);
    // With the old record still empty, only the surviving bitmap can prevent
    // another settlement on return. A later rollback still sees the old map.
    await reactivate();
    await time.increase(3600);
    expect(await next.lastAutoClaimMonth(0, u)).to.equal(month);
    await expect(claim(next)).to.be.revertedWithCustomError(next, "NoClaimableRewards");
    await rollback();
    expect(await old.lastAutoClaimMonth(0, u)).to.equal(0n);
    expect(await read(old)).to.deep.equal(before);
    const snapshot = await network.provider.send("evm_snapshot");
    const at = (await time.latest()) + 3600;
    await time.setNextBlockTimestamp(at);
    await old.connect(user).claim(0);
    const manual = await read(old);
    expect(await network.provider.send("evm_revert", [snapshot])).to.equal(true);
    await time.setNextBlockTimestamp(at);
    await claim(old);
    const after = await read(old);
    expect(after).to.deep.equal(manual);
    const accrued = before[10] * (await old.accRewardPerShare(0)) / 1000000000000n;
    const gross = accrued - before[0];
    const paid = gross * 88n / 100n, donated = gross / 10n, fee = gross / 100n;
    expect(paid).to.be.greaterThan(0n);
    expect(after.map((v, i) => v - before[i])).to.deep.equal([
      gross, paid, donated, donated, donated, paid, donated, fee, fee, paid + donated + 2n * fee, 0n, 0n, 0n
    ]);
    expect(await old.lastAutoClaimMonth(0, u)).to.equal(month);
    await time.increase(3600);
    await expect(claim(old)).to.be.revertedWithCustomError(old, "NoClaimableRewards");
    await reactivate();
    await expect(claim(next)).to.be.revertedWithCustomError(next, "NoClaimableRewards");
    await rollback();
    expect(await old.lastAutoClaimMonth(0, u)).to.equal(month);
    await expect(claim(old)).to.be.revertedWithCustomError(old, "NoClaimableRewards");
    expect(await read(old)).to.deep.equal(after);
  });

  it("reads and withdraws adjusted stakes, preserves seed, votes and consent, then repairs the stale indexes on return", async () => {
    const { old, next, user, charity, executor, rollback, reactivate, adjusted } = await loadFixture(fixture);
    const u = user.address, c = charity.address;
    const read = async s => Promise.all([s.userAmount(0, u), s.userAmount(1, u), s.totalStakedByUser(u),
      s.activePoolCount(u), s.getPastVotingPower(u, adjusted.blockNumber), s.checkpointCount(u),
      s.userAmount(0, c), s.lockedAmount(0, c), s.autoClaimExecutor(), s.autoClaimPreference(u),
      s.charityAccrued(0), s.globalTotalStaked()]);
    const before = await read(next);
    expect(before[4]).to.equal(amount("130"));
    expect(before[7]).to.equal(amount("50"));
    expect(before[8]).to.equal(executor.address);
    expect(before[10]).to.equal(0n);
    await rollback();
    expect(await old.version()).to.equal("9.3.1");
    expect(await read(old)).to.deep.equal(before);
    await old.connect(user).setAutoClaimEnabled(false);
    const receipt = await (await old.connect(user).withdraw(1, amount("30"))).wait();
    expect(await old.getPastVotingPower(u, receipt.blockNumber)).to.equal(amount("100"));
    const changed = await read(old);
    expect(changed[1]).to.equal(0n);
    expect(changed[3]).to.equal(1n);
    expect([...changed[9]]).to.deep.equal([false, 2n]);
    await reactivate();
    expect(await next.version()).to.equal("9.3.2");
    expect(await read(next)).to.deep.equal(changed);
    expect(await next.autoClaimWalletCount()).to.equal(1n);
    expect([...(await next.stakedPools(u, 0))]).to.deep.equal([true, 3n]);
    await next.syncStakedPools([u]);
    await next.registerAutoClaimWallets([u]);
    expect([...(await next.stakedPools(u, 0))]).to.deep.equal([true, 1n]);
    expect(await next.autoClaimWalletCount()).to.equal(0n);
    expect(await read(next)).to.deep.equal(changed);
  });

  it("keeps a migrated locked seed and a removed pool distinct after rollback", async () => {
    const { old, next, charity, user, treasury, token, rollback } = await loadFixture(fixture);
    const destination = (await ethers.getSigners())[7];
    const u = user.address, to = destination.address;
    await time.increase(86400);
    await next.claimFor(0, charity.address);
    const migrated = await (await next.migrateBootstrap(0, charity.address, to)).wait();
    await next.shutdownPool(1);
    const walletBeforeExit = await token.balanceOf(u);
    await next.forceExitUserToSelf(1, u, true);
    const walletAfterExit = await token.balanceOf(u);
    expect(walletAfterExit - walletBeforeExit).to.be.greaterThan(amount("30"));
    await next.removePool(1);
    const read = async s => Promise.all([
      s.getPoolInfo(0), s.userAmount(0, charity.address), s.lockedAmount(0, charity.address),
      s.userAmount(0, to), s.lockedAmount(0, to), s.userRewardDebt(0, to), s.getPastVotingPower(to, migrated.blockNumber),
      s.getPoolInfo(1), s.poolRemoved(1), s.poolFullyRemoved(1), s.userAmount(1, u), s.userRewardDebt(1, u),
      s.totalWithdrawnByUser(u), s.totalWithdrawnByPool(1), s.globalTotalStaked(), s.charityContributedByUserInPool(1, u)
    ]);
    const state = await read(next);
    expect([...state[0]]).to.deep.equal([to, amount("150")]);
    expect(state.slice(1, 5)).to.deep.equal([0n, 0n, amount("50"), amount("50")]);
    expect(state[5]).to.be.greaterThan(0n);
    expect(state[6]).to.equal(amount("50"));
    expect([...state[7]]).to.deep.equal([treasury.address, 0n]);
    expect(state.slice(8, 15)).to.deep.equal([true, true, 0n, 0n, amount("30"), amount("30"), amount("150")]);
    expect(state[15]).to.be.greaterThan(0n);
    await rollback();
    expect(await read(old)).to.deep.equal(state);
    await expect(old.connect(destination).withdraw(0, 1n)).to.be.revertedWith("amount exceeds unlocked");
    await expect(old.connect(user).deposit(1, 1n)).to.be.revertedWith("Pool shutdown");
    await old.forceExitUserToSelf(1, u, true);
    expect(await token.balanceOf(u)).to.equal(walletAfterExit);
    expect(await read(old)).to.deep.equal(state);
  });
});
