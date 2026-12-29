const {expect}=require('chai');
const {ethers,network,upgrades}=require('hardhat');
const fs=require('fs');
describe('Independent V932 fork batch and sampled payout comparison',function(){
 this.timeout(240000);
 it('executes the Lens/staking batch on the real Timelock and preserves sampled exact payouts',async function(){
  if(network.name!=='hardhat'||!network.config.forking?.enabled)throw Error('Requires local fork');
  const S='0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2',L='0x2ae4df523040c0245a6F84342E4B06850c5bdb9b',T='0x86396526286769ace21982E798Df5eef2389f51c',SAFE='0x066e2FABb036deab7DC58bAde428F819AC3542DD';
  await network.provider.send('evm_mine');
  const s=await ethers.getContractAt('OBNStakingPoolsV931',S),lens=await ethers.getContractAt('OBNStakingLens',L);
  expect(await s.version()).to.equal('9.3.1');
  const token=await ethers.getContractAt('OBNToken',await s.stakingToken());
  const indexed=JSON.parse(fs.readFileSync(process.env.ANALYTICS_STATE||require('path').resolve(__dirname,'../../../analytics-data/state.json'))); // the analytics repository's data branch, as in V932ReleaseFork.test.js
  const counts={};for(const k of Object.keys(indexed.balances)){const u=k.split(':')[1];counts[u]=(counts[u]||0)+1;}
  const user=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
  const n=Number(await s.poolLength()),pids=[];for(let p=0;p<n;p++)if(await s.userAmount(p,user)>0n)pids.push(p);
  expect(pids.length).to.be.greaterThan(1);
  for(const a of [SAFE,user]){await network.provider.send('hardhat_impersonateAccount',[a]);await network.provider.send('hardhat_setBalance',[a,'0x56BC75E2D63100000']);}
  const v=await(await ethers.getContractFactory('OBNStakingPoolsV932')).deploy(),l=await(await ethers.getContractFactory('OBNStakingLens')).deploy();
  const iface=new ethers.Interface(['function upgradeToAndCall(address,bytes)','function initializeV932()']);
  const targets=[L,S],values=[0,0],data=[iface.encodeFunctionData('upgradeToAndCall',[l.target,'0x']),iface.encodeFunctionData('upgradeToAndCall',[v.target,iface.encodeFunctionData('initializeV932')])];
  const shared=require('../scripts/governance/v932_release').buildBatch({lensImpl:l.target,stakingImpl:v.target});expect(shared.targets).to.deep.equal(targets);expect(shared.calldatas).to.deep.equal(data);
  const tl=new ethers.Contract(T,['function scheduleBatch(address[],uint256[],bytes[],bytes32,bytes32,uint256)','function executeBatch(address[],uint256[],bytes[],bytes32,bytes32) payable','function getMinDelay() view returns(uint256)'],await ethers.getSigner(SAFE));
  const delay=Number(await tl.getMinDelay()),salt=ethers.id('independent-v932-2026-10-05');
  const when=Number((await ethers.provider.getBlock('latest')).timestamp)+delay+100;
  const recipients=[user,await s.treasury(),await s.charityFund()];for(const p of pids)recipients.push((await s.getPoolInfo(p))[0]);
  const root=await network.provider.send('evm_snapshot');
  async function branch(upgrade){
    if(upgrade){await network.provider.send('evm_setNextBlockTimestamp',[when-delay-99]);await tl.scheduleBatch(targets,values,data,ethers.ZeroHash,salt,delay);await network.provider.send('evm_setNextBlockTimestamp',[when-1]);await tl.executeBatch(targets,values,data,ethers.ZeroHash,salt);}
    const before=await Promise.all(recipients.map(a=>token.balanceOf(a)));
    await network.provider.send('evm_setNextBlockTimestamp',[when]);
    await s.connect(await ethers.getSigner(user)).claimMultiple(pids);
    return {deltas:await Promise.all(recipients.map(async(a,i)=>(await token.balanceOf(a))-before[i])),stakes:await Promise.all(pids.map(p=>s.userAmount(p,user))),debts:await Promise.all(pids.map(p=>s.userRewardDebt(p,user))),lens:await Promise.all(pids.map(p=>lens.getPoolStats(p)))};
  }
  const before=await branch(false);await network.provider.send('evm_revert',[root]);const after=await branch(true);expect(after).to.deep.equal(before);
  expect(await upgrades.erc1967.getImplementationAddress(S)).to.equal(v.target);expect(await upgrades.erc1967.getImplementationAddress(L)).to.equal(l.target);
  console.log('INDEPENDENT fork block',network.config.forking.blockNumber,'sample pools',pids.length,'exact balances/debts/stakes/Lens match');
 });
});
