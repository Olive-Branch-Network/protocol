const { expect } = require("chai");
const { ethers, network, upgrades, artifacts } = require("hardhat");

describe("V932 lock argument, ordinary operating trace", function () {
  it("checks J1-J3 and principal receipts against a closed fixture", async function () {
    this.timeout(120000);
    expect(network.name).to.equal("hardhat");
    expect(network.config.forking?.enabled).not.to.equal(true);
    const runtime = (await artifacts.readArtifact("OBNStakingPoolsV932")).deployedBytecode;
    expect(ethers.keccak256(runtime)).to.equal("0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903");
    const [owner,op,fund,treasury,executor,a,b,c,d,replacement] = await ethers.getSigners();
    const people = [a,b,c,d,replacement,owner,op,fund,treasury,executor];
    const unit = ethers.parseEther("1");
    const factory = name => ethers.getContractFactory(name);
    const token = await upgrades.deployProxy(await factory("OBNToken"),
      [owner.address,1000000000n*unit,...Array(5).fill(owner.address)],{kind:"uups"});
    const base = await upgrades.deployProxy(await factory("contracts/StakingPoolsV93.sol:OBNStakingPools"),
      [token.target,treasury.address,fund.address],{kind:"uups"});
    await token.setMinterOnce(base.target);
    await base.migrateV93(treasury.address,fund.address,op.address);
    await upgrades.upgradeProxy(base.target,await factory("OBNStakingPoolsV931"),
      {call:{fn:"initializeV931",args:[executor.address]}});
    const s = await upgrades.upgradeProxy(base.target,await factory("OBNStakingPoolsV932"),
      {call:{fn:"initializeV932",args:[]}});
    for (const u of [op,a,b]) {
      await token.transfer(u.address,3000000n*unit);
      await token.connect(u).approve(s.target,ethers.MaxUint256);
    }
    const balance = [], charity = [];
    async function check() {
      expect(await s.poolLength()).to.equal(balance.length);
      let global = 0n;
      for (const [p,row] of balance.entries()) {
        const [wallet,total] = await s.getPoolInfo(p);
        expect(wallet).to.equal(people[charity[p]].address);
        let sum = 0n;
        for (const [i,u] of people.entries()) {
          const amount = await s.userAmount(p,u.address);
          const lock = await s.lockedAmount(p,u.address);
          expect(amount).to.equal(row[i]);
          expect(lock).to.be.at.most(amount);
          if (lock>0n) {
            expect(u.address).to.equal(wallet);
            expect(lock).to.equal(amount);
          }
          expect(lock).to.equal(i===charity[p] ? row[i] : 0n);
          sum += amount;
        }
        expect(total).to.equal(sum);
        global += total;
      }
      expect(await s.globalTotalStaked()).to.equal(global);
      expect(await token.balanceOf(s.target)).to.be.at.least(global);
    }
    async function step(tx) {
      const receipt = await (await tx).wait();
      await check();
      return receipt;
    }
    async function paid(tx,i,value) {
      const receipt = await step(tx);
      const transfers = receipt.logs.filter(l=>l.address===token.target)
        .map(l=>token.interface.parseLog(l)).filter(l=>l?.name==="Transfer" &&
          l.args.from===s.target && l.args.to===people[i].address);
      expect(transfers.reduce((n,l)=>n+l.args.value,0n)).to.equal(value);
    }
    for (let p=0;p<2;p++) {
      balance.push(people.map(()=>0n));
      charity.push(p+2);
      const wallet=people[p+2].address;
      await step(s.addPool(wallet));
      balance[p][p+2]=1000000n*unit;
      await step(s.connect(op).charityFundBootstrap(p,balance[p][p+2],wallet));
    }
    let seed=75013548;
    const pick = n => {
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      return Math.floor(seed*n/4294967296);
    };
    for (let k=0;k<40;k++) {
      const p=pick(2), i=pick(2), row=balance[p], u=people[i], w=s.connect(u);
      const x=BigInt(1+pick(9))*unit;
      await network.provider.send("evm_increaseTime",[3600]);
      switch(row[i] ? pick(6) : pick(2)) {
        case 0: row[i]+=x; await step(w.deposit(p,x)); break;
        case 1: row[i]+=x; await step(s.connect(people[1-i]).depositFor(p,x,u.address)); break;
        case 2: {
          const out=row[i]; row[i]=0n;
          await paid(w.withdraw(p,out),i,out); break;
        }
        case 3: {
          const out=row[i]; row[i]=x;
          await paid(w.adjustStakes([p,p],[-out,x]),i,out); break;
        }
        case 4: await step(s.claimFor(p,u.address)); break;
        case 5: await step(w.claimMultiple([0,1])); break;
      }
    }
    balance[0][4]=balance[0][2]; balance[0][2]=0n; charity[0]=4;
    await step(s.migrateBootstrap(0,c.address,replacement.address));
    await step(s.shutdownPool(1));
    for (const i of [0,1]) {
      balance[0][i]+=unit;
      await step(s.connect(people[i]).deposit(0,unit));
      const out=balance[0][i]; balance[0][i]=0n;
      await paid(s.forceExitUserToSelf(0,people[i].address,i===1),i,out);
    }
  });
});
