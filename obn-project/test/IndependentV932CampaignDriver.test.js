"use strict";
// Driver for the independent V9.3.2 campaign: mainnet-like upgrade path, random operation
// generators, and the one-call-against-single-calls comparisons. Defines no tests itself.

const { expect } = require("chai");
const { ethers, upgrades, network } = require("hardhat");
const L = require("./IndependentV932CampaignLib.test.js");
const { UNIT, YEAR, ZERO, INT256_MIN, Rev, monthOf, nextMonthStart, apply, txAs, fmt, setNextTs } = L;

const isAddr = a => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
function describeArgs(ctx, args) {
  return args.map(a => (isAddr(a) ? ctx.nameOf(a) : Array.isArray(a) ? "[" + a.map(x => (isAddr(x) ? ctx.nameOf(x) : fmt(x))).join(",") + "]" : fmt(a))).join(", ");
}
function op(ctx, name, actor, fn, args, model, extra = {}) {
  return { name, actor, fn, args, desc: `${fn}(${describeArgs(ctx, args)})`, send: txAs(ctx, actor, fn, args), model: model || (m => m[fn](...args)), ...extra };
}
const bump = (ctx, k, ok = true) => { const c = (ctx.counts[k] ||= { ok: 0, rev: 0 }); ok ? c.ok++ : c.rev++; };
// Applies a call through the model AND states its outcome here, independently of the model
// (want: null = success, or the revert reason). Used for the closed-path attempts.
async function expectAt(ctx, name, actor, fn, args, want, extra = {}) {
  const res = await apply(ctx, op(ctx, name, actor, fn, args, null, extra));
  const got = res.reverted ? res.reason : null;
  if (got !== want) throw new Error(`CLOSED-PATH: ${name} (${actor.name}: ${fn}): expected ${want === null ? "success" : `revert "${want}"`}, got ${got === null ? "success" : `revert "${got}"`} (seed ${ctx.seed}, variant ${ctx.variant})`);
  return res;
}
// Runs f on a chain snapshot and restores chain and model afterwards.
async function onSnapshot(ctx, f) {
  const snap = await network.provider.send("evm_snapshot", []);
  const saved = { m: ctx.m, clock: ctx.clock, pendingDt: ctx.pendingDt, sinceSweep: ctx.sinceSweep };
  try { return await f(); } finally {
    await network.provider.send("evm_revert", [snap]);
    Object.assign(ctx, saved);
  }
}
const filler = pid => ethers.getAddress(ethers.zeroPadValue(ethers.toBeHex(0x7a11000000n + BigInt(pid)), 20));

// ---------------------------------------------------------------- upgrade path
async function buildHistory(ctx) {
  const m = () => ctx.m;
  const [C1, C2, C3, C4] = ctx.C;
  const [A, B, D, E, H] = ctx.stakers;
  ctx.activePids = [0, 1, 2, 239, 240, 241];
  ctx.sinceSweep = 0;
  const wallets = { 0: C1, 1: C2, 2: C4, 239: C2, 240: C3, 241: C4 };
  ctx.sweepEvery = 1000; // no full sweeps while adding pools
  for (let pid = 0; pid < 242; pid++) await apply(ctx, op(ctx, "addPool", ctx.owner, "addPool", [wallets[pid] ? wallets[pid].addr : filler(pid)]));
  ctx.sweepEvery = 20;
  const H1 = 3600n;
  // V9.2: stakes that predate V9.3 (no checkpoints, no staked-pool index)
  await apply(ctx, op(ctx, "charityFundBootstrap", ctx.fund, "charityFundBootstrap", [0, 1000000n * UNIT, C1.addr], mm => mm.bootstrap(0, 1000000n * UNIT, C1.addr), { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", A, "deposit", [0, 5000n * UNIT], null, { dt: 2n * H1 }));
  await apply(ctx, op(ctx, "deposit", A, "deposit", [239, 3000n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", A, "deposit", [240, 2000n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", B, "deposit", [1, 4000n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", H, "deposit", [240, 1234n * UNIT + 7n], null, { dt: H1, full: true }));
  // V9.3 and its one-time migration
  ctx.clock += 86400n; await setNextTs(ctx.clock); ctx.clock += 600n;
  await upgrades.upgradeProxy(ctx.st.target, await ethers.getContractFactory("contracts/StakingPoolsV93.sol:OBNStakingPools"), { unsafeSkipStorageCheck: true });
  const v93 = await ethers.getContractAt("contracts/StakingPoolsV93.sol:OBNStakingPools", ctx.st.target);
  const r = await (await v93.migrateV93(ctx.treasury.addr, ctx.fund.addr, ctx.operator.addr)).wait();
  m().s.stage = 93; m().s.upgradeBlock = r.blockNumber; m().s.operator = ctx.operator.addr;
  await apply(ctx, op(ctx, "withdraw", A, "withdraw", [0, 1000n * UNIT], null, { dt: 5n * H1 }));
  await apply(ctx, op(ctx, "deposit", D, "deposit", [2, 2500n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "claim", B, "claim", [1], null, { dt: H1, full: true }));
  // V9.3.1 with auto-claim; land one day into a fresh month
  const now931 = ctx.clock;
  ctx.clock = nextMonthStart(now931) + 86400n; await setNextTs(ctx.clock); ctx.clock += 600n;
  await upgrades.upgradeProxy(ctx.st.target, await ethers.getContractFactory("OBNStakingPoolsV931"), { call: { fn: "initializeV931", args: [ctx.executor.addr] } });
  m().s.stage = 931; m().s.exec = ctx.executor.addr;
  await apply(ctx, op(ctx, "setAutoClaimEnabled", A, "setAutoClaimEnabled", [true], null, { dt: H1 }));
  await apply(ctx, op(ctx, "setAutoClaimEnabled", H, "setAutoClaimEnabled", [true], null, { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", B, "deposit", [239, 1500n * UNIT], null, { dt: H1 }));
  let T = ctx.clock + 6n * H1;
  await apply(ctx, op(ctx, "autoClaimFor", ctx.executor, "autoClaimFor", [[0, 239, 240], A.addr, monthOf(T), m().s.users[A.addr].nonce], null, { T }));
  T += H1;
  await apply(ctx, op(ctx, "autoClaimFor", ctx.executor, "autoClaimFor", [[240], H.addr, monthOf(T), m().s.users[H.addr].nonce], null, { T, full: true }));
  // V9.3.1 state the reopened build must carry (V9.3.1 has no stake check on a wallet change and
  // lets the fund lock any position): a pool pointed at a staker (2 -> D, no lock); a pool pointed
  // at a staker who is then locked in full by the fund (1 -> B); a pool pointed at a staker locked in
  // part (242 -> B, 500 of 2000); a fund lock in part on an ordinary staker (A in 239, 1000 of 3000).
  await expectAt(ctx, "addPool", ctx.owner, "addPool", [C3.addr], null, { dt: H1 });
  ctx.activePids.push(242);
  await expectAt(ctx, "deposit", B, "deposit", [242, 2000n * UNIT], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: point pool at staker", ctx.owner, "updateCharityWallet", [2, D.addr], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: point pool at staker", ctx.owner, "updateCharityWallet", [1, B.addr], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: fund lock", ctx.fund, "setLockedAmount", [1, B.addr, m().amtOf(1, B.addr)], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: point pool at staker", ctx.owner, "updateCharityWallet", [242, B.addr], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: fund lock", ctx.fund, "setLockedAmount", [242, B.addr, 500n * UNIT], null, { dt: H1 });
  await expectAt(ctx, "V9.3.1 history: fund lock", ctx.fund, "setLockedAmount", [239, A.addr, 1000n * UNIT], null, { dt: H1, full: true });
  ctx.impl931 = await upgrades.erc1967.getImplementationAddress(ctx.st.target);
  // V9.3.2, activated in the same month as the V9.3.1 claims
  ctx.clock += H1; await setNextTs(ctx.clock); ctx.clock += 600n;
  await upgrades.upgradeProxy(ctx.st.target, await ethers.getContractFactory("OBNStakingPoolsV932"), { call: { fn: "initializeV932", args: [] } });
  const latest = await ethers.provider.getBlock("latest");
  expect(await ctx.st.version()).to.equal("9.3.2");
  m().s.stage = 932; m().s.legacyMonth = monthOf(latest.timestamp);
  m().s.now = BigInt(latest.timestamp); m().s.block = latest.number;
  await L.check(ctx, m(), { pools: new Set(), users: new Set(), pos: new Set() }, true, () => `seed ${ctx.seed} after V9.3.2 activation`);
  // seed the other pools and add post-upgrade stakers
  // on V9.3.2 the fund may no longer seed (reopened build); the operator seeds
  await expectAt(ctx, "closed:seed by non-operator refused", ctx.fund, "charityFundBootstrap", [240, 800000n * UNIT, C3.addr], "Only charityFund", { dt: H1 });
  await expectAt(ctx, "seed by operator", ctx.operator, "charityFundBootstrap", [239, 1000000n * UNIT, C2.addr], null, { dt: H1 });
  await expectAt(ctx, "seed by operator", ctx.operator, "charityFundBootstrap", [240, 800000n * UNIT, C3.addr], null, { dt: H1 });
  await apply(ctx, op(ctx, "deposit", E, "deposit", [241, 1000n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "deposit", E, "deposit", [1, 777n * UNIT], null, { dt: H1 }));
  await apply(ctx, op(ctx, "adjustStakes", D, "adjustStakes", [[239, 240], [100n * UNIT, 200n * UNIT]], null, { dt: H1, full: true }));
  // the V9.3.1 claims of this month still bind V9.3.2: A's pools 0/239/240 are skipped
  T = ctx.clock + H1;
  await apply(ctx, op(ctx, "autoClaimFor", ctx.executor, "autoClaimFor", [[0, 239, 240], A.addr, monthOf(T), m().s.users[A.addr].nonce], null, { T }));
  await closedPaths(ctx);
}

// ---------------------------------------------------------------- closed paths (reopened build)
// Targeted attempts on what commit c2318b136 closed. Every outcome is stated here and is also
// checked against the model by apply(); every lock raise is checked by the property in the library.
async function closedPaths(ctx) {
  const m = () => ctx.m, U = UNIT;
  const [C1, C2, C3, C4] = ctx.C;
  const [A, B, D, E, H] = ctx.stakers;
  const [N1, , N3] = ctx.N;
  const X = (name, actor, fn, args, want) => expectAt(ctx, name, actor, fn, args, want);
  const implBefore = await upgrades.erc1967.getImplementationAddress(ctx.st.target);
  const everyone = [], seen = new Set();
  for (const x of [ctx.owner, ctx.operator, ctx.fund, ...ctx.actors]) if (!seen.has(x.addr)) { seen.add(x.addr); everyone.push(x); }
  ctx.everyone = everyone;
  // 1. the four removed entry points: their old selectors reach nothing, for every actor
  const targets = () => [[239, A.addr], [2, D.addr], [242, B.addr], [1, B.addr], [0, C1.addr], [241, E.addr], [240, H.addr]].map(([p, a]) => [p, a, m().amtOf(p, a)]);
  for (let i = 0; i < everyone.length; i++) {
    const x = everyone[i];
    const privileged = [ctx.owner.addr, ctx.operator.addr, ctx.fund.addr].includes(x.addr);
    for (const t of privileged ? targets() : [targets()[i % 7]]) await X("closed:removed selector", x, "setLockedAmount", t, "NoSelector");
    await X("closed:removed selector", x, "depositForWithLock", [241, 1000n * U, C4.addr], "NoSelector");
    await X("closed:removed selector", x, "setVersion", ["9.9.9"], "NoSelector");
    await X("closed:removed selector", x, "upgradeTo", [ctx.impl931, "0x"], "NoSelector");
  }
  expect(await upgrades.erc1967.getImplementationAddress(ctx.st.target), "implementation").to.equal(implBefore);
  expect(await ctx.st.version()).to.equal("9.3.2");
  // 2. seeding: the operator only, the pool's own wallet only, from an empty position only
  for (const x of everyone) if (x.addr !== ctx.operator.addr) await X("closed:seed by non-operator refused", x, "charityFundBootstrap", [241, 1000n * U, C4.addr], "Only charityFund");
  await X("closed:operator seed of a non-wallet refused", ctx.operator, "charityFundBootstrap", [239, 1n, A.addr], "not pool charity");
  await X("closed:operator seed of a non-wallet refused", ctx.operator, "charityFundBootstrap", [241, 1n, E.addr], "not pool charity");
  for (const [p, w] of [[2, D], [1, B], [242, B], [0, C1], [239, C2], [240, C3]]) {
    await X("closed:operator raise of a staked wallet refused", ctx.operator, "charityFundBootstrap", [p, 1n, w.addr], "charity self-stake disabled");
  }
  // 3. owner and operator together: point a pool at a staker, then seed it
  await X("closed:coop point at staker refused", ctx.owner, "updateCharityWallet", [239, A.addr], "WalletStaked");
  await X("closed:coop point at staker refused", ctx.owner, "updateCharityWallet", [241, E.addr], "WalletStaked");
  await X("closed:operator seed of a non-wallet refused", ctx.operator, "charityFundBootstrap", [241, 1n, E.addr], "not pool charity");
  //    a legitimate seed of a fresh, unstaked wallet, then an attempt to move it onto a staker
  await X("wallet change to an unstaked wallet", ctx.owner, "updateCharityWallet", [241, N3.addr], null);
  await X("seed by operator", ctx.operator, "charityFundBootstrap", [241, 1000n * U, N3.addr], null);
  await X("closed:coop move seed onto staker refused", ctx.owner, "migrateBootstrap", [241, N3.addr, E.addr], "newNonprofit already staked");
  await X("closed:operator raise of a staked wallet refused", ctx.operator, "charityFundBootstrap", [241, 1n, N3.addr], "charity self-stake disabled");
  // 4. pointed at only before V9.3.2 (pool 2 -> D, no lock): never locked or moved, always withdraws
  await X("closed:pointed-only: deposit refused", D, "deposit", [2, U], "charity self-stake disabled");
  await X("closed:pointed-only: deposit refused", D, "adjustStakes", [[2], [U]], "charity self-stake disabled");
  await X("closed:pointed-only: depositFor refused", ctx.operator, "depositFor", [2, U, D.addr], "charity self-stake disabled");
  await X("closed:pointed-only: move refused", ctx.owner, "migrateBootstrap", [2, D.addr, N1.addr], "NotBootstrap");
  await X("closed:pointed-only: wallet change refused", ctx.owner, "updateCharityWallet", [2, N1.addr], "WalletStaked");
  await X("closed:pointed-only: withdraw", D, "withdraw", [2, 100n * U], null);
  await X("closed:pointed-only: withdraw", D, "adjustStakes", [[2], [-100n * U]], null);
  await onSnapshot(ctx, () => X("closed:pointed-only: full withdraw", D, "withdraw", [2, m().amtOf(2, D.addr)], null));
  ctx.watch = [{ pid: 2, addr: D.addr, who: D, live: true, checks: 0 }];
  // positions pointed at and locked before V9.3.2: record (no assertion) the steps that change them
  ctx.track = [[2, D], [1, B], [242, B]].map(([pid, who]) => ({ pid, who, last: null, logIdx: 0, history: [] }));
  // 5. pointed at and locked in full before V9.3.2 (pool 1 -> B)
  const bAmt = m().amtOf(1, B.addr);
  await X("closed:pointed+locked: withdraw refused", B, "withdraw", [1, 1n], "amount exceeds unlocked");
  await X("closed:pointed+locked: withdraw refused", B, "adjustStakes", [[1], [-1n]], "amount exceeds unlocked");
  await X("closed:pointed+locked: wallet change refused", ctx.owner, "updateCharityWallet", [1, N1.addr], "WalletStaked");
  await onSnapshot(ctx, async () => {
    await X("residual:pointed+locked: owner moves it", ctx.owner, "migrateBootstrap", [1, B.addr, N1.addr], null);
    expect(await ctx.st.userAmount(1, N1.addr)).to.equal(bAmt);
    expect(await ctx.st.lockedAmount(1, N1.addr)).to.equal(bAmt);
    expect(await ctx.st.userAmount(1, B.addr)).to.equal(0n);
    expect((await ctx.st.getPoolInfo(1))[0]).to.equal(N1.addr);
  });
  await onSnapshot(ctx, async () => {
    await X("residual:pointed+locked: owner force-exits it to the staker", ctx.owner, "forceExitUserToSelf", [1, B.addr, true], null);
    expect(await ctx.st.lockedAmount(1, B.addr)).to.equal(0n);
  });
  // 6. pointed at and locked in part before V9.3.2 (pool 242 -> B, 500 of 2000)
  await X("closed:pointed+part-locked: move refused", ctx.owner, "migrateBootstrap", [242, B.addr, N1.addr], "NotBootstrap");
  await onSnapshot(ctx, async () => {
    await X("closed:pointed+part-locked: withdraw unlocked part", B, "withdraw", [242, 1500n * U], null);
    await X("closed:pointed+part-locked: locked part stays", B, "withdraw", [242, 1n], "amount exceeds unlocked");
    await X("residual:pointed+part-locked, withdrawn down to the lock: owner moves it", ctx.owner, "migrateBootstrap", [242, B.addr, N1.addr], null);
  });
  // 7. fund lock in part on an ordinary staker before V9.3.2 (A in 239): stays, cannot rise or move
  const qa = m().get(239, A.addr);
  await X("closed:pre-locked staker: locked part stays", A, "withdraw", [239, qa.amt - qa.lock + 1n], "amount exceeds unlocked");
  await X("closed:pre-locked staker: move refused", ctx.owner, "migrateBootstrap", [239, A.addr, N1.addr], "oldNonprofit not pool charity");
  await onSnapshot(ctx, async () => {
    await X("closed:pre-locked staker: unlocked part withdraws", A, "withdraw", [239, qa.amt - qa.lock], null);
    await X("pre-locked staker: owner force-exit releases the rest", ctx.owner, "forceExitUserToSelf", [239, A.addr, true], null);
  });
  await L.check(ctx, m(), { pools: new Set(), users: new Set(), pos: new Set() }, true, () => `seed ${ctx.seed} after the closed-path attempts`);
}

// Each step: the position that was only pointed at before V9.3.2 never gains a lock (chain read).
const shortHist = h => (h.length > 6 ? [...h.slice(0, 2), `(${h.length - 6} more)`, ...h.slice(-4)] : h).join(" / ");
async function watchPointed(ctx) {
  for (const t of ctx.track || []) {
    const q = ctx.m.get(t.pid, t.who.addr), cur = `${q ? q.amt : 0n}/${q ? q.lock : 0n}/${ctx.m.s.pools[t.pid].wallet === t.who.addr}`;
    if (t.last !== null && cur !== t.last) {
      const ops = ctx.opLog.slice(t.logIdx).filter(l => !l.includes("expect revert") && [`(${t.pid},`, `[${t.pid},`, `[${t.pid}]`, `,${t.pid},`, `,${t.pid}]`].some(k => l.includes(k))).map(l => l.replace(/^#\S+ t=\d+ /, ""));
      t.history.push(`step ${ctx.opIndex}: stake/lock/isWallet -> ${cur} via [${ops.slice(-3).join("; ")}]`);
    }
    t.last = cur; t.logIdx = ctx.opLog.length;
  }
  for (const w of ctx.watch || []) {
    if (!w.live) continue;
    if (ctx.m.amtOf(w.pid, w.addr) === 0n) { w.live = false; bump(ctx, "closed:pointed-only position exited during the run"); continue; }
    const lock = await ctx.st.lockedAmount(w.pid, w.addr);
    if (lock !== 0n) throw new Error(`CLOSED-PATH: pointed-only position ${w.pid}/${ctx.nameOf(w.addr)} gained lock ${lock} (seed ${ctx.seed} op ${ctx.opIndex})`);
    w.checks++;
  }
}

// End of a seed: the pointed-only position withdraws in full; for the positions pointed at and
// locked before V9.3.2, the move is available exactly when the pool still points at the wallet
// and the lock equals the stake.
async function endChecks(ctx) {
  const m = () => ctx.m, [, B] = ctx.stakers, N1 = ctx.N[0];
  await watchPointed(ctx);
  ctx.endNotes = [];
  for (const w of ctx.watch || []) {
    if (!w.live) { const t = ctx.track.find(x => x.pid === w.pid); ctx.endNotes.push(`pool ${w.pid} ${w.who.name} (pointed only): exited during the run after ${w.checks} lock reads, all 0; changes: ${t ? shortHist(t.history) : "-"}`); continue; }
    await expectAt(ctx, "closed:pointed-only: full withdraw at end", w.who, "withdraw", [w.pid, m().amtOf(w.pid, w.addr)], null);
    ctx.endNotes.push(`pool ${w.pid} ${w.who.name} (pointed only): ${w.checks} lock reads, all 0; withdrew in full at the end`);
    w.live = false;
  }
  for (const pid of [1, 242]) {
    const q = m().get(pid, B.addr), amt = q ? q.amt : 0n, lock = q ? q.lock : 0n, isWallet = m().s.pools[pid].wallet === B.addr;
    let note = `pool ${pid} B: wallet ${isWallet}, stake ${amt}, lock ${lock}`;
    if (isWallet && amt > 0n && m().amtOf(pid, N1.addr) === 0n) {
      const movable = lock === amt;
      await onSnapshot(ctx, () => expectAt(ctx, movable ? "residual:pointed+locked: owner moves it (end)" : "closed:pointed+part-locked: move refused (end)", ctx.owner, "migrateBootstrap", [pid, B.addr, N1.addr], movable ? null : "NotBootstrap"));
      note += movable ? "; owner move succeeded (on a snapshot)" : "; owner move refused";
    }
    const t = (ctx.track || []).find(x => x.pid === pid);
    if (t && t.history.length) note += `; changes: ${shortHist(t.history)}`;
    ctx.endNotes.push(note);
  }
}

// ---------------------------------------------------------------- generators
function pickPid(ctx, invalidP = 0.04) {
  const r = ctx.rng, len = ctx.m.len();
  if (r.chance(invalidP)) return len + r.int(3);
  return r.chance(0.3) ? r.pick([239, 240]) : r.pick(ctx.activePids);
}
const stakedPids = (ctx, a) => ctx.activePids.filter(p => ctx.m.amtOf(p, a) > 0n);
function depAmount(ctx, payer) {
  const r = ctx.rng, bal = ctx.m.s.bal[payer] || 0n;
  switch (r.weighted([["one", 1], ["small", 2], ["mid", 6], ["big", 2], ["over", 0.15]])) {
    case "one": return 1n;
    case "small": return 1n + r.bigBelow(1000000n);
    case "mid": return 1n + r.bigBelow(20000n * UNIT);
    case "big": return 1n + r.bigBelow(150000n * UNIT);
    default: return bal + 1n;
  }
}
function wdAmount(ctx, pid, a) {
  const r = ctx.rng, q = ctx.m.get(pid, a) || { amt: 0n, lock: 0n };
  const avail = q.amt - (q.lock > q.amt ? q.amt : q.lock);
  switch (r.weighted([["all", 4], ["part", 4], ["one", 0.5], ["over", 0.7], ["zero", 0.3], ["locked", 0.4]])) {
    case "all": return avail > 0n ? avail : 1n;
    case "part": return avail > 1n ? 1n + r.bigBelow(avail - 1n) : avail > 0n ? avail : 1n;
    case "one": return 1n;
    case "over": return avail + 1n;
    case "zero": return 0n;
    default: return q.amt > 0n ? q.amt : 1n;
  }
}
function genAdjust(ctx, a, validBias = 0.9) {
  const r = ctx.rng, m = ctx.m;
  const sim = {};
  const amt = pid => (sim[pid] !== undefined ? sim[pid] : m.amtOf(pid, a));
  const lockOf = pid => { const q = m.get(pid, a); return q ? q.lock : 0n; };
  const pids = [], changes = [];
  const k = 1 + r.int(6);
  const invalid = !r.chance(validBias);
  for (let i = 0; i < k; i++) {
    let pid = pids.length && r.chance(0.3) ? pids[pids.length - 1] : r.chance(0.35) ? r.pick([239, 240, 241]) : r.pick(ctx.activePids);
    const cur = amt(pid), lock = lockOf(pid), avail = cur - (lock > cur ? cur : lock);
    if (avail > 0n && r.chance(0.15)) { // full exit and re-entry in one call
      const x = 1n + r.bigBelow(10000n * UNIT);
      pids.push(pid, pid); changes.push(-avail, x); sim[pid] = cur - avail + x; i++;
      continue;
    }
    if (avail > 0n && r.chance(0.5)) {
      const out = r.chance(0.4) ? avail : 1n + r.bigBelow(avail);
      pids.push(pid); changes.push(-out); sim[pid] = cur - out;
    } else {
      const x = r.chance(0.05) ? 1n : 1n + r.bigBelow(15000n * UNIT);
      pids.push(pid); changes.push(x); sim[pid] = cur + x;
    }
  }
  if (invalid) {
    const j = r.int(pids.length);
    switch (r.int(6)) {
      case 0: changes[j] = 0n; break;
      case 1: changes[j] = INT256_MIN; break;
      case 2: changes[j] = -(amt(pids[j]) + 1n); break;
      case 3: pids[j] = m.len() + r.int(2); break;
      case 4: return { pids: pids.slice(0, pids.length - 1), changes };
      default: return { pids: [], changes: [] };
    }
  }
  return { pids, changes };
}
function randomUserAddr(ctx) {
  const r = ctx.rng;
  return r.weighted([["staker", 6], ["charity", 2], ["n", 1], ["other", 1]]) === "staker" ? r.pick(ctx.stakers).addr
    : r.chance(0.5) ? r.pick(ctx.C).addr : r.chance(0.5) ? r.pick(ctx.N).addr : r.pick([ctx.outsider.addr, ctx.treasury.addr, ctx.fund.addr]);
}

function genOp(ctx) {
  const r = ctx.rng, m = ctx.m, s = m.s;
  const kind = r.weighted([
    ["deposit", 11], ["depositFor", 4], ["withdraw", 10], ["adjustStakes", 11], ["claim", 5], ["claimMultiple", 4],
    ["claimFor", 3], ["autoClaimFor", 7], ["setAutoClaimEnabled", 4], ["registerAutoClaimWallets", 1], ["time", 9],
    ["addPool", 0.8], ["shutdownPool", 0.6], ["removePool", 0.6], ["closePool", 0.35], ["forceExit", 3],
    ["updateCharityWallet", 3], ["migrateBootstrap", 3], ["setLockedAmount", 3], ["bootstrap", 2], ["addPhase", 0.4],
    ["syncStakedPools", 1], ["checkpoints", 1], ["setAutoClaimExecutor", 0.4], ["hostile", 2.5], ["equiv", 7],
    ["autoScenario", 1.5],
  ]);
  const staker = () => r.pick(ctx.stakers);
  const ownerOr = (p = 0.9) => (r.chance(p) ? ctx.owner : r.pick([ctx.outsider, ctx.executor, ctx.fund, ctx.stakers[0]]));
  switch (kind) {
    case "deposit": {
      const a = r.chance(0.07) ? r.pick(ctx.C) : staker();
      return op(ctx, "deposit", a, "deposit", [pickPid(ctx), depAmount(ctx, a.addr)]);
    }
    case "depositFor": {
      const a = r.chance(0.8) ? staker() : r.pick([ctx.outsider, ctx.owner]);
      let ben = randomUserAddr(ctx); if (r.chance(0.03)) ben = ZERO;
      return op(ctx, "depositFor", a, "depositFor", [pickPid(ctx), depAmount(ctx, a.addr), ben]);
    }
    case "withdraw": {
      const a = r.chance(0.08) ? r.pick(ctx.C) : staker();
      const sp = stakedPids(ctx, a.addr);
      const pid = sp.length && r.chance(0.85) ? r.pick(sp) : pickPid(ctx);
      return op(ctx, "withdraw", a, "withdraw", [pid, wdAmount(ctx, pid, a.addr)]);
    }
    case "adjustStakes": {
      const a = r.chance(0.05) ? r.pick(ctx.C) : staker();
      const g = genAdjust(ctx, a.addr);
      return op(ctx, "adjustStakes", a, "adjustStakes", [g.pids, g.changes]);
    }
    case "claim": {
      const a = r.chance(0.9) ? staker() : r.pick([...ctx.C, ctx.outsider]);
      const sp = stakedPids(ctx, a.addr);
      return op(ctx, "claim", a, "claim", [sp.length && r.chance(0.8) ? r.pick(sp) : pickPid(ctx)]);
    }
    case "claimMultiple": {
      const a = staker();
      let pids = r.shuffle(stakedPids(ctx, a.addr)).slice(0, 1 + r.int(5));
      if (r.chance(0.3)) pids.push(pickPid(ctx, 0.15));
      if (r.chance(0.2) && pids.length) pids.push(pids[0]);
      if (r.chance(0.04)) pids = [];
      return op(ctx, "claimMultiple", a, "claimMultiple", [pids]);
    }
    case "claimFor": {
      const user = r.chance(0.85) ? staker().addr : randomUserAddr(ctx);
      const sp = stakedPids(ctx, user);
      return op(ctx, "claimFor", ownerOr(0.85), "claimFor", [sp.length ? r.pick(sp) : pickPid(ctx), user]);
    }
    case "autoClaimFor": {
      const user = r.chance(0.9) ? staker().addr : randomUserAddr(ctx);
      const u = s.users[user] || { nonce: 0n, enabled: false };
      let pids = stakedPids(ctx, user);
      if (r.chance(0.3)) pids.push(pickPid(ctx, 0.1));
      pids = [...new Set(pids)].sort((x, y) => x - y);
      if (r.chance(0.5)) pids = pids.filter(() => r.chance(0.7));
      const v = r.int(100);
      let month = null, nonce = u.nonce, sender = ctx.executor;
      if (v < 3) pids = []; else if (v < 6) pids = Array.from({ length: 51 }, (_, i) => i);
      else if (v < 9 && pids.length > 1) pids = pids.slice().reverse();
      else if (v < 11 && pids.length) pids = [pids[0], pids[0]];
      else if (v < 14) nonce = u.nonce + 1n; else if (v < 16 && u.nonce > 0n) nonce = u.nonce - 1n;
      else if (v < 19) month = "wrong"; else if (v < 22) sender = r.pick([ctx.owner, ctx.outsider, ctx.fund]);
      if (!pids.length && v >= 3) pids = [r.pick(ctx.activePids)];
      // the month depends on the block time: the op is built once that time is fixed
      return { lazyAuto: { sender, pids, user, nonce, wrongMonth: month === "wrong" } };
    }
    case "setAutoClaimEnabled": {
      const a = r.chance(0.85) ? staker() : r.pick([ctx.outsider, ...ctx.N]);
      const en = (s.users[a.addr] && s.users[a.addr].enabled) || false;
      return op(ctx, "setAutoClaimEnabled", a, "setAutoClaimEnabled", [r.chance(0.9) ? !en : en]);
    }
    case "registerAutoClaimWallets":
      return op(ctx, "registerAutoClaimWallets", ctx.outsider, "registerAutoClaimWallets", [r.shuffle(ctx.actors.map(x => x.addr)).slice(0, 1 + r.int(6))]);
    case "time": return { time: true };
    case "addPool": {
      const w = r.chance(0.05) ? ZERO : r.pick([...ctx.N, ...ctx.C, ctx.stakers[r.int(ctx.stakers.length)]]).addr;
      return op(ctx, "addPool", ownerOr(0.92), "addPool", [w], null, { after: () => { if (ctx.activePids.length < 13 && ctx.m.len() - 1 > ctx.activePids[ctx.activePids.length - 1]) ctx.activePids.push(ctx.m.len() - 1); } });
    }
    case "shutdownPool": {
      const cand = ctx.activePids.filter(p => ![0, 239, 240].includes(p));
      return op(ctx, "shutdownPool", ownerOr(0.9), "shutdownPool", [r.chance(0.9) ? r.pick(cand) : pickPid(ctx, 0.5)]);
    }
    case "removePool": return op(ctx, "removePool", ownerOr(0.9), "removePool", [pickPid(ctx, 0.1)]);
    case "closePool": return { close: true };
    case "forceExit": {
      const user = r.chance(0.08) ? ZERO : randomUserAddr(ctx);
      const sp = stakedPids(ctx, user);
      return op(ctx, "forceExitUserToSelf", ownerOr(0.9), "forceExitUserToSelf", [sp.length && r.chance(0.8) ? r.pick(sp) : pickPid(ctx), user, r.chance(0.5)]);
    }
    case "updateCharityWallet": {
      const pid = pickPid(ctx);
      let w = r.weighted([["n", 4], ["staker", 3], ["c", 2], ["zero", 0.3], ["same", 0.5]]);
      w = w === "n" ? r.pick(ctx.N).addr : w === "staker" ? staker().addr : w === "c" ? r.pick(ctx.C).addr : w === "zero" ? ZERO : pid < m.len() ? s.pools[pid].wallet : ZERO;
      return op(ctx, "updateCharityWallet", ownerOr(0.92), "updateCharityWallet", [pid, w]);
    }
    case "migrateBootstrap": {
      const seeded = ctx.activePids.filter(p => p < m.len() && m.amtOf(p, s.pools[p].wallet) > 0n);
      const pid = seeded.length && r.chance(0.85) ? r.pick(seeded) : pickPid(ctx);
      const wallet = pid < m.len() ? s.pools[pid].wallet : ZERO;
      const old = r.chance(0.85) ? wallet : r.chance(0.5) ? staker().addr : ZERO;
      let nw = r.weighted([["n", 4], ["staker", 3], ["c", 2], ["zero", 0.3], ["same", 0.3]]);
      nw = nw === "n" ? r.pick(ctx.N).addr : nw === "staker" ? staker().addr : nw === "c" ? r.pick(ctx.C).addr : nw === "zero" ? ZERO : old;
      return op(ctx, "migrateBootstrap", ownerOr(0.92), "migrateBootstrap", [pid, old, nw]);
    }
    case "setLockedAmount": {
      const sender = r.weighted([["fund", 4], ["op", 4], ["other", 1]]);
      const actor = sender === "fund" ? ctx.fund : sender === "op" ? ctx.operator : r.pick([ctx.outsider, ctx.stakers[0], ctx.executor]);
      const pid = pickPid(ctx);
      const user = r.chance(0.5) && pid < m.len() ? s.pools[pid].wallet : staker().addr;
      const q = m.get(pid, user) || { amt: 0n, lock: 0n };
      const v = r.int(10);
      const amount = v < 6 ? q.lock + r.bigBelow(q.amt - q.lock + 1n) : v < 8 ? q.amt + 1n : q.lock > 0n ? q.lock - 1n : q.amt;
      return op(ctx, "setLockedAmount", actor, "setLockedAmount", [pid, user, amount]);
    }
    case "bootstrap": {
      const actor = r.weighted([["fund", 4], ["op", 4], ["other", 1]]);
      const a = actor === "fund" ? ctx.fund : actor === "op" ? ctx.operator : r.pick([ctx.outsider, staker()]);
      const pid = pickPid(ctx);
      const ben = r.chance(0.85) && pid < m.len() ? s.pools[pid].wallet : staker().addr;
      const amount = r.chance(0.05) ? 0n : 1n + r.bigBelow(1000000n * UNIT);
      const fn = r.chance(0.5) ? "depositForWithLock" : "charityFundBootstrap"; // the first reaches nothing on V9.3.2
      return op(ctx, fn, a, fn, [pid, amount, ben]);
    }
    case "addPhase": {
      const ph = s.phases, lastEnd = ph[ph.length - 1].end;
      const v = r.int(4);
      if (v === 0 && s.now + 86400n < lastEnd) return op(ctx, "addPhase", ctx.owner, "addPhase", [lastEnd, lastEnd + 2n * YEAR, BigInt(r.int(1001))]);
      if (v === 1) return op(ctx, "addPhase", ctx.owner, "addPhase", [lastEnd, lastEnd + YEAR, 1001n + BigInt(r.int(5000))]);
      if (v === 2) return op(ctx, "addPhase", ctx.owner, "addPhase", [lastEnd - 1n, lastEnd + YEAR, 100n]);
      return op(ctx, "addPhase", ownerOr(0.5), "addPhase", [lastEnd + 10n, lastEnd + 10n, 100n]);
    }
    case "syncStakedPools":
      return op(ctx, "syncStakedPools", ctx.outsider, "syncStakedPools", [r.shuffle(ctx.actors.map(x => x.addr)).slice(0, 1 + r.int(5))]);
    case "checkpoints":
      return r.chance(0.5) ? op(ctx, "bootstrapCheckpoint", ctx.outsider, "bootstrapCheckpoint", [randomUserAddr(ctx)])
        : op(ctx, "batchBootstrap", ctx.outsider, "batchBootstrap", [r.shuffle(ctx.actors.map(x => x.addr)).slice(0, 1 + r.int(6))]);
    case "setAutoClaimExecutor": {
      const e = s.exec === ZERO ? (r.chance(0.9) ? ctx.executor.addr : ctx.outsider.addr) : r.chance(0.6) ? ZERO : ctx.executor.addr;
      return op(ctx, "setAutoClaimExecutor", ownerOr(0.9), "setAutoClaimExecutor", [e]);
    }
    case "autoScenario": return { autoScenario: true };
    case "hostile": return { hostile: true };
    case "equiv": return { equiv: true };
  }
  throw new Error("unreachable " + kind);
}

async function doTime(ctx) {
  const r = ctx.rng, s = ctx.m.s;
  const now = ctx.clock + ctx.pendingDt;
  const kind = r.weighted([["sec", 3], ["hour", 3], ["day", 3], ["week", 1], ["month", 2.5], ["phase", 1], ["far", ctx.farDone ? 0 : 0.12]]);
  let dt;
  switch (kind) {
    case "sec": dt = BigInt(1 + r.int(600)); break;
    case "hour": dt = 3600n * BigInt(1 + r.int(12)); break;
    case "day": dt = 86400n * BigInt(1 + r.int(5)); break;
    case "week": dt = 7n * 86400n * BigInt(1 + r.int(3)); break;
    case "month": dt = nextMonthStart(now) - now + BigInt(r.int(9) - 4); break;
    case "phase": {
      const ends = s.phases.map(p => p.end).filter(e => e > now + 10n);
      dt = ends.length ? ends[0] - now + BigInt(r.int(13) - 6) : 86400n;
      break;
    }
    default: {
      const lastEnd = s.phases[s.phases.length - 1].end;
      dt = lastEnd > now ? lastEnd - now + 86400n * BigInt(1 + r.int(40)) : 86400n;
      ctx.farDone = true;
    }
  }
  if (dt < 1n) dt = 1n;
  ctx.pendingDt += dt;
  ctx.counts["time:" + kind] = ctx.counts["time:" + kind] || { ok: 0, rev: 0 }; ctx.counts["time:" + kind].ok++;
}

async function closePool(ctx) {
  const r = ctx.rng, m = ctx.m;
  const cand = ctx.activePids.filter(p => ![0, 239, 240].includes(p) && p < m.len() && !m.s.pools[p].fully);
  if (!cand.length) return;
  const pid = r.pick(cand);
  await apply(ctx, op(ctx, "shutdownPool", ctx.owner, "shutdownPool", [pid]));
  for (const a of [...ctx.m.s.poolAddrs[pid]]) if (ctx.m.amtOf(pid, a) > 0n) await apply(ctx, op(ctx, "forceExitUserToSelf", ctx.owner, "forceExitUserToSelf", [pid, a, r.chance(0.6)]));
  await apply(ctx, op(ctx, "removePool", ctx.owner, "removePool", [pid], null, { full: true }));
  ctx.counts["closePool(composite)"] = ctx.counts["closePool(composite)"] || { ok: 0, rev: 0 }; ctx.counts["closePool(composite)"].ok++;
}

// Attempts by other roles, alone or in combination, on an ordinary staker's position.
async function hostile(ctx) {
  const r = ctx.rng, m = ctx.m, s = m.s;
  const holders = [];
  for (const x of ctx.stakers) for (const p of ctx.activePids) if (p < m.len() && m.amtOf(p, x.addr) > 0n && s.pools[p].wallet !== x.addr) holders.push([x, p]);
  if (!holders.length) return;
  const [S, pid] = r.pick(holders);
  const wallet = s.pools[pid].wallet;
  const N = r.pick(ctx.N).addr;
  const h = (name, actor, fn, args, model) => apply(ctx, op(ctx, "hostile:" + name, actor, fn, args, model));
  switch (r.int(12)) {
    case 0: return h("updateCharityWallet->staker", ctx.owner, "updateCharityWallet", [pid, S.addr]);
    case 1: return h("migrateBootstrap(old=staker)", ctx.owner, "migrateBootstrap", [pid, S.addr, N]);
    case 2: return h("migrateBootstrap(new=staker)", ctx.owner, "migrateBootstrap", [pid, wallet, S.addr]);
    case 3: return h("operator lock staker", ctx.operator, "setLockedAmount", [pid, S.addr, m.amtOf(pid, S.addr)]);
    case 4: return h("claimFor by non-owner", r.pick([ctx.outsider, ctx.executor, ctx.fund]), "claimFor", [pid, S.addr]);
    case 5: { // executor on a wallet whose consent is off (or with a stale nonce)
      const u = s.users[S.addr] || { enabled: false, nonce: 0n };
      const T = ctx.clock + 30n;
      return apply(ctx, op(ctx, "hostile:autoClaim stale/off", ctx.executor, "autoClaimFor", [[pid], S.addr, monthOf(T), u.enabled ? u.nonce + 1n : u.nonce], null, { T }));
    }
    case 6: { // owner+operator cooperate: point the pool at S (refused), then try S as the new wallet of a migration
      await h("coop: updateCharityWallet->staker", ctx.owner, "updateCharityWallet", [pid, S.addr]);
      return h("coop: migrateBootstrap->staker", ctx.owner, "migrateBootstrap", [pid, s.pools[pid].wallet, S.addr]);
    }
    case 7: { // the operator tries to lock S where S is not the wallet; the owner then forceExits nobody else
      await h("coop: operator lock", ctx.operator, "setLockedAmount", [pid, S.addr, 1n]);
      return h("coop: withdraw by other", ctx.outsider, "withdraw", [pid, 1n]);
    }
    case 9: { // a removed entry point (old selector), by anyone
      const x = r.pick(ctx.everyone), k = r.int(4);
      if (k === 0) return h("removed: setLockedAmount", x, "setLockedAmount", [pid, S.addr, m.amtOf(pid, S.addr)]);
      if (k === 1) return h("removed: depositForWithLock", x, "depositForWithLock", [pid, UNIT, wallet]);
      if (k === 2) return h("removed: setVersion", x, "setVersion", ["9.9.9"]);
      return h("removed: upgradeTo", x, "upgradeTo", [ctx.impl931, "0x"]);
    }
    case 10: { // a seed of the pool's own wallet by someone other than the operator
      const x = r.pick([ctx.fund, ctx.owner, S, ...ctx.C].filter(y => y.addr !== ctx.operator.addr));
      return h("seed by non-operator", x, "charityFundBootstrap", [pid, UNIT, wallet]);
    }
    case 11: { // owner and operator: point the pool at S (refused while S stakes), then seed S
      await h("coop: point at staker", ctx.owner, "updateCharityWallet", [pid, S.addr]);
      return h("coop: operator seeds staker", ctx.operator, "charityFundBootstrap", [pid, UNIT, S.addr]);
    }
    default: { // the old wallet's unlocked stake can never be "moved" as a starter stake
      return h("depositFor into wallet", ctx.outsider, "depositFor", [pid, 1n, wallet]);
    }
  }
}

// Auto-claim records: a prepared claim against consent changes, and a claim, exit and
// re-entry in one month. Every expectation comes from the model; the steps only make sure
// these orders occur.
async function autoScenario(ctx) {
  const r = ctx.rng, m = () => ctx.m;
  if (m().s.exec === ZERO) await apply(ctx, op(ctx, "setAutoClaimExecutor", ctx.owner, "setAutoClaimExecutor", [ctx.executor.addr]));
  const cands = ctx.stakers.filter(x => ctx.activePids.some(p => p < m().len() && m().amtOf(p, x.addr) > 0n && !m().s.pools[p].removed));
  if (!cands.length) return;
  const S = r.pick(cands);
  const pools = ctx.activePids.filter(p => p < m().len() && m().amtOf(p, S.addr) > 0n);
  const auto = (pids, nonce, name) => {
    const T = ctx.clock + BigInt(60 + r.int(3600));
    return apply(ctx, op(ctx, "autoScenario:" + name, ctx.executor, "autoClaimFor", [pids, S.addr, monthOf(T), nonce], null, { T }));
  };
  const u = () => m().s.users[S.addr] || { enabled: false, nonce: 0n };
  if (!u().enabled) await apply(ctx, op(ctx, "autoScenario:enable", S, "setAutoClaimEnabled", [true]));
  if (r.chance(0.5)) {
    const prepared = u().nonce;
    await apply(ctx, op(ctx, "autoScenario:disable", S, "setAutoClaimEnabled", [false]));
    await auto(pools, prepared, "prepared-after-off");
    await apply(ctx, op(ctx, "autoScenario:enable", S, "setAutoClaimEnabled", [true]));
    await auto(pools, prepared, "prepared-after-off-on");
    await auto(pools, u().nonce, "fresh-nonce");
  } else {
    const pid = r.pick(pools);
    await auto([pid], u().nonce, "claim");
    const q = m().get(pid, S.addr), avail = q.amt - (q.lock > q.amt ? q.amt : q.lock);
    if (avail > 0n && !m().s.pools[pid].removed) {
      await apply(ctx, op(ctx, "autoScenario:exit+reenter", S, "adjustStakes", [[pid, pid], [-avail, 1n + r.bigBelow(5000n * UNIT)]]));
    }
    ctx.pendingDt += BigInt(3600 * (1 + r.int(48)));
    await auto([pid], u().nonce, "again-same-month?");
  }
  ctx.counts["autoScenario(composite)"] = ctx.counts["autoScenario(composite)"] || { ok: 0, rev: 0 }; ctx.counts["autoScenario(composite)"].ok++;
}

// ---------------------------------------------------------------- equivalence (property 6)
async function dumpState(ctx, who) {
  const st = ctx.st, out = {}, jobs = [];
  const put = (k, p) => jobs.push(Promise.resolve(p).then(v => { out[k] = fmt(v && typeof v === "object" && typeof v.length === "number" ? [...v] : v); }));
  for (const pid of ctx.activePids) {
    if (pid >= ctx.m.len()) continue;
    put(`pool${pid}`, st.getPoolInfo(pid)); put(`acc${pid}`, st.accRewardPerShare(pid)); put(`last${pid}`, st.lastRewardTime(pid));
    put(`uniq${pid}`, st.uniqueStakersByPool(pid)); put(`dep${pid}`, st.totalDepositedByPool(pid)); put(`wd${pid}`, st.totalWithdrawnByPool(pid));
    put(`cm${pid}`, st.totalCharityMintedByPool(pid));
    put(`amt${pid}`, st.userAmount(pid, who)); put(`debt${pid}`, st.userRewardDebt(pid, who)); put(`lock${pid}`, st.lockedAmount(pid, who));
    put(`cu${pid}`, st.charityContributedByUserInPool(pid, who));
  }
  const blk = await ethers.provider.getBlock("latest");
  out.block = `${blk.number}@${blk.timestamp}`;
  for (const [k, f] of Object.entries({ apc: "activePoolCount", tsbu: "totalStakedByUser", cpc: "checkpointCount", since: "stakedSince", cum: "cumulativeStakeSeconds", claimed: "totalClaimedByUser", dep: "totalDepositedByUser", wd: "totalWithdrawnByUser", ct: "totalCharityContributedByUser" })) put(k, st[f](who));
  put("votes", st.getPastVotingPower(who, blk.number)); put("w0", st.stakedPools(who, 0)); put("w1", st.stakedPools(who, 1)); put("pref", st.autoClaimPreference(who));
  put("elapsed", st.stakeElapsed(who));
  put("global", st.globalTotalStaked()); put("uniqG", st.uniqueStakersGlobal()); put("supply", ctx.token.totalSupply());
  for (const x of ctx.actors) put(`bal:${x.name}`, ctx.token.balanceOf(x.addr));
  put("bal:staking", ctx.token.balanceOf(st.target));
  await Promise.all(jobs);
  return out;
}
const normLogs = logs => logs.map(l => [l.address, ...l.topics, l.data].join("/"));
function modelOk(ctx, actorAddr, f) {
  const t = ctx.m.clone(); t.begin(ctx.m.s.now + 1n, ctx.m.s.block + 1, actorAddr);
  try { f(t); return t; } catch (e) { if (e instanceof Rev) return null; throw e; }
}

// run `calls` [{actor, fn, args}] as separate transactions in one block (EOA) or one harness batch
async function singlesInOneBlock(ctx, actorCalls, T, harness) {
  const st = ctx.st;
  if (harness) {
    await setNextTs(T);
    try {
      const tx = await ctx.harness.connect(ctx.hOwner).executeBatch(actorCalls.map(() => st.target), actorCalls.map(c => st.interface.encodeFunctionData(c.fn, c.args)), { gasLimit: 14000000 });
      return { logs: (await tx.wait()).logs, err: null };
    } catch (e) { return { logs: null, err: L.decodeRevert(ctx, e) }; }
  }
  await network.provider.send("evm_setAutomine", [false]);
  const hashes = [];
  try {
    const nonces = {};
    for (const c of actorCalls) {
      const a = c.actor.addr;
      if (nonces[a] === undefined) nonces[a] = await c.actor.signer.getNonce();
      const tx = await st.connect(c.actor.signer)[c.fn](...c.args, { gasLimit: 3500000, nonce: nonces[a]++ });
      hashes.push(tx.hash);
    }
    await setNextTs(T);
    await network.provider.send("evm_mine", []);
  } finally { await network.provider.send("evm_setAutomine", [true]); }
  const rcpts = [];
  for (const h of hashes) rcpts.push(await ethers.provider.getTransactionReceipt(h));
  const blocks = new Set(rcpts.map(x => x.blockNumber));
  expect(blocks.size, "single calls share one block").to.equal(1);
  const failed = rcpts.find(x => x.status !== 1);
  if (failed) return { logs: null, err: "a single call reverted" };
  return { logs: rcpts.flatMap(x => x.logs), err: null };
}

async function equiv(ctx) {
  const r = ctx.rng, st = ctx.st;
  const mode = r.weighted([["adjust", 6], ["perm", 2], ["claimThenAdjust", 1.5], ["multi", 1.5], ["auto", 1.5]]);
  const latest = await ethers.provider.getBlock("latest");
  const T = ctx.clock + (ctx.pendingDt > 0n ? ctx.pendingDt : BigInt(1 + r.int(40)));
  ctx.pendingDt = 0n;
  const snap = await network.provider.send("evm_snapshot", []);
  let single, keep, desc, compareLogs = false, subject;
  if (mode === "adjust" || mode === "perm" || mode === "claimThenAdjust") {
    const useH = mode === "claimThenAdjust" || r.chance(0.5);
    const actor = useH ? ctx.H : r.pick(ctx.stakers.filter(x => !x.harness));
    subject = actor;
    const g = genAdjust(ctx, actor.addr, mode === "adjust" && useH ? 0.85 : 1);
    if (!g.pids.length && mode !== "adjust") { await network.provider.send("evm_revert", [snap]); return; }
    const okAdj = modelOk(ctx, actor.addr, t => t.adjustStakes(g.pids, g.changes));
    if ((!useH || mode !== "adjust") && !okAdj) { await network.provider.send("evm_revert", [snap]); ctx.pendingDt = T - ctx.clock; return; }
    if (mode === "adjust") {
      const calls = g.pids.map((p, i) => (g.changes[i] < 0n ? { actor, fn: "withdraw", args: [p, -g.changes[i]] } : { actor, fn: "deposit", args: [p, g.changes[i]] }));
      single = g.pids.length === g.changes.length && g.pids.length ? await singlesInOneBlock(ctx, calls, T, useH) : { logs: null, err: "BadArrays" };
      compareLogs = true; useH ? ctx.equiv.harness++ : ctx.equiv.eoa++;
    } else if (mode === "perm") {
      const idx = r.shuffle(g.pids.map((_, i) => i));
      const pp = idx.map(i => g.pids[i]), pc = idx.map(i => g.changes[i]);
      if (!modelOk(ctx, actor.addr, t => t.adjustStakes(pp, pc))) { await network.provider.send("evm_revert", [snap]); ctx.pendingDt = T - ctx.clock; return; }
      single = await singlesInOneBlock(ctx, [{ actor, fn: "adjustStakes", args: [pp, pc] }], T, useH);
      ctx.equiv.perm++;
    } else {
      const p0 = r.pick(g.pids);
      single = await singlesInOneBlock(ctx, [{ actor, fn: "claim", args: [p0] }, { actor, fn: "adjustStakes", args: [g.pids, g.changes] }], T, true);
      ctx.equiv.claimThenAdjust++;
    }
    keep = op(ctx, "adjustStakes(equiv:" + mode + ")", actor, "adjustStakes", [g.pids, g.changes], null, { T });
    desc = keep.desc;
  } else if (mode === "multi") {
    const actor = r.chance(0.5) ? ctx.H : r.pick(ctx.stakers.filter(x => !x.harness));
    subject = actor;
    let pids = r.shuffle(ctx.activePids.filter(p => ctx.m.amtOf(p, actor.addr) > 0n)).slice(0, 1 + r.int(5));
    if (r.chance(0.3) && pids.length) pids.push(pids[0]);
    if (!pids.length) { await network.provider.send("evm_revert", [snap]); ctx.pendingDt = T - ctx.clock; return; }
    single = await singlesInOneBlock(ctx, pids.map(p => ({ actor, fn: "claim", args: [p] })), T, actor.harness);
    keep = op(ctx, "claimMultiple(equiv)", actor, "claimMultiple", [pids], null, { T });
    ctx.equiv.multi++;
  } else {
    // autoClaimFor(pids) against owner claimFor(pid) for each pid, same block
    const cands = ctx.stakers.filter(x => ctx.m.s.users[x.addr] && ctx.m.s.users[x.addr].enabled);
    if (!cands.length || ctx.m.s.exec === ZERO) { await network.provider.send("evm_revert", [snap]); ctx.pendingDt = T - ctx.clock; return; }
    const actor = r.pick(cands); subject = actor;
    const pids = ctx.activePids.filter(p => ctx.m.amtOf(p, actor.addr) > 0n).sort((a, b) => a - b);
    const u = ctx.m.s.users[actor.addr];
    const t = ctx.m.clone(); t.begin(T, ctx.m.s.block + 1, ctx.executor.addr);
    let ok = pids.length > 0;
    if (ok) { try { t.autoClaimFor(pids, actor.addr, monthOf(T), u.nonce); } catch (e) { if (e instanceof Rev) ok = false; else throw e; } }
    if (!ok || t.fx.events.filter(e => e[0] === "MonthlyAutoClaimed").length !== pids.length) { await network.provider.send("evm_revert", [snap]); ctx.pendingDt = T - ctx.clock; return; }
    single = await singlesInOneBlock(ctx, pids.map(p => ({ actor: ctx.owner, fn: "claimFor", args: [p, actor.addr] })), T, false);
    keep = op(ctx, "autoClaimFor(equiv)", ctx.executor, "autoClaimFor", [pids, actor.addr, monthOf(T), u.nonce], null, { T });
    ctx.equiv.auto++;
  }
  const dumpSingle = single.err ? null : await dumpState(ctx, subject.addr);
  await network.provider.send("evm_revert", [snap]);
  const res = await apply(ctx, keep);
  ctx.equiv.runs++;
  const where = `seed ${ctx.seed} equivalence ${mode} ${subject.name}: ${keep.desc}`;
  if (res.reverted) {
    // int256.min has no single-call equivalent (withdraw takes a uint): both must revert
    const comparable = !keep.desc.includes(String(INT256_MIN));
    if (comparable) expect(single.err, where).to.equal(res.reason);
    else expect(single.err, where).to.not.equal(null);
    ctx.equiv.reverts++;
    return;
  }
  expect(single.err, where).to.equal(null);
  const dumpKeep = await dumpState(ctx, subject.addr);
  if (mode === "auto") { delete dumpKeep.pref; delete dumpSingle.pref; }
  // Reordering a list may pass through zero active pools in one order and not the other: that
  // moves time between stakedSince and cumulativeStakeSeconds, never their sum (stakeElapsed,
  // compared). Recorded as a refinement of this property, not a model change.
  if (mode === "perm") { for (const k of ["since", "cum"]) { delete dumpKeep[k]; delete dumpSingle[k]; } }
  expect(dumpKeep, where).to.deep.equal(dumpSingle);
  if (compareLogs) expect(normLogs(res.rcpt.logs), where + " (events)").to.deep.equal(normLogs(single.logs));
}

// ---------------------------------------------------------------- campaign
async function runCampaign({ seed, ops, variant }) {
  const t0 = Date.now();
  const ctx = await L.deployFixture(seed, variant);
  ctx.opIndex = "setup";
  await buildHistory(ctx);
  ctx.opIndex = 0;
  for (let i = 0; i < ops; i++) {
    ctx.opIndex = i;
    await watchPointed(ctx);
    const o = genOp(ctx);
    if (o.time) { await doTime(ctx); continue; }
    if (o.close) { await closePool(ctx); continue; }
    if (o.hostile) { await hostile(ctx); continue; }
    if (o.autoScenario) { await autoScenario(ctx); continue; }
    if (o.equiv) { await equiv(ctx); continue; }
    let o2 = o;
    if (o.lazyAuto) {
      const z = o.lazyAuto;
      const latest = await ethers.provider.getBlock("latest");
      const T = ctx.clock + (ctx.pendingDt > 0n ? ctx.pendingDt : BigInt(1 + ctx.rng.int(40)));
      ctx.pendingDt = 0n;
      const mo = monthOf(T) + (z.wrongMonth ? (ctx.rng.chance(0.5) ? 1n : -1n) : 0n);
      o2 = op(ctx, "autoClaimFor", z.sender, "autoClaimFor", [z.pids, z.user, mo, z.nonce], null, { T });
    }
    const res = await apply(ctx, o2);
    if (o.after && !res.reverted) o.after();
  }
  // (watchPointed runs after every step: see the loop head)
  ctx.opIndex = "end";
  await endChecks(ctx);
  // final full sweep
  await L.check(ctx, ctx.m, { pools: new Set(), users: new Set(), pos: new Set() }, true, () => `seed ${seed} final sweep`);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  return { ctx, secs };
}

function summarize(seed, variant, ops, res) {
  const { ctx, secs } = res;
  const ok = Object.values(ctx.counts).reduce((a, c) => a + c.ok, 0), rev = Object.values(ctx.counts).reduce((a, c) => a + c.rev, 0);
  const st = ctx.m.s.stats;
  console.log(`      seed ${seed} variant ${variant}: ${ops} generated steps, ${ok} successful calls/steps, ${rev} expected reverts, ${secs}s`);
  console.log(`        counts ${JSON.stringify(ctx.counts)}`);
  console.log(`        equivalence ${JSON.stringify(ctx.equiv)}`);
  console.log(`        reward entitlement checks ${st.idealChecks}, max under-payment vs ideal ${st.maxUnderWei} wei, max over-payment ${st.maxOverWei} wei, worst share of tolerance used ${st.worstTolUsed.toFixed(4)}`);
  console.log(`        worst tolerance case: ${st.worst || "-"}`);
  console.log(`        fund locks placed on a wallet other than the pool's (V9.3.1 history): ${st.fundLocksOnNonWallet || 0}; locks set through setLockedAmount on V9.3.2: ${st.locksSetOn932 || 0}`);
  console.log(`        end: ${(ctx.endNotes || []).join(" | ")}`);
  console.log(`        pools ${ctx.m.len()}, active ${JSON.stringify(ctx.activePids)}, final time ${new Date(Number(ctx.m.s.now) * 1000).toISOString()}, phases ${ctx.m.s.phases.length}`);
}

function defineCampaign(variant, label, defaultSeeds, defaultOps) {
  const SEEDS = (process.env.CAMPAIGN_SEEDS || defaultSeeds).split(",").map(Number);
  const OPS = Number(process.env.CAMPAIGN_OPS || defaultOps);
  describe(`Independent V9.3.2 invariant campaign, variant ${variant} (${label})`, function () {
    this.timeout(0);
    before(async function () {
      expect(network.name).to.equal("hardhat");
      expect(network.config.forking?.enabled).not.to.equal(true);
      await L.assertFrozen();
      console.log(`      seeds ${SEEDS.join(",")}, ${OPS} generated steps each`);
    });
    for (const seed of SEEDS) {
      it(`seed ${seed}: ${OPS} random steps against the independent model`, async function () {
        summarize(seed, variant, OPS, await runCampaign({ seed, ops: OPS, variant }));
      });
    }
    after(async function () { await L.assertFrozen(); });
  });
}

module.exports = { runCampaign, buildHistory, genOp, equiv, dumpState, defineCampaign, expectAt, onSnapshot };
