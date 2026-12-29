"use strict";
// Single definition of the V9.3.2 release operation, shared by the Safe JSON generator
// (prepare_v932_upgrade.js) and the mainnet-fork rehearsal (test/V932ReleaseFork.test.js),
// so the rehearsal executes exactly the calldata that will be signed.
const { ethers } = require("ethers");
const { execFileSync } = require("child_process");
const path = require("path");

const STAKING_PROXY = "0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2";
const STAKING_BASELINE = "0x416dfFfDc4245a9f4C38f05d203AEcaC5E24908f"; // V9.3.1, verified
const LENS_PROXY = "0x2ae4df523040c0245a6F84342E4B06850c5bdb9b";
const LENS_BASELINE = "0x361790d0be4e3b961f02cf1873c36e927c5ebe5d";
const TIMELOCK = "0x86396526286769ace21982E798Df5eef2389f51c";
const OPERATOR_SAFE = "0x066e2FABb036deab7DC58bAde428F819AC3542DD";
const AUTOCLAIM_EXECUTOR = "0x8cc01b1EA8a1Bb480456AEF2B91B7cBA81A21d27";

// The reviewed builds: what a compile of the reviewed source with the reviewed compiler settings
// yields. runtimeHash is keccak256 of the compiled runtime code with the UUPS self-address
// immutable left at zero (the artifact's deployedBytecode); immutables are the byte positions
// of that address in the code. A deployed implementation carries its own address there, so its
// code hash differs by address: zero those positions and it must hash to runtimeHash again.
// Every release action checks the local build and the deployed implementations against these
// values, so a file can only be issued for the build that was reviewed and rehearsed.
// Change a value here only together with a new review and a new fork rehearsal.
//
// The compiler ends the code with a hash of the source text (the metadata), comments and line
// endings included. .gitattributes checks every Solidity file out with LF, so runtimeHash
// follows from the commit alone, on any machine. codeHash is the same code without that
// metadata: when only it matches, the logic is the reviewed logic but the source text is not
// the reviewed text, and the build is still refused.
const CANDIDATES = {
  OBNStakingPoolsV932: {
    runtimeHash: "0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903",
    codeHash: "0x230363f418766fa4e0bebb96c6ec78cd77436441d0dc134e4f385cc22416937d", bytes: 22557, immutables: [5709, 13845],
  },
  OBNStakingLens: {
    runtimeHash: "0x7643fc1c84c2bb383a47041088579c4ceb4a91eab97a96e2c728d8171cbc29dd",
    codeHash: "0xe5143b775c990e8bd21315638dffa69d7d7a098fbd727ed0c6ad2190f4664f43", bytes: 10184, immutables: [2745, 6866],
  },
};

function candidate(name) {
  const pin = CANDIDATES[name];
  if (!pin) throw new Error(`No reviewed build is recorded for ${name}`);
  return pin;
}

// Runtime code without the compiler's metadata (its last two bytes give the metadata's length).
function stripMetadata(code) {
  const length = parseInt(code.slice(-4), 16);
  return code.slice(0, code.length - (length + 2) * 2);
}
const sameLogic = (code, pin) => (code.length - 2) / 2 === pin.bytes && ethers.keccak256(stripMetadata(code)) === pin.codeHash;
const TEXT_DIFFERS = "Its executable code is the reviewed code; only the source text differs (a comment or the line endings).";

// Refuses unless the local compile of `name` is the reviewed build.
async function assertCandidateBuild(hre, name) {
  const pin = candidate(name);
  const artifact = await hre.artifacts.readArtifact(name);
  const build = await hre.artifacts.getBuildInfo(`${artifact.sourceName}:${artifact.contractName}`);
  const refs = Object.values(build.output.contracts[artifact.sourceName][artifact.contractName].evm.deployedBytecode.immutableReferences).flat();
  const found = {
    runtimeHash: ethers.keccak256(artifact.deployedBytecode), bytes: (artifact.deployedBytecode.length - 2) / 2,
    immutables: refs.map(ref => ref.start).sort((a, b) => a - b),
  };
  if (refs.some(ref => ref.length !== 32) || JSON.stringify(found) !== JSON.stringify({ runtimeHash: pin.runtimeHash, bytes: pin.bytes, immutables: pin.immutables })) {
    throw new Error(`The local build of ${name} is not the reviewed build.\n  reviewed: ${pin.runtimeHash} (${pin.bytes} bytes)\n  local:    ${found.runtimeHash} (${found.bytes} bytes)\n` +
      (sameLogic(artifact.deployedBytecode, pin) ? TEXT_DIFFERS + "\n" : "") +
      "Check out the reviewed commit, compile from clean, and issue nothing from any other build.");
  }
  return pin;
}

// Refuses unless the code at `address` is the reviewed build of `name`, deployed at that address.
async function assertCandidateDeployed(provider, name, address, { blockTag } = {}) {
  const pin = candidate(name);
  let code = (await provider.getCode(address, blockTag)).toLowerCase();
  const self = address.slice(2).toLowerCase().padStart(64, "0");
  for (const start of pin.immutables) {
    const offset = 2 + start * 2;
    if (code.slice(offset, offset + 64) !== self) throw new Error(`${name} at ${address} is not the reviewed build (its self-address is not where the reviewed build keeps it)`);
    code = code.slice(0, offset) + "0".repeat(64) + code.slice(offset + 64);
  }
  if ((code.length - 2) / 2 !== pin.bytes || ethers.keccak256(code) !== pin.runtimeHash) {
    throw new Error(`${name} at ${address} is not the reviewed build ${pin.runtimeHash}${sameLogic(code, pin) ? ". " + TEXT_DIFFERS : ""}`);
  }
  return pin;
}

// Include new release sources, such as a required recovery helper that has never
// been staged. A clean diff of tracked files alone misses those dependencies.
function assertCommittedSource() {
  const cwd = path.join(__dirname, "..", "..");
  const git = args => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const changed = git(["status", "--porcelain", "--untracked-files=all", "--", "contracts", "scripts/governance", "hardhat.config.js"]);
  if (changed) throw new Error(`Uncommitted changes in the release sources; commit or discard them first:\n${changed}`);
  return git(["rev-parse", "HEAD"]);
}

const upgradeIface = new ethers.Interface([
  "function upgradeToAndCall(address newImplementation, bytes data) payable",
  "function initializeV932()",
  "function reactivateV932()",
  "function setVersion(string newVersion)",
]);

// Both run atomically in one executeBatch. V9.3.2 keeps charityAccrued() (always zero), so
// the V9.3.1-era Lens also works against it and the order is no longer a safety requirement.
function buildBatch({ lensImpl, stakingImpl }) {
  return {
    targets: [LENS_PROXY, STAKING_PROXY],
    calldatas: [
      upgradeIface.encodeFunctionData("upgradeToAndCall", [lensImpl, "0x"]),
      upgradeIface.encodeFunctionData("upgradeToAndCall", [stakingImpl, upgradeIface.encodeFunctionData("initializeV932")]),
    ],
  };
}

// Rollback to V9.3.1. The upgrade's call data resets the version string, which V9.3.1's own
// initializer can no longer do: the claim worker picks its code path from that string, and
// "9.3.2" on V9.3.1 code stops every run. Leaving V9.3.2 also suspends its auto-claim month
// (see _authorizeUpgrade), so a later return must reactivate. The Lens is rolled back only
// when asked: the V9.3.2 Lens works against both staking versions.
const rollbackData = upgradeIface.encodeFunctionData("setVersion", ["9.3.1"]);
function buildRollbackBatch({ lens = false } = {}) {
  const batch = {
    targets: [STAKING_PROXY],
    calldatas: [upgradeIface.encodeFunctionData("upgradeToAndCall", [STAKING_BASELINE, rollbackData])],
  };
  if (lens) {
    batch.targets.push(LENS_PROXY);
    batch.calldatas.push(upgradeIface.encodeFunctionData("upgradeToAndCall", [LENS_BASELINE, "0x"]));
  }
  return batch;
}

// Return to V9.3.2 after a rollback. initializeV932() cannot run twice; reactivateV932()
// restores the version string and records the month, so auto-claims V9.3.1 made in the
// month of the return stay binding. Pass lensImpl only if the Lens was rolled back too.
const returnData = upgradeIface.encodeFunctionData("reactivateV932");
function buildReturnBatch({ stakingImpl, lensImpl }) {
  const batch = { targets: [], calldatas: [] };
  if (lensImpl) {
    batch.targets.push(LENS_PROXY);
    batch.calldatas.push(upgradeIface.encodeFunctionData("upgradeToAndCall", [lensImpl, "0x"]));
  }
  batch.targets.push(STAKING_PROXY);
  batch.calldatas.push(upgradeIface.encodeFunctionData("upgradeToAndCall", [stakingImpl, returnData]));
  return batch;
}

// Only the Operator Safe may execute Timelock operations (the owner's standing rule, on chain
// since 10 December 2026; see runbooks/timelock_executor_runbook.md). Every release action
// checks it before it validates, prints or writes anything, so no file is issued while a
// ready operation could be executed by another account at a moment nobody chose.
async function assertSafeOnlyExecutor(provider) {
  const timelock = new ethers.Contract(TIMELOCK, ["function hasRole(bytes32,address) view returns (bool)"], provider);
  const role = ethers.id("EXECUTOR_ROLE");
  if (await timelock.hasRole(role, ethers.ZeroAddress)) throw new Error("The Timelock executor role is open to any account; restrict it to the Operator Safe first");
  if (!await timelock.hasRole(role, OPERATOR_SAFE)) throw new Error("The Operator Safe does not hold the Timelock executor role");
}

// The starter stake every nonprofit pool is opened with, locked in full at the nonprofit's wallet.
const STARTER_STAKE = ethers.parseEther("1000000");

// What sits at each pool's nonprofit wallet, in its own pool. V9.3.2 lets migrateBootstrap move
// only a position that is locked in full, and lets no staking wallet become a pool's nonprofit
// wallet. Neither rule can see how a position that already sits at a nonprofit wallet got
// there. So before V9.3.2 goes live, at the upgrade and at a return from a rollback, every pool
// must be in one of three known states:
//   open         registered wallet, exactly the starter stake, locked in full
//   shut down    the same (the closure has not returned the starter stake yet), or the pool's
//                wallet is the Operator Safe with nothing staked (the seed-return batch ran
//                without removal, gen_safe_returnSeed.js)
//   removed      nothing staked and nothing locked at the pool's wallet
// `registry` is scripts/governance/nonprofits.js unless given: [{ pid, wallet }].
// Every read is made at one block (the latest when none is given), returned as `rows.block`:
// the rows describe one state of the chain, not a mix of several.
async function nonprofitPositions(provider, { registry, blockTag } = {}) {
  const expected = registry ?? require("./nonprofits").NONPROFITS;
  if (blockTag === undefined) blockTag = await provider.getBlockNumber();
  const staking = new ethers.Contract(STAKING_PROXY, [
    "function poolLength() view returns (uint256)", "function getPoolInfo(uint256) view returns (address,uint256)",
    "function userAmount(uint256,address) view returns (uint256)", "function lockedAmount(uint256,address) view returns (uint256)",
    "function poolRemoved(uint256) view returns (bool)", "function poolFullyRemoved(uint256) view returns (bool)",
  ], provider);
  const at = { blockTag };
  const count = Number(await staking.poolLength(at));
  const rows = [];
  rows.block = blockTag;
  for (let pid = 0; pid < count; pid++) {
    const [wallet] = await staking.getPoolInfo(pid, at);
    const [staked, locked, shutDown, removed] = await Promise.all([
      staking.userAmount(pid, wallet, at), staking.lockedAmount(pid, wallet, at), staking.poolRemoved(pid, at), staking.poolFullyRemoved(pid, at),
    ]);
    const registered = expected.find(n => Number(n.pid) === pid)?.wallet;
    const problems = [];
    const seedReturned = shutDown && wallet.toLowerCase() === OPERATOR_SAFE.toLowerCase();
    if (removed || seedReturned) {
      if (staked !== 0n || locked !== 0n) problems.push(`${removed ? "removed" : "starter stake returned"}, but its wallet ${wallet} still holds ${ethers.formatEther(staked)} OBN (${ethers.formatEther(locked)} locked)`);
    } else {
      if (!registered) problems.push(`no registered nonprofit wallet for this pool (wallet on chain: ${wallet})`);
      else if (registered.toLowerCase() !== wallet.toLowerCase()) problems.push(`nonprofit wallet on chain is ${wallet}, the registered wallet is ${registered}`);
      if (staked !== STARTER_STAKE) problems.push(`its wallet holds ${ethers.formatEther(staked)} OBN, not the starter stake of 1,000,000`);
      if (locked !== staked) problems.push(`${ethers.formatEther(locked)} OBN of ${ethers.formatEther(staked)} is locked: the position is not locked in full`);
    }
    rows.push({ pid, wallet, state: removed ? "removed" : seedReturned ? "shut down, starter stake returned" : shutDown ? "shut down" : "open", staked, locked, problems });
  }
  return rows;
}

// Refuses unless every pool's nonprofit wallet holds its locked starter stake and nothing else.
async function assertNonprofitPositions(provider, options) {
  const rows = await nonprofitPositions(provider, options);
  const bad = rows.filter(row => row.problems.length);
  if (bad.length) {
    throw new Error("A nonprofit wallet does not hold exactly its locked starter stake. Find out why before going on:\n" +
      bad.map(row => `  pool ${row.pid}: ${row.problems.join("; ")}`).join("\n"));
  }
  return rows;
}

module.exports = {
  STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, TIMELOCK, OPERATOR_SAFE, AUTOCLAIM_EXECUTOR,
  buildBatch, buildRollbackBatch, buildReturnBatch, rollbackData, returnData, assertSafeOnlyExecutor,
  STARTER_STAKE, nonprofitPositions, assertNonprofitPositions,
  CANDIDATES, assertCandidateBuild, assertCandidateDeployed, assertCommittedSource, stripMetadata,
};
