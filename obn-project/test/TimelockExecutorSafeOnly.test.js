// TimelockExecutorSafeOnly.test.js
//
// Proves what governance-operations/2026-12-10-timelock-executor-safe-only.json does, with the
// file's own bytes, against the Timelock source deployed on Base (OBNTimeLock, constructor
// arguments as in the creation transaction: 24 hours, proposer = Safe, executor = address(0),
// admin = Safe):
//   1. Timelock.grantRole(EXECUTOR_ROLE, Operator Safe)
//   2. Timelock.revokeRole(EXECUTOR_ROLE, address(0))
// Before: any wallet executes a ready operation. After: only the Safe does. Scheduling,
// cancelling, the delay and the admin role are unchanged.
//
// The Safe is impersonated at its real address, because the file's first call names it. A Safe
// batch reaches the Timelock as one call per transaction with the Safe as sender, which is what
// this test sends. The Safe's own signature check and MultiSend are not exercised here.

const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { time, loadFixture, setBalance } = require("@nomicfoundation/hardhat-network-helpers");
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "..", "governance-operations", "2026-12-10-timelock-executor-safe-only.json");
const SAFE = "0x066e2FABb036deab7DC58bAde428F819AC3542DD";
const TIMELOCK = "0x86396526286769ace21982E798Df5eef2389f51c";
// The Safe's three signers, read on Base on 2026-12-10 (threshold 2).
const SIGNERS = [
  "0xD3F6077838a9e4b4c99068BB0ABd6413284EcbD1",
  "0x3DCc44Ada2C02Dcc4da030FA0B71Ce737F7b7D19",
  "0xf811edd79E0E53D8B0d709950498393c9D0C8b0d",
];
const DAY = 24 * 3600;
const EXECUTOR = ethers.id("EXECUTOR_ROLE");
const PROPOSER = ethers.id("PROPOSER_ROLE");
const CANCELLER = ethers.id("CANCELLER_ROLE");
const ADMIN = ethers.ZeroHash;
const ZERO = ethers.ZeroAddress;

const file = () => JSON.parse(fs.readFileSync(FILE, "utf8"));

async function impersonate(address) {
  await network.provider.request({ method: "hardhat_impersonateAccount", params: [address] });
  await setBalance(address, ethers.parseEther("1"));
  return ethers.getSigner(address);
}

async function fixture() {
  const [deployer, stranger] = await ethers.getSigners();
  const Timelock = await ethers.getContractFactory("OBNTimeLock");
  const timelock = await Timelock.deploy(DAY, [SAFE], [ZERO], SAFE);
  const safe = await impersonate(SAFE);
  const signers = [];
  for (const address of SIGNERS) signers.push(await impersonate(address));
  return { deployer, stranger, timelock, safe, signers };
}

// A harmless operation: the Timelock sets its own delay to the value it already has.
function operation(timelock, salt) {
  const data = timelock.interface.encodeFunctionData("updateDelay", [DAY]);
  return { args: [[timelock.target], [0], [data], ethers.ZeroHash, ethers.id(salt)] };
}

async function scheduleReady(timelock, safe, salt) {
  const op = operation(timelock, salt);
  await timelock.connect(safe).scheduleBatch(...op.args, DAY);
  await time.increase(DAY + 1);
  const id = await timelock.hashOperationBatch(...op.args);
  expect(await timelock.isOperationReady(id)).to.equal(true);
  return { ...op, id };
}

// Sends the file's transactions as the Safe would: in order, one call each, sender = the Safe.
async function applyFile(timelock, safe) {
  for (const tx of file().transactions) {
    await safe.sendTransaction({ to: timelock.target, data: tx.data, value: tx.value });
  }
}

describe("Timelock executor role: the Safe only (2026-12-10 Safe file)", function () {
  it("the file holds exactly the two reviewed calls, for Base, the Safe and the Timelock", async function () {
    const f = file();
    const roles = new ethers.Interface(["function grantRole(bytes32,address)", "function revokeRole(bytes32,address)"]);
    expect(f.version).to.equal("1.0");
    expect(f.chainId).to.equal("8453");
    expect(f.meta.createdFromSafeAddress).to.equal(SAFE);
    expect(f.transactions).to.have.lengthOf(2);
    for (const tx of f.transactions) {
      expect(tx.to).to.equal(TIMELOCK);
      expect(tx.value).to.equal("0");
      expect(Object.keys(tx).sort()).to.deep.equal(["contractInputsValues", "contractMethod", "data", "to", "value"]);
    }
    expect(f.transactions[0].data).to.equal(roles.encodeFunctionData("grantRole", [EXECUTOR, SAFE]));
    expect(f.transactions[1].data).to.equal(roles.encodeFunctionData("revokeRole", [EXECUTOR, ZERO]));
  });

  it("before the change: the role is open and any wallet executes a ready operation", async function () {
    const { timelock, safe, stranger } = await loadFixture(fixture);
    expect(await timelock.hasRole(EXECUTOR, ZERO)).to.equal(true);
    expect(await timelock.hasRole(EXECUTOR, SAFE)).to.equal(false);
    const op = await scheduleReady(timelock, safe, "before");
    await timelock.connect(stranger).executeBatch(...op.args);
    expect(await timelock.isOperationDone(op.id)).to.equal(true);
  });

  it("the file moves the executor role to the Safe and changes nothing else", async function () {
    const { timelock, safe } = await loadFixture(fixture);
    await applyFile(timelock, safe);
    expect(await timelock.hasRole(EXECUTOR, ZERO)).to.equal(false);
    expect(await timelock.hasRole(EXECUTOR, SAFE)).to.equal(true);
    expect(await timelock.hasRole(EXECUTOR, timelock.target)).to.equal(false);
    for (const address of SIGNERS) expect(await timelock.hasRole(EXECUTOR, address)).to.equal(false);
    expect(await timelock.hasRole(ADMIN, SAFE)).to.equal(true);
    expect(await timelock.hasRole(ADMIN, timelock.target)).to.equal(true);
    expect(await timelock.hasRole(PROPOSER, SAFE)).to.equal(true);
    expect(await timelock.hasRole(CANCELLER, SAFE)).to.equal(true);
    expect(await timelock.hasRole(PROPOSER, ZERO)).to.equal(false);
    expect(await timelock.getMinDelay()).to.equal(BigInt(DAY));
  });

  it("after the change: a stranger and a single signer are refused, the Safe executes", async function () {
    const { timelock, safe, stranger, signers } = await loadFixture(fixture);
    // Scheduled while the role was still open, executed after: the restriction applies to it too.
    const op = await scheduleReady(timelock, safe, "scheduled-before");
    await applyFile(timelock, safe);
    for (const caller of [stranger, ...signers]) {
      await expect(timelock.connect(caller).executeBatch(...op.args))
        .to.be.revertedWithCustomError(timelock, "AccessControlUnauthorizedAccount")
        .withArgs(caller.address, EXECUTOR);
    }
    const single = [timelock.target, 0, timelock.interface.encodeFunctionData("updateDelay", [DAY]), ethers.ZeroHash, ethers.id("single")];
    await timelock.connect(safe).schedule(...single, DAY);
    await time.increase(DAY + 1);
    await expect(timelock.connect(stranger).execute(...single))
      .to.be.revertedWithCustomError(timelock, "AccessControlUnauthorizedAccount");
    expect(await timelock.isOperationDone(op.id)).to.equal(false);
    await timelock.connect(safe).executeBatch(...op.args);
    await timelock.connect(safe).execute(...single);
    expect(await timelock.isOperationDone(op.id)).to.equal(true);
  });

  it("after the change: the Safe still schedules and cancels, and the delay still applies", async function () {
    const { timelock, safe } = await loadFixture(fixture);
    await applyFile(timelock, safe);
    const op = operation(timelock, "after");
    await timelock.connect(safe).scheduleBatch(...op.args, DAY);
    const id = await timelock.hashOperationBatch(...op.args);
    await expect(timelock.connect(safe).executeBatch(...op.args))
      .to.be.revertedWithCustomError(timelock, "TimelockUnexpectedOperationState");
    await timelock.connect(safe).cancel(id);
    expect(await timelock.isOperation(id)).to.equal(false);
  });

  it("nobody but the Safe can send the two calls", async function () {
    const { timelock, stranger, signers } = await loadFixture(fixture);
    for (const caller of [stranger, ...signers]) {
      for (const tx of file().transactions) {
        await expect(caller.sendTransaction({ to: timelock.target, data: tx.data }))
          .to.be.revertedWithCustomError(timelock, "AccessControlUnauthorizedAccount")
          .withArgs(caller.address, ADMIN);
      }
    }
  });

  it("running the file twice changes nothing more", async function () {
    const { timelock, safe } = await loadFixture(fixture);
    await applyFile(timelock, safe);
    await applyFile(timelock, safe);
    expect(await timelock.hasRole(EXECUTOR, ZERO)).to.equal(false);
    expect(await timelock.hasRole(EXECUTOR, SAFE)).to.equal(true);
  });

  it("undo: the Safe can open the role again with one call", async function () {
    const { timelock, safe, stranger } = await loadFixture(fixture);
    await applyFile(timelock, safe);
    await timelock.connect(safe).grantRole(EXECUTOR, ZERO);
    const op = await scheduleReady(timelock, safe, "undo");
    await timelock.connect(stranger).executeBatch(...op.args);
    expect(await timelock.isOperationDone(op.id)).to.equal(true);
  });
});
