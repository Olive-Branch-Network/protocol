// test/IndependentV932SecurityAdmin.test.js
//
// Independent review, 25 December 2026: who can touch a staker's position in staking v9.3.2
// (wallet-change rules and the other privileged paths). Local chain only.
//
// Amended after the review, same day: finding F1 of this file (a standalone updateCharityWallet on
// a seeded pool strands the starter stake) was closed in the contract. The F1 test below now
// asserts the refusal, and the first test's wallet changes on a seeded pool are refused by the
// same rule. Everything else is as the reviewer wrote it.

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400;
const unit = ethers.parseEther;
const SEED = unit("1000000");

// v9.3 -> v9.3.1, three pools whose nonprofit wallets are signers (copied from V932AdminPaths).
async function live() {
  const [owner, executor, alice, bob, treasury, fund, operator, eve, np0, np1, np2, fresh, reserve, safe] =
    await ethers.getSigners();
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  for (const np of [np0, np1, np2]) await v93.addPool(np.address);
  for (const s of [alice, bob, eve, fund, operator, fresh, np0, reserve]) {
    await token.transfer(s.address, unit("5000000"));
    await token.connect(s).approve(v93.target, ethers.MaxUint256);
  }
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const staking = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });
  return { owner, executor, alice, bob, treasury, fund, operator, eve, np0, np1, np2, fresh, reserve, safe, token, staking };
}
const toV932 = async f => upgrades.upgradeProxy(f.staking.target, await ethers.getContractFactory("OBNStakingPoolsV932"),
  { call: { fn: "initializeV932", args: [] } });
const position = async (s, pid, user) =>
  [await s.userAmount(pid, user), await s.lockedAmount(pid, user), await s.userRewardDebt(pid, user)];

// Staking owned by a 24h Timelock whose only proposer/executor is `safe`, as on mainnet.
async function withTimelock(f, s) {
  const timelock = await (await ethers.getContractFactory("OBNTimeLock"))
    .deploy(DAY, [f.safe.address], [f.safe.address], ethers.ZeroAddress);
  await s.transferOwnership(timelock.target);
  const op = (calls, label) => {
    const targets = calls.map(() => s.target);
    const values = calls.map(() => 0n);
    const payloads = calls.map(([fn, args]) => s.interface.encodeFunctionData(fn, args));
    const salt = ethers.id(label);
    return {
      schedule: () => timelock.connect(f.safe).scheduleBatch(targets, values, payloads, ethers.ZeroHash, salt, DAY),
      execute: () => timelock.connect(f.safe).executeBatch(targets, values, payloads, ethers.ZeroHash, salt),
    };
  };
  return { timelock, op };
}

describe("Independent v9.3.2 review: who can touch a staker's position", function () {
  this.timeout(300_000);

  describe("an ordinary staker's position on v9.3.2", function () {
    it("no owner/operator/fund call or combination moves, locks or redirects it", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await s.connect(f.alice).deposit(0, unit("1000"));
      await time.increase(3 * DAY);
      const before = await position(s, 0, f.alice.address);

      await expect(s.updateCharityWallet(0, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWith("oldNonprofit not pool charity");
      await expect(s.migrateBootstrap(0, f.np0.address, f.alice.address)).to.be.revertedWith("newNonprofit already staked");
      // Until the build of 25 December was reopened, the fund address could lock any staker (on mainnet
      // the fund is ExtendOliveBranch, which has no such call) and the operator a pool's own wallet. Now
      // setLockedAmount is gone: no caller can lock a stake except by seeding a pool.
      expect(s.interface.getFunction("setLockedAmount")).to.equal(null);
      const lock = new ethers.Interface(["function setLockedAmount(uint256,address,uint256)"]).encodeFunctionData("setLockedAmount", [0n, f.alice.address, unit("1000")]);
      for (const who of [f.fund, f.operator, f.owner]) await expect(who.sendTransaction({ to: s.target, data: lock })).to.be.reverted;
      expect(await s.lockedAmount(0, f.alice.address)).to.equal(0n);
      // And the position cannot become a "bootstrap" the owner can move:
      await expect(s.updateCharityWallet(0, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWith("oldNonprofit not pool charity");
      // (On a seeded pool the three refusals here come from the old-wallet side of the rule; the
      // new-wallet side alone is shown on pool 1, which holds no starter stake.)
      await s.connect(f.alice).deposit(1, unit("1"));
      await expect(s.updateCharityWallet(1, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      // Moving the nonprofit away does not open a path either.
      await s.migrateBootstrap(0, f.np0.address, f.fresh.address);
      await expect(s.updateCharityWallet(0, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      expect((await position(s, 0, f.alice.address))[0]).to.equal(before[0]);
      // The owner's only lever on it is forceExitUserToSelf, which pays the staker's own wallet.
      const bal = await f.token.balanceOf(f.alice.address);
      await s.forceExitUserToSelf(0, f.alice.address, true);
      expect((await f.token.balanceOf(f.alice.address)) - bal).to.be.greaterThan(unit("1000"));
    });

    it("forceExitUserToSelf(..., false) drops an ordinary staker's pending rewards (same on v9.3.1 and v9.3.2)", async function () {
      for (const upgrade of [false, true]) {
        const f = await live();
        const s = upgrade ? await toV932(f) : f.staking;
        await s.connect(f.alice).deposit(0, unit("100000"));
        await time.increase(30 * DAY);
        const supplyBefore = await f.token.totalSupply();
        const balBefore = await f.token.balanceOf(f.alice.address);
        await s.forceExitUserToSelf(0, f.alice.address, false);
        expect((await f.token.balanceOf(f.alice.address)) - balBefore).to.equal(unit("100000"));
        expect(await f.token.totalSupply()).to.equal(supplyBefore); // nothing minted: rewards forfeited
        expect(await s.userRewardDebt(0, f.alice.address)).to.equal(0n);
      }
    });

    it("the current nonprofit wallet's position cannot gain an unlocked part from anyone (NotBootstrap cannot be triggered by outsiders)", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      for (const who of [f.bob, f.fund, f.operator]) {
        await expect(s.connect(who).depositFor(0, 1n, f.np0.address)).to.be.revertedWith("charity self-stake disabled");
      }
      await expect(s.connect(f.np0).deposit(0, 1n)).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.np0).adjustStakes([0], [1n])).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.np0).adjustStakes([0], [0n])).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.np0).adjustStakes([0], [-1n])).to.be.revertedWith("amount exceeds unlocked");
      await expect(s.connect(f.operator).charityFundBootstrap(0, 1n, f.np0.address)).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.fund).charityFundBootstrap(0, 1n, f.np0.address)).to.be.revertedWith("Only charityFund");
      expect(s.interface.getFunction("depositForWithLock")).to.equal(null); // removed: it duplicated charityFundBootstrap
      await expect(s.connect(f.np0).withdraw(0, 1n)).to.be.revertedWith("amount exceeds unlocked");
      expect(await position(s, 0, f.np0.address).then(p => p.slice(0, 2))).to.deep.equal([SEED, SEED]);
      await s.migrateBootstrap(0, f.np0.address, f.fresh.address);
    });
  });

  describe("a starter stake left at a former wallet by updateCharityWallet alone", function () {
    it("v9.3.2 (F1 closed): the standalone change is refused, so the seed is never left behind and still reaches the reserve", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await time.increase(2 * DAY);
      // As reviewed, the contract accepted this call and every route back was then closed. It is refused now.
      await expect(s.updateCharityWallet(0, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      expect((await s.getPoolInfo(0))[0]).to.equal(f.np0.address);
      expect(await position(s, 0, f.np0.address).then(p => p.slice(0, 2))).to.deep.equal([SEED, SEED]);

      // The starter stake stays with the pool's wallet and returns to the reserve by the approved path.
      await s.migrateBootstrap(0, f.np0.address, f.reserve.address);
      const before = await f.token.balanceOf(f.reserve.address);
      await s.forceExitUserToSelf(0, f.reserve.address, true);
      expect((await f.token.balanceOf(f.reserve.address)) - before).to.be.greaterThanOrEqual(SEED);
    });

    it("v9.3.1 (contrast): the same state is recoverable by pointing the pool back and returning the seed", async function () {
      const f = await live();
      const s = f.staking;
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await s.updateCharityWallet(0, f.fresh.address);
      await s.updateCharityWallet(0, f.np0.address); // allowed on v9.3.1
      await s.migrateBootstrap(0, f.np0.address, f.reserve.address);
      const before = await f.token.balanceOf(f.reserve.address);
      await s.forceExitUserToSelf(0, f.reserve.address, true);
      expect((await f.token.balanceOf(f.reserve.address)) - before).to.be.greaterThanOrEqual(SEED);
    });
  });

  describe("acting during the 24-hour Timelock delay", function () {
    it("v9.3.2: one wei deposited for the new wallet makes a standalone updateCharityWallet revert at execution", async function () {
      const f = await live();
      const s = await toV932(f);
      const { op } = await withTimelock(f, s);
      const change = op([["updateCharityWallet", [1, f.fresh.address]]], "ucw");
      await change.schedule();
      await s.connect(f.eve).depositFor(1, 1n, f.fresh.address); // eve: an outsider, cost 1 wei + gas
      await time.increase(DAY);
      await expect(change.execute()).to.be.revertedWithCustomError(s, "WalletStaked");
      // The new wallet can remove the wei itself, but the outsider can repeat it at any time.
      await s.connect(f.fresh).withdraw(1, 1n);
      await s.connect(f.eve).depositFor(1, 1n, f.fresh.address);
      await expect(change.execute()).to.be.revertedWithCustomError(s, "WalletStaked");
    });

    it("v9.3.1 (contrast): the same standalone change executes despite the deposit", async function () {
      const f = await live();
      const s = f.staking;
      const { op } = await withTimelock(f, s);
      const change = op([["updateCharityWallet", [1, f.fresh.address]]], "ucw");
      await change.schedule();
      await s.connect(f.eve).depositFor(1, 1n, f.fresh.address);
      await time.increase(DAY);
      await change.execute();
      expect((await s.getPoolInfo(1))[0]).to.equal(f.fresh.address);
    });

    it("v9.3.2: the runbook batch (force exit the new wallet first) and the seed-return batch are not blocked by such deposits", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await s.connect(f.operator).charityFundBootstrap(1, SEED, f.np1.address);
      const { op } = await withTimelock(f, s);
      const migration = op([
        ["forceExitUserToSelf", [0, f.fresh.address, true]],
        ["migrateBootstrap", [0, f.np0.address, f.fresh.address]],
      ], "migrate");
      await s.connect(f.alice).deposit(1, unit("5"));
      const closure = op([
        ["shutdownPool", [1]],
        ["forceExitUserToSelf", [1, f.alice.address, true]],
        ["claimFor", [1, f.np1.address]],
        ["forceExitUserToSelf", [1, f.reserve.address, true]],
        ["migrateBootstrap", [1, f.np1.address, f.reserve.address]],
        ["forceExitUserToSelf", [1, f.reserve.address, true]],
        ["removePool", [1]],
      ], "close");
      await migration.schedule();
      await closure.schedule();
      await s.connect(f.eve).depositFor(0, 1n, f.fresh.address);
      await s.connect(f.eve).depositFor(1, 1n, f.reserve.address);
      await time.increase(DAY);
      await migration.execute();
      expect(await position(s, 0, f.fresh.address).then(p => p.slice(0, 2))).to.deep.equal([SEED, SEED]);
      // Eve deposits for the reserve wallet in pool 1 again just before execution: still fine.
      await s.connect(f.eve).depositFor(1, 1n, f.reserve.address);
      const before = await f.token.balanceOf(f.reserve.address);
      await closure.execute();
      expect((await f.token.balanceOf(f.reserve.address)) - before).to.be.greaterThanOrEqual(SEED);
      expect(await s.poolFullyRemoved(1)).to.equal(true);
    });

    it("pool closure scheduled without an earlier shutdown: one wei from an outsider makes removePool revert (v9.3.1 and v9.3.2)", async function () {
      for (const upgrade of [false, true]) {
        const f = await live();
        const s = upgrade ? await toV932(f) : f.staking;
        await s.connect(f.operator).charityFundBootstrap(1, SEED, f.np1.address);
        const { op } = await withTimelock(f, s);
        const closure = op([
          ["forceExitUserToSelf", [1, f.reserve.address, true]],
          ["migrateBootstrap", [1, f.np1.address, f.reserve.address]],
          ["forceExitUserToSelf", [1, f.reserve.address, true]],
          ["removePool", [1]],
        ], "close-no-shutdown");
        await closure.schedule();
        await s.connect(f.eve).deposit(1, 1n);
        await time.increase(DAY);
        await expect(closure.execute()).to.be.revertedWith("Pool not empty");
      }
    });
  });

  describe("pre-upgrade state (documented limit, reproduced for the record)", function () {
    // As first reviewed, the operator could lock such a staker on v9.3.2 with a direct Safe call and so make
    // the position movable. The reopened build has no setLockedAmount: the limit is closed on v9.3.2 itself.
    it("a staker named nonprofit wallet on v9.3.1 cannot be locked or moved on v9.3.2, and can always leave", async function () {
      const f = await live();
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      await f.staking.updateCharityWallet(0, f.alice.address);
      const s = await toV932(f);
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWithCustomError(s, "NotBootstrap");
      const lock = new ethers.Interface(["function setLockedAmount(uint256,address,uint256)"]).encodeFunctionData("setLockedAmount", [0n, f.alice.address, unit("1000")]);
      for (const who of [f.operator, f.fund, f.owner]) await expect(who.sendTransaction({ to: s.target, data: lock })).to.be.reverted;
      await expect(s.connect(f.operator).charityFundBootstrap(0, 1n, f.alice.address)).to.be.revertedWith("charity self-stake disabled");
      expect(await s.lockedAmount(0, f.alice.address)).to.equal(0n);
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWithCustomError(s, "NotBootstrap");
      await s.connect(f.alice).withdraw(0, unit("1000"));
      expect([await s.userAmount(0, f.alice.address), await s.userAmount(0, f.eve.address)]).to.deep.equal([0n, 0n]);
    });
  });
});
