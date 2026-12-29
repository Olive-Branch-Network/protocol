# Staking v9.3.2: static analysis of the reopened build (25 December 2026)

The owner reopened the build on 25 December to remove five entry points (commit `c2318b136`):
the charity fund address as a caller, `setLockedAmount`, `depositForWithLock`, `setVersion`
and the `upgradeTo(address,bytes)` wrapper. Slither was run again on the new build, with the
same method as the run on the previous build earlier that day
(`v932-static-analysis-2026-12-25.md`), and the two runs were compared result by result.

**No result calls for a change to the contract.** No result disappeared and none is new. Four
results changed their wording, and in each case the change is a removed function no longer
being listed. The readings of the earlier record still hold.

This is a tool run with a manual reading of its output. It is not a review by an outside
firm.

Nothing was compiled, deployed, pushed or sent. The contract and its artifacts were not
touched: the compiled runtime of `OBNStakingPoolsV932` was 22,557 bytes with hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903` before and after.

## What was run

- `slither-analyzer` 0.11.6 (`crytic-compile` 0.4.2), 102 detectors, in the same Python
  environment as the earlier run, outside the repository.
- On the existing Hardhat compile records, with compilation switched off
  (`--hardhat-ignore-compile`, JSON output), in a new scratch copy holding only the records
  that produced the current artifacts, and the source text stored inside them:
  - `540684ab…` for `OBNStakingPoolsV932` (its artifact's debug file names it). Its
    compiled runtime is the 22,557-byte build above. Compared with the previous record
    (`af24727c…`), the compiler settings and every source are identical except
    `StakingPoolsV932.sol`.
  - `b3329389…` for the Lens and the rest of the project. This is the same record as in the
    earlier run, and the Lens artifact matches it.
  - The source text in both records was compared with the checked-out files and is
    identical. This time the OpenZeppelin package files were also written into the scratch
    copy from the records, instead of linking the installed packages. All 56 were checked and
    match the installed packages byte for byte.
- Results in the package files are left out (`--filter-paths node_modules`). The earlier
  record did not name this option. It is the setting that reproduces the earlier run: a
  replay of the previous build's two records gives 253 results, as the earlier run did, and
  the same 108 results in scope. Without the option the new build gives 387 results: the
  same 254 below, plus 133 in OpenZeppelin files.
- `slither-check-upgradeability` from `OBNStakingPoolsV931` to `OBNStakingPoolsV932`
  (22 checks), on a scratch copy of the V9.3.1 record `f8edcbcf…` (unchanged since the
  earlier run) and the new V9.3.2 record.
- The V9.3.1 baseline run was not repeated. The V9.3.1 source and its compile record are
  unchanged, so the earlier baseline stands (53 results in its own file).

Slither reads the source and the compiler's syntax tree. It does not analyse the optimised
bytecode.

Every result in scope, with Slither's own text, is in
`v932-static-analysis-reopened-2026-12-25.json`.

## Counts

| | Previous build `0x302ed547…` | This build `0xec092d5e…` |
| --- | --- | --- |
| Whole project (project files) | 253 | 254 |
| In scope | 108 | 108 |
| In scope: High | 5 | 5 |
| In scope: Medium | 34 | 34 |
| In scope: Low | 41 | 41 |
| In scope: Informational | 22 | 22 |
| In scope: Optimization | 6 | 6 |

In scope, by file, and by detector within each file, the counts are identical to the earlier
run:

| File | Results |
| --- | --- |
| `StakingPoolsV932.sol` | 58 |
| `MonthlyAutoClaimUpgradeableV2.sol` | 15 |
| `StakedPoolsIndex.sol` | 4 |
| `OBNStakingLens.sol` | 31 |

Across the whole project the new run has five High, 68 Medium, 126 Low, 49 Informational and
six Optimization results. All five High results are the in-scope ones below.

The one extra result project-wide is outside scope: `reentrancy-no-eth` in
`AnnualGovernance.executePhase1`. That file and its compile record have not changed. The
replay of the previous build did not report it either, but its wording for
`AnnualGovernanceV2.executePhase1` differed from the earlier run's, on identical input. So
Slither's reentrancy output on the governance contracts varies somewhat from run to run. That
result was not read. In scope, the replay reproduced the earlier run exactly, and five runs on
the new build (the default and four fixed hash seeds) gave identical output.

## Comparison with the earlier run, in scope

Results were matched by file, by detector and by the function or variable Slither names
first. Line numbers were ignored, because lines moved.

- **Disappeared: none.** The five removed functions had no results of their own. They
  appeared only inside other results, as places where a variable is used.
- **New: none.**
- **Changed: four.** 104 results are word for word the same apart from line numbers.

| Rated | Check | Subject | What changed |
| --- | --- | --- | --- |
| High | `uninitialized-state` | `charityFund` | The list of places that use it has gone from six to one. `setLockedAmount`, `depositForWithLock`, `charityFundBootstrap`, `_enforceCharitySelfStakePolicy` and `_applyLockIfNeeded` are gone. Only `_flushSlices` is left, where the address receives the charity-fund share of each claim. |
| High | `uninitialized-state` | `charityFundOperator` | `setLockedAmount` and `depositForWithLock` are gone from its list. It is still used in `charityFundBootstrap`, `_enforceCharitySelfStakePolicy` and `_applyLockIfNeeded`. |
| Medium | `reentrancy-no-eth` | `adjustStakes` | Slither lists other functions that use the same state ("cross function reentrancies"). `setLockedAmount` is no longer listed for `lockedAmount`, `poolInfo` and `userAmount` (six lines). `_isPoolCharity` is no longer listed for `poolInfo` (two lines). The calls and the state written after them are unchanged. |
| Informational | `boolean-equal` | `_enforceCharitySelfStakePolicy` | The quoted line now reads `msg.sender == charityFundOperator && lockThisDeposit == true && curr == 0`, without the charity fund address. |

## Reading of the changed results and of everything rated High or Medium

**The five High results** (`uninitialized-state` for `stakingToken`, `treasury`,
`charityFund`, `charityFundOperator`, `upgradeBlock`): the earlier reading still holds.
v9.3.2 leaves out the original `initialize()`, which the live proxy ran at deployment, so the
v9.3.2 source never writes these variables. Their values are in the proxy's storage, an
upgrade does not touch them, and the storage layout is unchanged (below). The earlier record
read all five from the live proxy at block 74,964,405. They were not read again: this change
cannot alter storage. Two of the five are now used in fewer places:

- `charityFund` is now only the address that receives the 1% charity-fund share when rewards
  are minted. It no longer gates any call.
- `charityFundOperator` (on chain, the Operator Safe) is now the only address that can
  create a lock. It does so through `charityFundBootstrap`, which still requires that the
  receiving address is the pool's own charity wallet and that the wallet has no stake in that
  pool yet. No other code creates locked stake. The owner-only `migrateBootstrap` moves an
  existing lock, with its stake, from a pool's old wallet to its new one, the owner-only `forceExitUserToSelf` clears one,
  and a lock is capped at the remaining balance after a withdrawal. If the stored value were
  ever zero, no
  one could seed. That would fail closed, not open.

**`reentrancy-no-eth` in `adjustStakes`**: the earlier reading still holds, and the change
helps a little.

- Every function that moves a stake or pays a reward is still `nonReentrant`: `deposit`,
  `depositFor`, `depositWithPermit`, `charityFundBootstrap`, `withdraw`, `adjustStakes`,
  `claim`, `claimFor`, `claimMultiple`, `autoClaimFor`, `migrateBootstrap` and
  `forceExitUserToSelf`. `depositForWithLock` is gone.
- The only external contract called is still the OBN token, whose `mint` and transfers call
  no recipient.
- `setLockedAmount` wrote `lockedAmount` without `nonReentrant`. It was the only function
  outside the guard that Slither listed as writing that state. It is gone.
- The functions still listed are views; owner-only administration (`addPool`, `removePool`,
  `shutdownPool`, `updateCharityWallet`); and the permissionless `bootstrapCheckpoint` and
  `batchBootstrap`, which were listed the same way before and only write a voting checkpoint
  from the caller's current balances.

**The other Medium results in the staking contract**:

| Check | Count | Reading |
| --- | --- | --- |
| `incorrect-equality` | 6 | Unchanged, and none is in code the change touched. The earlier reading holds: each compares the contract's own accounting with zero. |
| `uninitialized-local` | 3 | Unchanged: the `payout` arrays of three totals, which start at zero on purpose. |
| `unused-return` | 9 | Unchanged: the values `Checkpoints.push` returns. |

**`MonthlyAutoClaimUpgradeableV2.sol`, `StakedPoolsIndex.sol` and the Lens**: all results
are word for word the same as before. Their sources did not change, and the Lens is the same
compiled build. The earlier readings hold: `divide-before-multiply` is the calendar formula
checked against every UTC day from 1970 to 2999; the strict equalities and zero-initialised
locals are intended; the Lens only reads.

The Low, Informational and Optimization results are unchanged apart from line numbers. The
`boolean-equal` change is style.

## Upgrade check and storage layout, v9.3.1 to v9.3.2

`slither-check-upgradeability` reports the same four items as before, word for word apart
from line numbers:

| Slither's item | Reading |
| --- | --- |
| `order-vars-contracts` | The rename of slot 11 from `charityAccrued` to `_charityAccruedLegacy`. |
| `became-constant` (two lines) | The false match caused by the two added constants. |
| `initialize-target` | v9.3.1's own `initialize`. |

The earlier readings hold.

The compiler's own storage layouts were compared again:

- V9.3.1 (record `f8edcbcf…`) against the new V9.3.2 (record `540684ab…`): 35 entries each,
  with the same slot, offset and type in every position. The four struct layouts
  (`Checkpoint208`, `Trace208`, `Phase`, `PoolInfo`) are identical. The only difference is
  the label of slot 11.
- The new V9.3.2 layout is also identical to the previous V9.3.2 build's, entry for entry.
  The removed functions held no state.

## What this does not cover

- The optimised bytecode.
- Fuzzing, symbolic execution and formal verification.
- The contracts this release does not deploy, including the governance contracts whose
  reentrancy output varied between runs.
- A fresh reading of the five stored values from the live proxy. The earlier record's
  reading stands, because this change does not touch storage.
