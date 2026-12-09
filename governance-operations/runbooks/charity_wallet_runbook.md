# OBN — Charity Wallet Operations

Covers two distinct operations for managing a nonprofit's wallet association with a pool.
Choose the right one based on what needs to change.

---

## Which operation do you need?

| Scenario | Operation |
|---|---|
| Nonprofit rotates their receiving wallet; you only need future 10% emissions to go to the new address | **updateCharityWallet** |
| Nonprofit's wallet is compromised or they're fully migrating; you need to move the locked genesis stake too | **migrateBootstrap** |

Key difference: `updateCharityWallet` leaves the 1,000,000 OBN bootstrap stake sitting at the old wallet. `migrateBootstrap` moves everything — stake, lock, and reward debt — to the new wallet atomically and also updates the charity wallet. If in doubt, use `migrateBootstrap`.

Both are `onlyOwner` → require Timelock proposal signed by OPERATOR_SAFE (schedule → 24h → execute).

---

## Addresses

| Contract | Address |
|---|---|
| StakingPools (proxy) | `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2` |
| Timelock | `0x86396526286769ace21982E798Df5eef2389f51c` |
| OPERATOR_SAFE | `0x066e2FABb036deab7DC58bAde428F819AC3542DD` |

---

## Option A — updateCharityWallet

Redirects future 10% pool emissions to a new wallet. The genesis bootstrap stake stays at the old wallet and continues generating rewards there.

### Prerequisites

- Confirm `getPoolInfo(pid).charityWallet` matches the expected current wallet
- Confirm the nonprofit controls the new wallet
- The new wallet can be any address (does not need to be clean)

### Step 1 — Schedule

```bash
node scripts/governance/gen_safe_updateCharityWallet.js \
  --action schedule --pid <N> --new 0xNEW_WALLET
```

**Output:** `governance-operations/YYYY-MM-DD-updateCharityWallet-pidN-schedule.json`

Save the printed `SALT` and `OP_ID`.

### Step 2 — Wait 24 hours

```bash
OP_ID=0x... node scripts/governance/timelock_countdown.js
```

### Step 3 — Execute

```bash
SALT=0x... OP_ID=0x... \
node scripts/governance/gen_safe_updateCharityWallet.js \
  --action execute --pid <N> --new 0xNEW_WALLET
```

### Step 4 — Verify and update registry

- `getPoolInfo(pid).charityWallet` == new wallet ✓
- Update `nonprofits.js` with the new wallet address for PID N

---

## Option B — migrateBootstrap

Full wallet migration: moves the locked genesis stake (balance + lock + reward debt) from old to new wallet, and updates the pool's charity wallet. The new wallet receives the bootstrap stake AND future 10% emissions.

A nonprofit wallet migration is one Timelock batch of exactly four calls, in this order:

1. `StakingPools.forceExitUserToSelf(pid, newWallet, true)`
2. `StakingPools.migrateBootstrap(pid, oldWallet, newWallet)`
3. `ExtendOliveBranch.setApprovedNonprofit(newWallet, true)`
4. `ExtendOliveBranch.setApprovedNonprofit(oldWallet, false)`

The nonprofit portal generates the schedule and execute files. Never hand-build a batch, never drop call 1, and do not use `gen_safe_migrateBootstrap.js` for a nonprofit migration (it produces call 2 only). Call 1 does nothing when the new wallet has no stake in the pool; otherwise it returns that stake and its rewards to the new wallet at execution time (the 10% charity slice of those rewards goes to the old wallet, which is still the pool charity at that moment). The sequence is covered by `obn-project/test/WalletMigrationBatch.test.js`.

### Prerequisites

Check before scheduling and again immediately before executing. A downloaded file does not freeze chain state.

| Check | Function | Expected |
|---|---|---|
| Pool charity wallet | `getPoolInfo(pid)` | charityWallet == oldWallet |
| Bootstrap stake exists | `userAmount(pid, oldWallet)` | > 0 |
| No lock at the new wallet in this pool | `lockedAmount(pid, newWallet)` | == 0 |
| Stake at the new wallet in this pool | `userAmount(pid, newWallet)` | any; if > 0 it is returned to the new wallet by call 1. Find out why before going on |
| Pool not removed | `poolFullyRemoved(pid)` | false |
| No governance cycle | AnnualGovernance `currentCycleId`, `getCycleState`, `getCyclePreparation` | no cycle yet, or the latest is COMPLETED or CANCELLED |

- No annual governance cycle may be active or started, and no ballot may be prepared, from scheduling until the migration has executed or been cancelled. A ballot prepared meanwhile keeps the old wallet as the payee.
- No staking upgrade and no shutdown or removal of this pool may be scheduled in the same window.
- Both Safe signers independently confirm the destination address with the nonprofit through a second channel (not the channel the request came in on). Get written confirmation that they control the new wallet.
- **This operation is not reversible without running another migration.**

### Step 1 — Schedule

Generate the schedule file in the portal. Verify targets [staking, staking, Extend, Extend], values all 0, the four calls above with the expected pid and addresses, zero predecessor, the persisted salt and delay 86400. Import into Safe Transaction Builder, collect 2-of-3 signatures and execute. Record the transaction hash and the operation id in the portal.

### Step 2 — Wait 24 hours

```bash
OP_ID=0x... node scripts/governance/timelock_countdown.js
```

Repeat the prerequisite checks before executing. A ready operation can be executed by any account. To stop a migration, cancel the operation on the Timelock at once (Safe proposal `Timelock.cancel(opId)`) and confirm `getTimestamp(opId) == 0`; marking it stopped in the portal does not stop it on-chain.

### Step 3 — Execute

Generate the execute file in the portal, check it carries the same four calls, predecessor and salt as the schedule, and execute `Timelock.executeBatch`.

### Step 4 — Verify and update registry

| Check | Function | Expected |
|---|---|---|
| Pool charity updated | `getPoolInfo(pid)` | charityWallet == newWallet |
| One wallet event | receipt | exactly one `CharityWalletUpdated(pid, oldWallet, newWallet)`, four `CallExecuted` |
| New wallet has the old position | `userAmount`, `lockedAmount`, `userRewardDebt` (pid, newWallet) | equal to the old wallet's values before execution |
| Old wallet zeroed | `userAmount(pid, oldWallet)`, `lockedAmount(pid, oldWallet)` | 0, 0 |
| Extend approvals | `approvedNonprofit(newWallet)`, `approvedNonprofit(oldWallet)` | true, false |

Record the execution in the portal and update `nonprofits.js` with the new wallet for PID N.

### After a cancelled request

- If a Safe proposal for the schedule or execute file was created but not executed, reject it on-chain in the Safe so its nonce is consumed.
- Tell every signer to delete downloaded files for the request.
- A cancelled operation's file can be scheduled again by a Safe quorum, so treat leftover files as live.

---

## Record Keeping

Commit Safe JSONs to the repo under `governance-operations/` after each operation.

---

## Notes

- Future AnnualGovernance ballot entries follow `getPoolInfo(pid).charityWallet`, so both operations automatically update which wallet appears on the Phase 2 nonprofit ballot.
- Accumulated rewards already minted to the old wallet are NOT affected by either operation.
- `migrateBootstrap` verifies pending rewards are preserved within 1 wei and will revert if not.
