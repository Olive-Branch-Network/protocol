// test/V932AdminPaths.test.js
//
// The owner's wallet-change functions in staking v9.3.2 (changed 24 December 2026): only a nonprofit's
// bootstrap, its locked starter stake, can be moved to another address.
//   - updateCharityWallet refuses a wallet that holds a stake in that pool (WalletStaked);
//   - updateCharityWallet refuses a pool whose current wallet holds a stake (WalletStaked too,
//     added 25 December 2026): a pool that holds its starter stake changes wallet through
//     migrateBootstrap only, so a wallet change can never leave the stake behind;
//   - migrateBootstrap refuses a position that is not locked in full (NotBootstrap).
// On the live v9.3.1 the two calls together move an ordinary staker's position; that is shown in
// test/V932Audit20261223.test.js. Local chain only (FORK_MAINNET=false).

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400;
const unit = ethers.parseEther;
const SEED = unit("1000000");

// v9.3 with three pools whose nonprofit wallets are signers, migrated and upgraded to v9.3.1.
async function live() {
  const [owner, executor, alice, bob, treasury, fund, operator, eve, np0, np1, np2, fresh, reserve] = await ethers.getSigners();
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  for (const np of [np0, np1, np2]) await v93.addPool(np.address);
  for (const s of [alice, bob, eve, fund, operator, fresh]) {
    await token.transfer(s.address, unit("5000000"));
    await token.connect(s).approve(v93.target, ethers.MaxUint256);
  }
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const staking = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });
  return { owner, alice, bob, fund, operator, eve, np0, np1, np2, fresh, reserve, token, staking };
}
const toV932 = async f => upgrades.upgradeProxy(f.staking.target, await ethers.getContractFactory("OBNStakingPoolsV932"),
  { call: { fn: "initializeV932", args: [] } });
const position = async (s, pid, user) => [await s.userAmount(pid, user), await s.lockedAmount(pid, user), await s.userRewardDebt(pid, user)];

describe("V9.3.2 wallet changes: only a nonprofit's bootstrap can be moved", function () {
  this.timeout(300_000);

  describe("an ordinary staker's position", function () {
    it("a wallet that stakes in a pool cannot be made that pool's nonprofit wallet", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.alice).deposit(0, unit("1000"));
      await expect(s.updateCharityWallet(0, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      expect((await s.getPoolInfo(0))[0]).to.equal(f.np0.address);
      // Even one wei of stake counts.
      await s.connect(f.bob).deposit(0, 1n);
      await expect(s.updateCharityWallet(0, f.bob.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      // Once the wallet has left the pool it can be named.
      await s.connect(f.bob).withdraw(0, 1n);
      await s.updateCharityWallet(0, f.bob.address);
      expect((await s.getPoolInfo(0))[0]).to.equal(f.bob.address);
    });

    it("a wallet named as nonprofit wallet with no stake never gains a position the owner could move", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.alice).deposit(1, unit("1000")); // a stake in another pool does not matter
      await s.updateCharityWallet(0, f.alice.address);
      await expect(s.connect(f.alice).deposit(0, unit("1"))).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.bob).depositFor(0, unit("1"), f.alice.address)).to.be.revertedWith("charity self-stake disabled");
      await expect(s.connect(f.alice).adjustStakes([0], [unit("1")])).to.be.revertedWith("charity self-stake disabled");
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWith("no bootstrap at old");
      // Her stake in the other pool is not reachable through pool 0, and pool 1's wallet cannot be pointed at her.
      await expect(s.migrateBootstrap(1, f.alice.address, f.eve.address)).to.be.revertedWith("oldNonprofit not pool charity");
      await expect(s.updateCharityWallet(1, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      expect(await s.userAmount(1, f.alice.address)).to.equal(unit("1000"));
    });

    it("a pool pointed at a staker before the upgrade: the position does not move, and the staker can still leave", async function () {
      const f = await live();
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      await f.staking.updateCharityWallet(0, f.alice.address); // step one, on v9.3.1
      const s = await toV932(f);
      await time.increase(5 * DAY);
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWithCustomError(s, "NotBootstrap");
      // Nobody can lock it on v9.3.2 (setLockedAmount is gone), so it never becomes a bootstrap.
      expect(s.interface.getFunction("setLockedAmount")).to.equal(null);
      const before = await f.token.balanceOf(f.alice.address);
      await s.connect(f.alice).withdraw(0, unit("1000"));
      expect((await f.token.balanceOf(f.alice.address)) - before).to.be.greaterThan(unit("1000"));
      expect(await s.userAmount(0, f.eve.address)).to.equal(0n);
    });

    it("a position part-locked on v9.3.1 before the upgrade is not a bootstrap either, and its unlocked part can leave", async function () {
      const f = await live();
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      await f.staking.updateCharityWallet(0, f.alice.address);
      await f.staking.connect(f.operator).setLockedAmount(0, f.alice.address, unit("400")); // on v9.3.1
      const s = await toV932(f);
      await expect(s.migrateBootstrap(0, f.alice.address, f.eve.address)).to.be.revertedWithCustomError(s, "NotBootstrap");
      const before = await f.token.balanceOf(f.alice.address);
      await s.connect(f.alice).withdraw(0, unit("600"));
      expect((await f.token.balanceOf(f.alice.address)) - before).to.be.greaterThan(unit("600"));
      expect(await s.userAmount(0, f.eve.address)).to.equal(0n);
    });

    it("limit: only a lock made on v9.3.1 BEFORE the upgrade makes such a position movable; v9.3.2 itself cannot lock it", async function () {
      // The contract knows a bootstrap by its lock. Until the build was reopened on 25 December 2026 the fund
      // operator could lock such a staker's whole position on v9.3.2 and so make it movable. setLockedAmount is
      // gone: on v9.3.2 a stake is locked only by charityFundBootstrap, as a pool's seed. What remains is a
      // position that was pointed at AND locked in full on v9.3.1 before the upgrade, which the release check
      // refuses (every pool's nonprofit wallet must hold its locked starter stake and nothing else).
      const f = await live();
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      await f.staking.updateCharityWallet(0, f.alice.address);
      await f.staking.connect(f.operator).setLockedAmount(0, f.alice.address, unit("1000")); // on v9.3.1, before the upgrade
      const s = await toV932(f);
      await s.migrateBootstrap(0, f.alice.address, f.eve.address);
      expect(await s.userAmount(0, f.eve.address)).to.equal(unit("1000"));
      // The lock moves with it: the receiving wallet cannot withdraw it.
      await expect(s.connect(f.eve).withdraw(0, unit("1"))).to.be.revertedWith("amount exceeds unlocked");
      // On v9.3.2 no caller has a lock function at all.
      expect(s.interface.getFunction("setLockedAmount")).to.equal(null);
    });
  });

  describe("a wallet change never leaves a stake behind at the old wallet (25 December 2026)", function () {
    it("a pool that holds its starter stake: the standalone change is refused, and the stake stays movable and returnable", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await s.connect(f.alice).deposit(0, unit("5000"));
      await time.increase(2 * DAY);
      const before = await position(s, 0, f.np0.address);

      await expect(s.updateCharityWallet(0, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      await expect(s.updateCharityWallet(0, f.reserve.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      expect((await s.getPoolInfo(0))[0]).to.equal(f.np0.address);
      expect(await position(s, 0, f.np0.address)).to.deep.equal(before);

      // Both approved procedures remain: the wallet change through migrateBootstrap ...
      await s.migrateBootstrap(0, f.np0.address, f.fresh.address);
      expect((await position(s, 0, f.fresh.address)).slice(0, 2)).to.deep.equal([SEED, SEED]);
      expect(await position(s, 0, f.np0.address)).to.deep.equal([0n, 0n, 0n]);
      // ... still refused as a standalone change at the new wallet ...
      await expect(s.updateCharityWallet(0, f.np0.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      // ... and the return of the starter stake to the reserve.
      await s.migrateBootstrap(0, f.fresh.address, f.reserve.address);
      const bal = await f.token.balanceOf(f.reserve.address);
      await s.forceExitUserToSelf(0, f.reserve.address, true);
      expect((await f.token.balanceOf(f.reserve.address)) - bal).to.be.greaterThanOrEqual(SEED);
      // With the stake returned, the pool's wallet holds nothing and can be changed again.
      await s.updateCharityWallet(0, f.np0.address);
      expect((await s.getPoolInfo(0))[0]).to.equal(f.np0.address);
    });

    it("v9.3.1 for contrast: the standalone change goes through and leaves the starter stake at the old wallet", async function () {
      const f = await live();
      await f.staking.connect(f.fund).charityFundBootstrap(0, SEED, f.np0.address);
      await f.staking.updateCharityWallet(0, f.fresh.address);
      expect((await f.staking.getPoolInfo(0))[0]).to.equal(f.fresh.address);
      expect((await position(f.staking, 0, f.np0.address)).slice(0, 2)).to.deep.equal([SEED, SEED]);
      expect(await f.staking.userAmount(0, f.fresh.address)).to.equal(0n);
    });

    it("a pool not yet seeded: the wallet can be changed, more than once, with stakers in the pool, and seeded afterwards", async function () {
      const f = await live();
      const s = await toV932(f);
      await s.connect(f.alice).deposit(1, unit("1000")); // other wallets' stakes in the pool do not matter
      await expect(s.updateCharityWallet(1, f.fresh.address))
        .to.emit(s, "CharityWalletUpdated").withArgs(1, f.np1.address, f.fresh.address);
      await s.updateCharityWallet(1, f.eve.address);
      await s.updateCharityWallet(1, f.np1.address); // and back: nothing was ever staked at any of them
      await s.updateCharityWallet(1, f.eve.address);
      expect((await s.getPoolInfo(1))[0]).to.equal(f.eve.address);
      await s.connect(f.operator).charityFundBootstrap(1, SEED, f.eve.address);
      expect((await position(s, 1, f.eve.address)).slice(0, 2)).to.deep.equal([SEED, SEED]);
      // Seeded now: from here on only migrateBootstrap changes the wallet.
      await expect(s.updateCharityWallet(1, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      await s.migrateBootstrap(1, f.eve.address, f.fresh.address);
      expect(await s.userAmount(1, f.alice.address)).to.equal(unit("1000"));
    });

    it("nobody else can make a pool's wallet unchangeable: its current wallet cannot be given a stake", async function () {
      const f = await live();
      const s = await toV932(f);
      for (const who of [f.bob, f.operator]) {
        await expect(s.connect(who).depositFor(1, 1n, f.np1.address)).to.be.revertedWith("charity self-stake disabled");
      }
      await expect(s.connect(f.bob).adjustStakes([1], [1n])).to.not.be.reverted; // bob's own stake, not the wallet's
      expect(await s.userAmount(1, f.np1.address)).to.equal(0n);
      // The new wallet can be given one wei by anyone; the owner returns it and the change goes through.
      await s.connect(f.bob).depositFor(1, 1n, f.fresh.address);
      await expect(s.updateCharityWallet(1, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
      await s.forceExitUserToSelf(1, f.fresh.address, true);
      await s.updateCharityWallet(1, f.fresh.address);
      expect((await s.getPoolInfo(1))[0]).to.equal(f.fresh.address);
    });

    it("a pool pointed at a staker before the upgrade: it can be pointed elsewhere once that staker's stake is out, and the stake goes to the staker", async function () {
      for (const forced of [false, true]) {
        const f = await live();
        await f.staking.connect(f.alice).deposit(0, unit("1000"));
        await f.staking.updateCharityWallet(0, f.alice.address); // on v9.3.1
        const s = await toV932(f);
        await time.increase(3 * DAY);
        await expect(s.updateCharityWallet(0, f.np0.address)).to.be.revertedWithCustomError(s, "WalletStaked");
        const before = await f.token.balanceOf(f.alice.address);
        if (forced) await s.forceExitUserToSelf(0, f.alice.address, true);
        else await s.connect(f.alice).withdraw(0, unit("1000"));
        expect((await f.token.balanceOf(f.alice.address)) - before).to.be.greaterThan(unit("1000")); // stake and rewards
        await s.updateCharityWallet(0, f.np0.address);
        expect((await s.getPoolInfo(0))[0]).to.equal(f.np0.address);
        expect(await s.userAmount(0, f.np0.address)).to.equal(0n);
      }
    });
  });

  describe("the approved uses still work", function () {
    let f, s;

    beforeEach(async function () {
      f = await live();
      s = await toV932(f);
      await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
      await s.connect(f.alice).deposit(0, unit("250000"));
      await time.increase(10 * DAY);
    });

    it("wallet migration: the locked starter stake, its lock and its reward debt move to the new wallet", async function () {
      const old = await position(s, 0, f.np0.address);
      expect(old.slice(0, 2)).to.deep.equal([SEED, SEED]);
      await expect(s.migrateBootstrap(0, f.np0.address, f.fresh.address))
        .to.emit(s, "CharityWalletUpdated").withArgs(0, f.np0.address, f.fresh.address);
      expect(await position(s, 0, f.fresh.address)).to.deep.equal(old);
      expect(await position(s, 0, f.np0.address)).to.deep.equal([0n, 0n, 0n]);
      expect((await s.getPoolInfo(0))[0]).to.equal(f.fresh.address);
      await expect(s.connect(f.fresh).withdraw(0, 1n)).to.be.revertedWith("amount exceeds unlocked");
      // The staker beside it is untouched and leaves as before.
      expect(await s.userAmount(0, f.alice.address)).to.equal(unit("250000"));
      await s.connect(f.alice).withdraw(0, unit("250000"));
    });

    it("wallet migration to a wallet that stakes in the pool: its own stake is returned to it first, as the runbook's batch does", async function () {
      await s.connect(f.fresh).deposit(0, unit("777"));
      await expect(s.migrateBootstrap(0, f.np0.address, f.fresh.address)).to.be.revertedWith("newNonprofit already staked");
      const before = await f.token.balanceOf(f.fresh.address);
      await s.forceExitUserToSelf(0, f.fresh.address, true);
      expect((await f.token.balanceOf(f.fresh.address)) - before).to.be.greaterThanOrEqual(unit("777"));
      await s.migrateBootstrap(0, f.np0.address, f.fresh.address);
      expect((await position(s, 0, f.fresh.address)).slice(0, 2)).to.deep.equal([SEED, SEED]);
    });

    it("closing a pool: the starter stake goes to the reserve wallet and is returned there", async function () {
      await s.shutdownPool(0);
      await s.forceExitUserToSelf(0, f.alice.address, true);
      await s.migrateBootstrap(0, f.np0.address, f.reserve.address);
      await s.forceExitUserToSelf(0, f.reserve.address, true);
      await s.removePool(0);
      expect(await f.token.balanceOf(f.reserve.address)).to.be.greaterThanOrEqual(SEED);
      expect((await s.getPoolInfo(0))[1]).to.equal(0n);
    });

    it("updateCharityWallet: a wallet with no stake in the pool can be named; the owner alone can do either", async function () {
      await s.updateCharityWallet(1, f.fresh.address);
      expect((await s.getPoolInfo(1))[0]).to.equal(f.fresh.address);
      await expect(s.connect(f.alice).updateCharityWallet(2, f.eve.address)).to.be.revertedWithCustomError(s, "OwnableUnauthorizedAccount");
      await expect(s.connect(f.alice).migrateBootstrap(0, f.np0.address, f.eve.address)).to.be.revertedWithCustomError(s, "OwnableUnauthorizedAccount");
    });
  });
});
