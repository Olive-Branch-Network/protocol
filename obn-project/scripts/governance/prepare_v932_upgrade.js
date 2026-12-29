"use strict";
// V9.3.2 release: one Timelock operation with two calls, executed atomically in order:
//   1. Lens proxy    upgradeToAndCall(lensImpl, 0x)        (stops reading charityAccrued)
//   2. Staking proxy upgradeToAndCall(v932Impl, initializeV932())
// V9.3.2 keeps charityAccrued() (always zero), so the old Lens also works against it.
// After execution, run v932_register_wallets.js: it prints the open calls that list the wallets
// that opted in under V9.3.1 and record the pools of wallets that staked before the upgrade.
//
// ACTION=check     read-only preflight (default)
// ACTION=deploy    deploys both implementations (spends Base ETH; proxies unchanged)
// ACTION=schedule  writes unsigned Safe JSON for Timelock.scheduleBatch
// ACTION=execute   checks readiness and the exact operation ID, writes executeBatch JSON
// Only ACTION=deploy broadcasts. Nothing here signs a Safe transaction.
// Every action refuses unless the local build is the reviewed build recorded in v932_release.js
// and the release sources are committed; schedule and execute also refuse unless the deployed
// implementations are that build.
const hre = require("hardhat");
const { scheduleMany, executeMany, computeOpId } = require("./timelock_batch_helper");
const addrs = require("./addresses");
const {
  STAKING_PROXY, STAKING_BASELINE, LENS_PROXY, LENS_BASELINE, TIMELOCK, AUTOCLAIM_EXECUTOR, buildBatch, assertSafeOnlyExecutor,
  assertNonprofitPositions, assertCandidateBuild, assertCandidateDeployed, assertCommittedSource, stripMetadata,
} = require("./v932_release");
const STAKING_OLD = "OBNStakingPoolsV931";
const STAKING_NEXT = "OBNStakingPoolsV932";
const LENS_OLD = "OBNStakingLensV1"; // frozen source of the live Lens (renamed; metadata differs)
const LENS_NEXT = "OBNStakingLens";
const LABEL = "staking-v932-lens";
const EIP170 = 24576;

// Compare deployed runtime code to the local build, substituting the UUPS self-address
// immutable. ignoreMetadata for the two live baselines only: the Lens source was renamed, and
// the live V9.3.1 implementation was compiled from a working file with mixed line endings that
// no checkout reproduces. Their executable code must still match byte for byte, which is what
// the storage comparison below relies on.
async function matchCode(name, address, { ignoreMetadata = false } = {}) {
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
  let actual = (await hre.ethers.provider.getCode(address)).toLowerCase();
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
  const action = process.env.ACTION || "check";
  if (!["check", "deploy", "schedule", "execute"].includes(action)) throw new Error("Invalid ACTION");
  if ((await ethers.provider.getNetwork()).chainId !== 8453n) throw new Error("Base mainnet required");
  if (addrs.STAKING_PROXY.toLowerCase() !== STAKING_PROXY.toLowerCase() || addrs.TIMELOCK.toLowerCase() !== TIMELOCK.toLowerCase()) {
    throw new Error("Unexpected address overrides");
  }

  await assertSafeOnlyExecutor(ethers.provider);

  // The build: the reviewed one and no other, from committed sources.
  const commit = assertCommittedSource();
  const stakingPin = await assertCandidateBuild(hre, STAKING_NEXT);
  const lensPin = await assertCandidateBuild(hre, LENS_NEXT);
  console.log(`Reviewed build confirmed at commit ${commit}:`);
  console.log(`  ${STAKING_NEXT} ${stakingPin.runtimeHash} (${stakingPin.bytes} bytes)`);
  console.log(`  ${LENS_NEXT} ${lensPin.runtimeHash} (${lensPin.bytes} bytes)`);

  // Live baselines: exact reviewed implementations, Timelock ownership, wiring.
  const stakingImpl = await upgrades.erc1967.getImplementationAddress(STAKING_PROXY);
  if (stakingImpl.toLowerCase() !== STAKING_BASELINE.toLowerCase()) throw new Error("Staking proxy no longer uses the reviewed V9.3.1 implementation");
  await matchCode(STAKING_OLD, stakingImpl, { ignoreMetadata: true });
  const lensImpl = await upgrades.erc1967.getImplementationAddress(LENS_PROXY);
  if (lensImpl.toLowerCase() !== LENS_BASELINE.toLowerCase()) throw new Error("Lens proxy no longer uses the reviewed implementation");
  await matchCode(LENS_OLD, lensImpl, { ignoreMetadata: true });

  const staking = await ethers.getContractAt(STAKING_OLD, STAKING_PROXY);
  const lens = await ethers.getContractAt(LENS_OLD, LENS_PROXY);
  if ((await staking.owner()).toLowerCase() !== TIMELOCK.toLowerCase()) throw new Error("Unexpected staking owner");
  if ((await lens.owner()).toLowerCase() !== TIMELOCK.toLowerCase()) throw new Error("Unexpected Lens owner");
  if ((await lens.stakingPools()).toLowerCase() !== STAKING_PROXY.toLowerCase()) throw new Error("Lens is not wired to the staking proxy");
  if (await staking.version() !== "9.3.1") throw new Error("Staking proxy is not V9.3.1");
  if ((await staking.autoClaimExecutor()).toLowerCase() !== AUTOCLAIM_EXECUTOR.toLowerCase()) throw new Error("Unexpected autoclaim executor");

  // The legacy flush is removed and the getter reports zero from V9.3.2 on: nothing may be left.
  const pools = Number(await staking.poolLength());
  for (let pid = 0; pid < pools; pid++) {
    if (await staking.charityAccrued(pid) !== 0n) throw new Error(`charityAccrued(${pid}) is nonzero; V9.3.2 would strand it`);
  }

  // V9.3.2 moves a nonprofit's position only when it is locked in full, and cannot tell how a
  // position already at a nonprofit wallet got there. Checked at every action, so also when the
  // schedule file and the execute file are written.
  const positions = await assertNonprofitPositions(ethers.provider);

  // Storage/upgrade safety and size.
  const StakingOld = await ethers.getContractFactory(STAKING_OLD), StakingNext = await ethers.getContractFactory(STAKING_NEXT);
  const LensOld = await ethers.getContractFactory(LENS_OLD), LensNext = await ethers.getContractFactory(LENS_NEXT);
  await upgrades.validateUpgrade(StakingOld, StakingNext, { kind: "uups" });
  await upgrades.validateUpgrade(LensOld, LensNext, { kind: "uups" });
  for (const name of [STAKING_NEXT, LENS_NEXT]) {
    const artifact = await hre.artifacts.readArtifact(name);
    if ((artifact.deployedBytecode.length - 2) / 2 > EIP170) throw new Error(`${name} exceeds the EIP-170 size limit`);
  }
  console.log(`Validated Safe-only Timelock execution, V9.3.1 + Lens baselines, Timelock ownership, ${pools} empty legacy charity buckets,`);
  console.log(`the locked starter stake and nothing else at every nonprofit wallet (${positions.map(p => p.state).filter(s => s !== "removed").length} pools, ${positions.filter(p => p.state === "removed").length} removed; read at block ${positions.block}),`);
  console.log("and V9.3.1 -> V9.3.2 / Lens storage compatibility.");
  if (action === "check") return;

  if (action === "deploy") {
    for (const [name, factory, envName] of [[STAKING_NEXT, StakingNext, "STAKING_V932_IMPL"], [LENS_NEXT, LensNext, "LENS_V932_IMPL"]]) {
      const impl = await factory.deploy();
      console.log(`${name} deployment transaction: ${impl.deploymentTransaction().hash}`);
      await impl.waitForDeployment();
      console.log(`${envName}=${impl.target}`);
    }
    console.log("Proxies unchanged. Verify both implementations before generating the schedule.");
    return;
  }

  const stakingCandidate = requireAddress("STAKING_V932_IMPL");
  const lensCandidate = requireAddress("LENS_V932_IMPL");
  await matchCode(STAKING_NEXT, stakingCandidate);
  await matchCode(LENS_NEXT, lensCandidate);
  await assertCandidateDeployed(ethers.provider, STAKING_NEXT, stakingCandidate);
  await assertCandidateDeployed(ethers.provider, LENS_NEXT, lensCandidate);
  // The nonprofit portal's wallet-change checks accept only reviewed staking implementations,
  // by the hash of their deployed code (nonprofit-portal lib/migration/chain.ts). This one
  // must be on that list, and released, before the operation executes.
  console.log(`Portal list entry (keccak256 of the V9.3.2 implementation's deployed code): ${ethers.keccak256(await ethers.provider.getCode(stakingCandidate))}`);
  const timelock = await ethers.getContractAt([
    "function getMinDelay() view returns(uint256)", "function isOperationReady(bytes32) view returns(bool)",
    "function isOperation(bytes32) view returns(bool)",
  ], TIMELOCK);
  if (BigInt(addrs.TIMELOCK_DELAY) < await timelock.getMinDelay()) throw new Error("Delay below minimum");

  const { targets, calldatas } = buildBatch({ lensImpl: lensCandidate, stakingImpl: stakingCandidate });
  console.log("Batch (executed atomically, in this order):");
  console.log(`  1. ${LENS_PROXY}    upgradeToAndCall(${lensCandidate}, 0x)`);
  console.log(`  2. ${STAKING_PROXY} upgradeToAndCall(${stakingCandidate}, initializeV932())`);

  if (action === "schedule") {
    scheduleMany({ targets, calldatas, label: LABEL });
    return;
  }
  const opId = process.env.OP_ID;
  if (!ethers.isHexString(opId, 32)) throw new Error("OP_ID is required");
  if (computeOpId(targets, targets.map(() => 0n), calldatas, process.env.SALT || ethers.ZeroHash).toLowerCase() !== opId.toLowerCase()) {
    throw new Error("OP_ID does not match these candidates and SALT");
  }
  if (!await timelock.isOperationReady(opId)) throw new Error("Scheduled operation is not ready");
  executeMany({ targets, calldatas, label: LABEL });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
