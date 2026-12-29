# Staking v9.3.2: static analysis of the build to release (25 December 2026)

Slither was run on the frozen build and every result in the release's own source files was
checked against the code. **No result calls for a change to the contract.** The five results
Slither rates high are one known and documented property (below), not a fault.

This is a tool run with a manual reading of its output. It is not a review by an outside
firm, and it does not replace Codex's own assessment, which is still open.

Nothing was compiled, deployed, pushed or sent. The contract and its artifacts were not
touched: the compiled runtime hash was
`0x302ed547c4fa7e26a47f6ba5428235acc8072f40116650b832f228f6230ff17b` before and after.

## What was run

- `slither-analyzer` 0.11.6 (`crytic-compile` 0.4.2), 102 detectors, in a Python environment
  of its own outside the repository.
- On the existing Hardhat compile records of the frozen build, with compilation switched off.
  The project's `artifacts/build-info` folder also holds one older record whose source text
  no longer matches the files, and Slither stops on it. The run therefore used a scratch copy
  holding only the two current records (`af24727c…` for `OBNStakingPoolsV932`, `b3329389…`
  for the Lens and the rest of the project) and the source text stored inside those records,
  which was compared with the checked-out files and is identical.
- The same run on the live v9.3.1 source, to tell what is new in v9.3.2 from what is live
  today.
- `slither-check-upgradeability` from `OBNStakingPoolsV931` to `OBNStakingPoolsV932`
  (22 checks).

Slither reads the source and the compiler's syntax tree. It does not analyse the optimised
bytecode the IR pipeline produces; the fork rehearsal and the state comparison cover that.

Every result in scope, with Slither's own text, is in `v932-static-analysis-2026-12-25.json`.

## Scope

253 results across the whole project. 108 are in the four source files of the release:

| File | Results |
| --- | --- |
| `StakingPoolsV932.sol` | 58 |
| `MonthlyAutoClaimUpgradeableV2.sol` (inherited by the staking contract) | 15 |
| `StakedPoolsIndex.sol` (inherited by the staking contract) | 4 |
| `OBNStakingLens.sol` | 31 |

The other 145 are in contracts this release does not deploy (governance, the Assembly, the
older staking versions, test contracts) and were not read.

## The staking contract

The live v9.3.1 source gives 53 results in its own file, v9.3.2 gives 58.

| Rated | Check | v9.3.1 | v9.3.2 | Reading |
| --- | --- | --- | --- | --- |
| High | `uninitialized-state` | 0 | 5 | Not a fault. See "The five high results". |
| Medium | `reentrancy-no-eth` | 6 | 1 | The one left is `adjustStakes`. See "Reentrancy". |
| Medium | `incorrect-equality` | 7 | 6 | Comparisons with zero of the contract's own accounting (a staker's balance after a withdrawal, a pending reward, a pool's reward for a period). None reads a token balance that an outsider could change by sending tokens. |
| Medium | `uninitialized-local` | 0 | 3 | The `payout` array of three totals, which starts at zero on purpose and is added to. New because v9.3.2 collects the three payments and mints each once. |
| Medium | `unused-return` | 9 | 9 | The value `Checkpoints.push` returns (the previous and the new value), which the contract does not need. |
| Low | `calls-loop` | 10 | 6 | Mints inside a loop over pools. That is the function: one claim or one `adjustStakes` over several pools. The loop is bounded by the caller's own list and by gas. |
| Low | `reentrancy-benign` | 5 | 4 | As under "Reentrancy". |
| Low | `reentrancy-events` | 2 | 0 | |
| Low | `timestamp` | 11 | 9 | Rewards accrue by time, and lock and phase limits are times. A block producer can shift a timestamp by seconds; the amounts involved are seconds of reward. |
| Informational | `costly-loop` | 0 | 4 | Storage writes inside the `adjustStakes` loop: the same writes `deposit` and `withdraw` make, once per pool. |
| Informational | `unused-state` | 1 | 3 | `__gap`, and two slots kept only so the layout does not move: `_charityAccruedLegacy` and `_migrationExecuted`. |
| Informational | `boolean-equal`, `naming-convention` | 2 | 2 | Style. |
| Optimization | `constable-states` | 0 | 6 | Same cause as the five high results. They cannot be constants: they are values in the proxy's storage. |

### The five high results

Slither reports that `stakingToken`, `treasury`, `charityFund`, `charityFundOperator` and
`upgradeBlock` are never written by v9.3.2. That is true and intended. v9.3.2 leaves out the
original `initialize()`, which the live proxy ran once at deployment and can never run again;
leaving it out saved about 1.1 KB of bytecode. The source says so above `initializeV932`, and
the contract carries the note `oz-upgrades-unsafe-allow missing-initializer`. The values live
in the proxy's storage and an upgrade does not touch them.

Read from the live proxy on 25 December 2026 at block 74,964,405, all five are set:

| Value | On chain |
| --- | --- |
| `stakingToken` | `0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685` |
| `treasury` | `0xc75B2a5C7B8F88327D44C223769cFa19cc93E341` |
| `charityFund` | `0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B` |
| `charityFundOperator` | `0x066e2FABb036deab7DC58bAde428F819AC3542DD` (the Operator Safe) |
| `upgradeBlock` | 47,348,216 |

What follows from it, already known and unchanged: v9.3.2 cannot be the first implementation
behind a new proxy. A fresh deployment (tests, the Sepolia pilot) starts from an earlier
version and upgrades. The implementation contract itself cannot be initialised by anyone
(`_disableInitializers()` in its constructor), and `initializeV932` is owner-only and runs
once (the proxy's initializer version is 931 today).

### Reentrancy

Slither notes that `adjustStakes` calls the token (a transfer, then mints) and writes the
staker's running total and checkpoint after it, and that the next pool in the list reads
state written after those calls. The order inside one pool is the order `withdraw` has on
v9.3.1 today, where Slither reports the same thing six times; v9.3.2 moved the body into
`_withdrawCore` unchanged.

It is not reachable, for two reasons that both hold:

- Every function that moves a stake or pays a reward is `nonReentrant`: `deposit`,
  `depositFor`, `depositWithPermit`, `depositForWithLock`, `charityFundBootstrap`,
  `withdraw`, `adjustStakes`, `claim`, `claimFor`, `claimMultiple`, `autoClaimFor`,
  `migrateBootstrap`, `forceExitUserToSelf`.
- The only external contract called is the OBN token, whose `mint` and transfers call no
  recipient. That is a property of the token's current implementation: the token is
  upgradeable by its owner, the same Timelock, with the same 24 hours.

## The inherited files

`MonthlyAutoClaimUpgradeableV2.sol`, 15 results:

- `divide-before-multiply`, three times, all in `currentAutoClaimMonth`. This is the standard
  conversion from a day count to a calendar date, in which the truncating divisions are the
  method. Checked here by computing the formula for the first and last second of every UTC
  day from 1970 to 2999 (752,400 timestamps) against the calendar: no difference.
- `incorrect-equality`, twice: `month == currentAutoClaimMonth()` is the rule itself (a claim
  prepared for one month cannot run in another), and `amount == 0` skips a pool with nothing
  to claim.
- `uninitialized-local`, four times: totals and flags that start at zero on purpose.
- `timestamp`, twice: the month is read from the block time, as intended. A shift of seconds
  matters only in the seconds around midnight UTC at a month's end.
- `dead-code` and `unimplemented-functions`: the file is an abstract base. The functions it
  lists as unused are called by the staking contract, and the one it lists as unimplemented
  is implemented there.

`StakedPoolsIndex.sol`, 4 results: the same two notes for an abstract base, and one use of
assembly to compute a storage position.

## The Lens

31 results, none high. The Lens only reads: apart from `initialize` and the owner's upgrade
and ownership functions it inherits, every function is a view. Sixteen results are external
calls in loops (it reads each pool from the staking contract, which is what it is for), five
are parts of a returned pair it does not need, one is an early return of zero for a pool that
earns nothing, and the rest are time comparisons and style.

## Upgrade check, v9.3.1 to v9.3.2

Slither's upgrade checker reports four items. Each was checked against the compiler's own
storage layout of the two builds: 35 entries each, the same slot, offset and type in every
position, and the four struct layouts identical. One label differs.

| Slither's item | Reading |
| --- | --- |
| `order-vars-contracts`: `charityAccrued` against `_charityAccruedLegacy` | A rename of slot 11, same type, marked in the source with `oz-renamed-from`. The public read `charityAccrued(pid)` is kept as a function that returns zero, so the live Lens keeps working. The release preflight refuses to go on if any pool's stored value is not zero. |
| `became-constant`, two lines | A false match. The checker pairs variables by their position in a list that includes constants; v9.3.2 added two constants (`FALLBACK_EMISSION_BPS`, `MAX_PHASE_BPS`), which take no storage, and the pairing shifted. The compiler's layout shows no variable moved. |
| `initialize-target` | About v9.3.1's own `initialize`, which ran at deployment. |

## What this does not cover

- The optimised bytecode, as said above.
- Property or invariant testing with a fuzzer (Echidna, Foundry). The project has neither
  set up; the equivalence tests and the fork comparison stand in their place.
- Symbolic execution and formal verification.
- The contracts this release does not deploy.
