# OBN — Pool Shutdown and Removal Runbook

Use this when a nonprofit pool needs to be decommissioned. Shutdown and removal are
two separate Timelock operations that must happen in sequence.

**Shutdown** blocks new deposits but lets existing stakers withdraw at their own pace.
**Removal** permanently deletes the pool from the contract. It needs the pool to be
completely empty (totalStaked == 0), so the same operation first returns the nonprofit's
locked 1,000,000 OBN seed stake to the Nonprofit Seed Reserve.

Both are `onlyOwner` → Timelock proposals signed by OPERATOR_SAFE. Only the Safe executes
Timelock operations. Before any file from this runbook is issued or signed, run:

```bash
node scripts/governance/check_timelock_executor.cjs --require
```

It must exit 0 (see `timelock_executor_runbook.md`).

---

## Addresses

| Contract | Address |
|---|---|
| StakingPools (proxy) | `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2` |
| Timelock | `0x86396526286769ace21982E798Df5eef2389f51c` |
| OPERATOR_SAFE (holds the Nonprofit Seed Reserve) | `0x066e2FABb036deab7DC58bAde428F819AC3542DD` |
| ExtendOliveBranch | `0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B` |

---

## Phase 1 — Shutdown the pool

Blocks new deposits. Existing stakers can still withdraw and claim rewards normally.
The pool remains on the AnnualGovernance ballot until it is fully removed.

### Step 1 — Schedule shutdown

```bash
node scripts/governance/gen_safe_shutdownPool.js --action schedule --pid <N>
```

**Output:** `governance-operations/YYYY-MM-DD-shutdownPool-pidN-schedule.json`

Save the printed `SALT` and `OP_ID`.

### Step 2 — Wait 24 hours

```bash
OP_ID=0x... node scripts/governance/timelock_countdown.js
```

### Step 3 — Execute shutdown

```bash
SALT=0x... OP_ID=0x... \
node scripts/governance/gen_safe_shutdownPool.js --action execute --pid <N>
```

**Verify:** `poolRemoved[pid]` (or check that a deposit attempt to PID N reverts).

### Step 4 — Notify stakers

Communicate to stakers that PID N is shutting down. They should withdraw at their
convenience. The nonprofit cannot withdraw the 1,000,000 OBN genesis bootstrap: it is
locked and stays in the contract until Phase 3 returns it to the Nonprofit Seed Reserve.

---

## Phase 2 — Wait for stakers to exit

Phase 3 works only when the nonprofit's seed is the last stake in the pool. Check:

```bash
# On Basescan read tab:
getPoolInfo(<pid>)                      →  totalStaked field
userAmount(<pid>, <nonprofit wallet>)   →  the seed (1,000,000 OBN, 18 decimals)
```

The pool is ready when the two numbers are equal. If the nonprofit added stake of its own
on top of the seed, it withdraws that part itself first; only the locked seed should remain.

If most stakers have exited but a few wallets remain stuck, use `forceExitUserToSelf`
to eject them (see below).

---

## Phase 3 — Return the seed and remove the pool

`removePool` reverts if `totalStaked > 0`, and the locked seed counts in `totalStaked`.
`forceExitUserToSelf` pays only the staker's own wallet, so force-exiting the seed directly
would send it to the leaving nonprofit. `gen_safe_returnSeed.js` therefore builds ONE
Timelock operation (`scheduleBatch` / `executeBatch`) that runs these calls in order and
reverts as a whole if any of them fails:

| # | Call | Effect |
|---|---|---|
| 1 | `claimFor(pid, nonprofit)` | pays the nonprofit the rewards its seed has earned |
| 2 | `forceExitUserToSelf(pid, reserve, true)` | returns any stake the reserve wallet itself holds in this pool (`migrateBootstrap` needs it empty); does nothing otherwise |
| 3 | `migrateBootstrap(pid, nonprofit, reserve)` | moves the seed, with its lock, to the reserve wallet |
| 4 | `forceExitUserToSelf(pid, reserve, true)` | releases the seed to the reserve wallet |
| 5 | `removePool(pid)` | removes the pool; reverts with "Pool not empty" if any other staker is still in |
| 6 | `ExtendOliveBranch.setApprovedNonprofit(nonprofit, false)` | the wallet can no longer receive distributions |

The reserve wallet is OPERATOR_SAFE unless `--reserve` names another one. Because all six
calls execute in one transaction, the pool never stays on chain with the reserve wallet as
its charity wallet.

Options (use the same ones for schedule and execute):

- `--nonprofit 0x...`: the pool's current charity wallet. Default: the entry for the PID in
  `scripts/governance/nonprofits.js`. It must equal `getPoolInfo(pid).charityWallet` on chain,
  or call 3 reverts.
- `--reserve 0x...`: wallet that receives the seed. Default: OPERATOR_SAFE.
- `--no-claim`: skip call 1. Only for a nonprofit wallet that must not receive anything
  (for example a compromised wallet). The rewards the seed has earned then go to the reserve
  wallet in call 4.
- `--no-remove`: skip call 5. The pool stays, with the reserve wallet as its charity wallet.
  Do not leave a pool in this state across an annual ballot preparation.
- `--keep-approval`: skip call 6.

### Step 1 — Schedule

```bash
node scripts/governance/check_timelock_executor.cjs --require
node scripts/governance/gen_safe_returnSeed.js --action schedule --pid <N>
```

**Output:** `governance-operations/YYYY-MM-DD-returnSeed-pidN-schedule.json`

Read the printed call list and the two wallets before signing. Save the printed `SALT`
and `OP_ID`.

### Step 2 — Wait 24 hours

```bash
OP_ID=0x... node scripts/governance/timelock_countdown.js
```

Before executing, check again that `totalStaked` equals the nonprofit's `userAmount`
(Phase 2). A pool that is shut down takes no new deposits, so this can only have gone down.

### Step 3 — Execute

```bash
SALT=0x... OP_ID=0x... \
node scripts/governance/gen_safe_returnSeed.js --action execute --pid <N>
```

The script recomputes the operation id from the arguments and stops if it does not match
`OP_ID`.

**Verify:**
- `userAmount(pid, nonprofit)` and `userAmount(pid, reserve)` are both 0
- the reserve wallet's OBN balance rose by the seed (1,000,000 OBN)
- `poolFullyRemoved(pid)` returns `true` and `getPoolInfo(pid).totalStaked` is 0
- `getPoolInfo(pid).charityWallet` has been set to the treasury address (rewards from any
  remaining accrual go to treasury rather than address(0))
- `ExtendOliveBranch.approvedNonprofit(nonprofit)` returns `false`
- Pool no longer appears on future AnnualGovernance ballots

`gen_safe_removePool.js` (a bare `removePool`) still exists. It works only for a pool whose
`totalStaked` is already 0, which a seeded pool never is before this step.

### Step 4 — Update nonprofits.js

Mark the entry in `scripts/governance/nonprofits.js` as removed:

```js
{ pid: N, name: "NONPROFIT NAME [REMOVED]", wallet: "0x..." },
```

Do not delete the entry — preserving the PID mapping avoids confusion if scripts are
run against historical data.

---

## Emergency — Force exit a specific user

If a staker is unresponsive and the pool can't reach `totalStaked == 0`, the Timelock
can force-exit them back to their own wallet.

```bash
# With rewards:
node scripts/governance/gen_safe_forceExitUserToSelf.js \
  --action schedule --pid <N> --user 0xSTUCK_WALLET --claim

# Without rewards (if reward minting would fail for some reason):
node scripts/governance/gen_safe_forceExitUserToSelf.js \
  --action schedule --pid <N> --user 0xSTUCK_WALLET
```

Wait 24h, then execute:

```bash
SALT=0x... OP_ID=0x... \
node scripts/governance/gen_safe_forceExitUserToSelf.js \
  --action execute --pid <N> --user 0xSTUCK_WALLET [--claim]
```

The user's full position is withdrawn to their own wallet. Repeat for each stuck address
until `totalStaked == 0`.

---

## Notes

- Shutdown and removal each require their own Timelock cycle (24h delay each). Minimum
  total time from shutdown decision to pool removal is **48 hours** plus however long
  stakers take to exit.
- The 1,000,000 OBN genesis bootstrap stake is locked and included in `totalStaked`, and
  `removePool` requires `totalStaked == 0`. `forceExitUserToSelf` pays the staker's own
  wallet, so force-exiting the seed directly sends it to the nonprofit's wallet. Phase 3
  returns it to the Nonprofit Seed Reserve instead, as the whitepaper describes
  (Section 6.4): `migrateBootstrap` moves the position to the reserve wallet and the force
  exit happens there, inside one Timelock operation.
- Do not use the Emergency force exit below on the nonprofit's own wallet: it would pay
  the seed to the nonprofit.
- The Phase 3 operation is tested on a local chain in `test/SeedReturnBatch.test.js`
  (call order, operation id, full closure, a staker still in the pool, each option). It has
  not been run on Base mainnet yet. Before the first real use, simulate the execute file
  (Safe Transaction Builder simulation or a fork) once the 24 hours have passed.
- Removed pools are excluded from future AnnualGovernance ballots (`poolFullyRemoved` flag).
  Shutdown pools that haven't been fully removed remain on the ballot.
