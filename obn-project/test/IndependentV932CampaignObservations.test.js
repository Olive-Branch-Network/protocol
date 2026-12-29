"use strict";
// Deterministic reproduction of the one model/property disagreement the campaign found
// (variant B, seed 93215, reordering comparison). Not a defect: adjustStakes runs its entries
// in the order given, exactly as single calls would, so an order that passes through zero
// active pools restarts the wallet's staking session. stakedSince and cumulativeStakeSeconds
// then split the same time differently; their sum (stakeElapsed), every balance, position,
// reward and vote are the same in both orders. Both orders are also checked against the
// independent model by apply().
const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const L = require("./IndependentV932CampaignLib.test.js");
const { buildHistory } = require("./IndependentV932CampaignDriver.test.js");
const { UNIT } = L;

describe("Independent V9.3.2 campaign: observation reproduced deterministically", function () {
  this.timeout(0);
  before(async function () { await L.assertFrozen(); });

  it("adjustStakes order decides whether the staking session restarts; nothing else differs", async function () {
    const ctx = await L.deployFixture(93290, "A");
    ctx.opIndex = "setup";
    await buildHistory(ctx);
    const E = ctx.stakers[3];
    const st = ctx.st;
    expect(ctx.m.amtOf(241, E.addr)).to.equal(1000n * UNIT);
    expect(ctx.m.amtOf(1, E.addr)).to.equal(777n * UNIT);
    expect(await st.activePoolCount(E.addr)).to.equal(2n);
    const since0 = await st.stakedSince(E.addr), cum0 = await st.cumulativeStakeSeconds(E.addr);
    const m0 = ctx.m, clock0 = ctx.clock, T = ctx.clock + 1000n;
    const snap = await network.provider.send("evm_snapshot", []);
    const run = async (pids, changes) => {
      await L.apply(ctx, { name: "adjustStakes", actor: E, desc: `adjustStakes(${pids} / ${changes})`, T, full: true,
        send: L.txAs(ctx, E, "adjustStakes", [pids, changes]), model: m => m.adjustStakes(pids, changes) });
      const read = async () => ({
        since: await st.stakedSince(E.addr), cum: await st.cumulativeStakeSeconds(E.addr), elapsed: await st.stakeElapsed(E.addr),
        a241: await st.userAmount(241, E.addr), a1: await st.userAmount(1, E.addr), bal: await ctx.token.balanceOf(E.addr),
        supply: await ctx.token.totalSupply(), votes: await st.getPastVotingPower(E.addr, await ethers.provider.getBlockNumber()),
        debt241: await st.userRewardDebt(241, E.addr), claimed: await st.totalClaimedByUser(E.addr),
      });
      return read();
    };
    // order 1: exit 241, re-enter 241, exit 1 -> active pools 2,1,2,1: never zero
    const a = await run([241, 241, 1], [-1000n * UNIT, 5n * UNIT, -777n * UNIT]);
    await network.provider.send("evm_revert", [snap]);
    ctx.m = m0; ctx.clock = clock0;
    // order 2: exit 241, exit 1, re-enter 241 -> active pools 2,1,0,1: the session restarts at T
    const b = await run([241, 1, 241], [-1000n * UNIT, -777n * UNIT, 5n * UNIT]);
    console.log(`      order 1: stakedSince ${a.since} cumulative ${a.cum} stakeElapsed ${a.elapsed}`);
    console.log(`      order 2: stakedSince ${b.since} cumulative ${b.cum} stakeElapsed ${b.elapsed}`);
    expect(a.since).to.equal(since0); expect(a.cum).to.equal(cum0);
    expect(b.since).to.equal(T); expect(b.cum).to.equal(cum0 + (T - since0));
    for (const k of ["elapsed", "a241", "a1", "bal", "supply", "votes", "debt241", "claimed"]) expect(b[k], k).to.equal(a[k]);
  });

  after(async function () { await L.assertFrozen(); });
});
