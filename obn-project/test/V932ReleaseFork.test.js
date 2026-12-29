// test/V932ReleaseFork.test.js
//
// Mainnet-fork rehearsal of the V9.3.2 release. In-memory Hardhat fork only; never sends a
// transaction to Base. Deploys the V9.3.2 staking and Lens implementations on the fork,
// then runs the exact Timelock batch the Safe will sign (scripts/governance/v932_release.js):
// the operator Safe schedules, 24 hours pass, the Safe executes (only the Safe holds the
// Timelock's executor role, which the test asserts first).
//
// Differential check: from the same fork state and identical timestamps, one branch stays on
// V9.3.1 and the other upgrades, then both run the same real-wallet actions. Every live
// staker's positions, rewards debt, pending rewards, totals, checkpoints, token balances and
// all pool/Lens views must match, and every per-pool event and payout must be identical.
//
// Then the two new on-chain records are filled the way the release will fill them (the open
// registerAutoClaimWallets and syncStakedPools calls) and checked against every wallet's
// balances and consent.
//
// Last, a rollback to V9.3.1 and a return to V9.3.2 are run through the Timelock with the
// exact batches of scripts/governance/prepare_v932_rollback.js.
//
// Since 24 December 2026 it also runs the three contract changes made after the 23 December
// audit against live state (last test), checks at the fork block and before a return from a
// rollback that every nonprofit wallet holds its locked starter stake and nothing else, and
// refuses to run on any build but the reviewed one recorded in scripts/governance/v932_release.js
// (CANDIDATES), the same record the release scripts check. Since 25 December 2026 it also runs
// the old-wallet side of the wallet-change rule against live state.
//
// Run: FORK_MAINNET=true npx hardhat test test/V932ReleaseFork.test.js --network hardhat
// ANALYTICS_STATE can point at a fresher analytics index than the default copy.

const { expect } = require("chai");
const { ethers, network, upgrades, artifacts } = require("hardhat");
const { impersonateAccount, setBalance } = require("@nomicfoundation/hardhat-network-helpers");
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");
const {
  STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, TIMELOCK, OPERATOR_SAFE, AUTOCLAIM_EXECUTOR, buildBatch,
  buildRollbackBatch, buildReturnBatch, STARTER_STAKE, assertNonprofitPositions, CANDIDATES, assertCandidateBuild, assertCandidateDeployed,
} = require("../scripts/governance/v932_release");
const { buildCalls } = require("../scripts/governance/gen_safe_returnSeed");
const { buildCalls: updateWalletCalls } = require("../scripts/governance/gen_safe_updateCharityWallet");

// The build this rehearsal is for: keccak256 of the compiled runtime code of OBNStakingPoolsV932
// (the artifact's deployedBytecode, the implementation's own address still zero), taken from the
// release scripts' own record and checked with their own function.
const CANDIDATE_RUNTIME_HASH = CANDIDATES.OBNStakingPoolsV932.runtimeHash;
async function candidateRecord() {
  const name = "contracts/StakingPoolsV932.sol:OBNStakingPoolsV932";
  const artifact = await artifacts.readArtifact(name), build = await artifacts.getBuildInfo(name);
  const compiledRuntimeHash = ethers.keccak256(artifact.deployedBytecode);
  expect(compiledRuntimeHash, "this rehearsal is for the reviewed build only").to.equal(CANDIDATE_RUNTIME_HASH);
  await assertCandidateBuild({ artifacts }, "OBNStakingPoolsV932");
  await assertCandidateBuild({ artifacts }, "OBNStakingLens");
  const git = command => { try { return execSync(`git ${command}`, { cwd: __dirname }).toString().trim(); } catch { return null; } };
  const { optimizer, viaIR, evmVersion } = build.input.settings;
  return {
    compiledRuntimeHash, runtimeBytes: (artifact.deployedBytecode.length - 2) / 2, commit: git("rev-parse HEAD"),
    lens: { compiledRuntimeHash: CANDIDATES.OBNStakingLens.runtimeHash, runtimeBytes: CANDIDATES.OBNStakingLens.bytes },
    uncommittedChangesInContractsScriptsOrTests: git("status --porcelain -- ../contracts ../scripts ../test") !== "",
    compiler: { solc: build.solcLongVersion, optimizer, viaIR, evmVersion },
  };
}

// The staker index: state.json on the `data` branch of the public analytics repository
// (Olive-Branch-Network/analytics). Save a current copy and fork at or after its cursor block.
const ANALYTICS_STATE = process.env.ANALYTICS_STATE || path.resolve(__dirname, "../../../analytics-data/state.json");

// Only the Operator Safe may execute Timelock operations (on chain since 10 December 2026).
// A rehearsal that executed from any other account would not rehearse the real release.
async function expectSafeOnlyExecutor() {
  const roles = new ethers.Contract(TIMELOCK, ["function hasRole(bytes32,address) view returns (bool)"], ethers.provider);
  const EXECUTOR_ROLE = ethers.id("EXECUTOR_ROLE");
  expect(await roles.hasRole(EXECUTOR_ROLE, ethers.ZeroAddress), "the executor role must not be open").to.equal(false);
  expect(await roles.hasRole(EXECUTOR_ROLE, OPERATOR_SAFE), "the Safe must hold the executor role").to.equal(true);
}
const ANNUAL = "0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270";
const monthOf = ts => { const d = new Date(Number(ts) * 1000); return BigInt(d.getUTCFullYear() * 12 + d.getUTCMonth() + 1); };
const serialize = value => JSON.parse(JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v));

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

(process.env.FORK_MAINNET === "true" ? describe : describe.skip)("V9.3.2 mainnet-fork release rehearsal", function () {
  this.timeout(1_800_000);
  let forkRoot, forkRecord, candidate;
  before(async () => {
    candidate = await candidateRecord();
    const number = await ethers.provider.getBlockNumber(), block = await ethers.provider.getBlock(number);
    const index = JSON.parse(fs.readFileSync(ANALYTICS_STATE, "utf8"));
    forkRecord = { number, hash: block.hash, timestamp: block.timestamp, time: new Date(block.timestamp * 1000).toISOString(),
      stakerIndex: { cursor: index.cursor, blockHash: index.blockHash, day: index.day, isTheForkBlock: index.cursor === number && index.blockHash === block.hash } };
    console.log(`    candidate ${candidate.compiledRuntimeHash} (${candidate.runtimeBytes} bytes, commit ${candidate.commit}); fork block ${number} ${block.hash} (${forkRecord.time})`);
    // Calls at the fork block itself count as historical execution, which Hardhat cannot
    // run without Base hardfork history. One local block makes "latest" local.
    await network.provider.send("evm_mine");
    forkRoot = await network.provider.send("evm_snapshot");
  });
  beforeEach(async () => {
    await network.provider.send("evm_revert", [forkRoot]);
    forkRoot = await network.provider.send("evm_snapshot");
  });

  it("upgrades through the exact Safe/Timelock batch with identical payouts for every live staker", async function () {
    expect(network.name).to.equal("hardhat");
    await expectSafeOnlyExecutor();
    // Release check: every pool's nonprofit wallet holds its locked starter stake and nothing else.
    const nonprofitWallets = await assertNonprofitPositions(ethers.provider);
    const forkBlock = await ethers.provider.getBlockNumber();
    expect(await upgrades.erc1967.getImplementationAddress(STAKING_PROXY)).to.equal(ethers.getAddress(STAKING_BASELINE));
    expect((await upgrades.erc1967.getImplementationAddress(LENS_PROXY)).toLowerCase()).to.equal(LENS_BASELINE.toLowerCase());

    const v931 = await ethers.getContractAt("OBNStakingPoolsV931", STAKING_PROXY);
    const v932 = await ethers.getContractAt("OBNStakingPoolsV932", STAKING_PROXY);
    const lens = await ethers.getContractAt("OBNStakingLens", LENS_PROXY); // ABI identical to V1
    const token = await ethers.getContractAt("OBNToken", await v931.stakingToken());
    const annual = new ethers.Contract(ANNUAL, [
      "function currentCycleId() view returns(uint256)",
      "function getVotingPowerForCycle(uint256,address) view returns(uint256,bool)",
    ], ethers.provider);
    expect(await v931.version()).to.equal("9.3.1");

    // Implementations deployed on the fork; the real release deploys them with ACTION=deploy.
    const [deployer, freshUser, permitUser] = await ethers.getSigners();
    const stakingImpl = await (await ethers.getContractFactory("OBNStakingPoolsV932")).connect(deployer).deploy();
    const lensImpl = await (await ethers.getContractFactory("OBNStakingLens")).connect(deployer).deploy();
    // What the release scripts ask of the deployed implementations before any file is written.
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", stakingImpl.target);
    await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lensImpl.target);
    await upgrades.validateUpgrade(await ethers.getContractFactory("OBNStakingPoolsV931"), await ethers.getContractFactory("OBNStakingPoolsV932"), { kind: "uups" });
    await upgrades.validateUpgrade(await ethers.getContractFactory("OBNStakingLensV1"), await ethers.getContractFactory("OBNStakingLens"), { kind: "uups" });
    const { targets, calldatas } = buildBatch({ lensImpl: lensImpl.target, stakingImpl: stakingImpl.target });
    const values = targets.map(() => 0n);
    const salt = ethers.id("v932-fork-rehearsal");
    const timelock = new ethers.Contract(TIMELOCK, [
      "function scheduleBatch(address[],uint256[],bytes[],bytes32,bytes32,uint256)",
      "function executeBatch(address[],uint256[],bytes[],bytes32,bytes32) payable",
      "function hashOperationBatch(address[],uint256[],bytes[],bytes32,bytes32) view returns(bytes32)",
      "function getTimestamp(bytes32) view returns(uint256)",
      "function isOperationDone(bytes32) view returns(bool)",
      "function getMinDelay() view returns(uint256)",
    ], ethers.provider);
    const opId = await timelock.hashOperationBatch(targets, values, calldatas, ethers.ZeroHash, salt);
    const delay = await timelock.getMinDelay();
    expect(delay).to.equal(86400n);

    // Actors: every live staker known to the analytics index, plus protocol wallets.
    const count = Number(await v931.poolLength());
    const pools = await Promise.all(Array.from({ length: count }, (_, pid) => v931.poolInfo(pid)));
    const indexed = JSON.parse(fs.readFileSync(ANALYTICS_STATE, "utf8"));
    const stakers = [...new Set(Object.keys(indexed.balances).map(k => ethers.getAddress(k.split(":")[1])))];
    const treasury = await v931.treasury(), charityFund = await v931.charityFund();
    const users = [...new Set([...stakers, ...pools.map(p => p.charityWallet), OPERATOR_SAFE, treasury, charityFund, AUTOCLAIM_EXECUTOR, freshUser.address, permitUser.address])];
    // No lock anywhere but at a pool's own nonprofit wallet. On V9.3.1 a standalone updateCharityWallet
    // leaves a starter stake behind at the former wallet, and V9.3.2 could not return such a stake to the
    // reserve. The index holds every stake on the proxy (checked further down), so this covers every position.
    const locks = await inBatches(users, 25, user => Promise.all(Array.from({ length: count }, (_, pid) => v931.lockedAmount(pid, user))));
    const lockedElsewhere = [];
    users.forEach((user, at) => locks[at].forEach((locked, pid) => {
      if (locked !== 0n && user.toLowerCase() !== pools[pid].charityWallet.toLowerCase()) lockedElsewhere.push({ pid, wallet: user, locked: ethers.formatEther(locked) });
    }));
    expect(lockedElsewhere, "a locked amount at a wallet that is not its pool's nonprofit wallet").to.deep.equal([]);
    const positions = await inBatches(users, 25, async user => {
      const amounts = await Promise.all(Array.from({ length: count }, (_, pid) => v931.userAmount(pid, user)));
      return { user, pids: amounts.map((a, pid) => a > 0n ? pid : -1).filter(pid => pid >= 0), amounts };
    });
    // Census: the wallets compared must hold every stake. Otherwise a staker outside the index
    // would go unchecked here and unsynced after the release.
    for (let pid = 0; pid < count; pid++) {
      expect(positions.reduce((sum, p) => sum + p.amounts[pid], 0n), `pool ${pid}: indexed stakes equal the pool total`).to.equal(pools[pid].totalStaked);
    }
    expect(positions.reduce((sum, p) => sum + p.amounts.reduce((a, b) => a + b, 0n), 0n)).to.equal(await v931.globalTotalStaked());
    for (const p of positions) expect(await v931.activePoolCount(p.user), `${p.user}: pool count matches its stakes`).to.equal(BigInt(p.pids.length));
    const charityPid = pools.findIndex((p, pid) => positions.find(x => x.user === p.charityWallet)?.amounts[pid] > 0n);
    expect(charityPid).to.be.at.least(0);
    const charityUser = pools[charityPid].charityWallet;
    const charitySet = new Set(pools.map(p => p.charityWallet));
    const multi = positions.filter(p => p.pids.length >= 2 && !charitySet.has(p.user)).sort((a, b) => b.pids.length - a.pids.length).slice(0, 3);
    expect(multi.length, "live multi-pool stakers").to.be.greaterThan(0);
    const openPids = []; for (let pid = 0; pid < count; pid++) if (!await v931.poolRemoved(pid)) openPids.push(pid);
    expect(openPids.length).to.be.greaterThan(1);
    let withdrawer = null;
    for (const p of positions.filter(x => !charitySet.has(x.user) && x.pids.length)) {
      for (const pid of p.pids) if (await v931.unlockedBalance(pid, p.user) > 1n) { withdrawer = { user: p.user, pid }; break; }
      if (withdrawer) break;
    }
    expect(withdrawer, "live staker with unlocked stake").to.not.equal(null);
    const autoUser = multi[0];
    for (const address of [OPERATOR_SAFE, AUTOCLAIM_EXECUTOR, TIMELOCK, charityUser, withdrawer.user, ...multi.map(m => m.user)]) {
      await impersonateAccount(address);
      await setBalance(address, ethers.parseEther("10"));
    }
    const signer = address => ethers.getSigner(address);
    console.log(`      fork block ${forkBlock}: ${count} pools, ${stakers.length} indexed stakers, ${users.length} wallets compared`);

    const pairFields = ["userAmount", "userRewardDebt", "lockedAmount", "charityContributedByUserInPool"];
    const userFields = ["activePoolCount", "totalStakedByUser", "totalClaimedByUser", "totalDepositedByUser", "totalWithdrawnByUser",
      "totalCharityContributedByUser", "checkpointCount", "stakedSince", "cumulativeStakeSeconds"];
    const poolFields = ["poolInfo", "accRewardPerShare", "lastRewardTime", "totalDepositedByPool", "totalWithdrawnByPool",
      "totalCharityMintedByPool", "uniqueStakersByPool", "poolRemoved", "poolFullyRemoved"];
    async function snapshot() {
      const s = { globals: {}, pools: [], users: {}, balances: {} };
      for (const name of ["owner", "stakingToken", "treasury", "charityFund", "charityFundOperator", "upgradeBlock", "globalTotalStaked", "uniqueStakersGlobal", "poolLength", "autoClaimExecutor"]) s.globals[name] = await v932[name]();
      s.globals.totalSupply = await token.totalSupply();
      s.globals.lensGlobal = await lens.getGlobalStats();
      s.globals.lensPools = await lens.listPoolsBasic();
      s.globals.cycle = await annual.currentCycleId();
      for (let pid = 0; pid < count; pid++) {
        const row = {};
        for (const name of poolFields) row[name] = await v932[name](pid);
        row.lens = await lens.getPoolStats(pid);
        row.pendingCharity = await lens.pendingCharityFor(pid);
        s.pools.push(row);
      }
      const rows = await inBatches(users, 10, async user => {
        const row = {};
        for (const name of userFields) row[name] = await v932[name](user);
        row.voting = await v932.getPastVotingPower(user, forkBlock - 1);
        row.annualVoting = await annual.getVotingPowerForCycle(s.globals.cycle, user);
        row.autoClaim = await v932.autoClaimPreference(user);
        row.lens = await lens.getUserStats(user);
        row.positions = await Promise.all(Array.from({ length: count }, async (_, pid) => {
          const p = {};
          for (const name of pairFields) p[name] = await v932[name](pid, user);
          p.pending = await lens.pendingRewards(pid, user);
          p.lastAutoClaimMonth = await v932.lastAutoClaimMonth(pid, user);
          return p;
        }));
        row.balance = await token.balanceOf(user);
        return [user, row];
      });
      for (const [user, row] of rows) s.users[user] = row;
      s.balances.proxy = await token.balanceOf(STAKING_PROXY);
      return serialize(s);
    }

    function summarize(receipt) {
      const staking = [], vault = { treasury: 0n, fund: 0n }, transfers = {};
      for (const log of receipt.logs) {
        if (log.address === STAKING_PROXY) {
          let e; try { e = v932.interface.parseLog(log); } catch { continue; }
          if (!e) continue;
          if (e.name === "TreasuryDistributed") vault.treasury += e.args[0];
          else if (e.name === "CharityFundDistributed") vault.fund += e.args[0];
          else staking.push(`${e.name}(${e.args.map(String).join(",")})`);
        } else if (log.address === token.target) {
          const e = token.interface.parseLog(log);
          if (e?.name === "Transfer") transfers[`${e.args.from}->${e.args.to}`] = (transfers[`${e.args.from}->${e.args.to}`] ?? 0n) + e.args.value;
        }
      }
      return serialize({ staking: staking.sort(), vault, transfers });
    }

    const root = await network.provider.send("evm_snapshot");
    const start = Number((await ethers.provider.getBlock("latest")).timestamp);
    async function branch(upgraded) {
      const safe = await signer(OPERATOR_SAFE);
      await network.provider.send("evm_setNextBlockTimestamp", [start + 1]);
      await (await timelock.connect(safe).scheduleBatch(targets, values, calldatas, ethers.ZeroHash, salt, delay)).wait();
      const ready = Number(await timelock.getTimestamp(opId));
      expect(ready).to.equal(start + 1 + 86400);
      await network.provider.send("evm_setNextBlockTimestamp", [ready]);
      if (upgraded) {
        await (await timelock.connect(safe).executeBatch(targets, values, calldatas, ethers.ZeroHash, salt)).wait();
        expect(await timelock.isOperationDone(opId)).to.equal(true);
      } else await network.provider.send("evm_mine");
      const initial = await snapshot();
      const receipts = [], gas = {}, estimates = {};
      let t = ready;
      async function run(label, send) {
        await network.provider.send("evm_setNextBlockTimestamp", [++t]);
        const r = await (await send()).wait();
        receipts.push(summarize(r)); gas[label] = Number(r.gasUsed);
      }
      t += 3 * 86400; // let rewards accrue
      await run("charityClaim", async () => v931.connect(await signer(charityUser)).claim(charityPid));
      for (const [i, m] of multi.entries()) await run(`claimMultiple${i}(${m.pids.length})`, async () => v931.connect(await signer(m.user)).claimMultiple(m.pids));
      await run("partialWithdraw", async () => v931.connect(await signer(withdrawer.user)).withdraw(withdrawer.pid, 1n));
      await run("ownerClaimFor", async () => v931.connect(await signer(TIMELOCK)).claimFor(withdrawer.pid, withdrawer.user));
      // A fresh wallet funded from a real staker's rewards: deposit, claim, multi-claim, exit.
      await run("fund", async () => token.connect(await signer(OPERATOR_SAFE)).transfer(freshUser.address, ethers.parseEther("2")));
      await run("approve", async () => token.connect(freshUser).approve(STAKING_PROXY, ethers.MaxUint256));
      await run("deposit0", async () => v931.connect(freshUser).deposit(openPids[0], ethers.parseEther("1")));
      await run("deposit1", async () => v931.connect(freshUser).deposit(openPids[1], ethers.parseEther("1")));
      // The app's card-purchase path for a new wallet: first stake by permit, then auto-claim on.
      // The gas ESTIMATES are what the app compares with its fixed ceilings.
      await run("fundPermitWallet", async () => token.connect(await signer(OPERATOR_SAFE)).transfer(permitUser.address, ethers.parseEther("2")));
      const amount = ethers.parseEther("1"), deadline = BigInt(t + 86400);
      const signature = ethers.Signature.from(await permitUser.signTypedData(
        { name: await token.name(), version: "1", chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: token.target },
        { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
        { owner: permitUser.address, spender: STAKING_PROXY, value: amount, nonce: await token.nonces(permitUser.address), deadline }));
      const permitArgs = [openPids[0], amount, permitUser.address, deadline, signature.v, signature.r, signature.s];
      estimates.permitDepositFirstStake = Number(await v931.connect(permitUser).depositWithPermit.estimateGas(...permitArgs));
      await run("permitDepositFirstStake", async () => v931.connect(permitUser).depositWithPermit(...permitArgs));
      estimates.autoClaimOn = Number(await v931.connect(permitUser).setAutoClaimEnabled.estimateGas(true));
      await run("autoClaimOn", async () => v931.connect(permitUser).setAutoClaimEnabled(true));
      t += 3600;
      await run("freshClaim", async () => v931.connect(freshUser).claim(openPids[0]));
      await run("freshMulti", async () => v931.connect(freshUser).claimMultiple(openPids.slice(0, 2)));
      await run("freshWithdraw", async () => v931.connect(freshUser).withdraw(openPids[1], ethers.parseEther("1")));
      // Real executor auto-claims a real multi-pool staker after an on-chain opt-in.
      const autoSigner = await signer(autoUser.user);
      const [enabled] = await v931.autoClaimPreference(autoUser.user);
      if (!enabled) await run("optIn", async () => v931.connect(autoSigner).setAutoClaimEnabled(true));
      const [, nonce] = await v931.autoClaimPreference(autoUser.user);
      t += 3600;
      // If mainnet already auto-claimed every one of this wallet's pools this month (under
      // V9.3.1), a repeat in the same month must be refused on both versions. The claim is
      // then rehearsed at the start of the next month.
      const executor = await signer(AUTOCLAIM_EXECUTOR);
      const claimedMonths = await Promise.all(autoUser.pids.map(pid => v931.lastAutoClaimMonth(pid, autoUser.user)));
      const repeatRefused = claimedMonths.every(m => m === monthOf(t + 1));
      if (repeatRefused) {
        await expect(v931.connect(executor).autoClaimFor.staticCall(autoUser.pids, autoUser.user, monthOf(t + 1), nonce))
          .to.be.revertedWithCustomError(v932, "NoClaimableRewards");
        const now = new Date(t * 1000);
        t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2) / 1000;
      }
      const month = monthOf(t + 1);
      await run("autoClaim", async () => v931.connect(executor).autoClaimFor(autoUser.pids, autoUser.user, month, nonce));
      expect(await token.balanceOf(STAKING_PROXY)).to.be.at.least(await v931.globalTotalStaked());
      return { initial, final: await snapshot(), receipts, gas, estimates, repeatRefused };
    }

    const baseline = await branch(false);
    console.log("      baseline (V9.3.1) branch captured");
    await network.provider.send("evm_revert", [root]);
    const upgraded = await branch(true);
    console.log("      upgraded (V9.3.2) branch captured");

    expect(upgraded.initial, "state right after the upgrade vs unchanged V9.3.1 at the same time").to.deep.equal(baseline.initial);
    expect(upgraded.final, "state after identical real-wallet actions").to.deep.equal(baseline.final);
    expect(upgraded.repeatRefused, "same-month repeat of a mainnet auto-claim").to.equal(baseline.repeatRefused);
    expect(upgraded.receipts.map(r => r.staking), "per-pool events").to.deep.equal(baseline.receipts.map(r => r.staking));
    expect(upgraded.receipts.map(r => r.vault), "treasury/charity-fund amounts per transaction").to.deep.equal(baseline.receipts.map(r => r.vault));
    expect(upgraded.receipts.map(r => r.transfers), "token amounts per sender/recipient per transaction").to.deep.equal(baseline.receipts.map(r => r.transfers));

    // Post-upgrade invariants on the upgraded branch.
    expect(await v932.version()).to.equal("9.3.2");
    expect(await v932.owner()).to.equal(TIMELOCK);
    expect(await v932.autoClaimExecutor()).to.equal(AUTOCLAIM_EXECUTOR);
    expect(await v932.MAX_AUTO_CLAIM_POOLS()).to.equal(50n);
    expect(await upgrades.erc1967.getImplementationAddress(STAKING_PROXY)).to.equal(stakingImpl.target);
    expect(await upgrades.erc1967.getImplementationAddress(LENS_PROXY)).to.equal(lensImpl.target);
    expect(await v932.charityAccrued(0)).to.equal(0n); // getter kept, always zero
    await expect(v932.initializeV932()).to.be.reverted;

    // ---- New on-chain records, on the upgraded branch ----
    const bitsOf = pids => pids.reduce((bits, pid) => bits | (1n << BigInt(pid % 240)), 0n);
    const live = await inBatches(users, 25, async user => {
      const amounts = await Promise.all(Array.from({ length: count }, (_, pid) => v932.userAmount(pid, user)));
      return { user, pids: amounts.flatMap((a, pid) => a > 0n ? [pid] : []), enabled: (await v932.autoClaimPreference(user))[0] };
    });
    const lensPools = async user => { const [pids, fromRecord] = await lens.getStakedPools(user); return { pids: Array.from(pids).map(Number), fromRecord }; };

    // Before any registration: a wallet that first staked after the upgrade is already complete,
    // an earlier staker is not, and the Lens gives the right pools either way.
    const newWallets = new Set([freshUser.address, permitUser.address]);
    for (const wallet of newWallets) {
      expect(Array.from(await v932.stakedPools(wallet, 0)), wallet).to.deep.equal([true, bitsOf(live.find(x => x.user === wallet).pids)]);
    }
    const earlier = live.filter(x => !newWallets.has(x.user) && x.pids.length);
    expect(earlier.length).to.be.greaterThan(100);
    for (const x of earlier.slice(0, 20)) expect((await v932.stakedPools(x.user, 0))[0], x.user).to.equal(false);
    await inBatches(live, 25, async x => {
      const seen = await lensPools(x.user);
      expect(seen.pids, x.user).to.deep.equal(x.pids);
      expect(seen.fromRecord, x.user).to.equal(newWallets.has(x.user));
    });
    const statsBefore = await inBatches(live, 25, async x => serialize(await lens.getUserStats(x.user)));

    // The release's follow-up calls, sent by an unrelated account.
    const optedIn = live.filter(x => x.enabled).map(x => x.user);
    const listedBefore = Number(await v932.autoClaimWalletCount());
    const recordGas = { registerAutoClaimWallets: 0, syncStakedPools: 0 };
    recordGas.registerAutoClaimWallets = Number((await (await v932.connect(freshUser).registerAutoClaimWallets(optedIn)).wait()).gasUsed);
    const toSync = earlier.map(x => x.user);
    let syncCalls = 0;
    for (let i = 0; i < toSync.length; i += 50, syncCalls++) {
      recordGas.syncStakedPools += Number((await (await v932.connect(freshUser).syncStakedPools(toSync.slice(i, i + 50))).wait()).gasUsed);
    }

    // Every wallet's record now equals its balances, and the opted-in list equals consent.
    await inBatches(live, 25, async x => {
      if (!x.pids.length) return;
      expect(Array.from(await v932.stakedPools(x.user, 0)), x.user).to.deep.equal([true, bitsOf(x.pids)]);
      expect(await v932.activePoolCount(x.user), x.user).to.equal(BigInt(x.pids.length));
      expect(await lensPools(x.user), x.user).to.deep.equal({ pids: x.pids, fromRecord: true });
    });
    expect(await inBatches(live, 25, async x => serialize(await lens.getUserStats(x.user))), "Lens user stats unchanged by sync").to.deep.equal(statsBefore);
    const listed = await Promise.all(Array.from({ length: Number(await v932.autoClaimWalletCount()) }, (_, i) => v932.autoClaimWalletAt(i)));
    expect([...listed].sort()).to.deep.equal([...optedIn].sort());
    // Running both again changes nothing.
    await (await v932.connect(freshUser).registerAutoClaimWallets(optedIn)).wait();
    await (await v932.connect(freshUser).syncStakedPools(toSync.slice(0, 50))).wait();
    expect(Number(await v932.autoClaimWalletCount())).to.equal(optedIn.length);
    const status = await lens.getAutoClaimStatus(autoUser.user);
    expect(status[0]).to.equal(true);
    expect(status[3]).to.equal(BigInt(optedIn.length));
    expect(Array.from(status[4]).map(Number)).to.deep.equal(live.find(x => x.user === autoUser.user).pids);
    expect(Array.from(status[5]).every(Boolean), "auto-claimed pools show as claimed this month").to.equal(true);
    const records = { walletsWithStake: live.filter(x => x.pids.length).length, synced: toSync.length, syncCalls, optedIn: optedIn.length,
      listedBeforeRegistration: listedBefore, gas: recordGas };
    console.log(`      records ${JSON.stringify(records)}`);

    const gas = Object.fromEntries(Object.keys(baseline.gas).map(k => [k, { v931: baseline.gas[k], v932: upgraded.gas[k] }]));
    const gasEstimates = Object.fromEntries(Object.keys(baseline.estimates).map(k => [k, { v931: baseline.estimates[k], v932: upgraded.estimates[k] }]));
    const result = {
      checkedAt: new Date().toISOString(), candidate, fork: forkRecord, forkBlock, scheduleOperation: opId, batchTargets: targets,
      nonprofitWalletsAtTheForkBlock: nonprofitWallets.map(row => ({ pid: row.pid, wallet: row.wallet, state: row.state, staked: ethers.formatEther(row.staked), locked: ethers.formatEther(row.locked) })),
      noLockedAmountOutsideTheNonprofitWallets: { walletsChecked: users.length, pools: count },
      poolsCompared: count, walletsCompared: users.length, indexedStakers: stakers.length,
      exactSafeTimelockBatchPassed: true, differentialStateEventsAndPayoutsEqual: true, indexedWalletsHoldEveryStake: true, gas, gasEstimates, records,
      sameMonthRepeatOfMainnetAutoClaimRefused: upgraded.repeatRefused, transactionsSentToMainnet: 0,
    };
    fs.writeFileSync(path.resolve(__dirname, "../../governance-operations/upcoming/v932-fork-rehearsal.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(`      gas ${JSON.stringify(gas)}`);
    console.log(`      gas estimates ${JSON.stringify(gasEstimates)}`);
  });

  it("honours a V9.3.1 auto-claim made earlier in the upgrade month", async function () {
    const v931 = await ethers.getContractAt("OBNStakingPoolsV931", STAKING_PROXY);
    const v932 = await ethers.getContractAt("OBNStakingPoolsV932", STAKING_PROXY);
    const [deployer] = await ethers.getSigners();
    const stakingImpl = await (await ethers.getContractFactory("OBNStakingPoolsV932")).connect(deployer).deploy();
    const lensImpl = await (await ethers.getContractFactory("OBNStakingLens")).connect(deployer).deploy();
    // What the release scripts ask of the deployed implementations before any file is written.
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", stakingImpl.target);
    await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lensImpl.target);
    const { targets, calldatas } = buildBatch({ lensImpl: lensImpl.target, stakingImpl: stakingImpl.target });
    const values = targets.map(() => 0n), salt = ethers.id("v932-fork-legacy-month");
    const timelock = new ethers.Contract(TIMELOCK, [
      "function scheduleBatch(address[],uint256[],bytes[],bytes32,bytes32,uint256)",
      "function executeBatch(address[],uint256[],bytes[],bytes32,bytes32) payable",
    ], ethers.provider);
    const count = Number(await v931.poolLength());
    let user = null, pids = [];
    for (let pid = 0; pid < count && !user; pid++) {
      const { charityWallet } = await v931.poolInfo(pid);
      if (await v931.userAmount(pid, charityWallet) > 0n) { user = charityWallet; pids = [pid]; }
    }
    for (const address of [OPERATOR_SAFE, AUTOCLAIM_EXECUTOR, user]) { await impersonateAccount(address); await setBalance(address, ethers.parseEther("10")); }
    await (await timelock.connect(await ethers.getSigner(OPERATOR_SAFE)).scheduleBatch(targets, values, calldatas, ethers.ZeroHash, salt, 86400)).wait();
    await network.provider.send("evm_increaseTime", [86400]);
    await network.provider.send("evm_mine");
    const month = await v931.currentAutoClaimMonth();
    const [enabled] = await v931.autoClaimPreference(user);
    if (!enabled) await v931.connect(await ethers.getSigner(user)).setAutoClaimEnabled(true);
    const [, nonce] = await v931.autoClaimPreference(user);
    const executor = await ethers.getSigner(AUTOCLAIM_EXECUTOR);
    await v931.connect(executor).autoClaimFor(pids, user, month, nonce);
    await timelock.connect(await ethers.getSigner(OPERATOR_SAFE)).executeBatch(targets, values, calldatas, ethers.ZeroHash, salt);
    if (await v932.currentAutoClaimMonth() !== month) this.skip(); // fork landed on a month boundary
    expect(await v932.lastAutoClaimMonth(pids[0], user)).to.equal(month);
    await expect(v932.connect(executor).autoClaimFor(pids, user, month, nonce)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
  });

  it("rolls back to V9.3.1 and returns through the exact Timelock batches", async function () {
    const v931 = await ethers.getContractAt("OBNStakingPoolsV931", STAKING_PROXY);
    const v932 = await ethers.getContractAt("OBNStakingPoolsV932", STAKING_PROXY);
    const lens = await ethers.getContractAt("OBNStakingLens", LENS_PROXY);
    const token = await ethers.getContractAt("OBNToken", await v931.stakingToken());
    const [deployer, wallet, other, anyone] = await ethers.getSigners();
    const stakingImpl = await (await ethers.getContractFactory("OBNStakingPoolsV932")).connect(deployer).deploy();
    const lensImpl = await (await ethers.getContractFactory("OBNStakingLens")).connect(deployer).deploy();
    // What the release scripts ask of the deployed implementations before any file is written.
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", stakingImpl.target);
    await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lensImpl.target);
    const timelock = new ethers.Contract(TIMELOCK, [
      "function scheduleBatch(address[],uint256[],bytes[],bytes32,bytes32,uint256)",
      "function executeBatch(address[],uint256[],bytes[],bytes32,bytes32) payable",
    ], ethers.provider);
    for (const address of [OPERATOR_SAFE, AUTOCLAIM_EXECUTOR]) { await impersonateAccount(address); await setBalance(address, ethers.parseEther("10")); }
    const safe = await ethers.getSigner(OPERATOR_SAFE), executor = await ethers.getSigner(AUTOCLAIM_EXECUTOR);
    // The Safe schedules, 24 hours pass, the Safe executes.
    async function throughTimelock({ targets, calldatas }, label) {
      const values = targets.map(() => 0n), salt = ethers.id(label);
      await (await timelock.connect(safe).scheduleBatch(targets, values, calldatas, ethers.ZeroHash, salt, 86400)).wait();
      await network.provider.send("evm_increaseTime", [86400]);
      await network.provider.send("evm_mine");
      await (await timelock.connect(safe).executeBatch(targets, values, calldatas, ethers.ZeroHash, salt)).wait();
    }
    const implementation = () => upgrades.erc1967.getImplementationAddress(STAKING_PROXY);
    const bitsOf = pids => pids.reduce((bits, pid) => bits | (1n << BigInt(pid)), 0n);
    const lensPools = async user => { const [pids, fromRecord] = await lens.getStakedPools(user); return { pids: Array.from(pids).map(Number), fromRecord }; };
    const count = Number(await v931.poolLength());
    const open = []; for (let pid = 0; pid < count; pid++) if (!await v931.poolRemoved(pid)) open.push(pid);
    expect(open.length).to.be.greaterThan(2);
    const [p0, p1, p2] = open;
    expect(await v931.version(), "fork block must be on V9.3.1 (set FORK_BLOCK_NUMBER)").to.equal("9.3.1");

    await throughTimelock(buildBatch({ lensImpl: lensImpl.target, stakingImpl: stakingImpl.target }), "v932-fork-rollback-forward");
    expect(await v932.version()).to.equal("9.3.2");

    // On V9.3.2: two new wallets stake and opt in, so both records hold them.
    // Their tokens come from a real staker's rewards, claimed on the fork: the indexed
    // position with the most pending rewards.
    const positions = Object.keys(JSON.parse(fs.readFileSync(ANALYTICS_STATE, "utf8")).balances)
      .map(key => ({ pid: Number(key.split(":")[0]), user: ethers.getAddress(key.split(":")[1]) }));
    const pending = await inBatches(positions, 25, x => lens.pendingRewards(x.pid, x.user));
    const best = positions[pending.reduce((top, value, i) => value > pending[top] ? i : top, 0)];
    const funder = best.user;
    await impersonateAccount(funder); await setBalance(funder, ethers.parseEther("10"));
    const funderSigner = await ethers.getSigner(funder);
    await (await v932.connect(funderSigner).claim(best.pid)).wait();
    const stake = await token.balanceOf(funder) / 8n;
    expect(stake, "the funding wallet holds no OBN").to.be.greaterThan(0n);
    for (const signer of [wallet, other]) {
      await (await token.connect(funderSigner).transfer(signer.address, stake * 3n)).wait();
      await (await token.connect(signer).approve(STAKING_PROXY, ethers.MaxUint256)).wait();
      await (await v932.connect(signer).deposit(p0, stake)).wait();
      await (await v932.connect(signer).setAutoClaimEnabled(true)).wait();
    }
    await (await v932.connect(wallet).deposit(p1, stake)).wait();
    // adjustStakes exists on V9.3.2: out of p0 and back in, in one call.
    await (await v932.connect(wallet).adjustStakes([p0, p0], [-stake, stake])).wait();
    expect(await v932.userAmount(p0, wallet.address)).to.equal(stake);
    const listedOnV932 = await v932.autoClaimWalletCount();
    expect(Array.from(await v932.stakedPools(wallet.address, 0))).to.deep.equal([true, bitsOf([p0, p1])]);

    // Rollback. The proxy runs the live V9.3.1 implementation again and reports 9.3.1.
    await throughTimelock(buildRollbackBatch(), "v932-fork-rollback");
    expect(await implementation()).to.equal(ethers.getAddress(STAKING_BASELINE));
    expect(await v931.version()).to.equal("9.3.1");
    await expect(v932.autoClaimWalletCount()).to.be.reverted;
    // adjustStakes is gone with V9.3.2: the call is refused and moves nothing. deposit() and
    // withdraw() carry on (below). An app must send it only where the contract has it.
    await expect(v932.connect(wallet).adjustStakes.staticCall([p0, p1], [-stake, stake])).to.be.reverted;
    await expect(v932.connect(wallet).adjustStakes([p0], [1n], { gasLimit: 500_000 })).to.be.reverted;
    expect(await v931.userAmount(p0, wallet.address)).to.equal(stake);
    // The V9.3.2 Lens stays in place and falls back to checking every pool.
    expect(await lensPools(wallet.address)).to.deep.equal({ pids: [p0, p1], fromRecord: false });
    await lens.getPoolStats(p0);
    await lens.getUserStats(wallet.address);

    // While V9.3.1 is live: an auto-claim, a change of pools, and an opt-out.
    const month = await v931.currentAutoClaimMonth();
    const [, nonce] = await v931.autoClaimPreference(wallet.address);
    await (await v931.connect(executor).autoClaimFor([p0], wallet.address, month, nonce)).wait();
    await (await v931.connect(wallet).withdraw(p1, stake)).wait();
    await (await v931.connect(wallet).deposit(p2, stake)).wait();
    await (await v931.connect(other).setAutoClaimEnabled(false)).wait();

    // Return. The release check runs again first (prepare_v932_rollback.js, DIRECTION=return):
    // V9.3.1 had no rule against pointing a pool at a staking wallet while it was live.
    await assertNonprofitPositions(ethers.provider);
    // Version and upgrade month are restored by the upgrade's own call data.
    await throughTimelock(buildReturnBatch({ stakingImpl: stakingImpl.target }), "v932-fork-return");
    expect(await implementation()).to.equal(stakingImpl.target);
    expect(await v932.version()).to.equal("9.3.2");
    const sameMonth = await v932.currentAutoClaimMonth() === month;
    if (sameMonth) {
      // The pool V9.3.1 auto-claimed this month stays refused; the other pool is claimed.
      expect(await v932.lastAutoClaimMonth(p0, wallet.address)).to.equal(month);
      await expect(v932.connect(executor).autoClaimFor([p0], wallet.address, month, nonce))
        .to.be.revertedWithCustomError(v932, "NoClaimableRewards");
      const receipt = await (await v932.connect(executor).autoClaimFor([p0, p2].sort((a, b) => a - b), wallet.address, month, nonce)).wait();
      const claimed = receipt.logs.map(log => { try { return v932.interface.parseLog(log); } catch { return null; } })
        .filter(event => event?.name === "MonthlyAutoClaimed").map(event => Number(event.args.pid));
      expect(claimed).to.deep.equal([p2]);
    }

    // Both records are out of date until the open calls run, then exact.
    expect(await v932.autoClaimWalletCount()).to.equal(listedOnV932);
    expect(Array.from(await v932.stakedPools(wallet.address, 0))).to.deep.equal([true, bitsOf([p0, p1])]);
    await (await v932.connect(anyone).registerAutoClaimWallets([wallet.address, other.address])).wait();
    await (await v932.connect(anyone).syncStakedPools([wallet.address, other.address])).wait();
    expect(await v932.autoClaimWalletCount()).to.equal(listedOnV932 - 1n);
    expect(Array.from(await v932.stakedPools(wallet.address, 0))).to.deep.equal([true, bitsOf([p0, p2])]);
    expect(await lensPools(wallet.address)).to.deep.equal({ pids: [p0, p2].sort((a, b) => a - b), fromRecord: true });
    // adjustStakes is back: half of p2 moves to p1 in one call, and the record follows.
    await (await v932.connect(wallet).adjustStakes([p2, p1], [-(stake / 2n), stake / 2n])).wait();
    expect([await v932.userAmount(p2, wallet.address), await v932.userAmount(p1, wallet.address)]).to.deep.equal([stake - stake / 2n, stake / 2n]);
    expect(await lensPools(wallet.address)).to.deep.equal({ pids: [p0, p1, p2].sort((a, b) => a - b), fromRecord: true });
    await assertNonprofitPositions(ethers.provider);

    const file = path.resolve(__dirname, "../../governance-operations/upcoming/v932-fork-rehearsal.json");
    const result = JSON.parse(fs.readFileSync(file, "utf8"));
    result.rollbackAndReturn = { exactTimelockBatchesPassed: true, versionAfterRollback: "9.3.1", versionAfterReturn: "9.3.2",
      monthlyLimitKeptAcrossReturn: sameMonth ? true : "not checked: the return fell in a later month", recordsRepairedByOpenCalls: true,
      adjustStakesRefusedOnV931AndWorkingAgainAfterReturn: true, nonprofitWalletsCheckedBeforeReturn: true };
    fs.writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
  });
  // Added 24 December 2026 for the three contract changes made after the 23 December audit
  // (governance-operations/upcoming/v932-changes-after-audit-2026-12-24.md). The local test files
  // prove each change on a small chain; this proves them on the live pools, wallets and schedule.
  it("the changes of 24 December 2026 against live state: several pools in one call, the wallet-change rules, the phase bound", async function () {
    const v931 = await ethers.getContractAt("OBNStakingPoolsV931", STAKING_PROXY);
    const v932 = await ethers.getContractAt("OBNStakingPoolsV932", STAKING_PROXY);
    const lens = await ethers.getContractAt("OBNStakingLens", LENS_PROXY);
    const token = await ethers.getContractAt("OBNToken", await v931.stakingToken());
    const treasury = await v931.treasury(), fund = await v931.charityFund();
    const extend = new ethers.Contract(fund, [
      "function approvedNonprofit(address) view returns (bool)", "function setApprovedNonprofit(address,bool)",
    ], ethers.provider);
    const [deployer, outsider, spare] = await ethers.getSigners();
    const stakingImpl = await (await ethers.getContractFactory("OBNStakingPoolsV932")).connect(deployer).deploy();
    const lensImpl = await (await ethers.getContractFactory("OBNStakingLens")).connect(deployer).deploy();
    // What the release scripts ask of the deployed implementations before any file is written.
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", stakingImpl.target);
    await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lensImpl.target);
    const timelock = new ethers.Contract(TIMELOCK, [
      "function scheduleBatch(address[],uint256[],bytes[],bytes32,bytes32,uint256)",
      "function executeBatch(address[],uint256[],bytes[],bytes32,bytes32) payable",
    ], ethers.provider);
    const signerOf = async address => { await impersonateAccount(address); await setBalance(address, ethers.parseEther("10")); return ethers.getSigner(address); };
    const safe = await signerOf(OPERATOR_SAFE), executor = await signerOf(AUTOCLAIM_EXECUTOR);
    // The Timelock itself, for calls whose only point is the contract's answer to its owner.
    // The two approved procedures below go through the Safe and the 24-hour delay instead.
    const owner = await signerOf(TIMELOCK);
    async function throughTimelock({ targets, calldatas }, label, refusedWith) {
      const values = targets.map(() => 0n), salt = ethers.id(label);
      await (await timelock.connect(safe).scheduleBatch(targets, values, calldatas, ethers.ZeroHash, salt, 86400)).wait();
      await network.provider.send("evm_increaseTime", [86400]);
      await network.provider.send("evm_mine");
      const send = () => timelock.connect(safe).executeBatch(targets, values, calldatas, ethers.ZeroHash, salt);
      if (refusedWith) { await expect(send()).to.be.revertedWith(refusedWith); return null; }
      return (await send()).wait();
    }
    // Runs `fn` and puts the chain back as it was.
    async function aside(fn) {
      const snap = await network.provider.send("evm_snapshot");
      try { return await fn(); } finally { await network.provider.send("evm_revert", [snap]); }
    }
    const range = n => Array.from({ length: n }, (_, i) => i);
    const plain = value => JSON.parse(JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v));
    const refusal = async promise => { try { await promise; return null; } catch (error) { return error.message; } };
    const evidence = {};

    // ---- The pools and their nonprofit wallets, before the upgrade ----
    const count = Number(await v931.poolLength());
    const before = await assertNonprofitPositions(ethers.provider);
    expect(before.length).to.equal(count);
    const poolWallets = before.map(row => row.wallet);
    const open = before.filter(row => row.state === "open").map(row => row.pid);
    evidence.nonprofitWallets = { pools: count, open: open.length, everyWalletHoldsExactlyItsLockedStarterStake: true };

    // ---- Live stakers to act with ----
    const skip = new Set([...poolWallets, OPERATOR_SAFE, treasury, fund, TIMELOCK, AUTOCLAIM_EXECUTOR].map(address => address.toLowerCase()));
    const indexed = JSON.parse(fs.readFileSync(ANALYTICS_STATE, "utf8"));
    const poolsOf = new Map();
    for (const [key, value] of Object.entries(indexed.balances)) {
      const wallet = key.split(":")[1];
      if (BigInt(value) === 0n || skip.has(wallet.toLowerCase())) continue;
      poolsOf.set(wallet, (poolsOf.get(wallet) ?? 0) + 1);
    }
    const ONE = ethers.parseEther("1");
    const candidates = [];
    for (const wallet of [...poolsOf.entries()].sort((x, y) => y[1] - x[1]).map(([w]) => ethers.getAddress(w)).slice(0, 60)) {
      const amounts = await Promise.all(range(count).map(pid => v931.userAmount(pid, wallet)));
      const free = await Promise.all(range(count).map(pid => v931.unlockedBalance(pid, wallet)));
      const staked = range(count).filter(pid => amounts[pid] > 0n);
      // Every position large enough to split, unlocked, and in an open pool.
      if (staked.length < 2 || !staked.every(pid => amounts[pid] >= ONE && free[pid] === amounts[pid] && open.includes(pid))) continue;
      candidates.push({ wallet, amounts, pids: staked, optedIn: (await v931.autoClaimPreference(wallet))[0] });
      if (candidates.length >= 12) break;
    }
    expect(candidates.length, "live multi-pool stakers with unlocked stake").to.be.greaterThan(1);
    const mixed = candidates.find(x => x.pids.length >= 3 && x.pids.length < open.length) ?? candidates.find(x => x.pids.length < open.length) ?? candidates[0];
    const leaver = candidates.find(x => x !== mixed && x.optedIn) ?? candidates.find(x => x !== mixed);
    const mixedSigner = await signerOf(mixed.wallet), leaverSigner = await signerOf(leaver.wallet);
    evidence.actors = { mixed: { wallet: mixed.wallet, pools: mixed.pids }, leaver: { wallet: leaver.wallet, pools: leaver.pids, optedInOnMainnet: leaver.optedIn } };

    // ---- A pool pointed at a staker BEFORE the upgrade: what the release check is for ----
    evidence.poolPointedAtAStakerBeforeTheUpgrade = await aside(async () => {
      const pid = mixed.pids[0], staker = mixed.wallet, amount = mixed.amounts[pid];
      await (await v931.connect(owner).updateCharityWallet(pid, staker)).wait(); // V9.3.1 allows it
      const refused = await refusal(assertNonprofitPositions(ethers.provider));
      expect(refused, "the release check must refuse this state").to.include(`pool ${pid}:`);
      await throughTimelock(buildBatch({ lensImpl: lensImpl.target, stakingImpl: stakingImpl.target }), "v932-fork-december-pointed");
      expect(await v932.version()).to.equal("9.3.2");
      // V9.3.2 does not move the staker's position, and the staker can still leave.
      await expect(v932.connect(owner).migrateBootstrap(pid, staker, spare.address)).to.be.revertedWithCustomError(v932, "NotBootstrap");
      await (await v932.connect(mixedSigner).withdraw(pid, 1n)).wait();
      expect(await v932.userAmount(pid, staker)).to.equal(amount - 1n);
      // The limit of the first candidate is closed: the Safe has no way to lock the position (setLockedAmount is
      // gone from the build), so it never becomes movable, and the staker leaves in full.
      expect(v932.interface.getFunction("setLockedAmount")).to.equal(null);
      const lock = new ethers.Interface(["function setLockedAmount(uint256,address,uint256)"]).encodeFunctionData("setLockedAmount", [pid, staker, amount - 1n]);
      await expect(safe.sendTransaction({ to: STAKING_PROXY, data: lock })).to.be.reverted;
      await expect(v932.connect(safe).charityFundBootstrap(pid, 1n, staker)).to.be.revertedWith("charity self-stake disabled");
      expect(await v932.lockedAmount(pid, staker)).to.equal(0n);
      await expect(v932.connect(owner).migrateBootstrap(pid, staker, spare.address)).to.be.revertedWithCustomError(v932, "NotBootstrap");
      await (await v932.connect(mixedSigner).withdraw(pid, amount - 1n)).wait();
      expect([await v932.userAmount(pid, staker), await v932.userAmount(pid, spare.address)]).to.deep.equal([0n, 0n]);
      return { pool: pid, releaseCheckRefused: true, notMovedOnV932: true, stakerCouldStillWithdraw: true, theSafeCannotLockIt: true, neverMovable: true, stakerLeftInFull: true };
    });

    // ---- The upgrade, through the Safe and the Timelock ----
    await throughTimelock(buildBatch({ lensImpl: lensImpl.target, stakingImpl: stakingImpl.target }), "v932-fork-december-changes");
    expect(await v932.version()).to.equal("9.3.2");
    expect(await upgrades.erc1967.getImplementationAddress(STAKING_PROXY)).to.equal(stakingImpl.target);
    await assertNonprofitPositions(ethers.provider);
    for (const actor of [mixedSigner, leaverSigner]) await (await token.connect(actor).approve(STAKING_PROXY, ethers.MaxUint256)).wait();
    await (await v932.connect(outsider).syncStakedPools([mixed.wallet, leaver.wallet])).wait();
    const shut = await Promise.all(range(count).map(pid => v932.poolRemoved(pid)));

    // Everything the contract and the token record for these wallets and every pool.
    async function fingerprint(wallets) {
      const out = { global: {}, pools: [], wallets: {} };
      out.global = {
        globalTotalStaked: await v932.globalTotalStaked(), uniqueStakersGlobal: await v932.uniqueStakersGlobal(),
        supply: await token.totalSupply(), held: await token.balanceOf(STAKING_PROXY), treasury: await token.balanceOf(treasury),
        fund: await token.balanceOf(fund), autoClaimWallets: await v932.autoClaimWalletCount(),
      };
      out.pools = await Promise.all(range(count).map(async pid => {
        const info = await v932.getPoolInfo(pid);
        return {
          wallet: info[0], totalStaked: info[1], acc: await v932.accRewardPerShare(pid), last: await v932.lastRewardTime(pid),
          stakers: await v932.uniqueStakersByPool(pid), deposited: await v932.totalDepositedByPool(pid), withdrawn: await v932.totalWithdrawnByPool(pid),
          nonprofitMinted: await v932.totalCharityMintedByPool(pid), nonprofitBalance: await token.balanceOf(info[0]),
          shutDown: await v932.poolRemoved(pid), removed: await v932.poolFullyRemoved(pid),
        };
      }));
      for (const wallet of wallets) {
        out.wallets[wallet] = {
          balance: await token.balanceOf(wallet), allowance: await token.allowance(wallet, STAKING_PROXY), activePools: await v932.activePoolCount(wallet),
          since: await v932.stakedSince(wallet), seconds: await v932.cumulativeStakeSeconds(wallet), deposited: await v932.totalDepositedByUser(wallet),
          withdrawn: await v932.totalWithdrawnByUser(wallet), staked: await v932.totalStakedByUser(wallet), claimed: await v932.totalClaimedByUser(wallet),
          contributed: await v932.totalCharityContributedByUser(wallet), checkpoints: await v932.checkpointCount(wallet),
          record: Array.from(await v932.stakedPools(wallet, 0)), autoClaim: Array.from(await v932.autoClaimPreference(wallet)),
          pools: await Promise.all(range(count).map(async pid => [await v932.userAmount(pid, wallet), await v932.userRewardDebt(pid, wallet),
            await v932.lockedAmount(pid, wallet), await v932.charityContributedByUserInPool(pid, wallet), await v932.unlockedBalance(pid, wallet),
            await v932.lastAutoClaimMonth(pid, wallet)])),
        };
      }
      return plain(out);
    }
    async function oneBlock(at, calls) {
      await network.provider.send("evm_setAutomine", [false]);
      const txs = [];
      try {
        for (const send of calls) txs.push(await send());
        await network.provider.send("evm_mine", [at]);
      } finally { await network.provider.send("evm_setAutomine", [true]); }
      const receipts = await Promise.all(txs.map(tx => tx.wait()));
      for (const receipt of receipts) expect(receipt.status).to.equal(1);
      expect(new Set(receipts.map(receipt => receipt.blockNumber)).size, "all in one block").to.equal(1);
      return receipts;
    }
    const logsOf = receipts => receipts.flatMap(receipt => receipt.logs.map(log => [log.address, [...log.topics], log.data]));
    const gasOf = receipts => Number(receipts.reduce((sum, receipt) => sum + receipt.gasUsed, 0n));
    const SINGLE = { gasLimit: 1_200_000 }, WHOLE = { gasLimit: 16_777_216 };
    // The single-pool calls in one block, then, from the same state at the same time, one
    // adjustStakes call: same state, same voting power at that block, same events in order.
    // Leaves the chain as the adjustStakes call left it.
    async function sameAsSingles(signer, entries) {
      const wallet = signer.address, v = v932.connect(signer);
      const at = Number((await ethers.provider.getBlock("latest")).timestamp) + 3600;
      const snap = await network.provider.send("evm_snapshot");
      const singles = await oneBlock(at, entries.map(([pid, change]) => () => change < 0n ? v.withdraw(pid, -change, SINGLE) : v.deposit(pid, change, SINGLE)));
      await network.provider.send("evm_mine");
      const stateSingles = await fingerprint([wallet]), votesSingles = await v932.getPastVotingPower(wallet, singles[0].blockNumber);
      await network.provider.send("evm_revert", [snap]);
      const whole = await oneBlock(at, [() => v.adjustStakes(entries.map(e => e[0]), entries.map(e => e[1]), WHOLE)]);
      expect(whole[0].blockNumber).to.equal(singles[0].blockNumber);
      await network.provider.send("evm_mine");
      expect(await fingerprint([wallet]), "state after one call vs after the single calls").to.deep.equal(stateSingles);
      expect(await v932.getPastVotingPower(wallet, whole[0].blockNumber)).to.equal(votesSingles);
      expect(logsOf(whole)).to.deep.equal(logsOf(singles));
      expect(logsOf(whole).length).to.be.greaterThan(0);
      return { entries: entries.length, gasAsSingleCalls: gasOf(singles), gasAsOneCall: gasOf(whole) };
    }

    // ---- adjustStakes against the same single calls, for live stakers ----
    const [a, b, c] = mixed.pids;
    const fresh = range(count).find(pid => mixed.amounts[pid] === 0n && !shut[pid]);
    const halfA = mixed.amounts[a] / 2n, allB = mixed.amounts[b], part = halfA / 4n;
    const mixedEntries = [[a, -halfA], [b, -allB]];           // a partial exit and a full exit, both paying rewards
    if (fresh !== undefined) mixedEntries.push([fresh, part]); // a first stake in another pool, paid for by the exits
    if (c !== undefined) mixedEntries.push([c, part]);         // a top-up that pays a reward
    mixedEntries.push([b, allB / 2n], [b, -(allB / 2n)], [b, allB / 4n]); // back into the pool just left, out, and in again
    evidence.adjustStakes = {};
    evidence.adjustStakes.mixedMoveForALiveStaker = await aside(() => sameAsSingles(mixedSigner, mixedEntries));
    evidence.adjustStakes.mixedMoveForALiveStaker.firstStakeInAnotherPool = fresh !== undefined;

    // A list whose last entry cannot be carried out changes nothing.
    await aside(async () => {
      const untouched = await fingerprint([mixed.wallet]);
      const bad = [...mixedEntries, [a, -mixed.amounts[a]]]; // more than is left in that pool by then
      await expect(v932.connect(mixedSigner).adjustStakes(bad.map(e => e[0]), bad.map(e => e[1]), WHOLE)).to.be.reverted;
      expect(await fingerprint([mixed.wallet])).to.deep.equal(untouched);
    });
    evidence.adjustStakes.failingLastEntryChangesNothing = true;

    // An opted-in wallet whose monthly claim is done: it leaves every pool (its staking period
    // ends), comes back into one, leaves and comes back again.
    evidence.adjustStakes.optedInWalletLeavesEveryPoolAndReturns = await aside(async () => {
      if (!(await v932.autoClaimPreference(leaver.wallet))[0]) await (await v932.connect(leaverSigner).setAutoClaimEnabled(true)).wait();
      const [, nonce] = await v932.autoClaimPreference(leaver.wallet);
      const month = await v932.currentAutoClaimMonth();
      const claimed = async () => (await Promise.all(leaver.pids.map(pid => v932.lastAutoClaimMonth(pid, leaver.wallet)))).every(m => m === month);
      const alreadyClaimedOnMainnet = await claimed();
      if (!alreadyClaimedOnMainnet) await (await v932.connect(executor).autoClaimFor(leaver.pids, leaver.wallet, month, nonce)).wait();
      expect(await claimed(), "the month's claim is recorded for every pool").to.equal(true);
      const first = leaver.pids[0], stake = leaver.amounts[first];
      const entries = [...leaver.pids.map(pid => [pid, -leaver.amounts[pid]]), [first, stake / 2n], [first, -(stake / 2n)], [first, stake / 4n]];
      const result = await sameAsSingles(leaverSigner, entries);
      expect(await v932.activePoolCount(leaver.wallet)).to.equal(1n);
      expect(Array.from(await v932.stakedPools(leaver.wallet, 0))).to.deep.equal([true, 1n << BigInt(first)]);
      const [seenPools, fromRecord] = await lens.getStakedPools(leaver.wallet);
      expect([Array.from(seenPools).map(Number), fromRecord]).to.deep.equal([[first], true]);
      expect(Array.from(await v932.autoClaimPreference(leaver.wallet))).to.deep.equal([true, nonce]);
      if (await v932.currentAutoClaimMonth() === month) {
        expect(await v932.lastAutoClaimMonth(first, leaver.wallet)).to.equal(month);
        await expect(v932.connect(executor).autoClaimFor([first], leaver.wallet, month, nonce)).to.be.revertedWithCustomError(v932, "NoClaimableRewards");
      }
      return { ...result, pools: leaver.pids.length, monthlyClaimAlreadyMadeOnMainnet: alreadyClaimedOnMainnet };
    });

    // A nonprofit's own wallet: its starter stake stays locked and it cannot add to it. The only
    // wallets still without a voting checkpoint are nonprofit wallets, so that first-use path
    // cannot be reached through adjustStakes on live state.
    const noCheckpoint = [];
    for (const pid of open) if (await v932.checkpointCount(poolWallets[pid]) === 0n) noCheckpoint.push(pid);
    for (const pid of [...new Set([open[0], ...noCheckpoint])]) {
      const nonprofit = await signerOf(poolWallets[pid]);
      await expect(v932.connect(nonprofit).adjustStakes([pid], [-1n], WHOLE)).to.be.reverted;
      await expect(v932.connect(nonprofit).adjustStakes([pid], [1n], WHOLE)).to.be.revertedWith("charity self-stake disabled");
      expect(await v932.userAmount(pid, poolWallets[pid])).to.equal(STARTER_STAKE);
    }
    evidence.adjustStakes.nonprofitWalletCannotUnstakeOrAdd = true;
    evidence.adjustStakes.nonprofitWalletsWithoutVotingCheckpoint = noCheckpoint.map(pid => poolWallets[pid]);

    // A pool that is shut down: no new stake, and leaving it works as a single withdrawal does.
    evidence.adjustStakes.shutDownPool = await aside(async () => {
      await (await v932.connect(owner).shutdownPool(a)).wait();
      await expect(v932.connect(mixedSigner).adjustStakes([b, a], [-1n, 1n], WHOLE)).to.be.revertedWith("Pool shutdown");
      return sameAsSingles(mixedSigner, [[a, -mixed.amounts[a]], [b, -1n]]);
    });

    // ---- The wallet-change rules, asked of the contract by its owner ----
    await expect(v932.connect(owner).updateCharityWallet(a, mixed.wallet)).to.be.revertedWithCustomError(v932, "WalletStaked");
    await expect(v932.connect(owner).migrateBootstrap(a, poolWallets[a], mixed.wallet)).to.be.revertedWith("newNonprofit already staked");
    await expect(v932.connect(owner).migrateBootstrap(a, mixed.wallet, spare.address)).to.be.revertedWith("oldNonprofit not pool charity");
    evidence.walletChangeRules = { stakerCannotBeMadeAPoolsNonprofitWallet: true, stakersPositionCannotBeMoved: true };

    // A pool whose wallet holds its starter stake changes wallet through migrateBootstrap only (25 December
    // 2026): the standalone change is refused for every such pool on mainnet, whoever the new wallet is.
    const seeded = [];
    for (const pid of range(count)) {
      if (await v932.userAmount(pid, poolWallets[pid]) === 0n) continue;
      await expect(v932.connect(owner).updateCharityWallet(pid, spare.address)).to.be.revertedWithCustomError(v932, "WalletStaked");
      seeded.push(pid);
    }
    expect(seeded.length).to.be.greaterThan(0);
    evidence.walletChangeRules.standaloneChangeRefusedForSeededPools = seeded;
    // A deployed build that is not the reviewed one is told apart: the live V9.3.1 implementation is not it.
    expect(await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", STAKING_BASELINE))).to.include("not the reviewed build");

    // A pool that holds no starter stake yet can still change wallet, by the generator's two calls, and
    // cannot any more once it is seeded.
    evidence.walletChangeRules.poolNotYetSeeded = await aside(async () => {
      await (await v932.connect(owner).addPool(outsider.address)).wait();
      const pid = count, next = deployer.address;
      expect(Number(await v932.poolLength())).to.equal(count + 1);
      await (await v932.connect(owner).updateCharityWallet(pid, spare.address)).wait();
      expect((await v932.getPoolInfo(pid))[0]).to.equal(spare.address);
      // Nobody can give the pool's current wallet a stake; anyone can give the next wallet one wei.
      await expect(v932.connect(mixedSigner).depositFor(pid, 1n, spare.address)).to.be.revertedWith("charity self-stake disabled");
      await (await v932.connect(mixedSigner).depositFor(pid, 1n, next)).wait();
      await expect(v932.connect(owner).updateCharityWallet(pid, next)).to.be.revertedWithCustomError(v932, "WalletStaked");
      const calls = updateWalletCalls({ staking: STAKING_PROXY, pid, newWallet: next });
      const receipt = await throughTimelock({ targets: calls.map(c => c.target), calldatas: calls.map(c => c.calldata) }, "v932-fork-wallet-change-before-seeding");
      expect((await v932.getPoolInfo(pid))[0]).to.equal(next);
      expect(await v932.userAmount(pid, next)).to.equal(0n);
      // Seeded by the Safe (a small locked stake stands for the starter stake here): the pointer alone no longer moves.
      await (await token.connect(mixedSigner).transfer(OPERATOR_SAFE, 1000n)).wait();
      await (await token.connect(safe).approve(STAKING_PROXY, 1000n)).wait();
      await (await v932.connect(safe).charityFundBootstrap(pid, 1000n, next)).wait();
      expect([await v932.userAmount(pid, next), await v932.lockedAmount(pid, next)]).to.deep.equal([1000n, 1000n]);
      await expect(v932.connect(owner).updateCharityWallet(pid, spare.address)).to.be.revertedWithCustomError(v932, "WalletStaked");
      await (await v932.connect(owner).migrateBootstrap(pid, next, spare.address)).wait();
      expect([(await v932.getPoolInfo(pid))[0], await v932.userAmount(pid, spare.address), await v932.lockedAmount(pid, spare.address), await v932.userAmount(pid, next)])
        .to.deep.equal([spare.address, 1000n, 1000n, 0n]);
      return { pid, changedBeforeSeeding: true, oneWeiForTheNextWalletDoesNotStopTheTwoCallOperation: true, refusedOnceSeeded: true, movedByMigrateBootstrap: true, gasToExecute: Number(receipt.gasUsed) };
    });

    // ---- Approved procedure 1: the four-call wallet migration, to a wallet that stakes in the pool ----
    // The calls and their order are those of the nonprofit portal (lib/migration/chain.ts) and of
    // runbooks/charity_wallet_runbook.md.
    const iface = v932.interface, extendIface = extend.interface;
    evidence.walletMigration = await aside(async () => {
      const pid = a, oldWallet = poolWallets[pid], newWallet = mixed.wallet, ownStake = mixed.amounts[pid];
      const was = {
        debt: await v932.userRewardDebt(pid, oldWallet), pool: (await v932.getPoolInfo(pid))[1], global: await v932.globalTotalStaked(),
        tokens: await token.balanceOf(newWallet), newTotal: await v932.totalStakedByUser(newWallet), oldTotal: await v932.totalStakedByUser(oldWallet),
      };
      expect(await extend.approvedNonprofit(oldWallet)).to.equal(true);
      const receipt = await throughTimelock({
        targets: [STAKING_PROXY, STAKING_PROXY, fund, fund],
        calldatas: [
          iface.encodeFunctionData("forceExitUserToSelf", [pid, newWallet, true]),
          iface.encodeFunctionData("migrateBootstrap", [pid, oldWallet, newWallet]),
          extendIface.encodeFunctionData("setApprovedNonprofit", [newWallet, true]),
          extendIface.encodeFunctionData("setApprovedNonprofit", [oldWallet, false]),
        ],
      }, "v932-fork-december-wallet-migration");
      expect((await v932.getPoolInfo(pid))[0]).to.equal(newWallet);
      expect([await v932.userAmount(pid, newWallet), await v932.lockedAmount(pid, newWallet)]).to.deep.equal([STARTER_STAKE, STARTER_STAKE]);
      expect([await v932.userAmount(pid, oldWallet), await v932.lockedAmount(pid, oldWallet)]).to.deep.equal([0n, 0n]);
      expect(await v932.userRewardDebt(pid, newWallet)).to.equal(was.debt);
      // The new wallet's own stake went back to it; only that stake left the pool.
      expect(await token.balanceOf(newWallet)).to.be.at.least(was.tokens + ownStake);
      expect((await v932.getPoolInfo(pid))[1]).to.equal(was.pool - ownStake);
      expect(await v932.globalTotalStaked()).to.equal(was.global - ownStake);
      expect(await v932.totalStakedByUser(newWallet)).to.equal(was.newTotal - ownStake + STARTER_STAKE);
      expect(await v932.totalStakedByUser(oldWallet)).to.equal(was.oldTotal - STARTER_STAKE);
      expect([await extend.approvedNonprofit(newWallet), await extend.approvedNonprofit(oldWallet)]).to.deep.equal([true, false]);
      const [seenPools] = await lens.getStakedPools(newWallet);
      expect(Array.from(seenPools).map(Number)).to.include(pid);
      // The moved starter stake is as locked at the new wallet as it was at the old one.
      await expect(v932.connect(mixedSigner).adjustStakes([pid], [-1n], WHOLE)).to.be.reverted;
      // The release check knows the registered wallets: it refuses until the registry is updated.
      expect(await refusal(assertNonprofitPositions(ethers.provider)), "an unregistered wallet change is refused").to.include(`pool ${pid}:`);
      const registry = before.map(row => ({ pid: row.pid, wallet: row.pid === pid ? newWallet : row.wallet }));
      await assertNonprofitPositions(ethers.provider, { registry });
      return { pool: pid, newWalletHeldAStakeInThePool: true, gasToExecute: Number(receipt.gasUsed) };
    });

    // ---- Approved procedure 2: closing a pool and returning its starter stake ----
    // The batch of scripts/governance/gen_safe_returnSeed.js. Live pools have stakers, so the
    // batch that also removes the pool must be refused, and the one without removal must work.
    evidence.starterStakeReturn = await aside(async () => {
      const pid = open.find(p => p !== a && p !== b) ?? open[0], nonprofit = poolWallets[pid];
      const batch = options => {
        const calls = buildCalls({ staking: STAKING_PROXY, extend: fund, pid, nonprofit, reserve: OPERATOR_SAFE, ...options });
        return { targets: calls.map(call => call.target), calldatas: calls.map(call => call.calldata) };
      };
      await throughTimelock({ targets: [STAKING_PROXY], calldatas: [iface.encodeFunctionData("shutdownPool", [pid])] }, "v932-fork-december-shutdown");
      expect(batch().targets.length).to.equal(6);
      await throughTimelock(batch(), "v932-fork-december-seed-return-all", "Pool not empty");
      expect(await v932.userAmount(pid, nonprofit)).to.equal(STARTER_STAKE);
      const was = { reserve: await token.balanceOf(OPERATOR_SAFE), reserveStake: await v932.userAmount(pid, OPERATOR_SAFE), pool: (await v932.getPoolInfo(pid))[1], global: await v932.globalTotalStaked() };
      const receipt = await throughTimelock(batch({ remove: false }), "v932-fork-december-seed-return");
      expect((await v932.getPoolInfo(pid))[0]).to.equal(OPERATOR_SAFE);
      expect([await v932.userAmount(pid, nonprofit), await v932.lockedAmount(pid, nonprofit)]).to.deep.equal([0n, 0n]);
      expect([await v932.userAmount(pid, OPERATOR_SAFE), await v932.lockedAmount(pid, OPERATOR_SAFE)]).to.deep.equal([0n, 0n]);
      expect(await token.balanceOf(OPERATOR_SAFE)).to.be.at.least(was.reserve + STARTER_STAKE + was.reserveStake);
      expect((await v932.getPoolInfo(pid))[1]).to.equal(was.pool - STARTER_STAKE - was.reserveStake);
      expect(await v932.globalTotalStaked()).to.equal(was.global - STARTER_STAKE - was.reserveStake);
      expect([await v932.poolRemoved(pid), await v932.poolFullyRemoved(pid)]).to.deep.equal([true, false]);
      expect(await extend.approvedNonprofit(nonprofit)).to.equal(false);
      const rows = await assertNonprofitPositions(ethers.provider); // a known state for the release check
      expect(rows[pid].state).to.equal("shut down, starter stake returned");
      return { pool: pid, removalRefusedWhileStakersRemain: true, starterStakeReturnedToTheSafe: true, gasToExecute: Number(receipt.gasUsed) };
    });

    // ---- The bound on a phase's rate, against the live schedule ----
    const phases = [];
    for (let i = 0; ; i++) {
      try { const phase = await v932.phases(i); phases.push({ start: Number(phase.start), end: Number(phase.end), bps: Number(phase.bps) }); } catch { break; }
    }
    expect(phases.length).to.be.greaterThan(0);
    expect(Math.max(...phases.map(phase => phase.bps)), "no live phase is above the bound").to.be.at.most(1000);
    const last = phases[phases.length - 1].end, year = 365 * 86400;
    await expect(v932.connect(owner).addPhase(last, last + year, 1001)).to.be.revertedWithCustomError(v932, "BpsTooHigh");
    await expect(v932.connect(owner).addPhase(last - 1, last + year, 1000)).to.be.revertedWith("Must be contiguous");
    await aside(async () => {
      await (await v932.connect(owner).addPhase(last, last + year, 1000)).wait();
      await (await v932.connect(owner).addPhase(last + year, last + 2 * year, 0)).wait();
    });
    evidence.phaseBound = { livePhases: phases, refusedAbove1000: true, accepted1000AndZero: true };

    const file = path.resolve(__dirname, "../../governance-operations/upcoming/v932-fork-rehearsal.json");
    const result = JSON.parse(fs.readFileSync(file, "utf8"));
    result.changesOf24December = evidence;
    fs.writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
    console.log(`      24 December changes ${JSON.stringify(evidence.adjustStakes)}`);
  });
});
