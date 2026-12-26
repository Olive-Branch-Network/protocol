const { expect } = require("chai");
const { ethers, network, artifacts, upgrades } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const pin = "0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903";
const factory = name => ethers.getContractFactory(name);
async function setup() {
  const [owner, operator, charity, treasury, fund, executor, user] = await ethers.getSigners();
  const token = await upgrades.deployProxy(await factory("OBNToken"),
    [owner.address, ethers.parseEther("1000000000"), ...Array(5).fill(owner.address)], {kind:"uups"});
  const base = await upgrades.deployProxy(await factory("contracts/StakingPoolsV93.sol:OBNStakingPools"),
    [token.target, treasury.address, fund.address], {kind:"uups"});
  await token.setMinterOnce(base.target);
  await base.addPool(charity.address);
  await base.migrateV93(treasury.address, fund.address, operator.address);
  const old = await upgrades.upgradeProxy(base.target, await factory("OBNStakingPoolsV931"),
    {call:{fn:"initializeV931",args:[executor.address]}});
  const prev = await upgrades.erc1967.getImplementationAddress(base.target);
  const impl = await factory("OBNStakingPoolsV932");
  const next = await upgrades.prepareUpgrade(base.target,impl);
  const current = impl.attach(base.target);
  const amount = ethers.parseEther("1000");
  await token.transfer(user.address,amount);
  await token.connect(user).approve(base.target,amount);
  await old.connect(user).deposit(0,amount);
  return {old,current,prev,next,token,operator,charity,owner,user,amount};
}

describe("Reopened candidate lifecycle", function () {
  before(async function () {
    expect(network.name).to.equal("hardhat");
    expect(network.config.forking?.enabled).not.to.equal(true);
    const a = await artifacts.readArtifact("OBNStakingPoolsV932");
    expect(ethers.keccak256(a.deployedBytecode)).to.equal(pin);
  });
  it("matches the complete public function list to the pinned dispatcher", async function () {
    const a = await artifacts.readArtifact("OBNStakingPoolsV932");
    const iface = new ethers.Interface(a.abi);
    const selectors = iface.fragments.filter(x=>x.type==="function").map(x=>x.selector);
    expect(new Set(selectors).size).to.equal(selectors.length);
    // Solc 0.8.28 viaIR compares PUSH4 literals, then falls through to revert.
    const body = a.deployedBytecode.split("5b5f3560e01c")[1].split("5f80fd")[0];
    const matches = [...body.matchAll(/(?:80)?63([0-9a-f]{8})1461[0-9a-f]{4}57/g)];
    expect(matches.map(m=>m[0]).join("")).to.equal(body);
    expect(matches.map(m=>"0x"+m[1]).sort()).to.deep.equal(selectors.sort());
    for (const sig of ["setLockedAmount(uint256,address,uint256)",
      "depositForWithLock(uint256,uint256,address)", "setVersion(string)", "upgradeTo(address,bytes)"]) {
      expect(iface.hasFunction(sig)).to.equal(false);
      expect(selectors).not.to.include(ethers.id(sig).slice(0,10));
    }
  });

  for (let mask=0; mask<8; mask++) {
    it("preserves stake and corrects omitted labels, activation mask "+mask, async function () {
      const {old,current,prev,next,owner,user,amount} = await loadFixture(setup);
      async function check(s,address,label) {
        expect(await upgrades.erc1967.getImplementationAddress(s.target)).to.equal(address);
        expect(await s.owner()).to.equal(owner.address);
        expect(await s.version()).to.equal(label);
        expect(await s.userAmount(0,user.address)).to.equal(amount);
        expect(await s.lockedAmount(0,user.address)).to.equal(0n);
      }
      const rollback = old.interface.encodeFunctionData("setVersion",["9.3.1"]);
      await old.upgradeToAndCall(next,mask&1 ? current.interface.encodeFunctionData("initializeV932") : "0x");
      await check(current,next,mask&1 ? "9.3.2":"9.3.1");
      if (!(mask&1)) await current.initializeV932();
      await check(current,next,"9.3.2");
      await current.upgradeToAndCall(prev,mask&2 ? rollback : "0x");
      await check(old,prev,mask&2 ? "9.3.1":"9.3.2");
      if (!(mask&2)) await old.setVersion("9.3.1");
      await check(old,prev,"9.3.1");
      await old.upgradeToAndCall(next,mask&4 ? current.interface.encodeFunctionData("reactivateV932") : "0x");
      await check(current,next,mask&4 ? "9.3.2":"9.3.1");
      if (!(mask&4)) await current.reactivateV932();
      await check(current,next,"9.3.2");
      await current.upgradeToAndCall(prev,rollback);
      await check(old,prev,"9.3.1");
    });
  }

  it("corrects seed size while preserving the other wallet's stake", async function () {
    const {old,current:s,next,token,operator,charity,user,amount} = await loadFixture(setup);
    await old.upgradeToAndCall(next,s.interface.encodeFunctionData("initializeV932"));
    const target = ethers.parseEther("1000000");
    await token.transfer(operator.address,target);
    for (const value of [target/2n,target]) {
      await token.connect(operator).approve(s.target,value);
      await s.connect(operator).charityFundBootstrap(0,value,charity.address);
      expect(await s.lockedAmount(0,charity.address)).to.equal(value);
      expect(await s.userAmount(0,charity.address)).to.equal(value);
      if (value===target) break;
      await s.claimFor(0,charity.address);
      await s.forceExitUserToSelf(0,operator.address,true);
      await s.migrateBootstrap(0,charity.address,operator.address);
      expect(await s.lockedAmount(0,operator.address)).to.equal(value);
      await s.forceExitUserToSelf(0,operator.address,true);
      expect(await s.lockedAmount(0,operator.address)).to.equal(0n);
      expect(await s.lockedAmount(0,charity.address)).to.equal(0n);
      await s.updateCharityWallet(0,charity.address);
    }
    expect(await s.userAmount(0,user.address)).to.equal(amount);
    expect(await s.lockedAmount(0,user.address)).to.equal(0n);
    expect(await s.globalTotalStaked()).to.equal(target+amount);
  });
});
