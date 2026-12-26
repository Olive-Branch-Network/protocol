const { expect } = require("chai");
const { ethers, upgrades, artifacts, network } = require("hardhat");

describe("Frozen 932 ordinary staking accounting", function () {
  it("tracks principal, votes and membership against a seeded ledger", async function () {
    this.timeout(120000);
    expect(network.name).to.equal("hardhat");
    expect(network.config.forking?.enabled).not.to.equal(true);
    const runtime = (await artifacts.readArtifact("OBNStakingPoolsV932")).deployedBytecode;
    expect(ethers.keccak256(runtime)).to.equal("0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903");
    const [owner, executor, treasury, fund, operator, charity, a, b] = await ethers.getSigners();
    const unit = ethers.parseEther("1");
    const factory = name => ethers.getContractFactory(name);
    const token = await upgrades.deployProxy(await factory("OBNToken"),
      [owner.address, 1000000000n * unit, ...Array(5).fill(owner.address)], {kind:"uups"});
    const base = await upgrades.deployProxy(await factory("contracts/StakingPoolsV93.sol:OBNStakingPools"),
      [token.target, treasury.address, fund.address], {kind:"uups"});
    await token.setMinterOnce(base.target);
    await base.migrateV93(treasury.address, fund.address, operator.address);
    await upgrades.upgradeProxy(base.target, await factory("OBNStakingPoolsV931"),
      {call:{fn:"initializeV931",args:[executor.address]}});
    const s = await upgrades.upgradeProxy(base.target, await factory("OBNStakingPoolsV932"),
      {call:{fn:"initializeV932",args:[]}});
    const ids = [0, 239, 240, 241];
    for (let p = 0; p <= 241; p++) await s.addPool(charity.address);
    const users = [a,b,charity];
    const ledger = users.map(() => ids.map(() => 0n));
    for (const u of [a,b,operator]) {
      await token.transfer(u.address,100000n*unit);
      await token.connect(u).approve(s.target,ethers.MaxUint256);
    }
    await s.connect(operator).charityFundBootstrap(0,100n*unit,charity.address);
    ledger[2][0] = 100n*unit;
    await s.syncStakedPools(users.map(u=>u.address));
    async function check(block) {
      let global = 0n;
      for (const [i,u] of users.entries()) {
        const bits = [0n,0n];
        let sum = 0n, active = 0;
        for (const [j,p] of ids.entries()) {
          const amount = ledger[i][j];
          expect(await s.userAmount(p,u.address)).to.equal(amount);
          const lock = await s.lockedAmount(p,u.address);
          expect(lock).to.equal(i===2 && j===0 ? 100n*unit : 0n);
          expect(lock).to.be.at.most(amount);
          sum += amount;
          if (amount) {
            active++;
            bits[Math.floor(p/240)] |= 1n << BigInt(p%240);
          }
        }
        expect(await s.activePoolCount(u.address)).to.equal(active);
        expect(await s.totalStakedByUser(u.address)).to.equal(sum);
        expect(await s.getPastVotingPower(u.address,block)).to.equal(sum);
        for (const w of [0,1]) {
          const [complete,mask] = await s.stakedPools(u.address,w);
          expect(complete).to.equal(true);
          expect(mask).to.equal(bits[w]);
        }
        global += sum;
      }
      for (const [j,p] of ids.entries())
        expect((await s.getPoolInfo(p))[1]).to.equal(ledger.reduce((v,row)=>v+row[j],0n));
      expect(await s.globalTotalStaked()).to.equal(global);
      expect(await token.balanceOf(s.target)).to.be.at.least(global);
    }
    async function verify(tx) { await check((await (await tx).wait()).blockNumber); }
    ledger[0].fill(10n*unit);
    await verify(s.connect(a).adjustStakes(ids,ledger[0]));
    await s.connect(a).setAutoClaimEnabled(true);
    await network.provider.send("evm_increaseTime",[86400]);
    await network.provider.send("evm_mine");
    await verify(s.connect(executor).autoClaimFor(ids,a.address,await s.currentAutoClaimMonth(),
      (await s.autoClaimPreference(a.address))[1]));
    let seed = 932;
    function pick(n) {
      seed = (Math.imul(1664525,seed)+1013904223) >>> 0;
      return Math.floor(seed*n/4294967296);
    }
    for (let k=0;k<48;k++) {
      const i=pick(2), j=pick(4), p=ids[j], u=users[i], wallet=s.connect(u);
      const row=ledger[i], amount=BigInt(1+pick(20))*unit;
      await network.provider.send("evm_increaseTime",[3600]);
      switch (row[j] ? pick(5) : 0) {
        case 0: row[j]+=amount; await verify(wallet.deposit(p,amount)); break;
        case 1: {
          const out=pick(2) ? row[j] : row[j]/2n;
          row[j]-=out;
          await verify(wallet.withdraw(p,out)); break;
        }
        case 2: {
          const old=row[j];
          row[j]=amount;
          await verify(wallet.adjustStakes([p,p],[-old,amount])); break;
        }
        case 3: await verify(wallet.claim(p)); break;
        case 4: await verify(s.claimFor(p,u.address)); break;
      }
    }
    await verify(s.shutdownPool(241));
    for (let i=0;i<2;i++) {
      ledger[i][3]=0n;
      await verify(s.forceExitUserToSelf(241,users[i].address,true));
    }
    await verify(s.removePool(241));
  });
});
