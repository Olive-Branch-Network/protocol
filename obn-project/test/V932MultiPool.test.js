// test/V932MultiPool.test.js
//
// adjustStakes (added to staking v9.3.2 after the 23 December 2026 audit): stakes into and unstakes
// from several pools in one transaction; a positive change is a deposit, a negative one a withdrawal.
// The claim checked throughout: one adjustStakes call leaves the contract, the token and the event log
// exactly as the same deposit() and withdraw() calls sent in one block would, and a failing entry
// changes nothing.
// Local chain only (FORK_MAINNET=false).

const { expect } = require("chai");
const { ethers, upgrades, network, artifacts } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400;
const TX_GAS_CAP = 16_777_216n;
const CAP = { gasLimit: TX_GAS_CAP };
const unit = ethers.parseEther;
const charityAt = i => ethers.getAddress("0x" + (0xc0ffee0000n + BigInt(i)).toString(16).padStart(40, "0"));

// The same starting point as the audit tests: v9.3 with pools, migrated, upgraded to v9.3.1, then to v9.3.2.
async function deploy(poolCount) {
  const [owner, executor, alice, bob, treasury, fund, operator, eve] = await ethers.getSigners();
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  for (let i = 0; i < poolCount; i++) await v93.addPool(charityAt(i));
  for (const s of [alice, bob, eve, fund, operator]) {
    await token.transfer(s.address, unit("5000000"));
    await token.connect(s).approve(v93.target, ethers.MaxUint256);
  }
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const v931 = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });
  const staking = await upgrades.upgradeProxy(v931.target, await ethers.getContractFactory("OBNStakingPoolsV932"),
    { call: { fn: "initializeV932", args: [] } });
  return { owner, executor, alice, bob, treasury, fund, operator, eve, token, staking, poolCount };
}

/** Everything the contract and the token record for these wallets and every pool, as one comparable object. */
async function fingerprint(f, users) {
  const { staking, token, poolCount } = f;
  const out = { global: {}, pools: [], users: {} };
  out.global = {
    globalTotalStaked: await staking.globalTotalStaked(), uniqueStakersGlobal: await staking.uniqueStakersGlobal(),
    supply: await token.totalSupply(), held: await token.balanceOf(staking.target),
    treasury: await token.balanceOf(f.treasury.address), fund: await token.balanceOf(f.fund.address),
    autoClaimWallets: await staking.autoClaimWalletCount(),
  };
  for (let pid = 0; pid < poolCount; pid++) {
    const info = await staking.getPoolInfo(pid);
    out.pools.push({
      wallet: info[0], totalStaked: info[1], acc: await staking.accRewardPerShare(pid), last: await staking.lastRewardTime(pid),
      stakers: await staking.uniqueStakersByPool(pid), deposited: await staking.totalDepositedByPool(pid),
      withdrawn: await staking.totalWithdrawnByPool(pid), charityMinted: await staking.totalCharityMintedByPool(pid),
      charityBalance: await token.balanceOf(info[0]), removed: await staking.poolRemoved(pid),
    });
  }
  for (const user of users) {
    const u = {
      balance: await token.balanceOf(user), activePools: await staking.activePoolCount(user), since: await staking.stakedSince(user),
      seconds: await staking.cumulativeStakeSeconds(user), deposited: await staking.totalDepositedByUser(user),
      withdrawn: await staking.totalWithdrawnByUser(user), staked: await staking.totalStakedByUser(user),
      claimed: await staking.totalClaimedByUser(user), contributed: await staking.totalCharityContributedByUser(user),
      checkpoints: await staking.checkpointCount(user), record: (await staking.stakedPools(user, 0)).map(String),
      global: await staking.isGloballyStaked(user), autoClaim: (await staking.autoClaimPreference(user)).map(String), pools: [],
    };
    for (let pid = 0; pid < poolCount; pid++) {
      u.pools.push([await staking.userAmount(pid, user), await staking.userRewardDebt(pid, user), await staking.lockedAmount(pid, user),
        await staking.charityContributedByUserInPool(pid, user), await staking.unlockedBalance(pid, user),
        await staking.lastAutoClaimMonth(pid, user)]);
    }
    out.users[user] = u;
  }
  return JSON.parse(JSON.stringify(out, (_, v) => typeof v === "bigint" ? v.toString() : v));
}

/** Sends the calls in one block at `at` and returns their receipts. */
async function oneBlock(at, calls) {
  await network.provider.send("evm_setAutomine", [false]);
  const txs = [];
  try {
    for (const send of calls) txs.push(await send());
    await network.provider.send("evm_mine", [at]);
  } finally {
    await network.provider.send("evm_setAutomine", [true]);
  }
  const receipts = await Promise.all(txs.map(t => t.wait()));
  for (const r of receipts) expect(r.status).to.equal(1);
  return receipts;
}
const logsOf = receipts => receipts.flatMap(r => r.logs.map(l => [l.address, [...l.topics], l.data]));
const gasOf = receipts => receipts.reduce((sum, r) => sum + r.gasUsed, 0n);

/**
 * Runs `single` (one transaction per entry) and `multi` (one transaction) from the same state in the same
 * block, and requires the same state, the same voting power at that block and the same events in the same order.
 */
async function sameAsSingles(f, users, single, multi) {
  const at = (await time.latest()) + 3600;
  const snap = await network.provider.send("evm_snapshot");
  const a = await oneBlock(at, single);
  const blockA = a[0].blockNumber;
  await network.provider.send("evm_mine");
  const stateA = await fingerprint(f, users);
  const votesA = await Promise.all(users.map(u => f.staking.getPastVotingPower(u, blockA)));
  await network.provider.send("evm_revert", [snap]);

  const b = await oneBlock(at, [multi]);
  expect(b[0].blockNumber).to.equal(blockA);
  await network.provider.send("evm_mine");
  const stateB = await fingerprint(f, users);
  const votesB = await Promise.all(users.map(u => f.staking.getPastVotingPower(u, blockA)));

  expect(stateB).to.deep.equal(stateA);
  expect(votesB).to.deep.equal(votesA);
  expect(logsOf(b)).to.deep.equal(logsOf(a));
  expect(logsOf(b).length).to.be.greaterThan(0);
  return { single: gasOf(a), multi: gasOf(b), calls: a.length };
}

const minus = amounts => amounts.map(a => -a);

describe("V9.3.2 adjustStakes: several pools in one transaction", function () {
  this.timeout(900_000);

  describe("the same result as single-pool calls", function () {
    let f, users;

    beforeEach(async function () {
      f = await deploy(12);
      users = [f.alice.address, f.bob.address];
      // Earlier stakes, so the calls under test also pay rewards: alice in pools 0 to 5, bob in 0, 3 and 7.
      for (let pid = 0; pid < 6; pid++) await f.staking.connect(f.alice).deposit(pid, unit(String(1000 * (pid + 1))));
      for (const pid of [0, 3, 7]) await f.staking.connect(f.bob).deposit(pid, unit("2500"));
      await time.increase(30 * DAY);
    });

    it("deposits: top-ups with rewards due, first stakes in new pools, and the same pool twice", async function () {
      const pids = [0, 3, 7, 8, 3, 11];
      const amounts = [unit("10"), unit("250.5"), unit("1"), unit("40000"), 1n, unit("7")];
      const s = f.staking.connect(f.alice);
      const gas = await sameAsSingles(f, users,
        pids.map((pid, i) => () => s.deposit(pid, amounts[i], CAP)),
        () => s.adjustStakes(pids, amounts, CAP));
      console.log(`      ${gas.calls} deposits: ${gas.single} gas as single calls, ${gas.multi} gas as one call`);
      expect(gas.multi).to.be.lessThan(gas.single);
      // The fixture really exercised both kinds of entry.
      expect(await f.staking.activePoolCount(f.alice.address)).to.equal(9n);
      expect(await f.staking.userAmount(3, f.alice.address)).to.equal(unit("4000") + unit("250.5") + 1n);
    });

    it("withdrawals: partial exits, full exits, and the same pool twice", async function () {
      const pids = [0, 1, 2, 3, 3];
      const amounts = [unit("1"), unit("2000"), unit("3000"), unit("1500"), unit("2500")];
      const s = f.staking.connect(f.alice);
      const gas = await sameAsSingles(f, users,
        pids.map((pid, i) => () => s.withdraw(pid, amounts[i], CAP)),
        () => s.adjustStakes(pids, minus(amounts), CAP));
      console.log(`      ${gas.calls} withdrawals: ${gas.single} gas as single calls, ${gas.multi} gas as one call`);
      expect(gas.multi).to.be.lessThan(gas.single);
      expect(await f.staking.activePoolCount(f.alice.address)).to.equal(3n); // 0, 4 and 5 remain
      expect(await f.staking.userAmount(3, f.alice.address)).to.equal(0n);
    });

    it("withdrawals: leaving every pool ends the wallet's staking period as single calls do", async function () {
      const pids = [0, 1, 2, 3, 4, 5];
      const amounts = pids.map(pid => unit(String(1000 * (pid + 1))));
      const s = f.staking.connect(f.alice);
      await sameAsSingles(f, users, pids.map((pid, i) => () => s.withdraw(pid, amounts[i], CAP)), () => s.adjustStakes(pids, minus(amounts), CAP));
      expect(await f.staking.activePoolCount(f.alice.address)).to.equal(0n);
      expect(await f.staking.stakedSince(f.alice.address)).to.equal(0n);
      expect(await f.staking.cumulativeStakeSeconds(f.alice.address)).to.be.greaterThan(0n);
      expect(await f.staking.totalStakedByUser(f.alice.address)).to.equal(0n);
    });

    it("a move and a level: withdrawals and deposits in one call, in the order given", async function () {
      const entries = [[1, -unit("2000")], [9, unit("1500")], [4, -unit("500")], [10, unit("1000")], [0, unit("3")], [5, -unit("6000")]];
      const s = f.staking.connect(f.alice);
      const gas = await sameAsSingles(f, users,
        entries.map(([pid, change]) => () => change < 0n ? s.withdraw(pid, -change, CAP) : s.deposit(pid, change, CAP)),
        () => s.adjustStakes(entries.map(e => e[0]), entries.map(e => e[1]), CAP));
      console.log(`      ${gas.calls} mixed entries: ${gas.single} gas as single calls, ${gas.multi} gas as one call`);
      expect(await f.staking.userAmount(9, f.alice.address)).to.equal(unit("1500"));
      expect(await f.staking.userAmount(5, f.alice.address)).to.equal(0n);
    });

    it("a withdrawal earlier in the call pays for a deposit later in it, and not the other way round", async function () {
      const s = f.staking.connect(f.alice);
      // The wallet holds no OBN of its own: only what the call itself unstakes (and the rewards it pays) can be staked.
      await f.token.connect(f.alice).transfer(f.eve.address, await f.token.balanceOf(f.alice.address));
      await expect(s.adjustStakes([8, 1], [unit("2000"), -unit("2000")])).to.be.reverted;
      await s.adjustStakes([1, 8], [-unit("2000"), unit("2000")]);
      expect(await f.staking.userAmount(1, f.alice.address)).to.equal(0n);
      expect(await f.staking.userAmount(8, f.alice.address)).to.equal(unit("2000"));
      expect(await f.staking.totalStakedByUser(f.alice.address)).to.equal(unit("21000"));
    });

    // Added after the consultation of 24 December 2026: the case its reviewer ran by hand.
    it("an opted-in wallet after its monthly claim: leaving its only pool and coming back, several times in one call", async function () {
      const { staking, eve, executor } = f;
      const hundred = unit("100");
      await staking.connect(eve).deposit(9, hundred);
      await staking.connect(eve).setAutoClaimEnabled(true);
      await time.increase(3 * DAY);
      const month = await staking.currentAutoClaimMonth();
      const [, nonce] = await staking.autoClaimPreference(eve.address);
      await staking.connect(executor).autoClaimFor([9], eve.address, month, nonce);
      expect(await staking.lastAutoClaimMonth(9, eve.address)).to.equal(month);

      // Each withdrawal empties the wallet's only pool (its staking period ends), each deposit starts a new one.
      const changes = [-hundred, hundred, -hundred, hundred, -unit("50")];
      const s = staking.connect(eve);
      const gas = await sameAsSingles(f, [...users, eve.address],
        changes.map(c => () => c < 0n ? s.withdraw(9, -c, CAP) : s.deposit(9, c, CAP)),
        () => s.adjustStakes(changes.map(() => 9), changes, CAP));
      console.log(`      ${gas.calls} exits and re-entries in one pool: ${gas.single} gas as single calls, ${gas.multi} gas as one call`);
      expect(await staking.userAmount(9, eve.address)).to.equal(unit("50"));
      expect(await staking.activePoolCount(eve.address)).to.equal(1n);
      expect(Array.from(await staking.stakedPools(eve.address, 0))).to.deep.equal([true, 1n << 9n]);
      // Consent, its nonce, the wallet list and the month's claim are untouched by the exits.
      expect(Array.from(await staking.autoClaimPreference(eve.address))).to.deep.equal([true, nonce]);
      expect(await staking.autoClaimWalletCount()).to.equal(1n);
      expect(await staking.lastAutoClaimMonth(9, eve.address)).to.equal(month);
      if (await staking.currentAutoClaimMonth() === month) {
        await expect(staking.connect(executor).autoClaimFor([9], eve.address, month, nonce)).to.be.revertedWithCustomError(staking, "NoClaimableRewards");
      }
    });
  });

  describe("refusals: a call that cannot be carried out in full changes nothing", function () {
    let f, users, before;

    beforeEach(async function () {
      f = await deploy(6);
      users = [f.alice.address, f.bob.address, charityAt(0)];
      for (const pid of [0, 1, 2]) await f.staking.connect(f.alice).deposit(pid, unit("1000"));
      await time.increase(7 * DAY);
      before = await fingerprint(f, users);
    });
    const unchanged = async () => expect(await fingerprint(f, users)).to.deep.equal(before);

    it("deposits: empty or unequal lists, an unknown pool, a shut-down pool, a zero amount", async function () {
      const s = f.staking.connect(f.alice);
      await expect(s.adjustStakes([], [])).to.be.revertedWithCustomError(f.staking, "BadArrays");
      await expect(s.adjustStakes([0, 1], [unit("1")])).to.be.revertedWithCustomError(f.staking, "BadArrays");
      await expect(s.adjustStakes([0], [unit("1"), unit("1")])).to.be.revertedWithCustomError(f.staking, "BadArrays");
      await expect(s.adjustStakes([3, 6], [unit("1"), unit("1")])).to.be.revertedWith("Invalid pool");
      await expect(s.adjustStakes([3, 4], [unit("1"), 0n])).to.be.revertedWith("Cannot stake 0");
      await f.staking.connect(f.owner).shutdownPool(5);
      before = await fingerprint(f, users);
      await expect(s.adjustStakes([3, 5], [unit("1"), unit("1")])).to.be.revertedWith("Pool shutdown");
      await expect(s.deposit(5, unit("1"))).to.be.revertedWith("Pool shutdown");
      await unchanged();
    });

    it("deposits: more than the wallet holds or has approved, in total", async function () {
      const s = f.staking.connect(f.alice);
      const balance = await f.token.balanceOf(f.alice.address);
      await expect(s.adjustStakes([3, 4], [balance - 1n, 2n])).to.be.reverted;
      await f.token.connect(f.alice).approve(f.staking.target, unit("150"));
      before = await fingerprint(f, users);
      await expect(s.adjustStakes([3, 4], [unit("100"), unit("100")])).to.be.reverted;
      await unchanged();
      await s.adjustStakes([3, 4], [unit("100"), unit("50")]);
      expect(await f.token.allowance(f.alice.address, f.staking.target)).to.equal(0n);
      expect(await f.staking.userAmount(4, f.alice.address)).to.equal(unit("50"));
    });

    it("deposits: a nonprofit's own wallet cannot stake in its own pool, as with deposit", async function () {
      const charity = charityAt(0);
      await f.token.transfer(charity, unit("1000"));
      await network.provider.send("hardhat_impersonateAccount", [charity]);
      await network.provider.send("hardhat_setBalance", [charity, "0x56BC75E2D63100000"]);
      const s = f.staking.connect(await ethers.getSigner(charity));
      await f.token.connect(await ethers.getSigner(charity)).approve(f.staking.target, ethers.MaxUint256);
      before = await fingerprint(f, users);
      await expect(s.deposit(0, unit("1"))).to.be.revertedWith("charity self-stake disabled");
      await expect(s.adjustStakes([1, 0], [unit("1"), unit("1")])).to.be.revertedWith("charity self-stake disabled");
      await unchanged();
      await s.adjustStakes([1, 2], [unit("1"), unit("1")]); // other pools are open to it, as with deposit
      expect(await f.staking.activePoolCount(charity)).to.equal(2n);
    });

    it("withdrawals: unequal lists, an unknown pool, more than is staked, the largest negative number", async function () {
      const s = f.staking.connect(f.alice);
      await expect(s.adjustStakes([0, 1], [-unit("1")])).to.be.revertedWithCustomError(f.staking, "BadArrays");
      await expect(s.adjustStakes([0, 6], [-unit("1"), -unit("1")])).to.be.revertedWith("Invalid pool");
      await expect(s.adjustStakes([0, 1], [-unit("1"), -(unit("1000") + 1n)])).to.be.revertedWith("Exceeds staked");
      await expect(s.adjustStakes([0, 0], [-unit("600"), -unit("600")])).to.be.revertedWith("Exceeds staked");
      await expect(s.adjustStakes([0, 3], [-unit("1"), -unit("1")])).to.be.revertedWith("Exceeds staked");
      // A change of zero is a deposit of zero; the most negative number has no positive counterpart.
      await expect(s.adjustStakes([0, 1], [-unit("1"), 0n])).to.be.revertedWith("Cannot stake 0");
      await expect(s.adjustStakes([0], [-(2n ** 255n)])).to.be.revertedWithPanic(0x11);
      await expect(s.adjustStakes([0], [-(2n ** 255n - 1n)])).to.be.revertedWith("Exceeds staked");
      await unchanged();
      // Nobody can take another wallet's stake: the caller's own balance is the only one read.
      await expect(f.staking.connect(f.bob).adjustStakes([0], [-unit("1")])).to.be.revertedWith("Exceeds staked");
      await unchanged();
    });

    it("withdrawals: a locked stake stays locked, and a shut-down pool can still be left", async function () {
      const charity = charityAt(1);
      await f.staking.connect(f.operator).charityFundBootstrap(1, unit("500"), charity);
      await network.provider.send("hardhat_impersonateAccount", [charity]);
      await network.provider.send("hardhat_setBalance", [charity, "0x56BC75E2D63100000"]);
      const locked = f.staking.connect(await ethers.getSigner(charity));
      await expect(locked.adjustStakes([1], [-unit("1")])).to.be.revertedWith("amount exceeds unlocked");
      await expect(locked.withdraw(1, unit("1"))).to.be.revertedWith("amount exceeds unlocked");

      await f.staking.connect(f.owner).shutdownPool(2);
      await f.staking.connect(f.alice).adjustStakes([2, 0], [-unit("1000"), -unit("400")]);
      expect(await f.staking.userAmount(2, f.alice.address)).to.equal(0n);
      expect(await f.staking.userAmount(0, f.alice.address)).to.equal(unit("600"));
    });
  });

  describe("size and gas", function () {
    it("the contract fits the 24,576-byte limit", async function () {
      // The compiled runtime code, with the implementation's own address (an immutable) still zero: the same
      // for every deployment of this source. A deployed implementation's code hash differs by that address.
      const artifact = await artifacts.readArtifact("OBNStakingPoolsV932");
      const bytes = (artifact.deployedBytecode.length - 2) / 2;
      console.log(`      compiled runtime code: ${bytes} bytes (${24576 - bytes} under the limit), hash ${ethers.keccak256(artifact.deployedBytecode)}`);
      expect(bytes).to.be.lessThanOrEqual(24576);
      const code = await ethers.provider.getCode(await upgrades.erc1967.getImplementationAddress((await deploy(1)).staking.target));
      expect((code.length - 2) / 2).to.equal(bytes);
      expect(new ethers.Interface(artifact.abi).getFunction("adjustStakes")).to.not.equal(null);
    });

    it("how many pools one transaction carries under Base's 16,777,216 gas cap", async function () {
      const N = 130;
      const f = await deploy(N);
      const all = Array.from({ length: N }, (_, i) => i);
      const s = f.staking.connect(f.alice);
      const amounts = n => Array(n).fill(unit("100"));
      // Another staker in every pool, so rewards accrue and each of alice's later calls pays them.
      await f.staking.connect(f.bob).adjustStakes(all.slice(0, 65), amounts(65), CAP);
      await f.staking.connect(f.bob).adjustStakes(all.slice(65), amounts(65), CAP);
      await time.increase(DAY);

      const gas = async tx => (await (await tx).wait()).gasUsed;
      const snap = await network.provider.send("evm_snapshot");
      const first50 = await gas(s.adjustStakes(all.slice(0, 50), amounts(50), CAP));
      const first80 = await gas(s.adjustStakes(all.slice(50), amounts(80), CAP));
      await time.increase(DAY);
      const topUp50 = await gas(s.adjustStakes(all.slice(0, 50), amounts(50), CAP));
      await time.increase(DAY);
      const partial50 = await gas(s.adjustStakes(all.slice(0, 50), Array(50).fill(-unit("1")), CAP));
      await time.increase(DAY);
      const exit50 = await gas(s.adjustStakes(all.slice(0, 50), Array(50).fill(-unit("199")), CAP));
      const exit80 = await gas(s.adjustStakes(all.slice(50), minus(amounts(80)), CAP));
      expect(await f.staking.activePoolCount(f.alice.address)).to.equal(0n);
      console.log(`      first stake:    50 pools ${first50} gas (${first50 / 50n} a pool), 80 pools ${first80} gas`);
      console.log(`      top-up + reward: 50 pools ${topUp50} gas (${topUp50 / 50n} a pool)`);
      console.log(`      partial unstake + reward: 50 pools ${partial50} gas (${partial50 / 50n} a pool)`);
      console.log(`      full unstake + reward:    50 pools ${exit50} gas (${exit50 / 50n} a pool), 80 pools ${exit80} gas`);

      // The chunk an app should use: 50 pools, with room for a wallet that adds half again to the estimate.
      for (const used of [first50, topUp50, partial50, exit50]) expect(used * 3n / 2n).to.be.lessThan(TX_GAS_CAP);

      // All 130 in one call, first stakes: measured, not required to fit.
      await network.provider.send("evm_revert", [snap]);
      let whole;
      try { whole = `${await gas(s.adjustStakes(all, amounts(N), CAP))} gas`; } catch { whole = "does not fit under the cap"; }
      console.log(`      first stake, all ${N} pools in one call: ${whole}`);
    });
  });
});
