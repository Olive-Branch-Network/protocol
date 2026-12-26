// test/V932ReleaseTooling.test.js
//
// The release scripts' record of the reviewed builds (scripts/governance/v932_release.js,
// CANDIDATES) and the checks made with it, and the two-call wallet change written by
// gen_safe_updateCharityWallet.js. Added 25 December 2026 after the security review found that
// the release scripts accepted whatever the local tree compiled. Local chain only.

const { expect } = require("chai");
const hre = require("hardhat");
const { ethers, upgrades } = hre;
const {
  CANDIDATES, assertCandidateBuild, assertCandidateDeployed, assertCommittedSource,
} = require("../scripts/governance/v932_release");
const { buildCalls } = require("../scripts/governance/gen_safe_updateCharityWallet");

const V93 = "contracts/StakingPoolsV93.sol:OBNStakingPools";
const unit = ethers.parseEther;
const refusal = async promise => { try { await promise; return null; } catch (error) { return error.message; } };

describe("V9.3.2 release tooling: the reviewed build and no other", function () {
  this.timeout(300_000);

  it("the local build of both contracts is the reviewed build", async function () {
    for (const name of ["OBNStakingPoolsV932", "OBNStakingLens"]) {
      const pin = await assertCandidateBuild(hre, name);
      const artifact = await hre.artifacts.readArtifact(name);
      expect(ethers.keccak256(artifact.deployedBytecode)).to.equal(pin.runtimeHash);
      expect((artifact.deployedBytecode.length - 2) / 2).to.equal(pin.bytes);
    }
    expect(await refusal(assertCandidateBuild(hre, "OBNStakingPoolsV931"))).to.include("No reviewed build is recorded");
  });

  it("a build that differs from the record in hash, size or immutable positions is refused", async function () {
    const pin = CANDIDATES.OBNStakingPoolsV932, kept = { ...pin, immutables: [...pin.immutables] };
    try {
      // The previous candidate's hash: what a checkout of the wrong commit would compile to.
      pin.runtimeHash = "0xfb018dcb169881360bac5dac51a5bd3d23abf5f0fce14f3a04644da06d0cc14b";
      expect(await refusal(assertCandidateBuild(hre, "OBNStakingPoolsV932"))).to.include("is not the reviewed build");
      pin.runtimeHash = kept.runtimeHash; pin.bytes = kept.bytes + 1;
      expect(await refusal(assertCandidateBuild(hre, "OBNStakingPoolsV932"))).to.include("is not the reviewed build");
      pin.bytes = kept.bytes; pin.immutables = [kept.immutables[0], kept.immutables[1] + 1];
      expect(await refusal(assertCandidateBuild(hre, "OBNStakingPoolsV932"))).to.include("is not the reviewed build");
    } finally {
      Object.assign(pin, kept);
    }
    await assertCandidateBuild(hre, "OBNStakingPoolsV932");
  });

  it("a deployed implementation is recognised by its code, at any address; other code is not", async function () {
    const [, other] = await ethers.getSigners();
    const Staking = await ethers.getContractFactory("OBNStakingPoolsV932");
    const first = await Staking.deploy(), second = await Staking.connect(other).deploy();
    expect(first.target).to.not.equal(second.target);
    // Deployed code carries the implementation's own address, so the two code hashes differ ...
    expect(ethers.keccak256(await ethers.provider.getCode(first.target))).to.not.equal(ethers.keccak256(await ethers.provider.getCode(second.target)));
    // ... and both are the reviewed build.
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", first.target);
    await assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", second.target);
    const lens = await (await ethers.getContractFactory("OBNStakingLens")).deploy();
    await assertCandidateDeployed(ethers.provider, "OBNStakingLens", lens.target);

    const v931 = await (await ethers.getContractFactory("OBNStakingPoolsV931")).deploy();
    expect(await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", v931.target))).to.include("not the reviewed build");
    expect(await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", lens.target))).to.include("not the reviewed build");
    expect(await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingLens", first.target))).to.include("not the reviewed build");
    expect(await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", other.address))).to.include("not the reviewed build"); // no code
    // The reviewed code with one byte changed (a different metadata hash, as an edited comment gives).
    const code = await ethers.provider.getCode(first.target);
    await hre.network.provider.send("hardhat_setCode", [first.target, code.slice(0, -12) + (code.slice(-12, -10) === "00" ? "01" : "00") + code.slice(-10)]);
    const told = await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", first.target));
    expect(told).to.include("not the reviewed build");
    expect(told).to.include("only the source text differs"); // refused all the same, and said why
    // One byte of the code itself changed: refused, without that remark.
    await hre.network.provider.send("hardhat_setCode", [second.target, (c => c.slice(0, 200) + (c.slice(200, 202) === "00" ? "01" : "00") + c.slice(202))(await ethers.provider.getCode(second.target))]);
    const changed = await refusal(assertCandidateDeployed(ethers.provider, "OBNStakingPoolsV932", second.target));
    expect(changed).to.include("not the reviewed build");
    expect(changed).to.not.include("only the source text differs");
  });

  it("the builds do not depend on the checkout: every Solidity source is checked out with LF", function () {
    const fs = require("node:fs"), path = require("node:path");
    const dir = path.join(__dirname, "..", "contracts");
    const withCarriageReturn = fs.readdirSync(dir, { recursive: true }).filter(file => String(file).endsWith(".sol"))
      .filter(file => fs.readFileSync(path.join(dir, String(file))).includes(13));
    expect(withCarriageReturn, "Solidity files with CRLF line endings change the compiled hash").to.deep.equal([]);
    expect(fs.readFileSync(path.join(__dirname, "..", "..", ".gitattributes"), "utf8")).to.match(/^\*\.sol text eol=lf$/m);
  });

  it("the committed-source check names a commit, or lists what is uncommitted", function () {
    let result;
    try { result = assertCommittedSource(); } catch (error) { result = error.message; }
    expect(/^[0-9a-f]{40}$/.test(result) || result.includes("Uncommitted changes in the release sources"), result).to.equal(true);
  });

  it("the single-call migrateBootstrap generator refuses a nonprofit wallet change unless told --single-call", function () {
    const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
    const { spawnSync } = require("node:child_process");
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "obn-migrate-"));
    const run = extra => spawnSync(process.execPath, [
      path.join(__dirname, "../scripts/governance/gen_safe_migrateBootstrap.js"),
      "--action", "schedule", "--pid", "0", "--new", "0x1111111111111111111111111111111111111111", ...extra,
    ], { encoding: "utf8", env: { ...process.env, OUT_DIR: out } });
    try {
      // The default: refused, with the reason and the approved procedure, and nothing written.
      const refused = run([]);
      expect(refused.status).to.equal(1);
      expect(refused.stderr).to.include("Refused").and.include("four-call batch").and.include("charity_wallet_runbook.md");
      expect(fs.readdirSync(out)).to.deep.equal([]);

      // With the flag: a loud warning, then one Timelock schedule holding migrateBootstrap alone.
      const forced = run(["--single-call"]);
      expect(forced.status).to.equal(0);
      expect(forced.stdout).to.include("--single-call").and.include("not the approved wallet change");
      const files = fs.readdirSync(out);
      expect(files).to.have.lengthOf(1);
      const safe = JSON.parse(fs.readFileSync(path.join(out, files[0]), "utf8"));
      expect(safe.transactions).to.have.lengthOf(1);
      const timelock = new ethers.Interface(["function scheduleBatch(address[] targets,uint256[] values,bytes[] payloads,bytes32 predecessor,bytes32 salt,uint256 delay)"]);
      const { payloads } = timelock.decodeFunctionData("scheduleBatch", safe.transactions[0].data);
      expect(payloads).to.have.lengthOf(1);
      expect(payloads[0].slice(0, 10)).to.equal(ethers.id("migrateBootstrap(uint256,address,address)").slice(0, 10));
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it("the wallet change of a pool not yet seeded: two calls, not stopped by one wei staked for the new wallet", async function () {
    const [owner, executor, alice, treasury, fund, operator, np0, fresh] = await ethers.getSigners();
    const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
      [owner.address, unit("1000000000"), ...Array(5).fill(owner.address)], { kind: "uups" });
    const v93 = await upgrades.deployProxy(await ethers.getContractFactory(V93), [token.target, treasury.address, fund.address], { kind: "uups" });
    await token.setMinterOnce(v93.target);
    await v93.addPool(np0.address);
    await token.transfer(alice.address, unit("1000"));
    await token.connect(alice).approve(v93.target, ethers.MaxUint256);
    await v93.migrateV93(treasury.address, fund.address, operator.address);
    await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV931"), { call: { fn: "initializeV931", args: [executor.address] } });
    const staking = await upgrades.upgradeProxy(v93.target, await ethers.getContractFactory("OBNStakingPoolsV932"), { call: { fn: "initializeV932", args: [] } });

    const calls = buildCalls({ staking: staking.target, pid: 0, newWallet: fresh.address });
    expect(calls.map(call => call.description)).to.deep.equal([
      `forceExitUserToSelf(0, ${fresh.address}, true)`, `updateCharityWallet(0, ${fresh.address})`,
    ]);
    expect(calls.every(call => call.target === staking.target)).to.equal(true);

    await staking.connect(alice).depositFor(0, 1n, fresh.address);
    await expect(staking.updateCharityWallet(0, fresh.address)).to.be.revertedWithCustomError(staking, "WalletStaked");
    for (const call of calls) await owner.sendTransaction({ to: call.target, data: call.calldata });
    expect((await staking.getPoolInfo(0))[0]).to.equal(fresh.address);
    expect(await staking.userAmount(0, fresh.address)).to.equal(0n);
    expect(await token.balanceOf(fresh.address)).to.be.greaterThanOrEqual(1n); // the wei went back to it
  });
});
