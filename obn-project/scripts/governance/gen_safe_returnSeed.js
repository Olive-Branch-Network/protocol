// scripts/governance/gen_safe_returnSeed.js
// Generates Safe JSONs for the last step of closing a nonprofit pool: return the pool's
// locked seed stake to the Nonprofit Seed Reserve and remove the pool, in ONE Timelock
// operation that executes atomically.
//
// Why a batch: forceExitUserToSelf can only pay the staker's own wallet, so force-exiting
// the seed directly would send it to the leaving nonprofit. The seed is first moved to the
// reserve wallet with migrateBootstrap and force-exited there.
//
// Calls, in order (all on the staking proxy except the last):
//   1. claimFor(pid, nonprofit)                      pay the nonprofit the rewards its seed has earned
//   2. forceExitUserToSelf(pid, reserve, true)       return any stake the reserve wallet itself holds
//                                                    in this pool (migrateBootstrap needs it empty)
//   3. migrateBootstrap(pid, nonprofit, reserve)     move the seed, with its lock, to the reserve wallet
//   4. forceExitUserToSelf(pid, reserve, true)       release the seed to the reserve wallet
//   5. removePool(pid)                               needs totalStaked == 0: every other staker must
//                                                    already be out, or the whole operation reverts
//   6. ExtendOliveBranch.setApprovedNonprofit(nonprofit, false)
//
// The reserve wallet defaults to OPERATOR_SAFE, which holds the Nonprofit Seed Reserve.
//
// Flags:
//   --nonprofit 0x...   current charity wallet of the pool (default: nonprofits.js entry for the PID)
//   --reserve 0x...     wallet that receives the seed (default: OPERATOR_SAFE)
//   --no-claim          skip call 1 (use only if the nonprofit's wallet must not receive anything,
//                       e.g. it is compromised; its pending rewards then go to the reserve wallet)
//   --no-remove         skip call 5 (the pool stays, with the reserve wallet as its charity wallet)
//   --keep-approval     skip call 6
//
// Usage (identical arguments for both steps):
//   node scripts/governance/gen_safe_returnSeed.js --action schedule --pid <N>
//   SALT=0x... OP_ID=0x... node scripts/governance/gen_safe_returnSeed.js --action execute --pid <N>
//
// Output:
//   governance-operations/YYYY-MM-DD-returnSeed-pidN-schedule.json
//   governance-operations/YYYY-MM-DD-returnSeed-pidN-execute.json
"use strict";
const { ethers } = require("ethers");

const STAKING_ABI = [
  "function claimFor(uint256 pid, address user) external",
  "function forceExitUserToSelf(uint256 pid, address user, bool claimRewards) external",
  "function migrateBootstrap(uint256 pid, address oldNonprofit, address newNonprofit) external",
  "function removePool(uint256 pid) external",
];
const EXTEND_ABI = ["function setApprovedNonprofit(address nonprofit, bool approved) external"];

function mustAddr(a, name) {
  if (!a || !/^0x[a-fA-F0-9]{40}$/.test(a)) throw new Error(`❌ ${name}: invalid or missing → ${a}`);
  return a;
}

/**
 * Build the ordered calls of the seed-return operation.
 * Returns [{ target, calldata, description }].
 */
function buildCalls({ staking, extend, pid, nonprofit, reserve, claim = true, remove = true, revokeApproval = true }) {
  mustAddr(staking, "staking");
  mustAddr(nonprofit, "nonprofit");
  mustAddr(reserve, "reserve");
  if (revokeApproval) mustAddr(extend, "extend");
  if (nonprofit.toLowerCase() === reserve.toLowerCase())
    throw new Error("❌ the nonprofit wallet and the reserve wallet must be different addresses");

  const s = new ethers.Interface(STAKING_ABI);
  const e = new ethers.Interface(EXTEND_ABI);
  const calls = [];
  const add = (target, iface, fn, args) => calls.push({
    target,
    calldata: iface.encodeFunctionData(fn, args),
    description: `${fn}(${args.join(", ")})`,
  });

  if (claim) add(staking, s, "claimFor", [pid, nonprofit]);
  add(staking, s, "forceExitUserToSelf", [pid, reserve, true]);
  add(staking, s, "migrateBootstrap", [pid, nonprofit, reserve]);
  add(staking, s, "forceExitUserToSelf", [pid, reserve, true]);
  if (remove) add(staking, s, "removePool", [pid]);
  if (revokeApproval) add(extend, e, "setApprovedNonprofit", [nonprofit, false]);
  return calls;
}

function main() {
  const minimist = require("minimist");
  const addrs = require("./addresses");
  const { getByPid } = require("./nonprofits");
  const { scheduleMany, executeMany } = require("./timelock_safe_helper");

  const argv = minimist(process.argv.slice(2), {
    string: ["nonprofit", "reserve", "action"],
    boolean: ["claim", "remove", "keep-approval"],
    default: { claim: true, remove: true, "keep-approval": false },
  });
  const action = argv.action;
  if (action !== "schedule" && action !== "execute")
    throw new Error('❌ --action must be "schedule" or "execute"');

  const pid = argv.pid !== undefined ? Number(argv.pid) : undefined;
  if (pid === undefined || !Number.isInteger(pid) || pid < 0)
    throw new Error("❌ --pid must be a non-negative integer");

  const np        = getByPid(pid);
  const nonprofit = mustAddr(argv.nonprofit || np.wallet, `charity wallet for PID ${pid}`);
  const reserve   = mustAddr(argv.reserve || addrs.OPERATOR_SAFE, "--reserve");

  const calls = buildCalls({
    staking: addrs.STAKING_PROXY,
    extend: addrs.EXTENDING_OB,
    pid, nonprofit, reserve,
    claim: argv.claim,
    remove: argv.remove,
    revokeApproval: !argv["keep-approval"],
  });

  console.log(`\n⚠️  Return seed stake${argv.remove ? " and remove pool" : ""}: PID ${pid} — ${np.name}`);
  console.log(`   Nonprofit wallet: ${nonprofit}`);
  console.log(`   Reserve wallet:   ${reserve}${reserve.toLowerCase() === addrs.OPERATOR_SAFE.toLowerCase() ? " (OPERATOR_SAFE)" : ""}`);
  console.log(`   Calls, in order:`);
  calls.forEach((c, i) => console.log(`     ${i + 1}. ${c.description}`));
  if (!argv.claim)
    console.log(`   ⚠️  --no-claim: the seed's pending rewards go to the reserve wallet, not the nonprofit.`);
  if (argv.remove)
    console.log(`   Requires: pool shut down and every other staker out (totalStaked == seed), or the operation reverts.`);
  else
    console.log(`   ⚠️  --no-remove: the pool stays, with the reserve wallet as its charity wallet. Remove it before any annual cycle starts.`);

  const label = `returnSeed(pid=${pid}, nonprofit=${nonprofit}, reserve=${reserve})`;
  const slug  = `returnSeed-pid${pid}`;
  if (action === "schedule") {
    scheduleMany({ calls, label, slug });
  } else {
    executeMany({ calls, label, slug });
    console.log(`\n   Verify after execution:`);
    console.log(`   - userAmount(${pid}, ${nonprofit}) == 0 and userAmount(${pid}, ${reserve}) == 0`);
    console.log(`   - the reserve wallet's OBN balance rose by the seed amount`);
    if (argv.remove) console.log(`   - poolFullyRemoved(${pid}) == true and getPoolInfo(${pid}).totalStaked == 0`);
    if (!argv["keep-approval"]) console.log(`   - ExtendOliveBranch.approvedNonprofit(${nonprofit}) == false`);
  }
}

module.exports = { buildCalls };

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
