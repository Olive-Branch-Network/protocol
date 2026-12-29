#!/usr/bin/env node
/**
 * Read-only reading of the mainnet state that the v9.3.2 lock argument refers to
 * (governance-operations/upcoming/v932-lock-argument-v2-2026-12-25.md). It supersedes
 * v932_lock_state_read.js, which stays as the record of the first reading.
 *
 * It sends no transaction, needs no key and opens no .env file. Everything is read at one
 * block. Each check says what it shows; none of them is a proof of the contract's history.
 *
 *   identity      owner, fund operator and staking token are the expected addresses
 *   movable       every pool's own wallet holds exactly the standard starter stake, locked
 *                 in full (these are the only positions migrateBootstrap can move)
 *   ledger        a ledger built only from Deposit and Withdraw events equals userAmount
 *                 for every (pool, wallet) in it
 *   totals        the positions read add up to each pool's total; the totals to the global
 *   custody       the staking token held by the proxy, read from the token contract, covers
 *                 the global total (the surplus is reported)
 *   locks         no lock is above its balance; no lock is outside a pool's own wallet
 *   treasury      the treasury holds no stake and no lock in any pool
 * and, only with an archive endpoint (--archive-env NAME):
 *   firstBlock    the proxy had no code before the first block that is read
 *   lockHistory   every (pool, wallet) that ever had a LockedAmountSet event is accounted for
 *   seedHistory   every deposit ever made to a pool's own wallet adds up to the starter stake
 *                 and was not paid by that wallet; the paying accounts are listed
 *   codeHistory   every implementation the proxy has pointed at (reported)
 *   walletHistory every change of a pool's wallet (reported)
 * With the archive endpoint the ledger is rebuilt from the proxy's first block, and the
 * public analytics index is not used.
 *
 *   node scripts/governance/v932_base_state_check.js [--block N] [--out file.json]
 *        [--rpc URL] [--logs-rpc URL] [--log-step N] [--index URL-or-file]
 *        [--archive-env NAME] [--history-from N]
 *
 * --archive-env NAME reads the archive endpoint's URL from the environment variable NAME.
 * The URL is used for calls and logs, and is never printed or written to the result.
 *
 * Exit code 1 when a check fails. A check that did not run is reported as "not run", the
 * result is then marked incomplete, and the exit code is 0 only if nothing failed.
 */
const fs = require("fs");
const { ethers } = require("ethers");

const PROXY = "0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const INDEX = "https://raw.githubusercontent.com/Olive-Branch-Network/analytics/data/state.json";
const EXPECTED = {
  owner: "0x86396526286769ace21982E798Df5eef2389f51c", // Timelock
  operator: "0x066e2FABb036deab7DC58bAde428F819AC3542DD", // Operator Safe
  token: "0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685", // OBN
};
const SEED = ethers.parseEther("1000000");
const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const fmt = (value) => ethers.formatEther(value);

const staking = new ethers.Interface([
  "function poolLength() view returns (uint256)",
  "function getPoolInfo(uint256) view returns (address,uint256)",
  "function poolRemoved(uint256) view returns (bool)",
  "function poolFullyRemoved(uint256) view returns (bool)",
  "function userAmount(uint256,address) view returns (uint256)",
  "function lockedAmount(uint256,address) view returns (uint256)",
  "function globalTotalStaked() view returns (uint256)",
  "function version() view returns (string)",
  "function owner() view returns (address)",
  "function charityFundOperator() view returns (address)",
  "function charityFund() view returns (address)",
  "function treasury() view returns (address)",
  "function stakingToken() view returns (address)",
  "event Deposit(address indexed user, uint256 indexed pid, uint256 amount)",
  "event Withdraw(address indexed user, uint256 indexed pid, uint256 amount)",
  "event LockedAmountSet(uint256 indexed pid, address indexed user, uint256 amount)",
  "event CharityWalletUpdated(uint256 indexed pid, address indexed oldWallet, address indexed newWallet)",
  "event Upgraded(address indexed implementation)",
]);
const token = new ethers.Interface([
  "function balanceOf(address) view returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

async function main() {
  const archiveName = arg("archive-env");
  const archiveUrl = archiveName ? process.env[archiveName] : null;
  if (archiveName && !archiveUrl) throw new Error(`the environment variable ${archiveName} is not set`);
  const rpcUrl = archiveUrl || arg("rpc", "https://mainnet.base.org");
  const logsUrl = archiveUrl || arg("logs-rpc", "https://base-rpc.publicnode.com");
  let logStep = Number(arg("log-step", "50000"));
  const provider = new ethers.JsonRpcProvider(rpcUrl, 8453, { staticNetwork: true });

  const post = async (url, method, params, attempts = 5) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(45000),
        });
        const body = await res.json();
        if (body.error) throw new Error(`${body.error.code} ${String(body.error.message).slice(0, 120)}`);
        return body.result;
      } catch (error) {
        if (attempt >= attempts) throw new Error(`${method} failed: ${error.message}`);
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
  };
  // Logs of the proxy for the given events over [from, to]; the range per request shrinks
  // when the endpoint refuses it.
  const proxyLogs = async (events, from, to) => {
    const topics = [events.map((name) => staking.getEvent(name).topicHash)];
    const out = [];
    for (let start = from; start <= to; ) {
      const end = Math.min(start + logStep - 1, to);
      let found;
      try {
        found = await post(logsUrl, "eth_getLogs", [
          { address: PROXY, topics, fromBlock: ethers.toQuantity(start), toBlock: ethers.toQuantity(end) },
        ], 2);
      } catch (error) {
        if (logStep <= 500) throw error;
        logStep = Math.floor(logStep / 2);
        continue;
      }
      for (const log of found) out.push({ ...staking.parseLog(log), block: Number(log.blockNumber), tx: log.transactionHash });
      start = end + 1;
      await new Promise((r) => setTimeout(r, 120));
    }
    return out;
  };

  const head = await provider.getBlock(arg("block") ? Number(arg("block")) : "finalized");
  const block = head.number;
  const multicall = new ethers.Contract(
    MULTICALL3,
    ["function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns ((bool success,bytes returnData)[])"],
    provider
  );
  const read = async (items, target = PROXY, iface = staking) => {
    const out = [];
    for (let i = 0; i < items.length; i += 150) {
      const part = items.slice(i, i + 150);
      const res = await multicall.aggregate3(
        part.map(([fn, args]) => ({ target, allowFailure: false, callData: iface.encodeFunctionData(fn, args) })),
        { blockTag: block }
      );
      res.forEach((r, j) => out.push(iface.decodeFunctionResult(part[j][0], r.returnData)));
    }
    return out;
  };

  const checks = {};
  const set = (name, status, shows, detail) => { checks[name] = { status, shows, ...(detail ? { detail } : {}) }; };
  const verdict = (ok) => (ok ? "pass" : "fail");

  // ---- identity
  const [[length], [version], [owner], [operator], [fund], [treasury], [stakingToken], [global]] = await read([
    ["poolLength", []], ["version", []], ["owner", []], ["charityFundOperator", []], ["charityFund", []],
    ["treasury", []], ["stakingToken", []], ["globalTotalStaked", []],
  ]);
  const implementation = ethers.getAddress(ethers.dataSlice(await provider.getStorage(PROXY, IMPLEMENTATION_SLOT, block), 12));
  const implementationCode = ethers.keccak256(await provider.getCode(implementation, block));
  set("identity", verdict(same(owner, EXPECTED.owner) && same(operator, EXPECTED.operator) && same(stakingToken, EXPECTED.token)),
    "the owner is the Timelock, the fund operator is the Operator Safe, the staking token is OBN");

  const count = Number(length);
  const info = await read([...Array(count).keys()].flatMap((pid) => [["getPoolInfo", [pid]], ["poolRemoved", [pid]], ["poolFullyRemoved", [pid]]]));
  const pools = [...Array(count).keys()].map((pid) => ({
    pid, wallet: info[3 * pid][0].toLowerCase(), total: info[3 * pid][1], shutDown: info[3 * pid + 1][0], removed: info[3 * pid + 2][0],
  }));

  // ---- the event ledger
  const ledger = new Map();
  const key = (pid, wallet) => `${Number(pid)}:${ethers.getAddress(wallet).toLowerCase()}`;
  const credit = (pid, wallet, amount) => { const k = key(pid, wallet); ledger.set(k, (ledger.get(k) || 0n) + amount); };
  const applyLedger = (events) => {
    for (const e of events) {
      if (e.name === "Deposit") credit(e.args.pid, e.args.user, e.args.amount);
      if (e.name === "Withdraw") credit(e.args.pid, e.args.user, -e.args.amount);
    }
  };
  let history = null;
  let ledgerSource;
  const source = arg("index", INDEX);
  const index = /^https?:/.test(source) ? await (await fetch(source)).json() : JSON.parse(fs.readFileSync(source, "utf8"));
  const start = Number(index.startBlock);
  const cursor = Number(index.cursor);
  if (!start || !cursor) throw new Error("the index has no startBlock or cursor");
  if (archiveUrl) {
    const from = Number(arg("history-from", String(start)));
    history = { from, partial: from > start };
    history.events = await proxyLogs(["Deposit", "Withdraw", "LockedAmountSet", "CharityWalletUpdated", "Upgraded"], from, block);
  }
  if (history && !history.partial) {
    applyLedger(history.events);
    ledgerSource = `Deposit and Withdraw events of the proxy from block ${history.from} to ${block}`;
  } else {
    let duplicate = 0;
    for (const [k, value] of Object.entries(index.balances || {})) {
      const [pid, wallet] = k.split(":");
      if (ledger.has(key(pid, wallet))) duplicate++;
      credit(pid, wallet, BigInt(value));
    }
    if (duplicate) throw new Error(`the index names ${duplicate} (pool, wallet) pairs twice`);
    if (cursor > block) throw new Error("the index is ahead of the block read");
    applyLedger(await proxyLogs(["Deposit", "Withdraw"], cursor + 1, block));
    ledgerSource = `the analytics index (events from block ${start} to ${cursor}) plus Deposit and Withdraw events to ${block}`;
  }

  // ---- positions
  const pairs = new Set(ledger.keys());
  for (const pool of pools) { pairs.add(key(pool.pid, pool.wallet)); pairs.add(key(pool.pid, treasury)); }
  const everLocked = new Set();
  if (history) for (const e of history.events) if (e.name === "LockedAmountSet" && Number(e.args.pid) < count) everLocked.add(key(e.args.pid, e.args.user));
  for (const k of everLocked) pairs.add(k);
  const list = [...pairs].map((k) => { const [pid, wallet] = k.split(":"); return { key: k, pid: Number(pid), wallet }; })
    .filter((p) => p.pid < count);
  const amounts = await read(list.map((p) => ["userAmount", [p.pid, p.wallet]]));
  const locks = await read(list.map((p) => ["lockedAmount", [p.pid, p.wallet]]));
  list.forEach((p, i) => { p.stake = amounts[i][0]; p.lock = locks[i][0]; p.ledger = ledger.get(p.key) || 0n; });
  const at = (pid, wallet) => list.find((p) => p.key === key(pid, wallet));

  // ---- movable: the positions migrateBootstrap can act on
  const own = pools.map((pool) => ({ ...pool, ...at(pool.pid, pool.wallet) }));
  const badOwn = own.filter((p) => (p.shutDown ? p.lock !== p.stake : !(p.stake === SEED && p.lock === SEED)));
  set("movable", verdict(badOwn.length === 0),
    "every open pool's own wallet holds exactly 1,000,000 OBN, locked in full; a shut-down pool's wallet is locked in full or empty",
    badOwn.map((p) => ({ pid: p.pid, stake: fmt(p.stake), lock: fmt(p.lock) })));

  // ---- ledger against storage
  const mismatched = list.filter((p) => p.ledger !== p.stake);
  set("ledger", verdict(mismatched.length === 0),
    `a ledger built from ${ledgerSource} equals userAmount for each of its ${ledger.size} (pool, wallet) pairs`,
    mismatched.slice(0, 20).map((p) => ({ pid: p.pid, wallet: p.wallet, ledger: fmt(p.ledger), stake: fmt(p.stake) })));

  // ---- totals
  const sums = Array(count).fill(0n);
  for (const p of list) sums[p.pid] += p.stake;
  const incomplete = pools.filter((pool) => sums[pool.pid] !== pool.total).map((pool) => pool.pid);
  const totalOfPools = pools.reduce((sum, pool) => sum + pool.total, 0n);
  set("totals", verdict(incomplete.length === 0 && totalOfPools === global),
    "the positions read add up to each pool's stored total, and the totals to globalTotalStaked. This is agreement between the positions read and two stored counters; it does not by itself show that no other position exists",
    incomplete.length ? { poolsThatDoNotAddUp: incomplete } : undefined);

  // ---- custody
  const [[held]] = await read([["balanceOf", [PROXY]]], stakingToken, token);
  set("custody", verdict(held >= global),
    "the OBN the token contract records for the proxy is at least globalTotalStaked",
    { held: fmt(held), globalTotalStaked: fmt(global), surplus: fmt(held - global) });

  // ---- locks
  const locked = list.filter((p) => p.lock > 0n);
  const over = list.filter((p) => p.lock > p.stake);
  const outside = locked.filter((p) => pools[p.pid].wallet !== p.wallet);
  set("locks", verdict(over.length === 0 && outside.length === 0),
    `among the ${list.length} positions read, no lock is above its balance and no lock is outside a pool's own wallet`,
    [...over, ...outside].slice(0, 20).map((p) => ({ pid: p.pid, wallet: p.wallet, stake: fmt(p.stake), lock: fmt(p.lock) })));

  // ---- treasury
  const held2 = pools.map((pool) => at(pool.pid, treasury)).filter((p) => p.stake > 0n || p.lock > 0n);
  set("treasury", verdict(held2.length === 0), "the treasury holds no stake and no lock in any pool",
    held2.map((p) => ({ pid: p.pid, stake: fmt(p.stake), lock: fmt(p.lock) })));

  // ---- history, archive endpoint only
  const needsArchive = "needs an archive endpoint (--archive-env NAME)";
  let report = {};
  if (!history) {
    for (const name of ["firstBlock", "lockHistory", "seedHistory", "codeHistory", "walletHistory"]) set(name, "not run", needsArchive);
  } else {
    const partial = history.partial ? ` (PARTIAL: from block ${history.from}, not from the proxy's first block ${start})` : "";
    if (history.partial) {
      set("firstBlock", "not run", "a partial history was asked for");
    } else {
      const before = await provider.getCode(PROXY, start - 1);
      set("firstBlock", verdict(before === "0x"), `the proxy has no code at block ${start - 1}, so events from block ${start} cover its whole life`);
    }

    const lockedNow = locked.filter((p) => !everLocked.has(p.key));
    const strays = [...everLocked].map((k) => list.find((p) => p.key === k)).filter((p) => p.lock > 0n && pools[p.pid].wallet !== p.wallet);
    const lockStatus = strays.length === 0 && (history.partial || lockedNow.length === 0);
    set("lockHistory", history.partial ? (lockStatus ? "not run" : "fail") : verdict(lockStatus),
      `every (pool, wallet) with a LockedAmountSet event carries no lock now unless it is the pool's own wallet, and every lock found now has such an event${partial}`,
      { lockEvents: history.events.filter((e) => e.name === "LockedAmountSet").length, pairsEverLocked: everLocked.size, strays: strays.length, locksWithoutAnEvent: lockedNow.length });

    // Who paid each deposit to a pool's own wallet: the Transfer of the staking token into
    // the proxy in the same transaction.
    const seeds = [];
    for (const pool of pools) {
      const deposits = history.events.filter((e) => e.name === "Deposit" && Number(e.args.pid) === pool.pid && same(e.args.user, pool.wallet));
      const withdrawals = history.events.filter((e) => e.name === "Withdraw" && Number(e.args.pid) === pool.pid && same(e.args.user, pool.wallet));
      const entries = [];
      for (const d of deposits) {
        const receipt = await post(rpcUrl, "eth_getTransactionReceipt", [d.tx]);
        const payers = receipt.logs
          .filter((log) => same(log.address, stakingToken) && log.topics[0] === token.getEvent("Transfer").topicHash)
          .map((log) => token.parseLog(log).args)
          .filter((t) => same(t.to, PROXY) && t.value === d.args.amount)
          .map((t) => t.from);
        entries.push({ block: d.block, amount: fmt(d.args.amount), paidBy: [...new Set(payers)] });
      }
      const total = deposits.reduce((sum, d) => sum + d.args.amount, 0n);
      const payers = [...new Set(entries.flatMap((e) => e.paidBy.map((p) => p.toLowerCase())))];
      seeds.push({
        pid: pool.pid, wallet: pool.wallet, shutDown: pool.shutDown, deposits: entries, deposited: fmt(total), withdrawals: withdrawals.length,
        everyPayerFound: entries.every((e) => e.paidBy.length > 0),
        paidByTheWalletItself: payers.includes(pool.wallet),
        paidOnlyByTheOperatorSafe: payers.length === 1 && same(payers[0], EXPECTED.operator),
        total,
      });
    }
    // The property that matters: the stake at a pool's own wallet is 1,000,000 OBN that the
    // wallet did not pay in itself. Who did pay is reported for the owner to recognise.
    const seedOk = seeds.every((s) => s.shutDown || (s.withdrawals === 0 && s.total === SEED && s.everyPayerFound && !s.paidByTheWalletItself));
    for (const s of seeds) delete s.total;
    set("seedHistory", history.partial ? "not run" : verdict(seedOk),
      `each pool's own wallet received deposits in its pool that add up to exactly 1,000,000 OBN, none paid by the wallet itself, and never withdrew; the payers are listed under seedHistory${partial}`);

    report = {
      seedHistory: seeds,
      codeHistory: history.events.filter((e) => e.name === "Upgraded").map((e) => ({ block: e.block, implementation: e.args.implementation })),
      walletHistory: history.events.filter((e) => e.name === "CharityWalletUpdated").map((e) => ({ block: e.block, pid: Number(e.args.pid), from: e.args.oldWallet, to: e.args.newWallet })),
    };
    set("codeHistory", history.partial ? "not run" : "reported", `every implementation the proxy has pointed at since its first block${partial}`);
    set("walletHistory", history.partial ? "not run" : "reported", `every change of a pool's wallet since the proxy's first block${partial}`);
  }

  const statuses = Object.values(checks).map((c) => c.status);
  const failed = statuses.includes("fail");
  const notRun = Object.entries(checks).filter(([, c]) => c.status === "not run").map(([name]) => name);
  const outcome = failed ? "FAILED" : notRun.length ? "NO CHECK FAILED, INCOMPLETE" : "ALL CHECKS RUN, NONE FAILED";

  const result = {
    purpose: "Mainnet state the v9.3.2 lock argument refers to (read-only)",
    outcome,
    checksNotRun: notRun,
    chainId: 8453,
    proxy: PROXY,
    block,
    blockHash: head.hash,
    blockTime: new Date(head.timestamp * 1000).toISOString(),
    version,
    implementation,
    implementationCodeHash: implementationCode,
    owner,
    charityFundOperator: operator,
    charityFund: fund,
    treasury,
    stakingToken,
    globalTotalStaked: fmt(global),
    checks,
    pools: own.map((p) => ({
      pid: p.pid, nonprofitWallet: p.wallet, shutDown: p.shutDown, removed: p.removed,
      poolTotal: fmt(p.total), sumOfPositionsRead: fmt(sums[p.pid]),
      positionsWithAStake: list.filter((q) => q.pid === p.pid && q.stake > 0n).length,
      nonprofitStake: fmt(p.stake), nonprofitLock: fmt(p.lock),
    })),
    ...report,
    positions: list.filter((p) => p.stake > 0n || p.lock > 0n || p.ledger !== 0n)
      .sort((a, b) => a.pid - b.pid || (a.wallet < b.wallet ? -1 : 1))
      .map((p) => ({ pid: p.pid, wallet: p.wallet, stake: fmt(p.stake), lock: fmt(p.lock), ledger: fmt(p.ledger) })),
    endpoints: archiveUrl
      ? { calls: `environment variable ${archiveName} (not recorded)`, logs: `environment variable ${archiveName} (not recorded)` }
      : { calls: new URL(rpcUrl).host, logs: new URL(logsUrl).host },
  };

  console.log(`block ${block} (${result.blockTime}), version ${version}, ${count} pools, ${list.length} positions read`);
  for (const [name, c] of Object.entries(checks)) console.log(`  ${c.status.padEnd(8)} ${name}`);
  console.log(`  proxy holds ${fmt(held)} OBN; globalTotalStaked ${fmt(global)}; surplus ${fmt(held - global)}`);
  const out = arg("out");
  if (out) { fs.writeFileSync(out, JSON.stringify(result, null, 2) + "\n"); console.log(`written: ${out}`); }
  console.log(outcome);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
