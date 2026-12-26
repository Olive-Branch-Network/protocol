// test/IndependentV932GuardReview.test.js
//
// Independent review, 25 December 2026, of the old-wallet guard added to updateCharityWallet in
// staking v9.3.2 (commit 8f404c1d9). Local chain only. Fixtures copied from V932AdminPaths.test.js.

const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { buildCalls } = require("../scripts/governance/gen_safe_returnSeed");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400;
const unit = ethers.parseEther;
const SEED = unit("1000000");

async function live() {
  const [owner, executor, alice, bob, treasury, fund, operator, eve, np0, np1, np2, fresh, reserve] = await ethers.getSigners();
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  for (const np of [np0, np1, np2]) await v93.addPool(np.address);
  for (const s of [alice, bob, eve, fund, operator, fresh, reserve, np0]) {
    await token.transfer(s.address, unit("5000000"));
    await token.connect(s).approve(v93.target, ethers.MaxUint256);
  }
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const staking = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });
  return { owner, alice, bob, treasury, fund, operator, eve, np0, np1, np2, fresh, reserve, token, staking };
}
const toV932 = async f => upgrades.upgradeProxy(f.staking.target, await ethers.getContractFactory("OBNStakingPoolsV932"),
  { call: { fn: "initializeV932", args: [] } });
const position = async (s, pid, user) => [await s.userAmount(pid, user), await s.lockedAmount(pid, user)];
const run = async (f, calls) => { for (const c of calls) await f.owner.sendTransaction({ to: c.target, data: c.calldata }); };

describe("Independent review of the updateCharityWallet old-wallet guard (v9.3.2, 8f404c1d9)", function () {
  this.timeout(300_000);

  it("condition: earlier requires win, and the combined check equals 'old == 0 and new == 0' in all four cases", async function () {
    const f = await live();
    const s = await toV932(f);
    await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
    // Evaluation order: these revert with their own reasons, not WalletStaked, on a seeded pool.
    await expect(s.updateCharityWallet(9, f.fresh.address)).to.be.revertedWith("Invalid pool");
    await expect(s.updateCharityWallet(0, ethers.ZeroAddress)).to.be.revertedWith("Invalid wallet");
    await expect(s.updateCharityWallet(0, f.np0.address)).to.be.revertedWith("Same wallet");
    // old > 0, new == 0
    await expect(s.updateCharityWallet(0, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    // old > 0, new > 0
    await s.connect(f.fresh).deposit(0, 1n);
    await expect(s.updateCharityWallet(0, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    // old == 0, new > 0 (pool 1, never seeded)
    await s.connect(f.fresh).deposit(1, 1n);
    await expect(s.updateCharityWallet(1, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    // old == 0, new == 0, with stakes of both wallets in OTHER pools: allowed (the check is per pool)
    await s.connect(f.eve).deposit(0, unit("1"));
    await s.updateCharityWallet(1, f.eve.address);
    // np0 (seeded in pool 0) can be named the wallet of pool 2: its stake is in another pool
    await s.updateCharityWallet(2, f.np0.address);
    expect((await s.getPoolInfo(2))[0]).to.equal(f.np0.address);
    // ...and pool 2 then changes away again (np0 holds nothing in pool 2)
    await s.updateCharityWallet(2, f.np2.address);
  });

  it("griefing: only the fund operator can give a pool's current wallet a stake; an outsider cannot by any deposit path", async function () {
    const f = await live();
    const s = await toV932(f);
    const w = f.np1.address;
    await expect(s.connect(f.bob).deposit(1, 1n)).to.not.be.reverted; // bob's own stake
    await expect(s.connect(f.bob).depositFor(1, 1n, w)).to.be.revertedWith("charity self-stake disabled");
    await expect(s.connect(f.bob).depositWithPermit(1, 1n, w, 0, 27, ethers.ZeroHash, ethers.ZeroHash))
      .to.be.revertedWith("charity self-stake disabled");
    expect(s.interface.getFunction("depositForWithLock")).to.equal(null); // removed from the build
    await expect(s.connect(f.fund).charityFundBootstrap(1, 1n, w)).to.be.revertedWith("Only charityFund");
    await expect(s.connect(f.bob).charityFundBootstrap(1, 1n, w)).to.be.revertedWith("Only charityFund");
    await expect(s.connect(f.np1).adjustStakes([1], [1n])).to.be.revertedWith("charity self-stake disabled");
    await expect(s.connect(f.np1).deposit(1, 1n)).to.be.revertedWith("charity self-stake disabled");
    // The fund itself, without a lock, cannot either.
    await expect(s.connect(f.fund).depositFor(1, 1n, w)).to.be.revertedWith("charity self-stake disabled");
    expect(await s.userAmount(1, w)).to.equal(0n);
    await s.updateCharityWallet(1, f.fresh.address);
    // The operator (Operator Safe on mainnet) seeding the pool does block a later standalone change;
    // the way out is migrateBootstrap, which works.
    await s.connect(f.operator).charityFundBootstrap(1, 5n, f.fresh.address);
    await expect(s.updateCharityWallet(1, f.eve.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    await s.migrateBootstrap(1, f.fresh.address, f.eve.address);
    expect(await position(s, 1, f.eve.address)).to.deep.equal([5n, 5n]);
  });

  it("a scheduled standalone change on an unseeded pool that is seeded during the delay now reverts instead of stranding the seed", async function () {
    const f = await live();
    const s = await toV932(f);
    // (Timelock omitted: the order of calls is what matters.) Seeding happens after the change was scheduled.
    await s.connect(f.operator).charityFundBootstrap(2, SEED, f.np2.address);
    await expect(s.updateCharityWallet(2, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    expect(await position(s, 2, f.np2.address)).to.deep.equal([SEED, SEED]);
  });

  it("shut-down seeded pool: standalone change refused; migrateBootstrap and the seed-return batch (no removal) still work; the returned pool can be re-pointed", async function () {
    const f = await live();
    const s = await toV932(f);
    await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
    await time.increase(DAY);
    await s.shutdownPool(0);
    await expect(s.updateCharityWallet(0, f.fresh.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    // A stake of the reserve itself in the pool (made before shutdown is impossible here, so pool stays clean).
    const calls = buildCalls({ staking: s.target, pid: 0, nonprofit: f.np0.address, reserve: f.reserve.address, remove: false, revokeApproval: false });
    const before = await f.token.balanceOf(f.reserve.address);
    await run(f, calls);
    expect((await f.token.balanceOf(f.reserve.address)) - before).to.be.greaterThanOrEqual(SEED);
    expect((await s.getPoolInfo(0))[0]).to.equal(f.reserve.address);
    expect(await position(s, 0, f.reserve.address)).to.deep.equal([0n, 0n]);
    // Wallet now holds nothing: a standalone change is allowed again.
    await s.updateCharityWallet(0, f.fresh.address);
    expect((await s.getPoolInfo(0))[0]).to.equal(f.fresh.address);
  });

  it("seed-return batch with removal, including a reserve that staked in the pool and a seeded pool with a staker who leaves first; the removed pool's wallet (treasury) can still be changed", async function () {
    const f = await live();
    const s = await toV932(f);
    await s.connect(f.operator).charityFundBootstrap(1, SEED, f.np1.address);
    await s.connect(f.reserve).deposit(1, unit("10"));
    await s.connect(f.alice).deposit(1, unit("10"));
    await time.increase(DAY);
    await s.shutdownPool(1);
    await s.connect(f.alice).withdraw(1, unit("10"));
    await run(f, buildCalls({ staking: s.target, pid: 1, nonprofit: f.np1.address, reserve: f.reserve.address, revokeApproval: false }));
    expect(await s.poolFullyRemoved(1)).to.equal(true);
    expect((await s.getPoolInfo(1))[0]).to.equal(f.treasury.address);
    expect(await s.userAmount(1, f.treasury.address)).to.equal(0n);
    await s.updateCharityWallet(1, f.fresh.address); // not blocked on a removed pool
  });

  it("approved four-call wallet migration with an outsider's wei at the new wallet, and onboarding (addPool, correct a typo, bootstrap)", async function () {
    const f = await live();
    const s = await toV932(f);
    await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
    await s.connect(f.eve).depositFor(0, 1n, f.fresh.address);
    await s.forceExitUserToSelf(0, f.fresh.address, true);
    await s.migrateBootstrap(0, f.np0.address, f.fresh.address);
    expect(await position(s, 0, f.fresh.address)).to.deep.equal([SEED, SEED]);
    // Onboarding.
    await s.addPool(f.eve.address);
    const pid = Number(await s.poolLength()) - 1;
    await s.updateCharityWallet(pid, f.bob.address); // wrong wallet corrected before the bootstrap
    await s.connect(f.operator).charityFundBootstrap(pid, SEED, f.bob.address);
    expect(await position(s, pid, f.bob.address)).to.deep.equal([SEED, SEED]);
  });

  it("pre-existing (not new in this commit): a seed stranded on v9.3.1 before the upgrade cannot reach the reserve on v9.3.2; only forceExit to the former wallet", async function () {
    const f = await live();
    await f.staking.connect(f.fund).charityFundBootstrap(0, SEED, f.np0.address);
    await f.staking.updateCharityWallet(0, f.fresh.address); // F1 state made on the live version
    const s = await toV932(f);
    // Current wallet holds nothing, so the old-wallet side does not bite; the new-wallet side does.
    await expect(s.updateCharityWallet(0, f.np0.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    await expect(s.migrateBootstrap(0, f.np0.address, f.reserve.address)).to.be.revertedWith("oldNonprofit not pool charity");
    await expect(s.migrateBootstrap(0, f.fresh.address, f.np0.address)).to.be.revertedWith("newNonprofit already staked");
    expect(s.interface.getFunction("setLockedAmount")).to.equal(null); // removed from the build: nobody can lock it either
    const before = await f.token.balanceOf(f.np0.address);
    await s.forceExitUserToSelf(0, f.np0.address, false);
    expect((await f.token.balanceOf(f.np0.address)) - before).to.equal(SEED); // to the former wallet, not the reserve
    // Re-seeding the new wallet before the upgrade passes the release check's per-pool view (current wallet only).
  });

  it("V932ReleaseFork.test.js line 806 pattern: on a seeded open pool, updateCharityWallet.staticCall(a, spare) now reverts", async function () {
    const f = await live();
    const s = await toV932(f);
    await s.connect(f.operator).charityFundBootstrap(0, SEED, f.np0.address);
    await s.connect(f.alice).deposit(0, unit("100"));
    // Line 803's expectation still passes, but now from the old-wallet side:
    await expect(s.updateCharityWallet(0, f.alice.address)).to.be.revertedWithCustomError(s, "WalletStaked");
    // Line 806 expects this to succeed; with the guard it reverts.
    await expect(s.updateCharityWallet.staticCall(0, f.bob.address)).to.be.revertedWithCustomError(s, "WalletStaked");
  });
});
