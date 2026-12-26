// scripts/governance/gen_safe_updateCharityWallet.js
// Generates Safe JSONs to update a pool's charity wallet through the Timelock.
//
// updateCharityWallet only redirects where future 10% pool emissions go.
// It does NOT move the genesis bootstrap stake — so it is ONLY valid for a pool
// that hasn't been bootstrapped yet. For any pool that already has a genesis
// stake, the wallet change is the four-call batch the nonprofit portal writes
// (governance-operations/runbooks/charity_wallet_runbook.md), which moves the stake, lock and
// reward debt to the new wallet, updates the charity wallet and moves the Extend approval.
// This script checks userAmount(pid, currentWallet) on-chain and refuses to run
// if the pool is already bootstrapped — see governance-operations/runbooks/charity_wallet_runbook.md.
// From V9.3.2 the contract refuses that call as well (WalletStaked).
//
// The operation has two calls, executed atomically in this order:
//   1. forceExitUserToSelf(pid, newWallet, true)   returns any stake the new wallet holds in the
//                                                  pool to that wallet, with its rewards
//   2. updateCharityWallet(pid, newWallet)
// From V9.3.2 a wallet that holds a stake in the pool cannot become its wallet, and anyone can
// stake one wei for any address (depositFor). Without call 1, such a deposit made during the
// 24 hours would make the operation revert when executed. Call 1 does nothing when the new
// wallet holds no stake there.
//
// When to use which:
//   updateCharityWallet  — pool not yet bootstrapped; nothing to migrate
//   the portal's batch   — pool already bootstrapped: move stake + update charity wallet atomically
//
// Usage:
//   node scripts/governance/gen_safe_updateCharityWallet.js --action schedule --pid <N> --new 0xNEW
//   SALT=0x... OP_ID=0x... node scripts/governance/gen_safe_updateCharityWallet.js --action execute --pid <N> --new 0xNEW
"use strict";
const { ethers }   = require("ethers");
const minimist     = require("minimist");
const { getByPid } = require("./nonprofits");
const { scheduleMany, executeMany } = require("./timelock_safe_helper");
const addrs = require("./addresses");

const ABI = [
  "function forceExitUserToSelf(uint256 pid, address user, bool claimRewards) external",
  "function updateCharityWallet(uint256 pid, address newWallet) external",
];

/** The ordered calls of the operation: [{ target, calldata, description }]. */
function buildCalls({ staking, pid, newWallet }) {
  const iface = new ethers.Interface(ABI);
  const call = (fn, args) => ({ target: staking, calldata: iface.encodeFunctionData(fn, args), description: `${fn}(${args.join(", ")})` });
  return [call("forceExitUserToSelf", [pid, newWallet, true]), call("updateCharityWallet", [pid, newWallet])];
}
const STAKING_ABI = [
  "function userAmount(uint256 pid, address user) view returns (uint256)",
  "function getPoolInfo(uint256 pid) view returns (address charityWallet, uint256 totalStaked)",
];

function mustAddr(a, name) {
  if (!a || !/^0x[a-fA-F0-9]{40}$/.test(a)) throw new Error(`❌ ${name}: invalid or missing → ${a}`);
  return a;
}

async function main() {
  const argv   = minimist(process.argv.slice(2));
  const action = argv.action;
  if (action !== "schedule" && action !== "execute")
    throw new Error('❌ --action must be "schedule" or "execute"');

  const pid = argv.pid !== undefined ? Number(argv.pid) : undefined;
  if (pid === undefined || !Number.isInteger(pid) || pid < 0)
    throw new Error("❌ --pid must be a non-negative integer");

  const np        = getByPid(pid);
  const newWallet = mustAddr(argv.new, "--new");

  const rpcUrl   = process.env.BASE_RPC_URL || process.env.BASE_MAINNET_URL || "https://mainnet.base.org";
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const staking  = new ethers.Contract(addrs.STAKING_PROXY, STAKING_ABI, provider);

  // Authoritative source of "current wallet" is the chain, not nonprofits.js — the registry
  // can drift out of sync with reality (a rotation landed without the file being updated, a
  // merge conflict silently kept a stale entry, etc.). This must run BEFORE any check that uses
  // np.wallet, including the "same as current" guard below — otherwise a stale registry entry
  // that happens to equal --new would exit on the wrong error message without ever surfacing
  // that the registry itself is wrong.
  const [onChainWallet] = await staking.getPoolInfo(pid);
  if (onChainWallet.toLowerCase() !== np.wallet.toLowerCase()) {
    throw new Error(
      `❌ nonprofits.js says PID ${pid}'s current wallet is ${np.wallet}, but the staking proxy ` +
      `reports ${onChainWallet}. The registry is stale — fix nonprofits.js before generating a ` +
      `proposal against the wrong wallet.`
    );
  }

  if (newWallet.toLowerCase() === onChainWallet.toLowerCase())
    throw new Error("❌ --new is the same as the current wallet. No change needed.");

  const existingStake = await staking.userAmount(pid, onChainWallet);

  if (existingStake > 0n) {
    throw new Error(
      `❌ PID ${pid}'s current wallet (${onChainWallet}) already holds a bootstrap stake ` +
      `(${ethers.formatEther(existingStake)} OBN). updateCharityWallet cannot be used alone on an ` +
      `already-bootstrapped pool — it would strand that stake at the old wallet. ` +
      `Use the nonprofit portal's four-call wallet migration instead (runbooks/charity_wallet_runbook.md).`
    );
  }

  const calls = buildCalls({ staking: addrs.STAKING_PROXY, pid, newWallet });
  const label = `updateCharityWallet(pid=${pid}, new=${newWallet})`;
  const slug  = `updateCharityWallet-pid${pid}`;
  const newWalletStake = await staking.userAmount(pid, newWallet);

  console.log(`\nPool:        PID ${pid}${np.name ? " — " + np.name : ""}`);
  console.log(`Current:     ${onChainWallet} (verified on-chain, matches nonprofits.js)`);
  console.log(`New wallet:  ${newWallet}`);
  console.log(`\n✅ Pool not yet bootstrapped (userAmount == 0) — safe to rewrite the charity wallet alone.`);
  console.log(`   Calls, in order:`);
  calls.forEach((c, i) => console.log(`     ${i + 1}. ${c.description}`));
  if (newWalletStake > 0n)
    console.log(`   ⚠️  The new wallet holds ${ethers.formatEther(newWalletStake)} OBN in this pool now. Call 1 returns it to that wallet, with its rewards.`);

  if (action === "schedule") {
    scheduleMany({ calls, label, slug });
    console.log(`\n   After execution: remember to update nonprofits.js with the new wallet address.`);
  } else {
    executeMany({ calls, label, slug });
  }
}

module.exports = { buildCalls };

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
