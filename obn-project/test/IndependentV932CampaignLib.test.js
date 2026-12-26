"use strict";
// Independent randomized, model-based campaign for the frozen OBNStakingPoolsV932 build.
//
// Shared library: deployment fixture (V9.2 -> V9.3 -> V9.3.1 -> V9.3.2, as on mainnet), an
// independent BigInt model of the intended rules (principal, rewards, split, wallet rules,
// auto-claim, staked-pool index, voting checkpoints), chain checks and random operation
// generators. This file defines no tests; the campaign files that require it do.
//
// The model never reads the value it is about to check from the contract. Inputs it takes
// from the chain are: block timestamps and numbers of the mined transactions (time is an
// input), and the configuration written at deployment (phase table start), which is checked
// once against an independently built schedule.

const { expect } = require("chai");
const { ethers, upgrades, artifacts, network } = require("hardhat");

// Reopened build (commit c2318b136). The first campaign ran on 0x302ed547…0ff17b (23,674 bytes).
const FROZEN_HASH = "0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903";
const FROZEN_BYTES = 22557;
const UNIT = 10n ** 18n;
const YEAR = 365n * 86400n;
const DEN = 10000n * YEAR;
const E12 = 10n ** 12n;
const ZERO = ethers.ZeroAddress;
const FALLBACK_BPS = 300n;
const INT256_MIN = -(2n ** 255n);

// Self-test only: a named fault planted in the MODEL (never in the contract) to show that the
// checks detect a contract that would behave that way. Empty in every real campaign run.
let FAULT = "";
function setModelFault(name) { FAULT = name || ""; }

class Rev extends Error {
  constructor(reason) { super("model revert: " + reason); this.reason = reason; }
}
function req(c, reason) { if (!c) throw new Rev(reason); }
function inv(c, msg) { if (!c) throw new Error("MODEL INVARIANT: " + msg); }

async function assertFrozen() {
  const art = await artifacts.readArtifact("OBNStakingPoolsV932");
  const h = ethers.keccak256(art.deployedBytecode);
  expect(h).to.equal(FROZEN_HASH);
  expect((art.deployedBytecode.length - 2) / 2).to.equal(FROZEN_BYTES);
  return h;
}

// ---------------------------------------------------------------- RNG (mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  function f() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const int = n => Math.floor(f() * n);
  const pick = arr => arr[int(arr.length)];
  const chance = p => f() < p;
  const bigBelow = max => {
    if (max <= 0n) return 0n;
    const r = (BigInt(int(2 ** 26)) << 26n) | BigInt(int(2 ** 26));
    return (r * max) >> 52n;
  };
  const weighted = table => {
    let tot = 0; for (const [, w] of table) tot += w;
    let x = f() * tot;
    for (const [k, w] of table) { if ((x -= w) < 0) return k; }
    return table[table.length - 1][0];
  };
  const shuffle = arr => { const b = arr.slice(); for (let i = b.length - 1; i > 0; i--) { const j = int(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  return { f, int, pick, chance, bigBelow, weighted, shuffle };
}

// ---------------------------------------------------------------- calendar (independent of contract)
function monthOf(ts) {
  const d = new Date(Number(ts) * 1000);
  return BigInt(d.getUTCFullYear() * 12 + d.getUTCMonth() + 1);
}
function nextMonthStart(ts) {
  const d = new Date(Number(ts) * 1000);
  return BigInt(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
}

// ---------------------------------------------------------------- reward schedule (independent)
// Intended rule: a staked token earns bps/10000 per 365 days while a phase is active, and
// FALLBACK_BPS after the last phase. Pool emission over [t0,t1) for stake T is the sum over
// phase segments of floor(T*bps*dur/DEN) (the contract floors per segment).
function integralBps(phases, t0, t1) {
  if (t1 <= t0 || phases.length === 0) return 0n;
  let sum = 0n;
  for (const ph of phases) {
    const a = t0 > ph.start ? t0 : ph.start, b = t1 < ph.end ? t1 : ph.end;
    if (b > a) sum += ph.bps * (b - a);
  }
  const lastEnd = phases[phases.length - 1].end;
  const a = t0 > lastEnd ? t0 : lastEnd;
  if (t1 > a) sum += FALLBACK_BPS * (t1 - a);
  return sum;
}
function poolGross(phases, t0, t1, stake) {
  if (t1 <= t0 || stake === 0n || phases.length === 0) return 0n;
  let sum = 0n;
  for (const ph of phases) {
    const a = t0 > ph.start ? t0 : ph.start, b = t1 < ph.end ? t1 : ph.end;
    if (b > a) sum += (stake * (FAULT === "phase" ? phases[0].bps : ph.bps) * (b - a)) / DEN;
  }
  const lastEnd = phases[phases.length - 1].end;
  const a = t0 > lastEnd ? t0 : lastEnd;
  if (t1 > a) sum += (stake * FALLBACK_BPS * (t1 - a)) / DEN;
  return sum;
}

// ---------------------------------------------------------------- model
const POS0 = () => ({ amt: 0n, debt: 0n, lock: 0n, act: false, idealNum: 0n, idealLast: 0n, paid: 0n, forfeit: 0n,
  accruals: 0, maxAmt: 0n, stretches: 0, boot: false, extLock: false });
const USER0 = () => ({ apc: 0n, tsbu: 0n, cpB: [], cpV: [], since: 0n, cum: 0n, claimed: 0n, dep: 0n, wd: 0n,
  charityTotal: 0n, words: {}, complete: false, enabled: false, nonce: 0n, listed: false });

class Model {
  constructor(s) { this.s = s; this.fx = null; this.sender = null; }
  static fresh(cfg) {
    return new Model({
      now: 0n, block: 0, stage: 92, phases: [], pools: [], poolAddrs: [], pos: {}, users: {}, charityUP: {},
      global: 0n, uniqGlobal: 0n, bal: {}, supply: 0n, exec: ZERO, legacyMonth: 0n, autoWord: {}, legacyLast: {},
      owner: cfg.owner, treasury: cfg.treasury, fund: cfg.fund, operator: ZERO, staking: cfg.staking, upgradeBlock: 0,
      stats: { idealChecks: 0, maxUnderWei: 0n, maxOverWei: 0n, maxUnderRel: 0, worstTolUsed: 0 },
    });
  }
  clone() { return new Model(structuredClone(this.s)); }
  begin(now, block, sender) {
    this.s.now = now; this.s.block = block; this.sender = sender;
    this.fx = { mints: {}, events: [], pools: new Set(), users: new Set(), pos: new Set(), ideal: [] };
  }
  get(pid, a) { return this.s.pos[pid + "|" + a]; }
  amtOf(pid, a) { const q = this.get(pid, a); return q ? q.amt : 0n; }
  P(pid, a) {
    const k = pid + "|" + a;
    if (this.fx) { this.fx.pos.add(k); this.fx.users.add(a); this.fx.pools.add(pid); }
    let q = this.s.pos[k];
    if (!q) { q = this.s.pos[k] = POS0(); q.idealLast = this.s.now; this.s.poolAddrs[pid].push(a); }
    return q;
  }
  U(a) { if (this.fx) this.fx.users.add(a); return (this.s.users[a] ||= USER0()); }
  len() { return this.s.pools.length; }
  pool(pid) { if (this.fx) this.fx.pools.add(pid); return this.s.pools[pid]; }
  // Who may seed a pool (and, before V9.3.2, lock): the fund on V9.2; the fund or the operator on
  // V9.3/V9.3.1; on V9.3.2 the operator alone (reopened build).
  isFundRole(a) {
    if (this.s.stage >= 932) return a === this.s.operator || (FAULT === "fundCanSeed" && a === this.s.fund);
    return a === this.s.fund || (this.s.stage >= 93 && a === this.s.operator);
  }
  // the four entry points the reopened build removed: their old selectors reach no function
  removedIn932() { req(this.s.stage < 932, "NoSelector"); }
  onlyOwner() { req(this.sender === this.s.owner, "OwnableUnauthorizedAccount"); }

  // --- token
  mint(a, x) {
    if (x === 0n) return;
    this.fx.mints[a] = (this.fx.mints[a] || 0n) + x;
    this.s.bal[a] = (this.s.bal[a] || 0n) + x; this.s.supply += x;
  }
  xfer(from, to, x) {
    req((this.s.bal[from] || 0n) >= x, "ERC20InsufficientBalance");
    this.s.bal[from] -= x; this.s.bal[to] = (this.s.bal[to] || 0n) + x;
  }

  // --- accrual (mirror of the intended accumulator, with the contract's floors)
  accrue(pid) {
    const p = this.pool(pid), now = this.s.now;
    if (now <= p.last) return;
    if (p.total === 0n) { p.last = now; return; }
    const g = poolGross(this.s.phases, p.last, now, p.total);
    for (const a of this.s.poolAddrs[pid]) { const q = this.get(pid, a); if (q.amt > 0n) q.accruals++; }
    p.accrued += g;
    if (g > 0n) p.acc += (g * E12) / p.total;
    p.last = now;
  }
  // ideal entitlement: stake x rate x time, no accumulator, no pool total
  idealTouch(pid, a) {
    const q = this.P(pid, a);
    q.idealNum += q.amt * integralBps(this.s.phases, q.idealLast, this.s.now);
    q.idealLast = this.s.now;
  }
  idealCheck(pid, a) {
    const q = this.P(pid, a), st = this.s.stats;
    this.idealTouch(pid, a);
    const got = (q.paid + q.forfeit) * DEN, ideal = q.idealNum;
    const lo = BigInt(q.stretches) + 2n;
    const hi = BigInt(q.accruals) * (q.maxAmt / E12 + 12n) + BigInt(q.stretches) + 2n;
    st.idealChecks++;
    if (ideal >= got) {
      const under = (ideal - got) / DEN;
      if (under > st.maxUnderWei) st.maxUnderWei = under;
      if (hi > 0n) {
        const used = Number(under) / Number(hi);
        if (used > st.worstTolUsed) { st.worstTolUsed = used; st.worst = `pool ${pid} ${a.slice(0, 8)} under ${under} hi ${hi} accruals ${q.accruals} stretches ${q.stretches} maxAmt ${q.maxAmt} amt ${q.amt} paid ${q.paid}`; }
      }
      if (ideal - got > hi * DEN) this.fx.ideal.push({ pid, a, kind: "under", under, hi });
    } else {
      const over = (got - ideal) / DEN;
      if (over > st.maxOverWei) st.maxOverWei = over;
      if (got - ideal > lo * DEN) this.fx.ideal.push({ pid, a, kind: "over", over, lo });
    }
  }

  // --- split: 88 / 10 / 1 / 1, each floored per pool; pool charity minted per pool,
  // user/treasury/fund accumulated in acc3 and minted by flush
  book(to, g, pid, acc3) {
    inv(g >= 0n, `negative pending ${pid} ${to}`);
    const q = this.P(pid, to), p = this.pool(pid);
    q.paid += g; p.settled++;
    this.idealCheck(pid, to);
    if (g === 0n) return 0n;
    const u = (g * (FAULT === "split" ? 8801n : 8800n)) / 10000n, c = (g * 1000n) / 10000n;
    this.fx.books = (this.fx.books || 0) + 1; this.fx.gross = (this.fx.gross || 0n) + g;
    if (u > 0n) { this.U(to).claimed += u; acc3[0] += u; this.fx.events.push(["Claim", to, pid, u]); }
    acc3[1] += (g * 100n) / 10000n;
    acc3[2] += (g * 100n) / 10000n;
    if (c > 0n) {
      p.charityMinted += c;
      const k = pid + "|" + to; this.s.charityUP[k] = (this.s.charityUP[k] || 0n) + c;
      this.U(to).charityTotal += c;
      inv(p.wallet !== ZERO, "charity=0");
      this.mint(FAULT === "charityTreasury" ? this.s.treasury : p.wallet, c);
    }
    return u;
  }
  flush(to, acc3) {
    if (FAULT === "batchRounding" && this.fx.books > 1) { const g = this.fx.gross; acc3[0] = (g * 8800n) / 10000n; acc3[1] = (g * 100n) / 10000n; acc3[2] = acc3[1]; }
    this.mint(to, acc3[0]); this.mint(this.s.treasury, acc3[1]); this.mint(this.s.fund, acc3[2]);
    this.fx.books = 0; this.fx.gross = 0n;
  }
  single(to, g, pid) { const acc3 = [0n, 0n, 0n]; this.book(to, g, pid, acc3); this.flush(to, acc3); }

  // --- index and checkpoints
  noteStaked(a, pid, first) {
    if (this.s.stage < 932) return;
    const u = this.U(a), idx = Math.floor(pid / 240);
    if (first) u.complete = true;
    u.words[idx] = (u.words[idx] || 0n) | (1n << BigInt(pid % 240));
  }
  noteUnstaked(a, pid) {
    if (this.s.stage < 932) return;
    const u = this.U(a), idx = Math.floor(pid / 240);
    u.words[idx] = (u.words[idx] || 0n) & ~(1n << BigInt(pid % 240));
  }
  userTotal(a) {
    let t = 0n;
    for (let pid = 0; pid < this.len(); pid++) t += this.amtOf(pid, a);
    return t;
  }
  initCp(a) {
    if (this.s.stage < 93 || this.s.upgradeBlock === 0) return;
    const u = this.U(a);
    if (u.cpB.length > 0 || u.apc === 0n) return;
    const t = this.userTotal(a);
    if (t === 0n) return;
    u.tsbu = t; u.cpB.push(this.s.upgradeBlock); u.cpV.push(t);
  }
  cp(a) {
    if (this.s.stage < 93) return;
    const u = this.U(a), n = u.cpB.length;
    if (n && u.cpB[n - 1] === this.s.block) u.cpV[n - 1] = u.tsbu;
    else { u.cpB.push(this.s.block); u.cpV.push(u.tsbu); }
  }
  tsbuAdd(a, x) { if (this.s.stage < 93) return; this.U(a).tsbu += x; this.cp(a); }
  tsbuSub(a, x) {
    if (this.s.stage < 93) return;
    const u = this.U(a);
    inv(u.tsbu >= x, `totalStakedByUser underflow for ${a}`);
    u.tsbu -= x; this.cp(a);
  }
  votesAt(a, block) {
    const u = this.s.users[a]; if (!u) return 0n;
    let v = 0n;
    for (let i = 0; i < u.cpB.length; i++) if (u.cpB[i] <= block) v = u.cpV[i];
    return v;
  }

  // --- position bookkeeping
  hooks(pid, a, newBal) {
    const q = this.P(pid, a), u = this.U(a), p = this.pool(pid);
    if (q.lock > newBal) q.lock = newBal;
    if (newBal === 0n) { q.boot = false; q.extLock = false; }
    if (newBal === 0n && q.act) { q.act = false; p.uniq--; }
    if (newBal === 0n) {
      this.noteUnstaked(a, pid);
      const prev = u.apc;
      if (prev > 0n) {
        u.apc = prev - 1n;
        if (u.apc === 0n) {
          if (u.since !== 0n) u.cum += this.s.now - u.since;
          u.since = 0n; this.s.uniqGlobal--;
        }
      }
    }
  }
  newPool(pid, a, balBefore) {
    if (balBefore !== 0n) return;
    const u = this.U(a), prev = u.apc;
    u.apc = prev + 1n;
    this.noteStaked(a, pid, prev === 0n);
    if (prev === 0n) { u.since = this.s.now; this.s.uniqGlobal++; }
  }
  policy(pid, ben, lock) {
    if (ben !== this.s.pools[pid].wallet) return;
    const curr = this.amtOf(pid, ben);
    req(this.isFundRole(this.sender) && lock && curr === 0n, "charity self-stake disabled");
  }
  depCore(pid, amount, ben, lock) {
    req(amount > 0n, "Cannot stake 0");
    req(pid < this.len(), "Invalid pool");
    req(!this.s.pools[pid].removed, "Pool shutdown");
    req(ben !== ZERO, "beneficiary=0");
    this.accrue(pid);
    const p = this.pool(pid), q = this.P(pid, ben), u = this.U(ben);
    const balBefore = q.amt, pending = (balBefore * p.acc) / E12 - q.debt;
    this.initCp(ben);
    if (balBefore === 0n && !q.act) { q.act = true; p.uniq++; }
    this.idealTouch(pid, ben);
    q.amt = balBefore + amount; p.total += amount; this.s.global += amount; u.dep += amount; p.dep += amount;
    q.debt = (q.amt * p.acc) / E12;
    q.stretches++; if (q.amt > q.maxAmt) q.maxAmt = q.amt;
    this.newPool(pid, ben, balBefore);
    if (lock) { req(this.isFundRole(this.sender), "Only charityFund"); q.lock += amount; q.boot = true; }
    this.xfer(this.sender, this.s.staking, amount);
    this.single(ben, pending, pid);
    this.tsbuAdd(ben, amount);
    this.fx.events.push(["Deposit", ben, pid, amount]);
  }
  wdCore(pid, amount) {
    const a = this.sender;
    req(pid < this.len(), "Invalid pool");
    req(amount > 0n, "Zero amount");
    const q = this.P(pid, a), userBal = q.amt;
    req(userBal >= amount, "Exceeds staked");
    const locked = q.lock > userBal ? userBal : q.lock;
    req(amount <= userBal - locked, "amount exceeds unlocked");
    this.accrue(pid);
    const p = this.pool(pid), pending = (userBal * p.acc) / E12 - q.debt;
    this.initCp(a);
    this.idealTouch(pid, a);
    const newBal = userBal - amount;
    q.amt = newBal; p.total -= amount; this.s.global -= amount; this.U(a).wd += amount; p.wd += amount; q.stretches++;
    this.hooks(pid, a, newBal);
    q.debt = (newBal * p.acc) / E12;
    this.xfer(this.s.staking, a, amount);
    this.single(a, pending, pid);
    this.tsbuSub(a, amount);
    this.fx.events.push(["Withdraw", a, pid, amount]);
  }
  bookClaim(pid, user, acc3) {
    req(pid < this.len(), "Invalid pool");
    if (FAULT !== "claimNoAccrue") this.accrue(pid);
    const p = this.pool(pid), q = this.P(pid, user);
    const accrued = (q.amt * p.acc) / E12, pending = accrued - q.debt;
    q.debt = accrued;
    return this.book(user, pending, pid, acc3);
  }

  // --- entry points (one per external function; check order follows the code)
  deposit(pid, amount) {
    req(pid < this.len(), "Invalid pool"); req(!this.s.pools[pid].removed, "Pool shutdown");
    this.policy(pid, this.sender, false); this.depCore(pid, amount, this.sender, false);
  }
  depositFor(pid, amount, ben) {
    req(pid < this.len(), "Invalid pool"); req(!this.s.pools[pid].removed, "Pool shutdown");
    this.policy(pid, ben, false); this.depCore(pid, amount, ben, false);
  }
  charityFundBootstrap(pid, amount, ben) { this.bootstrap(pid, amount, ben); }
  depositForWithLock(pid, amount, ben) { this.removedIn932(); this.bootstrap(pid, amount, ben); }
  setVersion() { this.removedIn932(); this.onlyOwner(); }
  upgradeTo() { this.removedIn932(); this.onlyOwner(); throw new Error("upgradeTo is only sent as a refused call"); }
  bootstrap(pid, amount, ben) { // charityFundBootstrap (and depositForWithLock before V9.3.2) share the body
    req(this.isFundRole(this.sender), "Only charityFund");
    req(pid < this.len(), "Invalid pool"); req(!this.s.pools[pid].removed, "Pool shutdown");
    req(ben === this.s.pools[pid].wallet, "not pool charity");
    this.policy(pid, ben, true); this.depCore(pid, amount, ben, true);
  }
  withdraw(pid, amount) { this.wdCore(pid, amount); }
  adjustStakes(pids, changes) {
    req(pids.length > 0 && pids.length === changes.length, "BadArrays");
    for (let i = 0; i < pids.length; i++) {
      const pid = pids[i], ch = changes[i];
      if (ch < 0n) {
        req(-ch < 2n ** 255n, "Panic(17)"); // uint256(-change) overflows only for int256.min
        this.wdCore(pid, -ch);
      } else {
        req(pid < this.len(), "Invalid pool"); req(!this.s.pools[pid].removed, "Pool shutdown");
        this.policy(pid, this.sender, false); this.depCore(pid, ch, this.sender, false);
      }
    }
  }
  claim(pid) { const acc3 = [0n, 0n, 0n]; this.bookClaim(pid, this.sender, acc3); this.flush(this.sender, acc3); }
  claimFor(pid, user) { this.onlyOwner(); const acc3 = [0n, 0n, 0n]; this.bookClaim(pid, user, acc3); this.flush(user, acc3); }
  claimMultiple(pids) {
    req(pids.length > 0, "Empty array");
    const acc3 = [0n, 0n, 0n];
    for (const pid of pids) this.bookClaim(pid, this.sender, acc3);
    this.flush(this.sender, acc3);
  }
  autoClaimFor(pids, user, month, nonce) {
    const s = this.s;
    req(this.sender === s.exec, "NotAutoClaimExecutor");
    const u = this.U(user);
    req(u.enabled, "AutoClaimDisabled");
    req(u.nonce === nonce, "StaleConsent");
    req(month === monthOf(s.now), "WrongMonth");
    if (s.stage === 931) {
      req(pids.length > 0 && pids.length <= 32, "InvalidAutoClaimPools");
      let total = 0n;
      for (let i = 0; i < pids.length; i++) {
        const pid = pids[i];
        req(i === 0 || pid > pids[i - 1], "InvalidAutoClaimPools");
        if (s.legacyLast[pid + "|" + user] === month) continue;
        const acc3 = [0n, 0n, 0n];
        const amt = this.bookClaim(pid, user, acc3); this.flush(user, acc3);
        if (amt === 0n) continue;
        s.legacyLast[pid + "|" + user] = month;
        total += amt; this.fx.events.push(["MonthlyAutoClaimed", user, pid, month, amt]);
      }
      req(total > 0n, "NoClaimableRewards");
      return;
    }
    req(pids.length > 0 && pids.length <= 50, "InvalidAutoClaimPools");
    req(s.legacyMonth !== 0n, "AutoClaimUnavailable");
    const legacy = month === s.legacyMonth;
    const acc3 = [0n, 0n, 0n];
    let total = 0n;
    for (let i = 0; i < pids.length; i++) {
      const pid = pids[i];
      req(i === 0 || pid > pids[i - 1], "InvalidAutoClaimPools");
      const k = user + "|" + Math.floor(pid / 240), bit = 1n << BigInt(pid % 240);
      const w = s.autoWord[k];
      if (FAULT !== "autoTwice" && w && w.month === month && (w.bits & bit) !== 0n) continue;
      if (legacy && s.legacyLast[pid + "|" + user] === month) continue;
      const amt = this.bookClaim(pid, user, acc3);
      if (amt === 0n) continue;
      if (!w || w.month !== month) s.autoWord[k] = { month, bits: 0n };
      s.autoWord[k].bits |= bit;
      total += amt; this.fx.events.push(["MonthlyAutoClaimed", user, pid, month, amt]);
    }
    req(total > 0n, "NoClaimableRewards");
    this.flush(user, acc3);
  }
  claimedThisMonth(pid, user) {
    const m = monthOf(this.s.now);
    const w = this.s.autoWord[user + "|" + Math.floor(pid / 240)];
    if (w && w.month === m && (w.bits & (1n << BigInt(pid % 240))) !== 0n) return true;
    return this.s.legacyLast[pid + "|" + user] === m;
  }
  setAutoClaimEnabled(en) {
    const u = this.U(this.sender);
    req(u.enabled !== en, "PreferenceUnchanged");
    if (en) { req(this.s.exec !== ZERO, "AutoClaimUnavailable"); req(u.apc > 0n, "NotStaker"); }
    u.enabled = en;
    if (this.s.stage >= 932) u.listed = u.enabled;
    u.nonce++;
  }
  registerAutoClaimWallets(users) { for (const a of users) { const u = this.U(a); u.listed = u.enabled; } }
  setAutoClaimExecutor(e) { this.onlyOwner(); this.s.exec = e; }
  addPool(w) {
    this.onlyOwner(); req(w !== ZERO, "Invalid charity");
    this.s.pools.push({ wallet: w, total: 0n, acc: 0n, last: this.s.now, removed: false, fully: false, dep: 0n, wd: 0n,
      charityMinted: 0n, uniq: 0n, accrued: 0n, settled: 0 });
    this.s.poolAddrs.push([]);
    this.fx.pools.add(this.s.pools.length - 1);
  }
  shutdownPool(pid) { this.onlyOwner(); req(pid < this.len(), "Invalid pool"); this.pool(pid).removed = true; }
  removePool(pid) {
    this.onlyOwner(); req(pid < this.len(), "Invalid pool");
    const p = this.pool(pid); req(p.total === 0n, "Pool not empty");
    p.removed = true; p.fully = true; p.wallet = this.s.treasury;
  }
  addPhase(start, end, bps) {
    this.onlyOwner(); req(start < end, "Invalid"); req(bps <= 1000n, "BpsTooHigh");
    const ph = this.s.phases;
    if (ph.length) req(start >= ph[ph.length - 1].end, "Must be contiguous");
    ph.push({ start, end, bps });
  }
  forceExitUserToSelf(pid, user, flag) {
    this.onlyOwner(); req(pid < this.len(), "Invalid pool"); req(user !== ZERO, "user=0");
    this.accrue(pid);
    const p = this.pool(pid), q = this.P(pid, user), bal = q.amt;
    if (bal === 0n) return;
    const pending = (bal * p.acc) / E12 - q.debt;
    this.initCp(user);
    this.idealTouch(pid, user);
    q.amt = 0n; p.total -= bal; this.s.global -= bal; this.U(user).wd += bal; p.wd += bal; q.stretches++;
    this.hooks(pid, user, 0n);
    q.debt = 0n; q.lock = 0n;
    this.xfer(this.s.staking, user, bal);
    if ((flag || FAULT === "forfeitPays") && pending > 0n) this.single(user, pending, pid);
    else if (!flag) { q.forfeit += pending; p.forfeited = (p.forfeited || 0n) + pending; this.idealCheck(pid, user); }
    this.tsbuSub(user, bal);
    this.fx.events.push(["Withdraw", user, pid, bal]);
  }
  updateCharityWallet(pid, nw) {
    this.onlyOwner(); req(pid < this.len(), "Invalid pool"); req(nw !== ZERO, "Invalid wallet");
    const p = this.pool(pid), old = p.wallet;
    req(nw !== old, "Same wallet");
    if (this.s.stage >= 932) req(this.amtOf(pid, old) + this.amtOf(pid, nw) === 0n, "WalletStaked"); // V9.3.2 rule; V9.3.1 has no stake check
    p.wallet = nw;
  }
  migrateBootstrap(pid, old, nw) {
    this.onlyOwner(); req(pid < this.len(), "Invalid pool");
    req(old !== ZERO, "oldNonprofit=0"); req(nw !== ZERO, "newNonprofit=0"); req(old !== nw, "Same address");
    const p = this.pool(pid);
    req(old === p.wallet, "oldNonprofit not pool charity");
    req(this.amtOf(pid, nw) === 0n, "newNonprofit already staked");
    const qo = this.P(pid, old), amtOld = qo.amt;
    req(amtOld > 0n, "no bootstrap at old");
    const debtOld = qo.debt, lockOld = qo.lock;
    if (this.s.stage >= 932) req(lockOld === amtOld, "NotBootstrap"); // V9.3.2 rule
    this.accrue(pid);
    this.initCp(old);
    this.idealTouch(pid, old);
    const qn = this.P(pid, nw);
    this.idealTouch(pid, nw);
    inv(qn.debt === 0n && qn.lock === 0n, "empty position with debt or lock");
    this.hooks(pid, old, 0n);
    qo.amt = 0n; qo.debt = 0n;
    this.tsbuSub(old, amtOld);
    if (!qn.act) { qn.act = true; p.uniq++; }
    this.newPool(pid, nw, 0n);
    this.initCp(nw);
    const pendingBefore = (amtOld * p.acc) / E12 - debtOld;
    qn.amt = amtOld; qn.debt = FAULT === "migrateDebt" ? 0n : qn.debt + debtOld;
    const pendingAfter = (qn.amt * p.acc) / E12 - qn.debt;
    req(pendingAfter >= pendingBefore && pendingAfter <= pendingBefore + 1n, "pending rewards not preserved");
    qn.lock += lockOld; req(qn.lock <= qn.amt, "lock would exceed balance"); qn.boot = true;
    // the reward entitlement history moves with the position
    qn.idealNum += qo.idealNum; qn.paid += qo.paid; qn.forfeit += qo.forfeit; qn.accruals += qo.accruals;
    qn.stretches += qo.stretches + 1; if (qo.maxAmt > qn.maxAmt) qn.maxAmt = qo.maxAmt; if (qn.amt > qn.maxAmt) qn.maxAmt = qn.amt;
    qo.idealNum = 0n; qo.paid = 0n; qo.forfeit = 0n; qo.accruals = 0; qo.stretches = 0; qo.maxAmt = 0n;
    this.tsbuAdd(nw, amtOld);
    p.wallet = nw;
  }
  setLockedAmount(pid, user, amount) {
    if (FAULT !== "lockStillOpen") this.removedIn932();
    req(this.isFundRole(this.sender), "Only charityFund");
    req(pid < this.len(), "Invalid pool");
    if (this.s.stage >= 93 && this.sender === this.s.operator) req(user === this.s.pools[pid].wallet, "operator: only pool charity");
    const q = this.P(pid, user);
    req(amount <= q.amt, "amount > balance");
    req(amount >= q.lock, "cannot decrease lock");
    q.lock = amount; if (amount > 0n && user !== this.s.pools[pid].wallet) this.s.stats.fundLocksOnNonWallet = (this.s.stats.fundLocksOnNonWallet || 0) + 1;
    if (amount > 0n && user !== this.s.pools[pid].wallet) q.extLock = true;
    if (this.s.stage >= 932) this.s.stats.locksSetOn932 = (this.s.stats.locksSetOn932 || 0) + 1;
  }
  syncStakedPools(users) {
    for (const a of users) {
      const u = this.U(a); u.words = {}; u.complete = true;
      for (let pid = 0; pid < this.len(); pid++) if (this.amtOf(pid, a) > 0n) {
        const idx = Math.floor(pid / 240); u.words[idx] = (u.words[idx] || 0n) | (1n << BigInt(pid % 240));
      }
    }
  }
  bootstrapCheckpoint(user) {
    req(this.s.upgradeBlock !== 0, "not migrated");
    const u = this.U(user);
    req(u.apc > 0n, "not a staker"); req(u.cpB.length === 0, "already initialized");
    const t = this.userTotal(user); req(t > 0n, "zero balance");
    u.tsbu = t; u.cpB.push(this.s.upgradeBlock); u.cpV.push(t);
  }
  batchBootstrap(users) {
    req(this.s.upgradeBlock !== 0, "not migrated");
    for (const a of users) {
      const u = this.U(a);
      if (u.apc > 0n && u.cpB.length === 0) { const t = this.userTotal(a); if (t > 0n) { u.tsbu = t; u.cpB.push(this.s.upgradeBlock); u.cpV.push(t); } }
    }
  }
}

// ---------------------------------------------------------------- revert decoding
function findRevertData(e, depth = 0) {
  if (!e || depth > 6 || typeof e !== "object") return null;
  if (typeof e.data === "string" && /^0x[0-9a-fA-F]*$/.test(e.data) && e.data.length >= 10) return e.data;
  for (const k of ["error", "info", "cause", "receipt"]) { const d = findRevertData(e[k], depth + 1); if (d) return d; }
  if (e.data && typeof e.data === "object") { const d = findRevertData(e.data, depth + 1); if (d) return d; }
  return null;
}
function decodeRevert(ctx, e) {
  const data = findRevertData(e);
  if (data) {
    const sel = data.slice(0, 10);
    if (sel === "0x08c379a0") return ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + data.slice(10))[0];
    if (sel === "0x4e487b71") return `Panic(${Number(ethers.AbiCoder.defaultAbiCoder().decode(["uint256"], "0x" + data.slice(10))[0])})`;
    for (const iface of [ctx.st.interface, ctx.token.interface]) {
      try { const pe = iface.parseError(data); if (pe) return pe.name; } catch (_) { /* next */ }
    }
    return "UNKNOWN:" + data;
  }
  const msg = String(e && (e.shortMessage || e.message) || e);
  let m;
  if (/function selector was not recognized/i.test(msg)) return "NoSelector";
  if ((m = msg.match(/reverted with reason string '([^']*)'/))) return m[1];
  if ((m = msg.match(/reverted with custom error '(\w+)/))) return m[1];
  if ((m = msg.match(/panic code 0x([0-9a-f]+)/i))) return `Panic(${parseInt(m[1], 16)})`;
  return "UNDECODED:" + msg.slice(0, 300);
}

// ---------------------------------------------------------------- context / fixture
const fmt = x => (typeof x === "bigint" ? x.toString() : Array.isArray(x) ? "[" + x.map(fmt).join(",") + "]" : String(x));

async function setNextTs(T) { await network.provider.send("evm_setNextBlockTimestamp", [Number(T)]); }

// Each seed starts from a fresh chain at a fixed, seed-dependent date, so a seed reproduces
// exactly (block times never come from the wall clock once the staking proxy exists).
function startTimeFor(seed) {
  return BigInt(Date.UTC(2100, 0, 1) / 1000) + BigInt((seed * 7919) % 365) * 86400n + BigInt(seed % 86400);
}

async function deployFixture(seed, variant, log) {
  await network.provider.send("hardhat_reset", []);
  const S = await ethers.getSigners();
  const [owner, executor, treasury, fund, sig4, outsider, C1, C2, C3, C4, N1, N2, N3, A, B, D, E, hOwner] = S;
  const operator = variant === "B" ? owner : sig4;
  const token = await upgrades.deployProxy(await ethers.getContractFactory("OBNToken"),
    [owner.address, 1000000000n * UNIT, ...Array(5).fill(owner.address)], { kind: "uups" });
  const supply0 = await token.totalSupply();
  expect(await token.balanceOf(owner.address)).to.equal(supply0);
  const F92 = await ethers.getContractFactory("contracts/StakingPools.sol:OBNStakingPools");
  const START = startTimeFor(seed);
  await setNextTs(START);
  await upgrades.deployImplementation(F92, { kind: "uups" });
  await setNextTs(START + 10n);
  const v92 = await upgrades.deployProxy(F92, [token.target, treasury.address, fund.address], { kind: "uups" });
  const dRcpt = await v92.deploymentTransaction().wait();
  const start = BigInt((await ethers.provider.getBlock(dRcpt.blockNumber)).timestamp);
  const st = await ethers.getContractAt("OBNStakingPoolsV932", v92.target);
  // independent phase schedule (V9.2 initializer: five two-year phases from deployment)
  const phases = [1000n, 750n, 500n, 250n, 125n].map((bps, i) => ({ start: start + BigInt(2 * i) * YEAR, end: start + BigInt(2 * i + 2) * YEAR, bps }));
  for (let i = 0; i < 5; i++) {
    const ph = await st.phases(i);
    expect([ph[0], ph[1], ph[2]]).to.deep.equal([phases[i].start, phases[i].end, phases[i].bps]);
  }
  await (await token.setMinterOnce(v92.target)).wait();
  const harness = await (await ethers.getContractFactory("CampaignWalletHarness")).deploy(hOwner.address);
  await harness.waitForDeployment();

  const m = Model.fresh({ owner: owner.address, treasury: treasury.address, fund: fund.address, staking: st.target });
  m.s.phases = phases; m.s.bal[owner.address] = supply0; m.s.supply = supply0;

  const actor = (name, signer) => ({ name, addr: signer.address, signer, harness: false });
  const H = { name: "H(contract wallet)", addr: harness.target, signer: null, harness: true };
  const ctx = {
    seed, variant, log, token, st, harness, hOwner, rng: makeRng(seed),
    owner: actor("owner", owner), executor: actor("executor", executor), treasury: actor("treasury", treasury),
    fund: actor("fund", fund), operator: actor(variant === "B" ? "owner(=operator)" : "operator", operator),
    outsider: actor("outsider", outsider), sig4: actor("sig4", sig4),
    C: [actor("C1", C1), actor("C2", C2), actor("C3", C3), actor("C4", C4)],
    N: [actor("N1", N1), actor("N2", N2), actor("N3", N3)],
    H, m, counts: {}, opLog: [], pendingDt: 0n, opIndex: 0, sweepEvery: 20,
    equiv: { runs: 0, harness: 0, eoa: 0, perm: 0, claimThenAdjust: 0, multi: 0, auto: 0, reverts: 0 },
  };
  ctx.stakers = [actor("A", A), actor("B", B), actor("D", D), actor("E", E), H];
  if (variant === "B") ctx.stakers.push(ctx.fund, actor("F(sig4)", sig4));
  const all = [ctx.owner, ctx.executor, ctx.treasury, ctx.fund, ctx.sig4, ctx.outsider, ...ctx.C, ...ctx.N,
    ...ctx.stakers.filter(x => x.addr !== fund.address && x.addr !== sig4.address), actor("hOwner", hOwner)];
  const seen = new Set(); ctx.actors = all.filter(x => !seen.has(x.addr) && seen.add(x.addr));
  ctx.byAddr = Object.fromEntries(ctx.actors.map(x => [x.addr, x]));
  ctx.nameOf = a => (ctx.byAddr[a] ? ctx.byAddr[a].name : a === ZERO ? "0x0" : a.slice(0, 8));

  // funding (owner transfers, mirrored in the model)
  const give = async (to, amt) => { await (await token.connect(owner).transfer(to, amt)).wait(); m.s.bal[owner.address] -= amt; m.s.bal[to] = (m.s.bal[to] || 0n) + amt; };
  for (const x of ctx.stakers) if (x.addr !== fund.address) await give(x.addr, 1000000n * UNIT);
  await give(fund.address, 30000000n * UNIT);
  if (operator.address !== owner.address) await give(operator.address, 30000000n * UNIT);
  await give(outsider.address, 100000n * UNIT);
  for (const x of ctx.actors) if (!x.harness) await (await token.connect(x.signer).approve(st.target, ethers.MaxUint256)).wait();
  await (await harness.connect(hOwner).executeBatch([token.target], [token.interface.encodeFunctionData("approve", [st.target, ethers.MaxUint256])])).wait();
  // ABI of V9.3.1 to encode the entry points V9.3.2 no longer has (their old selectors)
  ctx.legacyIface = new ethers.Interface((await artifacts.readArtifact("OBNStakingPoolsV931")).abi);
  ctx.clock = start + 3600n; // every later staking transaction is timed from this clock
  return ctx;
}

// Calls are encoded with the V9.3.2 ABI. A function V9.3.2 no longer has (setLockedAmount,
// depositForWithLock, setVersion, upgradeTo(address,bytes)) is encoded with the V9.3.1 ABI and
// sent as raw call data, so exactly its old selector reaches the proxy.
function txAs(ctx, actor, fn, args) {
  const sig = fn === "upgradeTo" ? "upgradeTo(address,bytes)" : fn;
  const own = ctx.st.interface.getFunction(sig);
  const data = own ? ctx.st.interface.encodeFunctionData(own, args) : ctx.legacyIface.encodeFunctionData(sig, args);
  const send = actor.harness ? ov => ctx.harness.connect(ctx.hOwner).executeBatch([ctx.st.target], [data], ov)
    : ov => actor.signer.sendTransaction({ to: ctx.st.target, data, ...ov });
  send.data = data;
  return send;
}

// ---------------------------------------------------------------- apply one operation
function count(ctx, name, ok) { const c = (ctx.counts[name] ||= { ok: 0, rev: 0 }); ok ? c.ok++ : c.rev++; }

async function apply(ctx, op) {
  const latest = await ethers.provider.getBlock("latest");
  let dt = op.dt !== undefined ? op.dt : ctx.pendingDt > 0n ? ctx.pendingDt : BigInt(1 + ctx.rng.int(40));
  if (dt < 1n) dt = 1n;
  ctx.pendingDt = 0n;
  const T = op.T !== undefined ? op.T : ctx.clock + dt;
  if (T <= BigInt(latest.timestamp)) throw new Error(`campaign clock ${T} not ahead of chain time ${latest.timestamp} (seed ${ctx.seed} op ${ctx.opIndex})`);
  ctx.clock = T;
  const c = ctx.m.clone();
  c.begin(T, latest.number + 1, op.actor.addr);
  let want = null;
  try { op.model(c); } catch (e) { if (e instanceof Rev) want = e.reason; else throw new Error(`[seed ${ctx.seed} op ${ctx.opIndex} ${op.desc}] ${e.message}`); }
  ctx.opLog.push(`#${ctx.opIndex} t=${T} ${op.actor.name}: ${op.desc}${want ? "  => expect revert " + want : ""}`);
  await setNextTs(T);
  let err = null, rcpt = null;
  try { const tx = await op.send({ gasLimit: op.gas || 12000000 }); rcpt = await tx.wait(); } catch (e) { err = e; }
  const after = await ethers.provider.getBlock("latest");
  const where = () => `seed ${ctx.seed} variant ${ctx.variant} op #${ctx.opIndex} (${op.actor.name}: ${op.desc})\nlast ops:\n${ctx.opLog.slice(-25).join("\n")}`;
  if (want) {
    if (!err) throw new Error(`model expected revert "${want}" but the call succeeded: ${where()}`);
    let got = decodeRevert(ctx, err);
    // The harness re-raises the inner revert data unchanged, so an empty inner revert reaches the
    // test without Hardhat's frame message. Attribute it by replaying the inner call alone, as a
    // read-only eth_call from the harness address (no state change).
    if (op.actor.harness && /without a reason string/.test(got) && op.send.data) {
      try { await ethers.provider.call({ from: ctx.harness.target, to: ctx.st.target, data: op.send.data }); got = "INNER_CALL_SUCCEEDED"; }
      catch (e2) { got = decodeRevert(ctx, e2); }
      ctx.counts["harness empty revert attributed by eth_call"] = ctx.counts["harness empty revert attributed by eth_call"] || { ok: 0, rev: 0 };
      ctx.counts["harness empty revert attributed by eth_call"].ok++;
    }
    if (got !== want) throw new Error(`revert reason mismatch: model "${want}", chain "${got}": ${where()}`);
    count(ctx, op.name, false);
    ctx.m.s.now = BigInt(after.timestamp); ctx.m.s.block = after.number;
    await check(ctx, ctx.m, c.fx, false, where);
    return { reverted: true, reason: got, rcpt: null, T };
  }
  if (err) throw new Error(`model expected success but chain reverted "${decodeRevert(ctx, err)}": ${where()}`);
  expect(BigInt(after.timestamp), "block time").to.equal(T);
  expect(rcpt.blockNumber).to.equal(after.number);
  if (c.fx.ideal.length) throw new Error(`reward entitlement outside tolerance ${fmt(JSON.stringify(c.fx.ideal, (k, v) => typeof v === "bigint" ? v.toString() : v))}: ${where()}`);
  const pre = ctx.m; // pre-state, verified against the chain after the previous transaction
  ctx.m = c;
  count(ctx, op.name, true);
  const evs = verifyLogs(ctx, c, rcpt, where);
  ctx.lastLogs = rcpt.logs;
  propertyAsserts(ctx, pre, op, evs, where);
  const full = op.full || (++ctx.sinceSweep >= ctx.sweepEvery);
  if (full) ctx.sinceSweep = 0;
  await check(ctx, c, c.fx, full, where);
  return { reverted: false, rcpt, T };
}

function verifyLogs(ctx, m, rcpt, where) {
  const transferTopic = ctx.token.interface.getEvent("Transfer").topicHash;
  const mints = {};
  const evs = [];
  for (const lg of rcpt.logs) {
    if (lg.address === ctx.token.target && lg.topics[0] === transferTopic && BigInt(lg.topics[1]) === 0n) {
      const to = ethers.getAddress("0x" + lg.topics[2].slice(26));
      mints[to] = (mints[to] || 0n) + BigInt(lg.data);
    }
    if (lg.address === ctx.st.target) {
      let pl; try { pl = ctx.st.interface.parseLog(lg); } catch (_) { continue; }
      if (!pl) continue;
      if (["Claim", "Deposit", "Withdraw"].includes(pl.name)) evs.push([pl.name, pl.args[0], Number(pl.args[1]), pl.args[2]]);
      if (pl.name === "MonthlyAutoClaimed") evs.push([pl.name, pl.args[0], Number(pl.args[1]), pl.args[2], pl.args[3]]);
    }
  }
  const want = Object.fromEntries(Object.entries(m.fx.mints).filter(([, v]) => v > 0n));
  try {
    expect(fmtObj(mints)).to.deep.equal(fmtObj(want));
    expect(evs.map(fmt)).to.deep.equal(m.fx.events.map(fmt));
  } catch (e) { throw new Error(`event/mint mismatch: ${e.message}\n${where()}`); }
  return evs;
}

// Property checks stated directly on chain events and the verified pre-state, so that they do
// not rest on the model's transition rules.
function propertyAsserts(ctx, pre, op, evs, where) {
  const fail = msg => { throw new Error(`PROPERTY: ${msg}\n${where()}`); };
  ctx.autoSeen ||= new Set();
  for (const e of evs) {
    // P5: at most one auto-claim per wallet, pool and month over the whole run (V9.3.1 and V9.3.2)
    if (e[0] === "MonthlyAutoClaimed") {
      const k = `${e[1]}|${e[2]}|${e[3]}`;
      if (ctx.autoSeen.has(k)) fail(`second auto-claim of pool ${e[2]} for ${ctx.nameOf(e[1])} in month ${e[3]}`);
      ctx.autoSeen.add(k);
    }
    // P3: principal leaves a position only to that wallet's own withdrawal, or forceExitUserToSelf by the owner
    if (e[0] === "Withdraw" && e[1] !== op.actor.addr && !(op.fn === "forceExitUserToSelf" && op.actor.addr === pre.s.owner)) {
      fail(`Withdraw of ${ctx.nameOf(e[1])}'s stake in pool ${e[2]} sent by ${op.actor.name} through ${op.fn}`);
    }
  }
  // Closed paths (reopened build): on V9.3.2 a lock rises only through the operator seeding a
  // pool's own wallet from an empty position, or migrateBootstrap carrying a full lock to the new
  // wallet. Read from the LockedAmountSet events against the verified pre-state.
  if (pre.s.stage >= 932) {
    const topic = ctx.st.interface.getEvent("LockedAmountSet").topicHash;
    for (const lg of ctx.lastLogs || []) {
      if (lg.address !== ctx.st.target || lg.topics[0] !== topic) continue;
      const pid = Number(BigInt(lg.topics[1])), user = ethers.getAddress("0x" + lg.topics[2].slice(26)), v = BigInt(lg.data);
      const q = pre.get(pid, user), before = q ? q.lock : 0n;
      if (v <= before) continue;
      const seed = op.fn === "charityFundBootstrap" && op.actor.addr === pre.s.operator && pre.s.pools[pid].wallet === user && (!q || q.amt === 0n);
      const o = op.fn === "migrateBootstrap" ? pre.get(pid, op.args[1]) : null;
      const moved = !!o && op.args[2] === user && o.amt > 0n && o.lock === o.amt && v === o.amt;
      if (!seed && !moved) fail(`lock of ${ctx.nameOf(user)} in pool ${pid} raised ${before} -> ${v} by ${op.actor.name} through ${op.fn}`);
      const k = seed ? "closed:lock raises (operator seed of wallet)" : "closed:lock raises (migrateBootstrap move)";
      ctx.counts[k] = ctx.counts[k] || { ok: 0, rev: 0 }; ctx.counts[k].ok++;
    }
  }
  // P4: the wallet rules (V9.3.2), read from the pre-state
  if (op.fn === "migrateBootstrap" && pre.s.stage >= 932) {
    const [pid, old, nw] = op.args, q = pre.get(pid, old);
    if (pre.s.pools[pid].wallet !== old) fail("migrateBootstrap moved a position that is not the pool wallet's");
    if (!q || q.amt === 0n || q.lock !== q.amt) fail("migrateBootstrap moved a position that is not locked in full");
    if (pre.amtOf(pid, nw) !== 0n) fail("migrateBootstrap onto a wallet that stakes in the pool");
    ctx.counts["P4:migrations checked"] = ctx.counts["P4:migrations checked"] || { ok: 0, rev: 0 }; ctx.counts["P4:migrations checked"].ok++;
  }
  if (op.fn === "updateCharityWallet" && pre.s.stage >= 932) {
    const [pid, nw] = op.args, old = pre.s.pools[pid].wallet;
    if (pre.amtOf(pid, old) !== 0n || pre.amtOf(pid, nw) !== 0n) fail("updateCharityWallet with a staked current or new wallet");
  }
}
const fmtObj = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fmt(v)]));

// ---------------------------------------------------------------- chain checks against the model
async function check(ctx, m, fx, full, where) {
  const s = m.s, st = ctx.st, stage = s.stage;
  const jobs = [];
  const eq = (label, p, want) => jobs.push(Promise.resolve(p).then(v => {
    const got = typeof v === "bigint" || typeof v === "boolean" || typeof v === "string" ? v : v;
    if (fmt(got) !== fmt(want)) throw new Error(`MISMATCH ${label}: chain ${fmt(got)} model ${fmt(want)}`);
  }));
  // every actor's token balance, the staking contract's balance, total supply
  for (const x of ctx.actors) eq(`balance ${x.name}`, ctx.token.balanceOf(x.addr), s.bal[x.addr] || 0n);
  eq("balance staking", ctx.token.balanceOf(st.target), s.bal[st.target] || 0n);
  eq("totalSupply", ctx.token.totalSupply(), s.supply);
  eq("globalTotalStaked", st.globalTotalStaked(), s.global);
  eq("uniqueStakersGlobal", st.uniqueStakersGlobal(), s.uniqGlobal);
  eq("poolLength", st.poolLength(), BigInt(s.pools.length));
  inv((s.bal[st.target] || 0n) === s.global, "staking balance equals principal");

  const pids = full ? ctx.activePids.filter(p => p < s.pools.length) : [...fx.pools].filter(p => p < s.pools.length);
  for (const pid of pids) {
    const p = s.pools[pid];
    eq(`pool ${pid} info`, st.getPoolInfo(pid).then(r => [r[0], r[1]]), [p.wallet, p.total]);
    eq(`pool ${pid} acc`, st.accRewardPerShare(pid), p.acc);
    eq(`pool ${pid} last`, st.lastRewardTime(pid), p.last);
    eq(`pool ${pid} removed`, st.poolRemoved(pid), p.removed);
    eq(`pool ${pid} uniq`, st.uniqueStakersByPool(pid), p.uniq);
    eq(`pool ${pid} dep`, st.totalDepositedByPool(pid), p.dep);
    eq(`pool ${pid} wd`, st.totalWithdrawnByPool(pid), p.wd);
    eq(`pool ${pid} charityMinted`, st.totalCharityMintedByPool(pid), p.charityMinted);
    if (stage >= 93) eq(`pool ${pid} fullyRemoved`, st.poolFullyRemoved(pid), p.fully);
  }
  let posKeys;
  if (full) { posKeys = []; for (const pid of pids) for (const x of ctx.actors) posKeys.push(pid + "|" + x.addr); }
  else posKeys = [...fx.pos];
  for (const k of posKeys) {
    const [pidS, a] = k.split("|"); const pid = Number(pidS);
    if (pid >= s.pools.length) continue;
    const q = s.pos[k] || POS0();
    eq(`amt ${pid} ${ctx.nameOf(a)}`, st.userAmount(pid, a), q.amt);
    eq(`debt ${pid} ${ctx.nameOf(a)}`, st.userRewardDebt(pid, a), q.debt);
    eq(`lock ${pid} ${ctx.nameOf(a)}`, st.lockedAmount(pid, a), q.lock);
    eq(`charityUP ${pid} ${ctx.nameOf(a)}`, st.charityContributedByUserInPool(pid, a), s.charityUP[k] || 0n);
    if (stage >= 932 && a !== ZERO) eq(`autoMonth ${pid} ${ctx.nameOf(a)}`, st.lastAutoClaimMonth(pid, a).then(v => v === monthOf(s.now)), m.claimedThisMonth(pid, a));
  }
  const users = full ? ctx.actors.map(x => x.addr) : [...fx.users].filter(a => a !== ZERO);
  for (const a of users) {
    const u = s.users[a] || USER0(), n = ctx.nameOf(a);
    eq(`apc ${n}`, st.activePoolCount(a), u.apc);
    eq(`since ${n}`, st.stakedSince(a), u.since);
    eq(`cum ${n}`, st.cumulativeStakeSeconds(a), u.cum);
    eq(`claimed ${n}`, st.totalClaimedByUser(a), u.claimed);
    eq(`deposited ${n}`, st.totalDepositedByUser(a), u.dep);
    eq(`withdrawn ${n}`, st.totalWithdrawnByUser(a), u.wd);
    eq(`charityTotal ${n}`, st.totalCharityContributedByUser(a), u.charityTotal);
    if (stage >= 93) {
      eq(`tsbu ${n}`, st.totalStakedByUser(a), u.tsbu);
      eq(`cpCount ${n}`, st.checkpointCount(a), BigInt(u.cpB.length));
      eq(`votes@${s.block} ${n}`, st.getPastVotingPower(a, s.block), m.votesAt(a, s.block));
      if (u.cpB.length) {
        const b = u.cpB[ctx.rng.int(u.cpB.length)];
        eq(`votes@${b} ${n}`, st.getPastVotingPower(a, b), m.votesAt(a, b));
        if (b > 1) eq(`votes@${b - 1} ${n}`, st.getPastVotingPower(a, b - 1), m.votesAt(a, b - 1));
      }
    }
    if (stage >= 931) eq(`autoPref ${n}`, st.autoClaimPreference(a).then(r => [r[0], r[1]]), [u.enabled, u.nonce]);
    if (stage >= 932) {
      const words = Math.ceil(s.pools.length / 240);
      for (let w = 0; w < words; w++) eq(`stakedPools ${n} w${w}`, st.stakedPools(a, w).then(r => [r[0], r[1]]), [u.complete, u.words[w] || 0n]);
    }
  }
  if (stage >= 931) eq("autoClaimExecutor", st.autoClaimExecutor(), s.exec);
  await Promise.all(jobs).catch(e => { throw new Error(`${e.message}\n${where()}`); });

  if (full) {
    // listed wallets: a set equal to the model's
    if (stage >= 932) {
      const n = Number(await st.autoClaimWalletCount());
      const listed = new Set();
      for (let i = 0; i < n; i++) listed.add(await st.autoClaimWalletAt(i));
      const want = new Set(Object.entries(s.users).filter(([, u]) => u.listed).map(([a]) => a));
      expect([...listed].sort(), `listed wallets\n${where()}`).to.deep.equal([...want].sort());
    }
    // model-internal invariants (conservation and wallet rules)
    let sumPools = 0n;
    for (let pid = 0; pid < s.pools.length; pid++) {
      const p = s.pools[pid];
      let sum = 0n, owed = 0n;
      for (const a of s.poolAddrs[pid]) {
        const q = s.pos[pid + "|" + a];
        sum += q.amt;
        inv(q.lock <= q.amt, `lock above balance ${pid} ${a}`);
        if (q.amt === 0n) inv(q.debt === 0n && q.lock === 0n, `empty position keeps debt/lock ${pid} ${a}`);
        if (q.boot) inv(a === p.wallet && q.lock === q.amt, `starter stake not at the pool's wallet ${pid} ${a}`);
        if (q.lock > 0n && a !== p.wallet) inv(q.extLock, `locked stake at a non-wallet without a fund lock ${pid} ${a}`);
        owed += q.paid + q.forfeit + ((q.amt * p.acc) / E12 - q.debt);
      }
      inv(sum === p.total, `pool ${pid} total equals sum of positions`);
      inv(owed <= p.accrued + BigInt(p.settled) + 1n, `pool ${pid} pays out more than it accrued: owed ${owed} accrued ${p.accrued}`);
      sumPools += p.total;
    }
    inv(sumPools === s.global, "global equals sum of pools");
  }
}

module.exports = {
  FROZEN_HASH, UNIT, YEAR, ZERO, INT256_MIN, Rev, Model, makeRng, monthOf, nextMonthStart, integralBps, poolGross,
  assertFrozen, deployFixture, apply, check, txAs, decodeRevert, fmt, setNextTs, count, setModelFault,
};
