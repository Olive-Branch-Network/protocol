#!/usr/bin/env node
/**
 * Read-only check of the starting state the v9.3.2 lock argument needs
 * (governance-operations/upcoming/v932-lock-argument-2026-12-25.md).
 *
 * At one block of Base mainnet it reads every known position of the staking proxy and checks:
 *   1. completeness: in every pool the positions read add up to the pool's total, and the
 *      pool totals add up to globalTotalStaked, so no stake is outside what was read;
 *   2. no lock is above its balance;
 *   3. every position that carries a lock is its pool's nonprofit wallet, locked in full;
 *   4. every (pool, wallet) that ever had a LockedAmountSet event carries no lock today
 *      unless it is one of the positions of check 3, and each of those appears in the event
 *      history (which also shows the logs endpoint served the old blocks).
 *
 * It sends no transaction and needs no key and no .env file.
 *
 *   node scripts/governance/v932_lock_state_read.js [--block N] [--out file.json]
 *        [--rpc URL] [--logs-rpc URL] [--log-step N] [--index URL-or-file] [--no-lock-history]
 *
 * Candidate wallets come from the public analytics index, from Deposit events after the
 * index's last block, from the pools' own nonprofit wallets and from the lock history. The
 * index is not trusted: check 1 fails if a wallet with a stake is missing.
 * Exit code 0 when every check passes, 1 otherwise.
 */
const fs = require("fs");
const { ethers } = require("ethers");

const PROXY = "0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const INDEX = "https://raw.githubusercontent.com/Olive-Branch-Network/analytics/data/state.json";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const flag = (name) => process.argv.includes(`--${name}`);

const staking = new ethers.Interface([
  "function poolLength() view returns (uint256)",
  "function getPoolInfo(uint256) view returns (address,uint256)",
  "function userAmount(uint256,address) view returns (uint256)",
  "function lockedAmount(uint256,address) view returns (uint256)",
  "function globalTotalStaked() view returns (uint256)",
  "function version() view returns (string)",
  "function owner() view returns (address)",
  "function charityFundOperator() view returns (address)",
  "event Deposit(address indexed user, uint256 indexed pid, uint256 amount)",
  "event LockedAmountSet(uint256 indexed pid, address indexed user, uint256 amount)",
]);

async function main() {
  const rpcUrl = arg("rpc", "https://mainnet.base.org");
  const logsUrl = arg("logs-rpc", "https://base-rpc.publicnode.com");
  const logStep = Number(arg("log-step", "50000"));
  const provider = new ethers.JsonRpcProvider(rpcUrl, 8453, { staticNetwork: true });

  const post = async (url, method, params) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(30000),
        });
        const body = await res.json();
        if (body.error) throw new Error(`${body.error.code} ${body.error.message}`);
        return body.result;
      } catch (error) {
        if (attempt >= 5) throw new Error(`${method} failed: ${error.message}`);
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
    }
  };
  const logs = async (event, from, to, onLog) => {
    const topic = staking.getEvent(event).topicHash;
    let count = 0;
    for (let start = from; start <= to; start += logStep) {
      const end = Math.min(start + logStep - 1, to);
      const found = await post(logsUrl, "eth_getLogs", [
        { address: PROXY, topics: [topic], fromBlock: ethers.toQuantity(start), toBlock: ethers.toQuantity(end) },
      ]);
      for (const log of found) { onLog(staking.parseLog(log).args); count++; }
      await new Promise((r) => setTimeout(r, 150));
    }
    return count;
  };

  const head = await provider.getBlock(arg("block") ? Number(arg("block")) : "finalized");
  const block = head.number;
  const multicall = new ethers.Contract(
    MULTICALL3,
    ["function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns ((bool success,bytes returnData)[])"],
    provider
  );
  const read = async (items) => {
    const out = [];
    for (let i = 0; i < items.length; i += 150) {
      const part = items.slice(i, i + 150);
      const res = await multicall.aggregate3(
        part.map(([fn, args]) => ({ target: PROXY, allowFailure: false, callData: staking.encodeFunctionData(fn, args) })),
        { blockTag: block }
      );
      res.forEach((r, j) => out.push(staking.decodeFunctionResult(part[j][0], r.returnData)));
    }
    return out;
  };

  const [[length], [version], [owner], [operator], [global]] = await read([
    ["poolLength", []], ["version", []], ["owner", []], ["charityFundOperator", []], ["globalTotalStaked", []],
  ]);
  const count = Number(length);
  const pools = (await read([...Array(count).keys()].map((pid) => ["getPoolInfo", [pid]]))).map(([wallet, total], pid) => ({
    pid, wallet: wallet.toLowerCase(), total,
  }));

  // Candidates.
  const source = arg("index", INDEX);
  const index = /^https?:/.test(source) ? await (await fetch(source)).json() : JSON.parse(fs.readFileSync(source, "utf8"));
  const pairs = new Set();
  (function walk(node) {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (/^\d+:0x[0-9a-fA-F]{40}$/.test(key) && Number(key.split(":")[0]) < count) pairs.add(key.toLowerCase());
      walk(value);
    }
  })(index);
  const fromIndex = pairs.size;
  for (const pool of pools) pairs.add(`${pool.pid}:${pool.wallet}`);
  const cursor = Number(index.cursor);
  const start = Number(index.startBlock);
  if (!cursor || !start) throw new Error("the index has no cursor or startBlock");
  const late = new Set();
  const lateEvents = cursor < block
    ? await logs("Deposit", cursor + 1, block, (a) => late.add(a.user.toLowerCase()))
    : 0;
  for (const wallet of late) for (const pool of pools) pairs.add(`${pool.pid}:${wallet}`);

  const everLocked = new Set();
  let lockEvents = null;
  if (!flag("no-lock-history")) {
    lockEvents = await logs("LockedAmountSet", start, block, (a) => {
      if (Number(a.pid) < count) everLocked.add(`${a.pid}:${a.user.toLowerCase()}`);
    });
    for (const key of everLocked) pairs.add(key);
  }

  // Positions.
  const list = [...pairs].map((key) => { const [pid, wallet] = key.split(":"); return { key, pid: Number(pid), wallet }; });
  const amounts = await read(list.map((p) => ["userAmount", [p.pid, p.wallet]]));
  const locks = await read(list.map((p) => ["lockedAmount", [p.pid, p.wallet]]));

  const sums = Array(count).fill(0n);
  const staked = Array(count).fill(0);
  const locked = [];
  let overBalance = 0;
  list.forEach((p, i) => {
    const amount = amounts[i][0];
    const lock = locks[i][0];
    sums[p.pid] += amount;
    if (amount > 0n) staked[p.pid]++;
    if (lock > amount) overBalance++;
    if (lock > 0n) locked.push({ ...p, amount, lock, nonprofit: pools[p.pid].wallet === p.wallet });
  });

  const totalOfPools = pools.reduce((sum, pool) => sum + pool.total, 0n);
  const incomplete = pools.filter((pool) => sums[pool.pid] !== pool.total).map((pool) => pool.pid);
  const wrongLocks = locked.filter((p) => !p.nonprofit || p.lock !== p.amount);
  const lockedNotInHistory = lockEvents === null ? null : locked.filter((p) => !everLocked.has(p.key)).length;
  const checks = {
    everyPoolComplete: incomplete.length === 0,
    poolTotalsEqualGlobal: totalOfPools === global,
    noLockAboveBalance: overBalance === 0,
    everyLockIsANonprofitWalletLockedInFull: wrongLocks.length === 0,
    everyLockAppearsInTheEventHistory: lockedNotInHistory === null ? "not run" : lockedNotInHistory === 0,
  };
  const passed = Object.values(checks).every((value) => value === true || value === "not run");

  const fmt = (value) => ethers.formatEther(value);
  const result = {
    purpose: "Starting state for the v9.3.2 lock argument (read-only)",
    chainId: 8453,
    proxy: PROXY,
    block,
    blockHash: head.hash,
    blockTime: new Date(head.timestamp * 1000).toISOString(),
    version,
    owner,
    charityFundOperator: operator,
    globalTotalStaked: fmt(global),
    candidates: {
      indexCursor: cursor,
      pairsFromIndex: fromIndex,
      depositEventsAfterTheIndex: lateEvents,
      walletsInThoseEvents: late.size,
      lockEventsSinceBlock: lockEvents === null ? "not run" : start,
      lockEvents: lockEvents === null ? "not run" : lockEvents,
      pairsEverLocked: lockEvents === null ? "not run" : everLocked.size,
      pairsRead: list.length,
    },
    pools: pools.map((pool) => {
      const own = locked.find((p) => p.pid === pool.pid && p.nonprofit);
      return {
        pid: pool.pid,
        nonprofitWallet: pool.wallet,
        poolTotal: fmt(pool.total),
        sumOfPositionsRead: fmt(sums[pool.pid]),
        positionsWithAStake: staked[pool.pid],
        nonprofitStake: fmt(amounts[list.findIndex((p) => p.key === `${pool.pid}:${pool.wallet}`)][0]),
        nonprofitLock: fmt(own ? own.lock : 0n),
      };
    }),
    positionsWithALock: locked.length,
    locksThatAreNotAFullyLockedNonprofitWallet: wrongLocks.map((p) => ({ pid: p.pid, wallet: p.wallet, stake: fmt(p.amount), lock: fmt(p.lock) })),
    checks,
    passed,
    endpoints: { calls: new URL(rpcUrl).host, logs: new URL(logsUrl).host },
  };

  console.log(`block ${block} (${result.blockTime}), version ${version}, ${count} pools, ${list.length} positions read`);
  for (const [name, value] of Object.entries(checks)) console.log(`  ${value === true ? "ok  " : value === "not run" ? "skip" : "FAIL"} ${name}`);
  console.log(`  positions with a lock: ${locked.length}; lock events in the history: ${result.candidates.lockEvents}`);
  if (incomplete.length) console.log(`  pools whose positions do not add up: ${incomplete.join(", ")}`);
  const out = arg("out");
  if (out) { fs.writeFileSync(out, JSON.stringify(result, null, 2) + "\n"); console.log(`written: ${out}`); }
  console.log(passed ? "PASSED" : "FAILED");
  process.exit(passed ? 0 : 1);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
