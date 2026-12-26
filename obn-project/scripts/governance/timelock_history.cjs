// scripts/governance/timelock_history.cjs
//
// Read-only record of everything the Timelock has logged since it was deployed: every role
// grant and revocation, and every operation scheduled, executed or cancelled. It loads no
// .env file, holds no key and sends no transaction.
//
// It answers two questions the release checks cannot answer from the current state alone:
//   - who has ever held a Timelock role, and who holds one now (hasRole can only be asked
//     about an address you already know);
//   - which scheduled operations are still pending or ready (the Timelock keeps no list).
//
//   LOGS_RPC_URL=<https url>   an endpoint that answers eth_getLogs over wide block ranges
//   STATE_RPC_URL=<https url>  a second, independent endpoint for the state reads (hasRole,
//                              operation state) at the end block; an archive node is needed
//                              when the end block is not recent. Defaults to LOGS_RPC_URL.
//   CHUNK=10000                blocks per eth_getLogs request
//   TO_BLOCK=<number>          end block (default: the head minus 1,200 blocks)
//   OUT=<file>                 where the JSON record goes (default: printed summary only)
//
//   node scripts/governance/timelock_history.cjs
//   node scripts/governance/timelock_history.cjs --require-clean
//       exit 1 unless the roles are exactly the expected ones and no operation is pending,
//       or any role outside the known ones was ever granted
//
// What it proves and what it does not: the role members derived from the logs are compared
// with hasRole on chain for every address that ever appears, and every operation's state is
// read from the Timelock itself. That the log list is complete rests on the logs endpoint
// returning every log of every range; a log the endpoint withheld could not be noticed here.
"use strict";

const { ethers } = require("ethers");
const fs = require("fs");

const TIMELOCK = "0x86396526286769ace21982E798Df5eef2389f51c";
const SAFE = "0x066e2FABb036deab7DC58bAde428F819AC3542DD";
const DEPLOYED_AT = 35333505; // the first block at which the Timelock has code (9 September 2025)
const ROLES = {
  [ethers.ZeroHash]: "DEFAULT_ADMIN_ROLE",
  [ethers.id("PROPOSER_ROLE")]: "PROPOSER_ROLE",
  [ethers.id("EXECUTOR_ROLE")]: "EXECUTOR_ROLE",
  [ethers.id("CANCELLER_ROLE")]: "CANCELLER_ROLE",
  // The administrator role's name in earlier versions of the library. This Timelock has no
  // function that asks for it; the Safe granted it to the Timelock on 13 September 2025.
  [ethers.id("TIMELOCK_ADMIN_ROLE")]: "TIMELOCK_ADMIN_ROLE (unused)",
};
// The state since 10 December 2026 (runbooks/timelock_executor_runbook.md): the Safe proposes,
// executes and cancels, and nobody else does; the administrator role is held by the Timelock
// and by the Safe, as since deployment. The administrator can grant and revoke roles at once;
// it cannot shorten the delay or execute anything that was not scheduled.
const EXPECTED = {
  DEFAULT_ADMIN_ROLE: [TIMELOCK, SAFE], PROPOSER_ROLE: [SAFE], EXECUTOR_ROLE: [SAFE], CANCELLER_ROLE: [SAFE],
  "TIMELOCK_ADMIN_ROLE (unused)": [TIMELOCK],
};
const iface = new ethers.Interface([
  "event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleAdminChanged(bytes32 indexed role, bytes32 indexed previousAdminRole, bytes32 indexed newAdminRole)",
  "event CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)",
  "event CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)",
  "event CallSalt(bytes32 indexed id, bytes32 salt)",
  "event Cancelled(bytes32 indexed id)",
  "event MinDelayChange(uint256 oldDuration, uint256 newDuration)",
]);
const STATE_ABI = [
  "function hasRole(bytes32,address) view returns (bool)", "function getRoleAdmin(bytes32) view returns (bytes32)",
  "function getMinDelay() view returns (uint256)", "function getTimestamp(bytes32) view returns (uint256)",
  "function isOperationPending(bytes32) view returns (bool)", "function isOperationReady(bytes32) view returns (bool)",
  "function isOperationDone(bytes32) view returns (bool)",
];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function rpc(url, method, params, attempt = 0) {
  try {
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await response.text();
    const json = JSON.parse(text);
    if (json.error) throw new Error(JSON.stringify(json.error).slice(0, 300));
    return json.result;
  } catch (error) {
    if (attempt >= 8) throw new Error(`${method} failed after ${attempt + 1} attempts: ${error.message}`);
    await sleep(500 * 2 ** attempt);
    return rpc(url, method, params, attempt + 1);
  }
}
const hex = n => "0x" + n.toString(16);

async function main() {
  const logsUrl = process.env.LOGS_RPC_URL;
  if (!logsUrl || !/^https:\/\//.test(logsUrl)) throw new Error("LOGS_RPC_URL (https) is required");
  const stateUrl = process.env.STATE_RPC_URL || logsUrl;
  const chunk = Number(process.env.CHUNK || 10000);
  if (await rpc(logsUrl, "eth_chainId", []) !== "0x2105" || await rpc(stateUrl, "eth_chainId", []) !== "0x2105") throw new Error("Both endpoints must be Base mainnet");

  const head = parseInt(await rpc(logsUrl, "eth_blockNumber", []), 16);
  const to = process.env.TO_BLOCK ? Number(process.env.TO_BLOCK) : head - 1200;
  if (!Number.isInteger(to) || to <= DEPLOYED_AT || to > head) throw new Error("TO_BLOCK is out of range");
  if ((await rpc(stateUrl, "eth_getCode", [TIMELOCK, hex(DEPLOYED_AT - 1)])) !== "0x" || (await rpc(stateUrl, "eth_getCode", [TIMELOCK, hex(DEPLOYED_AT)])) === "0x") {
    throw new Error("The Timelock's deployment block is not the recorded one");
  }
  const endBlock = await rpc(stateUrl, "eth_getBlockByNumber", [hex(to), false]);
  const sameEnd = await rpc(logsUrl, "eth_getBlockByNumber", [hex(to), false]);
  if (endBlock.hash !== sameEnd.hash) throw new Error("The two endpoints disagree about the end block");

  // Every range once, a few at a time, each retried until it answers.
  const ranges = [];
  for (let from = DEPLOYED_AT; from <= to; from += chunk) ranges.push([from, Math.min(from + chunk - 1, to)]);
  const raw = new Array(ranges.length);
  let next = 0, done = 0;
  async function worker() {
    while (next < ranges.length) {
      const at = next++;
      const [fromBlock, toBlock] = ranges[at];
      raw[at] = await rpc(logsUrl, "eth_getLogs", [{ address: TIMELOCK, fromBlock: hex(fromBlock), toBlock: hex(toBlock) }]);
      if (!Array.isArray(raw[at])) throw new Error(`No log list for ${fromBlock}..${toBlock}`);
      if (++done % 250 === 0) console.error(`  ${done} of ${ranges.length} ranges read`);
      await sleep(120);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const logs = raw.flat().sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
  for (const log of logs) if (log.address.toLowerCase() !== TIMELOCK.toLowerCase() || log.removed) throw new Error("Unexpected log in the answer");

  const provider = new ethers.JsonRpcProvider(stateUrl, 8453, { staticNetwork: true });
  let result;
  try {
    result = await reconcileTimelock(provider, logs, to);
  } finally {
    provider.destroy();
  }
  const { roles, unknownRoles, expectedOnly, roleHistory, delayChanges, minDelaySeconds,
    list, open, unknown, disagreements } = result;
  const record = {
    timelock: TIMELOCK, readFromBlock: DEPLOYED_AT, readToBlock: to, readToBlockHash: endBlock.hash,
    readToTime: new Date(parseInt(endBlock.timestamp, 16) * 1000).toISOString(),
    logsEndpoint: new URL(logsUrl).host, stateEndpointIsSeparate: stateUrl !== logsUrl, ranges: ranges.length, blocksPerRange: chunk, logs: logs.length,
    minDelaySeconds: minDelaySeconds, minDelayChanges: delayChanges,
    roles, rolesNeverSeenBefore: unknownRoles, rolesAreExactlyTheExpectedOnes: expectedOnly, roleHistory,
    operations: { total: list.length, executed: list.filter(o => o.state === "executed").length, cancelled: list.filter(o => o.state.startsWith("cancelled")).length, open: open.length },
    openOperations: open, allOperations: list, logsNotUnderstood: unknown, disagreementsBetweenLogsAndChain: disagreements,
  };
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(record, null, 2) + "\n");

  console.log(`Timelock ${TIMELOCK}, blocks ${DEPLOYED_AT} to ${to} (${record.readToTime}), ${logs.length} logs in ${ranges.length} ranges`);
  for (const [name, role] of Object.entries(roles)) console.log(`  ${name}: ${role.members.join(", ") || "nobody"} (administered by ${role.admin})`);
  console.log(`  role events: ${roleHistory.length}; minimum delay ${record.minDelaySeconds} s, changed ${delayChanges.length} times`);
  console.log(`  operations: ${list.length} scheduled, ${record.operations.executed} executed, ${record.operations.cancelled} cancelled, ${open.length} open`);
  for (const operation of open) console.log(`    OPEN ${operation.id} (${operation.state}, ready at ${operation.readyAt}): ${operation.calls.map(call => call ? `${call.target} ${call.selector}` : "?").join("; ")}`);
  if (unknown.length) console.log(`  ${unknown.length} logs not understood`);
  for (const line of disagreements) console.log(`  DISAGREEMENT ${line}`);
  if (process.env.OUT) console.log(`Record written to ${process.env.OUT}`);

  if (disagreements.length || unknown.length) throw new Error("The logs and the chain do not tell the same story; do not rely on this record");
  if (process.argv.includes("--require-clean")) {
    if (!expectedOnly) throw new Error("The Timelock's roles are not exactly the expected ones");
    if (open.length) throw new Error(`${open.length} Timelock operation(s) are open; account for each before issuing a release file`);
  }
}

// Shared by the standalone history command and the v9.3.2 return preflight.
// Supply all Timelock events in chain order, ending at the state block.
async function reconcileTimelock(provider, logs, to) {
  const timelock = new ethers.Contract(TIMELOCK, STATE_ABI, provider);
  const at = { blockTag: to };
  const times = new Map();
  const timeOf = async number => {
    const height = Number(number);
    if (!times.has(height)) times.set(height, new Date((await provider.getBlock(height)).timestamp * 1000).toISOString());
    return times.get(height);
  };

  const roleHistory = [], members = {}, operations = new Map(), delayChanges = [], unknown = [];
  for (const name of Object.values(ROLES)) members[name] = new Set();
  for (const log of logs) {
    let event;
    try { event = iface.parseLog(log); } catch { event = null; }
    const where = { block: Number(log.blockNumber), transaction: log.transactionHash };
    if (!event) { unknown.push({ ...where, topic: log.topics[0] }); continue; }
    const args = event.args;
    if (event.name === "RoleGranted" || event.name === "RoleRevoked") {
      const role = ROLES[args.role] ?? args.role;
      members[role] ??= new Set();
      if (event.name === "RoleGranted") members[role].add(args.account); else members[role].delete(args.account);
      roleHistory.push({ ...where, time: await timeOf(log.blockNumber), event: event.name, role, account: args.account, sender: args.sender });
    } else if (event.name === "RoleAdminChanged") {
      roleHistory.push({ ...where, time: await timeOf(log.blockNumber), event: event.name, role: ROLES[args.role] ?? args.role, previousAdmin: ROLES[args.previousAdminRole] ?? args.previousAdminRole, newAdmin: ROLES[args.newAdminRole] ?? args.newAdminRole });
    } else if (event.name === "MinDelayChange") {
      delayChanges.push({ ...where, time: await timeOf(log.blockNumber), from: Number(args.oldDuration), to: Number(args.newDuration) });
    } else {
      const operation = operations.get(args.id) ?? { id: args.id, calls: [] };
      operations.set(args.id, operation);
      if (event.name === "CallScheduled") {
        // A cancelled id can be scheduled again. Its new status supersedes the cancellation.
        if (operation.cancelled) {
          delete operation.cancelled;
          delete operation.salt;
          operation.calls = [];
        }
        operation.scheduled = where; operation.delay = Number(args.delay); operation.predecessor = args.predecessor;
        operation.calls[Number(args.index)] = { target: args.target, value: args.value.toString(), selector: args.data.slice(0, 10), data: args.data };
      } else if (event.name === "CallSalt") operation.salt = args.salt;
      else if (event.name === "CallExecuted") operation.executed = where;
      else if (event.name === "Cancelled") operation.cancelled = where;
    }
  }

  // The roles, from the logs and from the chain, for every address that ever appears.
  const everSeen = new Set([TIMELOCK, SAFE, ethers.ZeroAddress]);
  for (const row of roleHistory) { if (row.account) everSeen.add(row.account); if (row.sender) everSeen.add(row.sender); }
  const roles = {}, disagreements = [];
  for (const [id, name] of Object.entries(ROLES)) {
    const fromLogs = [...members[name]].sort();
    const onChain = [];
    for (const account of everSeen) if (await timelock.hasRole(id, account, at)) onChain.push(account);
    onChain.sort();
    if (JSON.stringify(fromLogs) !== JSON.stringify(onChain)) disagreements.push(`${name}: the logs give ${fromLogs.join(", ") || "nobody"}, the chain gives ${onChain.join(", ") || "nobody"}`);
    roles[name] = { members: onChain, admin: ROLES[await timelock.getRoleAdmin(id, at)] ?? await timelock.getRoleAdmin(id, at) };
  }
  const unknownRoles = [...new Set(roleHistory.map(row => row.role).filter(role => !Object.values(ROLES).includes(role)))];
  const expectedOnly = unknownRoles.length === 0 && Object.entries(EXPECTED).every(([name, list]) =>
    JSON.stringify(roles[name].members.map(a => a.toLowerCase()).sort()) === JSON.stringify(list.map(a => a.toLowerCase()).sort()));

  // The operations, each with the state the Timelock itself reports.
  const list = [];
  for (const operation of operations.values()) {
    const [pending, ready, finished, timestamp] = await Promise.all([
      timelock.isOperationPending(operation.id, at), timelock.isOperationReady(operation.id, at),
      timelock.isOperationDone(operation.id, at), timelock.getTimestamp(operation.id, at),
    ]);
    const state = finished ? "executed" : ready ? "ready" : pending ? "waiting" : "cancelled or never scheduled";
    const fromLogs = operation.executed ? "executed" : operation.cancelled ? "cancelled or never scheduled" : "open";
    if ((state === "executed") !== (fromLogs === "executed") || ((state === "ready" || state === "waiting") !== (fromLogs === "open"))) {
      disagreements.push(`operation ${operation.id}: the logs say ${fromLogs}, the chain says ${state}`);
    }
    list.push({
      id: operation.id, state, readyAt: pending ? new Date(Number(timestamp) * 1000).toISOString() : null,
      scheduled: operation.scheduled ?? null, executed: operation.executed ?? null, cancelled: operation.cancelled ?? null,
      delay: operation.delay ?? null, salt: operation.salt ?? null, predecessor: operation.predecessor ?? null,
      calls: operation.calls.map(call => call ? { target: call.target, value: call.value, selector: call.selector, data: call.data } : null),
    });
  }
  list.sort((a, b) => (a.scheduled?.block ?? 0) - (b.scheduled?.block ?? 0));
  const open = list.filter(operation => operation.state === "ready" || operation.state === "waiting");
  return { roles, unknownRoles, expectedOnly, roleHistory, delayChanges, minDelaySeconds: Number(await timelock.getMinDelay(at)),
    list, open, unknown, disagreements };
}

module.exports = { DEPLOYED_AT, reconcileTimelock };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
