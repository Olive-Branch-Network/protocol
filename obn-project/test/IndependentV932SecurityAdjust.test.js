// test/IndependentV932SecurityAdjust.test.js
//
// Independent security review of OBNStakingPoolsV932.adjustStakes (25 December 2026).
// Local Hardhat chain only. Written by the reviewer; does not import the author's tests.
//
// Start state: v9.2 (StakingPools.sol) with 242 pools and wallets that staked BEFORE the v9.3 migration
// (no voting checkpoints, incomplete staked-pool record), upgraded v9.3 -> migrateV93 -> v9.3.1 -> v9.3.2.

const { expect } = require("chai");
const { ethers, upgrades, network, artifacts } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const V92 = "contracts/StakingPools.sol:OBNStakingPools";
const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400;
const TX_GAS_CAP = 16_777_216n;
const CAP = { gasLimit: TX_GAS_CAP };
const SINGLE = { gasLimit: 2_000_000n };
const unit = ethers.parseEther;
const charityAt = i => ethers.getAddress("0x" + (0xbadc0de0000n + BigInt(i)).toString(16).padStart(40, "0"));

const POOLS = 242;
// Pools under test: both sides of the 240-pool word boundary, an ordinary pool, the ex-nonprofit's pool.
const P = [0, 1, 2, 5, 238, 239, 240, 241];

async function deploy() {
  const s = await ethers.getSigners();
  const [owner, executor, alice, bob, treasury, fund, operator, eve, pre1, pre2, pre3, other, npo] = s;
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v92 = await upgrades.deployProxy(await ethers.getContractFactory(V92),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v92.target);
  for (let i = 0; i < POOLS; i++) await v92.addPool(i === 2 ? npo.address : charityAt(i));
  for (const w of [alice, bob, eve, fund, operator, pre1, pre2, pre3, other, npo]) {
    await token.transfer(w.address, unit("5000000"));
    await token.connect(w).approve(v92.target, ethers.MaxUint256);
  }
  // Stakes made before v9.3: no checkpoints are written for these wallets.
  for (const pid of [0, 239, 240]) await v92.connect(pre1).deposit(pid, unit("1000"));
  for (const pid of [241, 1]) await v92.connect(pre2).deposit(pid, unit("777"));
  await v92.connect(pre3).deposit(238, unit("123"));
  // Another staker in every pool under test, so every touched pool has rewards due.
  for (const pid of P) await v92.connect(other).deposit(pid, unit("10000"));

  const v93 = await upgrades.upgradeProxy(v92.target, await ethers.getContractFactory(V93), { unsafeSkipStorageCheck: true });
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const v931 = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"),
    { call: { fn: "initializeV931", args: [executor.address] } });

  // npo was pool 2's nonprofit: bootstrap (locked), then the wallet is rotated away, so npo is an ordinary
  // staker with a partly locked position once it stakes more in pool 2.
  // Amended after the review: the candidate now refuses this standalone wallet change on a seeded
  // pool (finding F1), so the state is made on v9.3.1, before the upgrade, where it is still possible.
  await v931.connect(fund).charityFundBootstrap(2, unit("1000"), npo.address);
  await v931.updateCharityWallet(2, charityAt(2));
  const staking = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV932"),
    { call: { fn: "initializeV932", args: [] } });

  return { owner, executor, alice, bob, treasury, fund, operator, eve, pre1, pre2, pre3, other, npo, token, staking };
}

/** Everything recorded for these wallets and the pools in P, as one comparable object. */
async function fingerprint(f, users, blocks) {
  const { staking, token } = f;
  const out = {
    global: {
      globalTotalStaked: await staking.globalTotalStaked(), uniqueStakersGlobal: await staking.uniqueStakersGlobal(),
      supply: await token.totalSupply(), held: await token.balanceOf(staking.target),
      treasury: await token.balanceOf(f.treasury.address), fund: await token.balanceOf(f.fund.address),
      autoClaimWallets: await staking.autoClaimWalletCount(),
    }, pools: {}, users: {},
  };
  for (const pid of P) {
    const info = await staking.getPoolInfo(pid);
    out.pools[pid] = [info[0], info[1], await staking.accRewardPerShare(pid), await staking.lastRewardTime(pid),
      await staking.uniqueStakersByPool(pid), await staking.totalDepositedByPool(pid), await staking.totalWithdrawnByPool(pid),
      await staking.totalCharityMintedByPool(pid), await token.balanceOf(info[0]), await staking.poolRemoved(pid)];
  }
  for (const u of users) {
    const r = {
      balance: await token.balanceOf(u), active: await staking.activePoolCount(u), since: await staking.stakedSince(u),
      seconds: await staking.cumulativeStakeSeconds(u), dep: await staking.totalDepositedByUser(u),
      wd: await staking.totalWithdrawnByUser(u), staked: await staking.totalStakedByUser(u),
      claimed: await staking.totalClaimedByUser(u), contributed: await staking.totalCharityContributedByUser(u),
      cps: await staking.checkpointCount(u), w0: (await staking.stakedPools(u, 0)).map(String),
      w1: (await staking.stakedPools(u, 1)).map(String), pref: (await staking.autoClaimPreference(u)).map(String),
      votes: [], pools: {},
    };
    for (const b of blocks) r.votes.push(await staking.getPastVotingPower(u, b));
    for (const pid of P) {
      r.pools[pid] = [await staking.userAmount(pid, u), await staking.userRewardDebt(pid, u), await staking.lockedAmount(pid, u),
        await staking.charityContributedByUserInPool(pid, u), await staking.lastAutoClaimMonth(pid, u)];
    }
    out.users[u] = r;
  }
  return JSON.parse(JSON.stringify(out, (_, v) => typeof v === "bigint" ? v.toString() : v));
}

async function oneBlock(at, sends) {
  await network.provider.send("evm_setAutomine", [false]);
  const txs = [];
  try {
    for (const send of sends) txs.push(await send());
    await network.provider.send("evm_mine", [at]);
  } finally {
    await network.provider.send("evm_setAutomine", [true]);
  }
  const receipts = await Promise.all(txs.map(t => t.wait()));
  for (const r of receipts) expect(r.status).to.equal(1);
  for (const r of receipts) expect(r.blockNumber).to.equal(receipts[0].blockNumber);
  return receipts;
}
const logsOf = rs => rs.flatMap(r => r.logs.map(l => [l.address, [...l.topics], l.data]));

/** Deterministic PRNG (mulberry32). */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random but valid entry list for `user`, simulated against the current on-chain balances and locks. */
async function randomEntries(f, user, rnd, len, shutdown, forcedFirst) {
  const bal = {}, lock = {};
  for (const pid of P) {
    bal[pid] = await f.staking.userAmount(pid, user);
    lock[pid] = await f.staking.lockedAmount(pid, user);
  }
  const amounts = [1n, 7n, unit("0.000001"), unit("1"), unit("33.3"), unit("999")];
  const entries = forcedFirst ? [...forcedFirst] : [];
  for (const [pid, c] of entries) bal[pid] += c;
  while (entries.length < len) {
    const pid = P[Math.floor(rnd() * P.length)];
    const avail = bal[pid] - (lock[pid] > bal[pid] ? bal[pid] : lock[pid]);
    const r = rnd();
    let change;
    if (avail > 0n && r < 0.35) change = -avail;                          // exit everything unlocked
    else if (avail > 1n && r < 0.6) change = -(1n + BigInt(Math.floor(rnd() * 1e6)) * avail / 1_000_000n % (avail - 1n));
    else if (!shutdown.has(pid)) change = amounts[Math.floor(rnd() * amounts.length)];
    else continue;
    if (change === 0n) continue;
    if (change < 0n && -change > avail) continue;
    entries.push([pid, change]);
    bal[pid] += change;
  }
  return entries;
}

describe("Independent v9.3.2 review: adjustStakes", function () {
  this.timeout(900_000);

  describe("differential: one adjustStakes call against the same deposit()/withdraw() calls in one block", function () {
    let f;
    before(async function () { f = await deploy(); });

    it("random entry lists over pools 0..241 (pre-v9.3 stakers, ex-nonprofit with a partial lock, opted-in wallet, shut-down pool)", async function () {
      const seed = Number(process.env.ADJ_SEED || 932025);
      const rnd = prng(seed);
      console.log(`      seed ${seed}`);
      const { staking } = f;
      const wallets = [f.pre1, f.pre2, f.pre3, f.alice, f.bob, f.eve, f.npo];
      const users = wallets.map(w => w.address).concat([f.other.address]);
      const upgradeBlock = await staking.upgradeBlock();
      // Opted-in wallet with this month's claim done.
      await staking.connect(f.eve).deposit(241, unit("50"));
      await staking.connect(f.eve).setAutoClaimEnabled(true);
      await time.increase(2 * DAY);
      const [, nonce] = await staking.autoClaimPreference(f.eve.address);
      await staking.connect(f.executor).autoClaimFor([241], f.eve.address, await staking.currentAutoClaimMonth(), nonce);

      const shutdown = new Set();
      const forced = {
        // First interaction of each pre-v9.3 wallet (genesis checkpoint path), starting with a full exit.
        [f.pre1.address]: [[240, -unit("1000")], [240, unit("5")], [239, -unit("1000")]],
        [f.pre2.address]: [[1, -unit("777")], [241, -unit("777")]],      // leaves every pool
        [f.pre3.address]: [[238, -unit("123")], [238, 1n], [238, -1n], [239, 3n]],
        [f.npo.address]: [[2, unit("10")], [2, -unit("10")], [2, unit("4")]],
      };
      let compared = 0, entriesTotal = 0, zeroCrossings = 0;
      for (let round = 0; round < 4; round++) {
        if (round === 2) { await staking.connect(f.owner).shutdownPool(5); shutdown.add(5); }
        for (const w of wallets) {
          const len = 4 + Math.floor(rnd() * 9); // 4..12 entries
          const entries = await randomEntries(f, w.address, rnd, len, shutdown, round === 0 ? forced[w.address] : undefined);
          if (entries.length === 0) continue;
          const s = staking.connect(w);
          const cpsBefore = Number(await staking.checkpointCount(w.address));
          const at = (await time.latest()) + 60 + Math.floor(rnd() * 20 * DAY);
          const snap = await network.provider.send("evm_snapshot");
          const a = await oneBlock(at, entries.map(([pid, c]) => () => c < 0n ? s.withdraw(pid, -c, SINGLE) : s.deposit(pid, c, SINGLE)));
          const blk = a[0].blockNumber;
          await network.provider.send("evm_mine");
          const blocks = [upgradeBlock, blk - 1, blk];
          const stateA = await fingerprint(f, users, blocks);
          await network.provider.send("evm_revert", [snap]);
          const b = await oneBlock(at, [() => s.adjustStakes(entries.map(e => e[0]), entries.map(e => e[1]), CAP)]);
          expect(b[0].blockNumber).to.equal(blk);
          await network.provider.send("evm_mine");
          const stateB = await fingerprint(f, users, blocks);
          expect(stateB, `round ${round} ${w.address} ${JSON.stringify(entries, (_, v) => typeof v === "bigint" ? v.toString() : v)}`).to.deep.equal(stateA);
          expect(logsOf(b)).to.deep.equal(logsOf(a));
          // One call adds at most one checkpoint (plus the genesis one on a wallet's first interaction).
          expect(Number(stateB.users[w.address].cps)).to.be.lessThanOrEqual(cpsBefore + (cpsBefore === 0 ? 2 : 1));
          compared++; entriesTotal += entries.length;
          zeroCrossings += entries.filter(([pid, c]) => c < 0n).length;
        }
      }
      console.log(`      ${compared} comparisons, ${entriesTotal} entries, ${zeroCrossings} withdrawal entries: all identical`);

      // Invariants on the final state, over every wallet that can hold a stake in P.
      const holders = users.concat([charityAt(2)]);
      for (const pid of P) {
        let sum = 0n, count = 0n;
        for (const u of holders) {
          const a = await staking.userAmount(pid, u);
          sum += a; if (a > 0n) count++;
        }
        const [, total] = await staking.getPoolInfo(pid);
        expect(sum, `pool ${pid} sum`).to.equal(total);
        expect(await staking.uniqueStakersByPool(pid), `pool ${pid} stakers`).to.equal(count);
      }
      for (const u of users) {
        let active = 0n, total = 0n, w0 = 0n, w1 = 0n;
        for (const pid of P) {
          const a = await staking.userAmount(pid, u);
          if (a > 0n) { active++; if (pid < 240) w0 |= 1n << BigInt(pid); else w1 |= 1n << BigInt(pid - 240); }
          total += a;
        }
        expect(await staking.activePoolCount(u), `active ${u}`).to.equal(active);
        expect(await staking.stakedSince(u) === 0n, `since ${u}`).to.equal(active === 0n);
        if ((await staking.checkpointCount(u)) > 0n) {
          expect(await staking.totalStakedByUser(u), `staked ${u}`).to.equal(total);
          expect(await staking.getPastVotingPower(u, await ethers.provider.getBlockNumber()), `votes ${u}`).to.equal(total);
        }
        const [complete, bits0] = await staking.stakedPools(u, 0);
        const [, bits1] = await staking.stakedPools(u, 1);
        if (complete) { expect(bits0, `w0 ${u}`).to.equal(w0); expect(bits1, `w1 ${u}`).to.equal(w1); }
      }
    });
  });

  describe("checkpoints and voting power", function () {
    it("a 40-entry call of exits and re-entries writes one checkpoint and leaves every earlier block's power unchanged", async function () {
      const f = await deploy();
      const { staking, pre1 } = f;
      const ub = await staking.upgradeBlock();
      await time.increase(DAY);
      const before = await ethers.provider.getBlockNumber();
      const entries = [];
      for (let i = 0; i < 20; i++) entries.push([240, -unit("1000")], [240, unit("1000")]);
      const r = await (await staking.connect(pre1).adjustStakes(entries.map(e => e[0]), entries.map(e => e[1]), CAP)).wait();
      expect(await staking.checkpointCount(pre1.address)).to.equal(2n); // genesis at upgradeBlock + this block
      expect(await staking.getPastVotingPower(pre1.address, ub)).to.equal(unit("3000"));
      expect(await staking.getPastVotingPower(pre1.address, before)).to.equal(unit("3000"));
      expect(await staking.getPastVotingPower(pre1.address, r.blockNumber)).to.equal(unit("3000"));
      // Rewards: only the first entry in pool 240 paid; the rest found nothing due.
      const claims = r.logs.map(l => { try { return staking.interface.parseLog(l); } catch { return null; } })
        .filter(e => e && e.name === "Claim");
      expect(claims.length).to.equal(1);
      expect(await staking.activePoolCount(pre1.address)).to.equal(3n);
      expect(await staking.uniqueStakersByPool(240)).to.equal(2n);
    });

    it("a contract wallet can already produce the same checkpoint shape with deposit()/withdraw() in one transaction", async function () {
      const f = await deploy();
      const { staking, token, alice, bob } = f;
      const Harness = await ethers.getContractFactory("CampaignWalletHarness");
      const wallet = await Harness.deploy(alice.address);
      await token.transfer(wallet.target, unit("1000"));
      const I = staking.interface;
      const calls = [
        [token.target, token.interface.encodeFunctionData("approve", [staking.target, ethers.MaxUint256])],
        [staking.target, I.encodeFunctionData("deposit", [5, unit("500")])],
        [staking.target, I.encodeFunctionData("withdraw", [5, unit("500")])],
        [staking.target, I.encodeFunctionData("deposit", [5, unit("200")])],
      ];
      await wallet.connect(alice).executeBatch(calls.map(c => c[0]), calls.map(c => c[1]));
      await staking.connect(bob).adjustStakes([5, 5, 5], [unit("500"), -unit("500"), unit("200")]);
      for (const u of [wallet.target, bob.address]) {
        expect(await staking.checkpointCount(u)).to.equal(1n);
        expect(await staking.totalStakedByUser(u)).to.equal(unit("200"));
      }
      // A contract wallet can call adjustStakes too.
      await wallet.connect(alice).executeBatch([staking.target], [I.encodeFunctionData("adjustStakes", [[5, 6], [-unit("200"), unit("100")]])]);
      expect(await staking.userAmount(6, wallet.target)).to.equal(unit("100"));
    });
  });

  describe("casts and refusals", function () {
    it("extreme int256 values revert without a state change; nothing reaches the cores that a direct call could not pass", async function () {
      const f = await deploy();
      const { staking, pre1 } = f;
      const s = staking.connect(pre1);
      const before = await fingerprint(f, [pre1.address], []);
      await expect(s.adjustStakes([0], [-(2n ** 255n)])).to.be.revertedWithPanic(0x11);
      await expect(s.adjustStakes([0], [-(2n ** 255n - 1n)])).to.be.revertedWith("Exceeds staked");
      await expect(s.adjustStakes([0], [2n ** 255n - 1n])).to.be.reverted; // transferFrom: balance
      await expect(s.adjustStakes([0], [0n])).to.be.revertedWith("Cannot stake 0");
      await expect(s.adjustStakes([0, 0], [-unit("1000"), -1n])).to.be.revertedWith("Exceeds staked");
      await expect(s.adjustStakes([2n ** 256n - 1n], [-1n])).to.be.revertedWith("Invalid pool");
      await expect(s.adjustStakes([2n ** 256n - 1n], [1n])).to.be.revertedWith("Invalid pool");
      expect(await fingerprint(f, [pre1.address], [])).to.deep.equal(before);
    });

    it("the current nonprofit wallet cannot use a withdraw-then-deposit list to add an unlocked stake to its own pool", async function () {
      const f = await deploy();
      const { staking, operator, npo } = f;
      // Make npo the nonprofit of pool 5 with a locked bootstrap.
      await staking.updateCharityWallet(5, npo.address);
      await staking.connect(operator).charityFundBootstrap(5, unit("1000"), npo.address);
      const s = staking.connect(npo);
      await expect(s.adjustStakes([5], [-1n])).to.be.revertedWith("amount exceeds unlocked");
      await expect(s.adjustStakes([2, 5], [unit("1"), unit("1")])).to.be.revertedWith("charity self-stake disabled");
      // In pool 2 (no longer its pool) npo may stake and unstake only the unlocked part.
      await s.adjustStakes([2, 2], [unit("5"), -unit("5")]);
      await expect(s.adjustStakes([2], [-1n])).to.be.revertedWith("amount exceeds unlocked");
      expect(await staking.lockedAmount(2, npo.address)).to.equal(unit("1000"));
      expect(await staking.lockedAmount(5, npo.address)).to.equal(unit("1000"));
    });
  });

  describe("gas and third parties", function () {
    it("repeated entries cost linearly and do not change what another wallet's later claim or deposit costs", async function () {
      const f = await deploy();
      const { staking, alice, bob } = f;
      await staking.connect(alice).deposit(5, unit("100"));
      await staking.connect(bob).deposit(5, unit("100"));
      await time.increase(DAY);
      const snap = await network.provider.send("evm_snapshot");
      const gasOf = async p => (await (await p).wait()).gasUsed;

      // Control: alice touches pool 5 once.
      const ctrl = await gasOf(staking.connect(alice).adjustStakes([5], [1n], CAP));
      const bobClaimCtrl = await gasOf(staking.connect(bob).claim(5));
      const bobDepCtrl = await gasOf(staking.connect(bob).deposit(5, 1n));
      await network.provider.send("evm_revert", [snap]);

      // 199 alternating entries +1, -1, ..., +1: the same net change (+1 wei) as the control.
      const K = 199;
      const pids = Array(K).fill(5), changes = Array.from({ length: K }, (_, i) => (i % 2 === 0 ? 1n : -1n));
      const net = changes.reduce((a, b) => a + b, 0n);
      const many = await gasOf(staking.connect(alice).adjustStakes(pids, changes, CAP));
      const bobClaim = await gasOf(staking.connect(bob).claim(5));
      const bobDep = await gasOf(staking.connect(bob).deposit(5, 1n));
      console.log(`      one entry ${ctrl} gas; ${K} entries in one pool ${many} gas (${(many - ctrl) / BigInt(K - 1)} per extra entry), net change ${net}`);
      console.log(`      bob afterwards: claim ${bobClaim} vs ${bobClaimCtrl}, deposit ${bobDep} vs ${bobDepCtrl}`);
      expect(many).to.be.lessThan(TX_GAS_CAP);
      expect(bobClaim).to.equal(bobClaimCtrl);
      expect(bobDep).to.equal(bobDepCtrl);
      expect(await staking.checkpointCount(alice.address)).to.equal(2n);
    });
  });

  describe("selectors", function () {
    it("no function or custom-error selector collision in v9.3.2, against v9.3.1's removed functions, or with Error/Panic", async function () {
      const a932 = new ethers.Interface((await artifacts.readArtifact("OBNStakingPoolsV932")).abi);
      const a931 = new ethers.Interface((await artifacts.readArtifact("OBNStakingPoolsV931")).abi);
      const fns = [], errs = [];
      a932.forEachFunction(fn => fns.push([fn.selector, fn.format()]));
      a932.forEachError(e => errs.push([e.selector, e.format()]));
      const dup = list => list.filter((x, i) => list.findIndex(y => y[0] === x[0]) !== i);
      expect(dup(fns)).to.deep.equal([]);
      expect(dup(errs)).to.deep.equal([]);
      for (const [sel] of errs) expect(["0x08c379a0", "0x4e487b71"]).to.not.include(sel);
      const adjust = a932.getFunction("adjustStakes").selector;
      const old = [];
      a931.forEachFunction(fn => old.push([fn.selector, fn.format()]));
      const reused = old.filter(([sel, sig]) => fns.some(([s2, g2]) => s2 === sel && g2 !== sig));
      expect(reused).to.deep.equal([]);
      for (const [sel, sig] of old) if (sig !== "adjustStakes(uint256[],int256[])") expect(sel).to.not.equal(adjust);
      const newErrs = ["BadArrays()", "WalletStaked()", "NotBootstrap()", "BpsTooHigh()"].map(e => [ethers.id(e).slice(0, 10), e]);
      console.log(`      adjustStakes ${adjust}; ${fns.length} functions, ${errs.length} errors; new errors ${newErrs.map(e => e.join(" ")).join(", ")}`);
      // The ERC1967 proxy used by the plugin has no external functions of its own: nothing to shadow.
      if (await artifacts.artifactExists("ERC1967Proxy")) {
        const p = new ethers.Interface((await artifacts.readArtifact("ERC1967Proxy")).abi);
        const proxyFns = [];
        p.forEachFunction(fn => proxyFns.push(fn.selector));
        expect(proxyFns.filter(sel => fns.some(([s]) => s === sel))).to.deep.equal([]);
      }
    });
  });
});
