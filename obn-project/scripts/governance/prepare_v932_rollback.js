"use strict";
// V9.3.2 rollback and return, as Timelock operations (24h delay each way).
//
// DIRECTION=rollback  staking proxy back to the V9.3.1 implementation:
//     upgradeToAndCall(<V9.3.1 impl>, setVersion("9.3.1"))
//   The version string must be reset in the same call: the claim worker picks its code path
//   from it. ROLLBACK_LENS=true also puts the Lens back; it is not needed, because the
//   V9.3.2 Lens works against both staking versions.
// DIRECTION=return    staking proxy to a V9.3.2 implementation again:
//     upgradeToAndCall(<V9.3.2 impl>, reactivateV932())
//   STAKING_V932_IMPL is required and must be the reviewed build recorded in v932_release.js,
//   as must the local build, from committed sources. LENS_V932_IMPL only if the Lens was
//   rolled back. The rollback itself does not require those candidates.
//   On return, REPAIR_FROM_BLOCK is the earliest rollback block since the last verified
//   repair. Keep it for check, schedule, execute and the post-return v932_register_wallets.js
//   run. The scan cannot identify an earlier omitted window or prove RPC completeness.
//
// ACTION=verify    read-only, no DIRECTION needed: reports the live version, both
//                  implementations and whether auto-claims are active. Run it after the
//                  release, a rollback or a return executes. It fails when the proxy runs
//                  V9.3.2 code that was not activated (auto-claims would all be refused), and
//                  when the live staking implementation is neither V9.3.1 nor the reviewed
//                  V9.3.2 build.
// ACTION=check     read-only preflight (default)
// ACTION=schedule  writes unsigned Safe JSON for Timelock.scheduleBatch
// ACTION=execute   checks readiness and the exact operation ID, writes executeBatch JSON
// Nothing here broadcasts or signs. Pause the claim worker (AUTOCLAIM_ENABLED=false) before
// scheduling either direction, and keep it paused until the runbook's steps are done.
const hre = require("hardhat");
const { scheduleMany, executeMany, computeOpId } = require("./timelock_batch_helper");
const addrs = require("./addresses");
const {
  STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, TIMELOCK, buildRollbackBatch, buildReturnBatch, assertSafeOnlyExecutor,
  assertNonprofitPositions, assertCandidateBuild, assertCandidateDeployed, assertCommittedSource, stripMetadata,
} = require("./v932_release");

const { checkRecoveryState, checkReturnHistory, checkSnapshot, checkReturnPhases, checkReturnQueue } =
  require("./v932_repair_history");

// Same comparison as prepare_v932_upgrade.js: deployed runtime code against the local build,
// substituting the UUPS self-address immutable. ignoreMetadata for the live V9.3.1
// implementation: it was compiled from a working file with mixed line endings that no checkout
// reproduces, and a rollback must not depend on one. Its executable code must match exactly.
async function matchCode(name, address, { ignoreMetadata = false, blockTag } = {}) {
  const artifact = await hre.artifacts.readArtifact(name);
  const build = await hre.artifacts.getBuildInfo(`${artifact.sourceName}:${artifact.contractName}`);
  const refs = build.output.contracts[artifact.sourceName][artifact.contractName].evm.deployedBytecode.immutableReferences;
  if (Object.keys(refs).length !== 1) throw new Error(`${name}: unexpected implementation immutables`);
  let expected = artifact.deployedBytecode.toLowerCase();
  for (const { start, length } of Object.values(refs).flat()) {
    if (length !== 32) throw new Error(`${name}: unexpected UUPS immutable width`);
    const offset = 2 + start * 2;
    expected = expected.slice(0, offset) + address.slice(2).toLowerCase().padStart(64, "0") + expected.slice(offset + 64);
  }
  let actual = (await hre.ethers.provider.getCode(address, blockTag)).toLowerCase();
  if (ignoreMetadata) { expected = stripMetadata(expected); actual = stripMetadata(actual); }
  if (actual !== expected) throw new Error(`${name} deployed bytecode mismatch at ${address}`);
}

function requireAddress(name) {
  const value = process.env[name];
  if (!hre.ethers.isAddress(value) || value === hre.ethers.ZeroAddress) throw new Error(`${name} is required`);
  return hre.ethers.getAddress(value);
}

async function main() {
  const { ethers, upgrades } = hre;
  const direction = process.env.DIRECTION;
  const action = process.env.ACTION || "check";
  if (!["verify", "check", "schedule", "execute"].includes(action)) throw new Error("Invalid ACTION");
  if (action !== "verify" && !["rollback", "return"].includes(direction)) throw new Error("DIRECTION must be rollback or return");
  if ((await ethers.provider.getNetwork()).chainId !== 8453n) throw new Error("Base mainnet required");
  if (addrs.STAKING_PROXY.toLowerCase() !== STAKING_PROXY.toLowerCase() || addrs.TIMELOCK.toLowerCase() !== TIMELOCK.toLowerCase()) {
    throw new Error("Unexpected address overrides");
  }

  await assertSafeOnlyExecutor(ethers.provider);

  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const staking = await ethers.getContractAt(["function version() view returns (string)", "function owner() view returns (address)"], STAKING_PROXY);
  const lens = await ethers.getContractAt(["function owner() view returns (address)"], LENS_PROXY);
  if (!same(await staking.owner(), TIMELOCK) || !same(await lens.owner(), TIMELOCK)) throw new Error("Unexpected owner");
  const stakingImpl = await upgrades.erc1967.getImplementationAddress(STAKING_PROXY);
  const lensImpl = await upgrades.erc1967.getImplementationAddress(LENS_PROXY);
  const version = await staking.version();
  const lensOnBaseline = same(lensImpl, LENS_BASELINE);

  // Baselines have reproducible executable code but different compiler metadata.
  // The recovery check verifies newer builds, the proxy slots and the block hash.
  async function verifySnapshot(snapshot) {
    const options = { ignoreMetadata: true, blockTag: snapshot.number };
    if (same(stakingImpl, STAKING_BASELINE)) await matchCode("OBNStakingPoolsV931", stakingImpl, options);
    if (lensOnBaseline) await matchCode("OBNStakingLensV1", lensImpl, options);
    return checkRecoveryState(ethers.provider, snapshot, stakingImpl, lensImpl);
  }

  if (action === "verify") {
    const snapshot = await ethers.provider.getBlock("latest");
    const state = await verifySnapshot(snapshot);
    console.log(JSON.stringify({
      verifiedBlock: snapshot.number, blockHash: snapshot.hash,
      version: state.version, stakingImplementation: stakingImpl, onV931Implementation: same(stakingImpl, STAKING_BASELINE),
      lensImplementation: lensImpl, lensOnEarlierImplementation: lensOnBaseline,
      autoClaimUpgradeMonth: state.upgradeMonth.toString(), currentAutoClaimMonth: state.month.toString(),
    }));
    return;
  }
  const timelock = await ethers.getContractAt([
    "function getMinDelay() view returns(uint256)", "function isOperationReady(bytes32) view returns(bool)",
  ], TIMELOCK);
  if (BigInt(addrs.TIMELOCK_DELAY) < await timelock.getMinDelay()) throw new Error("Delay below minimum");

  let batch, label;
  if (direction === "rollback") {
    // While the operation waits, the proxy is still on V9.3.2. At execution time the same
    // check passes only until the batch has run.
    if (same(stakingImpl, STAKING_BASELINE)) throw new Error("Staking proxy is already on the V9.3.1 implementation");
    if (version !== "9.3.2") throw new Error(`Staking proxy reports ${version}, not 9.3.2`);
    await matchCode("OBNStakingPoolsV931", STAKING_BASELINE, { ignoreMetadata: true });
    const withLens = process.env.ROLLBACK_LENS === "true";
    if (withLens && lensOnBaseline) throw new Error("Lens proxy is already on the earlier implementation");
    batch = buildRollbackBatch({ lens: withLens });
    label = "staking-v932-rollback";
    console.log("Batch (executed atomically, in this order):");
    console.log(`  1. ${STAKING_PROXY} upgradeToAndCall(${STAKING_BASELINE}, setVersion("9.3.1"))`);
    if (withLens) console.log(`  2. ${LENS_PROXY}    upgradeToAndCall(${LENS_BASELINE}, 0x)`);
  } else {
    if (!same(stakingImpl, STAKING_BASELINE)) throw new Error("Staking proxy is not on the V9.3.1 implementation");
    if (version !== "9.3.1") throw new Error(`Staking proxy reports ${version}, not 9.3.1: the rollback did not reset the version`);
    // V9.3.1 has no rule against pointing a pool at a staking wallet. Whatever happened while
    // it was live, V9.3.2 must not come back to a nonprofit wallet that holds anything but its
    // locked starter stake (same check as prepare_v932_upgrade.js).
    console.log(`Release sources at commit ${assertCommittedSource()}`);
    const snapshot = await ethers.provider.getBlock("latest");
    await verifySnapshot(snapshot);
    const phases = await checkReturnPhases(ethers.provider, snapshot.number);
    await assertNonprofitPositions(ethers.provider, { blockTag: snapshot.number });
    const history = await checkReturnHistory(ethers, process.env, snapshot);
    console.log(JSON.stringify({ returnCheckBlock: snapshot.number, blockHash: snapshot.hash,
      fromBlock: history.fromBlock, upgrades: history.upgrades, lockKeysChecked: history.lockKeys.length }));
    await assertCandidateBuild(hre, "OBNStakingPoolsV932");
    const stakingCandidate = requireAddress("STAKING_V932_IMPL");
    await matchCode("OBNStakingPoolsV932", stakingCandidate);
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", stakingCandidate);
    await upgrades.validateUpgrade(await ethers.getContractFactory("OBNStakingPoolsV931"),
      await ethers.getContractFactory("OBNStakingPoolsV932"), { kind: "uups" });
    let lensCandidate;
    if (lensOnBaseline) {
      lensCandidate = requireAddress("LENS_V932_IMPL");
      await assertCandidateBuild(hre, "OBNStakingLens");
      await matchCode("OBNStakingLens", lensCandidate);
      await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lensCandidate);
    }
    // Reconcile the full queue and its tail, then check the same final block
    // for the positions, emissions and active implementations.
    const { latest, operationsChecked, openIds } = await checkReturnQueue(ethers, process.env, snapshot, action);
    if (JSON.stringify(await checkReturnPhases(ethers.provider, latest.number)) !== JSON.stringify(phases)) {
      throw new Error("Emission phases changed during return preflight");
    }
    await assertNonprofitPositions(ethers.provider, { blockTag: latest.number });
    await verifySnapshot(latest);
    await checkSnapshot(ethers.provider, snapshot);
    console.log(JSON.stringify({ checkedThrough: latest.number, blockHash: latest.hash, phases, operationsChecked, openIds }));
    batch = buildReturnBatch({ stakingImpl: stakingCandidate, lensImpl: lensCandidate });
    label = "staking-v932-return";
    console.log("Batch (executed atomically, in this order):");
    if (lensCandidate) console.log(`  -  ${LENS_PROXY}    upgradeToAndCall(${lensCandidate}, 0x)`);
    console.log(`  -  ${STAKING_PROXY} upgradeToAndCall(${stakingCandidate}, reactivateV932())`);
  }
  console.log(`Preflight passed for ${direction}: owner, live implementation, version ${version}, bytecode${direction === "return" ? ", nonprofit wallets" : ""}.`);
  if (action === "check") return;

  const { targets, calldatas } = batch;
  if (action === "schedule") {
    scheduleMany({ targets, calldatas, label });
    return;
  }
  const opId = process.env.OP_ID;
  if (!ethers.isHexString(opId, 32)) throw new Error("OP_ID is required");
  if (computeOpId(targets, targets.map(() => 0n), calldatas, process.env.SALT || ethers.ZeroHash).toLowerCase() !== opId.toLowerCase()) {
    throw new Error("OP_ID does not match these parameters and SALT");
  }
  if (!await timelock.isOperationReady(opId)) throw new Error("Scheduled operation is not ready");
  executeMany({ targets, calldatas, label });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
