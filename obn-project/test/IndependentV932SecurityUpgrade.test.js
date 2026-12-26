// test/IndependentV932SecurityUpgrade.test.js
//
// Independent security review, 25 December 2026: upgrade safety, rollback and return, the
// emission-phase bound, selectors and the candidate's identity. Local chain only (no fork).
// Written by the reviewer; fixtures copied from test/V932Audit20261223.test.js.

const { expect } = require("chai");
const { ethers, upgrades, network, artifacts } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const fs = require("node:fs");
const path = require("node:path");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const DAY = 86400, YEAR = 365 * DAY;
const TX_GAS_CAP = 16_777_216n;
const unit = ethers.parseEther;
// The candidate reviewed on 25 December was 0xfb018dcb…cc14b (23,657 bytes); this is the build
// with the old-wallet guard added after that review, compiled from LF sources (.gitattributes).
const CANDIDATE_RUNTIME_HASH = "0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903";
const charityAt = i => ethers.getAddress("0x" + (0xc0ffee0000n + BigInt(i)).toString(16).padStart(40, "0"));
const erc7201 = id => {
  const inner = BigInt(ethers.keccak256(ethers.toUtf8Bytes(id))) - 1n;
  return BigInt(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [inner]))) & ~0xffn;
};
const { rollbackData, returnData } = require("../scripts/governance/v932_release");

async function base(poolCount) {
  const [owner, executor, alice, bob, treasury, fund, operator, eve] = await ethers.getSigners();
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
  const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93),
    [token.target, treasury.address, fund.address], { kind: "uups" });
  await token.setMinterOnce(v93.target);
  for (let i = 0; i < poolCount; i++) await v93.addPool(charityAt(i));
  for (const s of [alice, bob, eve]) {
    await token.transfer(s.address, unit("5000000"));
    await token.connect(s).approve(v93.target, ethers.MaxUint256);
  }
  await token.approve(v93.target, ethers.MaxUint256);
  await v93.migrateV93(treasury.address, fund.address, operator.address);
  const V931 = await ethers.getContractFactory("OBNStakingPoolsV931");
  const staking = await upgrades.upgradeProxy(v93.target, V931, { call: { fn: "initializeV931", args: [executor.address] } });
  return { owner, executor, alice, bob, treasury, fund, operator, eve, token, staking };
}
async function toV932(f) {
  const V932 = await ethers.getContractFactory("OBNStakingPoolsV932");
  return upgrades.upgradeProxy(f.staking.target, V932, { call: { fn: "initializeV932", args: [] } });
}
async function lastPhaseEnd(staking) {
  let i = 0, end = 0n;
  for (;; i++) { try { end = (await staking.phases(i)).end; } catch { break; } }
  return { count: i, end };
}
function buildInfoFor(fqn) {
  const dir = path.resolve(__dirname, "../artifacts/build-info");
  const [source, name] = fqn.split(":");
  for (const file of fs.readdirSync(dir)) {
    const b = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const c = b.output?.contracts?.[source]?.[name];
    if (c) return c;
  }
  throw new Error(`no build info for ${fqn}`);
}

describe("Independent V9.3.2 security review: upgrade, rollback, phases, release identity", function () {
  this.timeout(600_000);

  describe("1. storage layout and namespaces", function () {
    it("V9.3.1 -> V9.3.2 passes OpenZeppelin validateUpgrade; regular slots identical except the declared rename", async function () {
      const V931 = await ethers.getContractFactory("OBNStakingPoolsV931");
      const V932 = await ethers.getContractFactory("OBNStakingPoolsV932");
      await upgrades.validateUpgrade(V931, V932, { kind: "uups" });
      let reverse = "passed";
      try { await upgrades.validateUpgrade(V932, V931, { kind: "uups" }); } catch (e) { reverse = e.message.split("\n").slice(0, 6).join(" | "); }
      console.log(`      reverse (rollback) validateUpgrade V932 -> V931: ${reverse}`);

      const a = buildInfoFor("contracts/StakingPoolsV931.sol:OBNStakingPoolsV931").storageLayout;
      const b = buildInfoFor("contracts/StakingPoolsV932.sol:OBNStakingPoolsV932").storageLayout;
      expect(b.storage.length).to.equal(a.storage.length);
      // Type labels name the contract (OBNStakingPoolsV931.Phase); compare shape, not the name.
      const typeLabel = (layout, t) => {
        const ty = layout.types[t], label = ty.label.replace(/OBNStakingPoolsV93[12]\./g, "C.");
        const members = (ty.members || []).map(m => `${m.label}@${m.slot}+${m.offset}:${typeLabel(layout, m.type)}`).join(",");
        const inner = ty.base ? `<${typeLabel(layout, ty.base)}>` : ty.value ? `<${typeLabel(layout, ty.key)}=>${typeLabel(layout, ty.value)}>` : "";
        return `${label}/${ty.numberOfBytes}${inner}{${members}}`;
      };
      for (let i = 0; i < a.storage.length; i++) {
        const x = a.storage[i], y = b.storage[i];
        expect([y.slot, y.offset, typeLabel(b, y.type)], `${x.label}`).to.deep.equal([x.slot, x.offset, typeLabel(a, x.type)]);
        if (x.label !== y.label) expect([x.label, y.label]).to.deep.equal(["charityAccrued", "_charityAccruedLegacy"]);
      }
      const gap = b.storage.find(s => s.label === "__gap");
      expect(b.types[gap.type].label).to.equal("uint256[93]");
      const lastSlot = Math.max(...b.storage.map(s => Number(s.slot)));
      console.log(`      ${b.storage.length} regular variables, slots 0..${lastSlot} (gap ends at ${Number(gap.slot) + 92})`);
    });

    it("ERC-7201 constants match their ids and the namespaces do not overlap each other or OpenZeppelin's", async function () {
      const auto = erc7201("obn.storage.MonthlyAutoClaim"), staked = erc7201("obn.storage.StakedPools");
      expect(auto).to.equal(0xc6b51576401e3082bd2c422154b886102daceff435e21128d4554e98c947de00n);
      expect(staked).to.equal(0x8b9560499204a91f90ab55b37a5366438ebc3e5e58b16cdb13d67f62a9542300n);
      // Rollback tooling reads field 5 of the auto-claim namespace as the upgrade month.
      expect(auto + 5n).to.equal(0xc6b51576401e3082bd2c422154b886102daceff435e21128d4554e98c947de05n);
      const oz = ["openzeppelin.storage.Ownable", "openzeppelin.storage.ReentrancyGuard", "openzeppelin.storage.Initializable"].map(erc7201);
      const ranges = [[auto, 8n], [staked, 1n], ...oz.map(s => [s, 2n])];
      for (let i = 0; i < ranges.length; i++) for (let j = i + 1; j < ranges.length; j++) {
        const [s1, n1] = ranges[i], [s2, n2] = ranges[j];
        expect(s1 + n1 <= s2 || s2 + n2 <= s1, `namespaces ${i} and ${j}`).to.equal(true);
      }
    });
  });

  describe("2. activation, rollback and return", function () {
    let f, v932, v931Impl, v932Impl;
    beforeEach(async function () {
      f = await base(3);
      for (const pid of [0, 1, 2]) await f.staking.connect(f.alice).deposit(pid, unit("1000"));
      await f.staking.connect(f.alice).setAutoClaimEnabled(true);
      // Start of a month, so a 24-hour delay does not cross into the next one.
      const d = new Date(Number(await time.latest()) * 1000);
      await time.increaseTo(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 3, 12) / 1000);
      v931Impl = await upgrades.erc1967.getImplementationAddress(f.staking.target);
      v932 = await toV932(f);
      v932Impl = await upgrades.erc1967.getImplementationAddress(v932.target);
    });

    it("only the owner can activate, reactivate or upgrade, nobody can set the version by hand; the implementation itself refuses all of it", async function () {
      const eve = v932.connect(f.eve);
      await expect(eve.initializeV932()).to.be.reverted;
      await expect(eve.reactivateV932()).to.be.revertedWithCustomError(v932, "OwnableUnauthorizedAccount");
      // setVersion and the upgradeTo(address,bytes) wrapper are gone from this build: not in the ABI, and
      // their old selectors reach no code, for the owner as for anyone.
      expect(v932.interface.getFunction("setVersion")).to.equal(null);
      expect(v932.interface.getFunction("upgradeTo")).to.equal(null);
      const old = new ethers.Interface(["function setVersion(string)", "function upgradeTo(address,bytes)"]);
      for (const who of [f.eve, f.owner]) {
        await expect(who.sendTransaction({ to: v932.target, data: old.encodeFunctionData("setVersion", ["x"]) })).to.be.reverted;
        await expect(who.sendTransaction({ to: v932.target, data: old.encodeFunctionData("upgradeTo", [v931Impl, rollbackData]) })).to.be.reverted;
      }
      expect(await v932.version()).to.equal("9.3.2");
      expect(await upgrades.erc1967.getImplementationAddress(v932.target)).to.equal(v932Impl);
      await expect(eve.upgradeToAndCall(v931Impl, rollbackData)).to.be.revertedWithCustomError(v932, "OwnableUnauthorizedAccount");
      await expect(v932.initializeV932()).to.be.revertedWithCustomError(v932, "InvalidInitialization"); // already used, even by the owner
      const impl = await ethers.getContractAt("OBNStakingPoolsV932", v932Impl);
      expect(await impl.owner()).to.equal(ethers.ZeroAddress);
      await expect(impl.connect(f.eve).initializeV932()).to.be.revertedWithCustomError(impl, "InvalidInitialization");
      await expect(impl.connect(f.eve).reactivateV932()).to.be.revertedWithCustomError(impl, "OwnableUnauthorizedAccount");
      await expect(impl.connect(f.eve).upgradeToAndCall(v931Impl, "0x")).to.be.revertedWithCustomError(impl, "UUPSUnauthorizedCallContext");
    });

    it("rollback month: V9.3.1 auto-claims again a pool V9.3.2 already auto-claimed (documented); the return re-blocks both", async function () {
      const month = await v932.currentAutoClaimMonth();
      await v932.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1);
      await v932.upgradeToAndCall(v931Impl, rollbackData);
      const v931 = await ethers.getContractAt("OBNStakingPoolsV931", v932.target);
      expect(await v931.version()).to.equal("9.3.1");
      await time.increase(3600);
      // The monthly limit is not enforced across the rollback: a second auto-claim of pool 0 in the same month.
      const r = await (await v931.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1)).wait();
      expect(r.status).to.equal(1);
      await time.increase(3600);
      await v931.upgradeToAndCall(v932Impl, returnData);
      expect(await v932.version()).to.equal("9.3.2");
      expect(await v932.currentAutoClaimMonth()).to.equal(month);
      await expect(v932.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
      await v932.connect(f.executor).autoClaimFor([0, 1], f.alice.address, month, 1); // pool 1 only
      await expect(v932.connect(f.executor).autoClaimFor([1], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
    });

    it("return in a later month after V9.3.1 claimed in that month: still refused", async function () {
      await v932.upgradeToAndCall(v931Impl, rollbackData);
      const v931 = await ethers.getContractAt("OBNStakingPoolsV931", v932.target);
      await time.increase(32 * DAY);
      const month = await v931.currentAutoClaimMonth();
      await v931.connect(f.executor).autoClaimFor([2], f.alice.address, month, 1);
      await v931.upgradeToAndCall(v932Impl, returnData);
      await expect(v932.connect(f.executor).autoClaimFor([2], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
    });

    it("paths outside the tooling: rollback without call data leaves '9.3.2' on V9.3.1 code; return or self-upgrade without call data refuses auto-claims until reactivated", async function () {
      await v932.upgradeToAndCall(v931Impl, "0x");
      const v931 = await ethers.getContractAt("OBNStakingPoolsV931", v932.target);
      expect(await v931.version()).to.equal("9.3.2");
      await v931.upgradeToAndCall(v932Impl, "0x");
      expect(await v932.version()).to.equal("9.3.2"); // the wrong string happens to be right again
      const month = await v932.currentAutoClaimMonth();
      await expect(v932.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "AutoClaimUnavailable");
      await v932.reactivateV932();
      await v932.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1);
      // An upgrade of the proxy to the very same implementation, without call data, also suspends.
      await v932.upgradeToAndCall(v932Impl, "0x");
      await expect(v932.connect(f.executor).autoClaimFor([1], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "AutoClaimUnavailable");
      await v932.reactivateV932();
      await v932.connect(f.executor).autoClaimFor([1], f.alice.address, month, 1);
      await expect(v932.connect(f.executor).autoClaimFor([0], f.alice.address, month, 1)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
    });

    it("after a rollback V9.3.1's one-time functions stay closed", async function () {
      await v932.upgradeToAndCall(v931Impl, rollbackData);
      const v931 = await ethers.getContractAt("OBNStakingPoolsV931", v932.target);
      await expect(v931.initialize(f.token.target, f.treasury.address, f.fund.address)).to.be.revertedWithCustomError(v931, "InvalidInitialization");
      await expect(v931.initializeV931(f.eve.address)).to.be.revertedWithCustomError(v931, "InvalidInitialization");
      await expect(v931.migrateV93(f.eve.address, f.eve.address, f.eve.address)).to.be.revertedWith("already migrated");
    });
  });

  describe("3. the phase bound and what the owner can still schedule", function () {
    let f, v932, end;
    beforeEach(async function () {
      f = await base(3);
      v932 = await toV932(f);
      ({ end } = await lastPhaseEnd(v932));
    });

    it("1,000 accepted, 1,001 refused; contiguity is the only ordering rule (gaps and past starts accepted)", async function () {
      await expect(v932.addPhase(end, end + 1n, 1001)).to.be.revertedWithCustomError(v932, "BpsTooHigh");
      await expect(v932.addPhase(end, end, 0)).to.be.revertedWith("Invalid");
      await v932.addPhase(end + 10n * BigInt(YEAR), end + 11n * BigInt(YEAR), 1000); // a 10-year gap is accepted
      await expect(v932.connect(f.eve).addPhase(end + 20n * BigInt(YEAR), end + 21n * BigInt(YEAR), 0)).to.be.revertedWithCustomError(v932, "OwnableUnauthorizedAccount");
    });

    it("a phase ending at uint256 max freezes the schedule: no later addPhase can ever succeed, the fallback is never reached", async function () {
      await v932.addPhase(end, ethers.MaxUint256, 0);
      for (const [s, e] of [[ethers.MaxUint256 - 1n, ethers.MaxUint256], [ethers.MaxUint256, ethers.MaxUint256]]) {
        await expect(v932.addPhase(s, e, 0)).to.be.reverted;
      }
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      await time.increaseTo(end + BigInt(YEAR));
      expect(await v932.currentRewardsPerSecond()).to.equal(0n);
      // Accrual still works (no revert), it just pays nothing after `end`.
      await v932.connect(f.alice).withdraw(0, unit("1"));
    });

    it("a phase added once the fallback is running changes, retroactively, what pools that have not accrued since will pay", async function () {
      await f.staking.connect(f.alice).deposit(0, unit("1000000"));
      await f.staking.connect(f.bob).deposit(1, unit("1000000"));
      await time.increaseTo(end - 10n);
      await v932.connect(f.alice).claim(0); await v932.connect(f.bob).claim(1);
      await time.increaseTo(end + 200n * BigInt(DAY)); // fallback (300 bps) has run for 200 days
      await v932.connect(f.bob).claim(1);               // pool 1 accrues now; pool 0 does not
      const at = end + 201n * BigInt(DAY);
      const claimAt = async () => { await time.setNextBlockTimestamp(at); const before = await f.token.balanceOf(f.alice.address); await v932.connect(f.alice).claim(0); return (await f.token.balanceOf(f.alice.address)) - before; };
      const snap = await network.provider.send("evm_snapshot");
      const untouched = await claimAt();
      await network.provider.send("evm_revert", [snap]);
      const snap2 = await network.provider.send("evm_snapshot");
      await v932.addPhase(at + 1n, at + BigInt(YEAR), 300);    // a future phase at the same 3%: leaves a gap behind it
      const withGap = await claimAt();
      await network.provider.send("evm_revert", [snap2]);
      await v932.addPhase(end, at + BigInt(YEAR), 1000);       // a phase starting in the past, at the bound
      const backdated = await claimAt();
      console.log(`      pool 0 pays for ~201 fallback days: unchanged ${ethers.formatEther(untouched)}, after a later 3% phase ${ethers.formatEther(withGap)}, after a backdated 10% phase ${ethers.formatEther(backdated)}`);
      expect(withGap).to.be.lessThan(untouched / 100n);         // the 201 fallback days become a zero-rate gap
      expect(backdated).to.be.greaterThan(untouched * 3n);      // 10% instead of 3%, back to `end`
    });

    it("every phase that has started is read on every accrual (later ones are not): gas per ended phase and how many phases put a withdrawal over the cap", async function () {
      await f.staking.connect(f.alice).deposit(0, unit("1000"));
      for (const pid of [0, 1, 2]) await f.staking.connect(f.bob).deposit(pid, unit("1000"));
      // Only phases that have started before "now" are visited (the loop stops at "now"), so
      // the phases are added right after the live schedule and measured once they have ended.
      const N = 150n, T = end + N + 10000n;
      const measure = async () => {
        const snap = await network.provider.send("evm_snapshot");
        await time.setNextBlockTimestamp(T);
        const w = (await (await v932.connect(f.alice).withdraw(0, unit("1"))).wait()).gasUsed;
        await time.setNextBlockTimestamp(T + BigInt(DAY));
        const m = (await (await v932.connect(f.bob).claimMultiple([0, 1, 2])).wait()).gasUsed;
        await network.provider.send("evm_revert", [snap]);
        return { w, m };
      };
      const g0 = await measure();
      for (let i = 0n; i < N; i++) await v932.addPhase(end + i, end + i + 1n, 1000);
      const g1 = await measure();
      const perW = (g1.w - g0.w) / N, perM = (g1.m - g0.m) / N;
      const capW = (TX_GAS_CAP - g0.w) / perW;
      console.log(`      withdraw ${g0.w} -> ${g1.w} with ${N} more ended phases (${perW}/phase, cap reached at ~${capW} phases); claimMultiple(3) ${g0.m} -> ${g1.m} (${perM}/phase)`);
      expect(perW).to.be.greaterThan(5000n);
    });

    it("arithmetic at the extremes: whole supply staked for a century pays the formula; only the public view overflows on absurd inputs", async function () {
      const big = unit("900000000");
      const t0 = BigInt(await time.latest()) + 10n;
      await time.setNextBlockTimestamp(t0);
      await f.staking.connect(f.owner).deposit(2, big);
      const t1 = t0 + 100n * BigInt(YEAR);
      await time.setNextBlockTimestamp(t1);
      const before = await f.token.balanceOf(f.owner.address);
      await v932.connect(f.owner).withdraw(2, big);
      const got = (await f.token.balanceOf(f.owner.address)) - before - big;
      // Expected, from the schedule: per-phase mulDiv as in the contract, 88% to the staker.
      const gross = await v932.sumRewardAcrossPhases(t0, t1, big);
      const acc = gross * 10n ** 12n / big, pending = big * acc / 10n ** 12n;
      expect(got).to.equal(pending * 8800n / 10000n);
      console.log(`      900M OBN for 100 years: gross ${ethers.formatEther(gross)} OBN (${Number(gross * 10000n / big) / 100}% of the stake)`);
      expect(await v932.sumRewardAcrossPhases(0, 2n ** 64n, unit("1000000000"))).to.be.greaterThan(0n);
      await expect(v932.sumRewardAcrossPhases(0, ethers.MaxUint256, unit("1000000000"))).to.be.reverted;
    });
  });

  describe("5. a third party and the new WalletStaked rule", function () {
    it("anyone can make a scheduled lone updateCharityWallet revert by depositing 1 wei for the new wallet; a forceExit-first batch is unaffected", async function () {
      const f = await base(2);
      const v932 = await toV932(f);
      const newWallet = ethers.Wallet.createRandom().address;
      await v932.connect(f.eve).depositFor(1, 1n, newWallet); // allowed: newWallet is not the pool's charity yet
      await expect(v932.updateCharityWallet(1, newWallet)).to.be.revertedWithCustomError(v932, "WalletStaked");
      await v932.forceExitUserToSelf(1, newWallet, true);
      await v932.updateCharityWallet(1, newWallet);
      expect((await v932.getPoolInfo(1))[0]).to.equal(newWallet);
    });
  });

  describe("4. selectors and identity", function () {
    it("no function, error or event selector collides in the candidate's ABI or with the ERC-1967 proxy; shared selectors with V9.3.1 have the same signature", async function () {
      const abi932 = (await artifacts.readArtifact("OBNStakingPoolsV932")).abi;
      const abi931 = (await artifacts.readArtifact("OBNStakingPoolsV931")).abi;
      const proxyAbi = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../node_modules/@openzeppelin/upgrades-core/artifacts/@openzeppelin/contracts-v5/proxy/ERC1967/ERC1967Proxy.sol/ERC1967Proxy.json"), "utf8")).abi;
      const table = abi => {
        const iface = new ethers.Interface(abi), out = { function: new Map(), error: new Map(), event: new Map() };
        iface.forEachFunction(fn => { const k = fn.selector; expect(out.function.has(k), `function ${fn.format()}`).to.equal(false); out.function.set(k, fn.format()); });
        iface.forEachError(e => { const k = e.selector; expect(out.error.has(k), `error ${e.format()}`).to.equal(false); out.error.set(k, e.format()); });
        iface.forEachEvent(e => { const k = e.topicHash; expect(out.event.has(k), `event ${e.format()}`).to.equal(false); out.event.set(k, e.format()); });
        return out;
      };
      const t932 = table(abi932), t931 = table(abi931), tp = table(proxyAbi);
      for (const k of tp.function.keys()) expect(t932.function.has(k), `proxy function ${tp.function.get(k)}`).to.equal(false);
      for (const [k, sig] of t932.function) if (t931.function.has(k)) expect(t931.function.get(k)).to.equal(sig);
      for (const [k, sig] of t932.error) if (t931.error.has(k)) expect(t931.error.get(k)).to.equal(sig);
      // Errors and functions share the 4-byte space in revert data only; check anyway.
      for (const k of t932.error.keys()) expect(t932.function.has(k), `error/function ${k}`).to.equal(false);
      const iface = new ethers.Interface(abi932);
      expect(iface.getFunction("initializeV932").selector).to.equal("0x4b4ed284");
      expect(iface.getFunction("reactivateV932").selector).to.equal("0x44acdf92");
      // Removed when the build was reopened on 25 December: dead or duplicate entry points.
      for (const gone of ["setVersion", "upgradeTo", "depositForWithLock", "setLockedAmount"]) expect(iface.getFunction(gone), gone).to.equal(null);
      expect(new ethers.Interface(abi931).getFunction("setVersion").selector).to.equal("0x788bc78c"); // the rollback's call, on V9.3.1 code
      const added = [...t932.function.values()].filter(s => ![...t931.function.values()].includes(s));
      const removed = [...t931.function.values()].filter(s => ![...t932.function.values()].includes(s));
      console.log(`      functions ${t932.function.size}, errors ${t932.error.size}, events ${t932.event.size}; added vs V9.3.1: ${added.join(", ")}; removed: ${removed.join(", ")}`);
    });

    it("the artifact is the claimed candidate (hash and size), and the release scripts' code comparison accepts a local deployment of it", async function () {
      const artifact = await artifacts.readArtifact("OBNStakingPoolsV932");
      expect(ethers.keccak256(artifact.deployedBytecode)).to.equal(CANDIDATE_RUNTIME_HASH);
      expect((artifact.deployedBytecode.length - 2) / 2).to.equal(22557);
      const impl = await (await ethers.getContractFactory("OBNStakingPoolsV932")).deploy();
      // matchCode of prepare_v932_upgrade.js, copied.
      const build = await artifacts.getBuildInfo(`${artifact.sourceName}:${artifact.contractName}`);
      const refs = build.output.contracts[artifact.sourceName][artifact.contractName].evm.deployedBytecode.immutableReferences;
      expect(Object.keys(refs).length).to.equal(1);
      let expected = artifact.deployedBytecode.toLowerCase();
      for (const { start, length } of Object.values(refs).flat()) {
        expect(length).to.equal(32);
        const offset = 2 + start * 2;
        expected = expected.slice(0, offset) + impl.target.slice(2).toLowerCase().padStart(64, "0") + expected.slice(offset + 64);
      }
      const code = (await ethers.provider.getCode(impl.target)).toLowerCase();
      expect(code).to.equal(expected);
      // The portal's list holds keccak256 of the deployed code, which differs per address from the candidate hash.
      expect(ethers.keccak256(code)).to.not.equal(CANDIDATE_RUNTIME_HASH);
      // Restoring zeros at the immutable positions gives the candidate hash back: a check a script could make.
      let zeroed = code;
      for (const { start } of Object.values(refs).flat()) { const o = 2 + start * 2; zeroed = zeroed.slice(0, o) + "0".repeat(64) + zeroed.slice(o + 64); }
      expect(ethers.keccak256(zeroed)).to.equal(CANDIDATE_RUNTIME_HASH);
    });
  });
});
