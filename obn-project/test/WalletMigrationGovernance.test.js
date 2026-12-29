// WalletMigrationGovernance.test.js
//
// Documents, against the deployed contract sources (no contract is changed), the facts the
// off-chain wallet-migration rules rest on:
//   1. A governance cycle whose ballot was prepared before a wallet migration keeps the OLD
//      wallet as the candidate and pays it, even after its Extend approval is removed.
//      The portal can only DETECT this. Nothing on-chain prevents it.
//   2. The remedy is cancelCycle before Phase 1 is executed; afterwards it is too late.
//   3. updateCharityWallet alone (the retired "Option A") leaves the new wallet unapproved,
//      so the next cycle cannot start for anyone.
//   4. migrateBootstrap moves whatever position sits at the old wallet. It does not establish
//      that the position is a standard starter stake; that rule exists only in the portal.
//   5. A fully removed pool cannot be migrated.

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { stakingUnderTest } = require("./helpers/stakingUnderTest");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 86400;
const amount = ethers.parseEther;
const PID = 0n;
const STARTER = amount("1000000");

async function fixture() {
  const [owner, admin, alice, bob, oldWallet, newWallet, treasury, fund, operator, executor] = await ethers.getSigners();

  const nft = await (await ethers.getContractFactory("OliveNFT")).deploy("Olive", "OLIVE", "");
  const vault = await upgrades.deployProxy(await ethers.getContractFactory("OliveAssembly"), [nft.target, owner.address], { kind: "uups" });
  await nft.ownerMint(alice.address, 2);
  await nft.connect(alice).setApprovalForAll(vault.target, true);

  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"), [
    owner.address, amount("1000000000"), ...Array(5).fill(owner.address),
  ], { kind: "uups" });
  const extend = await (await ethers.getContractFactory("ExtendOliveBranch")).deploy(token.target, owner.address);
  const offering = await (await ethers.getContractFactory("TheOffering")).deploy(token.target, extend.target, owner.address);

  const v93 = await upgrades.deployProxy(await ethers.getContractFactory("contracts/StakingPoolsV93.sol:OBNStakingPools"), [
    token.target, treasury.address, fund.address,
  ], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  // V9.3.1, or V9.3.2 with STAKING_UNDER_TEST=V932.
  const staking = await stakingUnderTest(await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"), {
    call: { fn: "initializeV931", args: [executor.address] },
  }));
  await staking.addPool(oldWallet.address);

  // The fund operator seeds pools (on V9.3.2 the fund address itself no longer may).
  for (const s of [fund, operator, alice, bob]) {
    await token.transfer(s.address, amount("2000000"));
    await token.connect(s).approve(staking.target, ethers.MaxUint256);
  }
  await staking.connect(alice).deposit(PID, amount("100"));

  const legacy = await upgrades.deployProxy(await ethers.getContractFactory("AnnualGovernance"), [
    token.target, staking.target, offering.target, extend.target, owner.address, admin.address, 50,
  ], { kind: "uups" });
  await offering.setGovernance(legacy.target);
  await extend.setGovernance(legacy.target);
  await extend.setApprovedNonprofit(oldWallet.address, true);
  const gov = await upgrades.upgradeProxy(legacy.target, await ethers.getContractFactory("AnnualGovernanceV2"), {
    kind: "uups", call: { fn: "initializeNFTVoting", args: [vault.target] },
  });
  await vault.bindGovernance(gov.target);
  await vault.connect(alice).deposit(1);

  return { owner, admin, alice, bob, oldWallet, newWallet, treasury, fund, operator, token, extend, staking, gov };
}

async function withStarterStake() {
  const f = await fixture();
  await f.staking.connect(f.operator).charityFundBootstrap(PID, STARTER, f.oldWallet.address);
  return f;
}

// The four calls of the portal's batch, made directly by the owner. Atomicity is covered by
// WalletMigrationBatch.test.js; here only the resulting state matters.
async function migrate(f) {
  await f.staking.forceExitUserToSelf(PID, f.newWallet.address, true);
  await f.staking.migrateBootstrap(PID, f.oldWallet.address, f.newWallet.address);
  await f.extend.setApprovedNonprofit(f.newWallet.address, true);
  await f.extend.setApprovedNonprofit(f.oldWallet.address, false);
}

const start = (f) => f.gov.connect(f.admin).startAnnualCycle(30 * DAY, 30 * DAY);

async function finishPhase1(f) {
  const id = await f.gov.currentCycleId();
  await f.gov.connect(f.alice).castOfferingVote(id, true);
  await time.increaseTo((await f.gov.getCycleSummary(id)).phase1End + BigInt(DAY));
  await f.gov.connect(f.bob).executeCurrentCycle();
}

describe("Wallet migration and the annual governance ballot", function () {
  it("a ballot prepared before the migration still pays the old wallet (detection only, no on-chain prevention)", async function () {
    const f = await loadFixture(withStarterStake);
    await f.token.transfer(f.extend.target, amount("200"));
    await start(f);
    expect(await f.gov.getBallot(1)).to.deep.equal([f.oldWallet.address]);

    await migrate(f);
    expect((await f.staking.getPoolInfo(PID))[0]).to.equal(f.newWallet.address);
    expect(await f.extend.approvedNonprofit(f.oldWallet.address)).to.equal(false);

    // The ballot does not follow the pool: the old wallet stays the only candidate.
    expect(await f.gov.getBallot(1)).to.deep.equal([f.oldWallet.address]);
    await finishPhase1(f);
    await expect(f.gov.connect(f.alice).castNonprofitVote(1, f.newWallet.address)).to.be.revertedWith("not on ballot");
    await f.gov.connect(f.alice).castNonprofitVote(1, f.oldWallet.address);
    await time.increaseTo((await f.gov.getCycleSummary(1)).phase2End);
    const before = await f.token.balanceOf(f.oldWallet.address);
    await f.gov.connect(f.bob).executeCurrentCycle();

    // Paid although it is no longer approved and no longer the pool's wallet.
    expect(await f.token.balanceOf(f.oldWallet.address)).to.equal(before + amount("200"));
    expect(await f.token.balanceOf(f.newWallet.address)).to.equal(0n);
  });

  it("remedy: cancelCycle before Phase 1 is executed; the next cycle lists the new wallet", async function () {
    const f = await loadFixture(withStarterStake);
    await f.token.transfer(f.extend.target, amount("200"));
    await start(f);
    await migrate(f);

    await f.gov.cancelCycle(1);
    await start(f);
    expect(await f.gov.getBallot(2)).to.deep.equal([f.newWallet.address]);
    expect(await f.token.balanceOf(f.oldWallet.address)).to.equal(0n);
  });

  it("the remedy is gone once Phase 1 has been executed", async function () {
    const f = await loadFixture(withStarterStake);
    await start(f);
    await migrate(f);
    await finishPhase1(f);
    await expect(f.gov.cancelCycle(1)).to.be.revertedWith("phase1 already executed");
  });

  it("updateCharityWallet alone leaves the new wallet unapproved and blocks the next cycle start (V9.3.1); V9.3.2 refuses the call", async function () {
    const f = await loadFixture(withStarterStake);
    if (process.env.STAKING_UNDER_TEST === "V932") {
      // Since 25 December 2026 the contract refuses a standalone wallet change on a pool that
      // holds its starter stake: nothing changes, and the next cycle starts as usual.
      await expect(f.staking.updateCharityWallet(PID, f.newWallet.address)).to.be.revertedWithCustomError(f.staking, "WalletStaked");
      expect((await f.staking.getPoolInfo(PID))[0]).to.equal(f.oldWallet.address);
      expect(await f.staking.lockedAmount(PID, f.oldWallet.address)).to.equal(STARTER);
      await start(f);
      return;
    }
    await f.staking.updateCharityWallet(PID, f.newWallet.address);
    expect(await f.extend.approvedNonprofit(f.newWallet.address)).to.equal(false);
    await expect(start(f)).to.be.revertedWith("ballot address not approved in ExtendOliveBranch");
    // The starter stake did not move either.
    expect(await f.staking.lockedAmount(PID, f.oldWallet.address)).to.equal(STARTER);
    expect(await f.staking.lockedAmount(PID, f.newWallet.address)).to.equal(0n);
  });
});

describe("Wallet migration: what the contract does not check", function () {
  it("migrateBootstrap moves a position that is not a standard starter stake (the rule exists only off-chain)", async function () {
    const f = await loadFixture(fixture);
    const odd = amount("123456");
    await f.staking.connect(f.operator).charityFundBootstrap(PID, odd, f.oldWallet.address);
    expect(await f.staking.lockedAmount(PID, f.oldWallet.address)).to.not.equal(STARTER);

    await migrate(f);
    expect(await f.staking.userAmount(PID, f.newWallet.address)).to.equal(odd);
    expect(await f.staking.lockedAmount(PID, f.newWallet.address)).to.equal(odd);
    expect((await f.staking.getPoolInfo(PID))[0]).to.equal(f.newWallet.address);
  });

  it("a shut-down pool with its starter stake intact still migrates (shutdown recovery)", async function () {
    const f = await loadFixture(withStarterStake);
    await f.staking.shutdownPool(PID);
    await migrate(f);
    expect(await f.staking.lockedAmount(PID, f.newWallet.address)).to.equal(STARTER);
    expect(await f.staking.poolRemoved(PID)).to.equal(true);
    expect(await f.staking.poolFullyRemoved(PID)).to.equal(false);
  });

  it("migrates when the old wallet's Extend approval was already removed, and ballots work again afterwards (approval-removed recovery)", async function () {
    const f = await loadFixture(withStarterStake);
    await f.extend.setApprovedNonprofit(f.oldWallet.address, false);
    // Until the batch runs, no ballot can be prepared for anyone.
    await expect(start(f)).to.be.revertedWith("ballot address not approved in ExtendOliveBranch");
    await migrate(f); // call 4 repeats the removal and does not revert
    expect(await f.staking.lockedAmount(PID, f.newWallet.address)).to.equal(STARTER);
    await start(f);
    expect(await f.gov.getBallot(1)).to.deep.equal([f.newWallet.address]);
  });

  it("a fully removed pool cannot be migrated", async function () {
    const f = await loadFixture(withStarterStake);
    await f.staking.shutdownPool(PID);
    await f.staking.forceExitUserToSelf(PID, f.oldWallet.address, true);
    await f.staking.forceExitUserToSelf(PID, f.alice.address, true);
    await f.staking.removePool(PID);
    expect(await f.staking.poolFullyRemoved(PID)).to.equal(true);
    expect((await f.staking.getPoolInfo(PID))[0]).to.equal(f.treasury.address);
    await expect(f.staking.migrateBootstrap(PID, f.oldWallet.address, f.newWallet.address)).to.be.reverted;
  });
});
