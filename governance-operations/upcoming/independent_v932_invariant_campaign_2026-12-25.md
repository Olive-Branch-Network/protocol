# V9.3.2 independent invariant campaign (2026-12-25)

## Rerun on the reopened build

The owner reopened the build in commit `c2318b136` ("remove five dead or over-wide entry
points"). This section records the rerun of the same campaign on that build. The original report
below it is unchanged and remains the record for build `0x302ed547…0ff17b`. The rerun was done
locally: in-process Hardhat network, `--no-compile` on every run, one test file per process, one
after another. There was no contract change, no deployment, no network transaction and no
commit.

### Result in one paragraph

All four campaign files pass on the reopened build: variant A (6 seeds × 800 steps), variant B
(5 seeds × 800 steps), the self-test and the observation test. Across 11 seeds there were 13,054
contract calls. 8,312 succeeded exactly as the model predicted and 4,742 reverted with the reason
the model predicted. There was no disagreement between the model and the contract, and no
property failed.

On V9.3.2, no actor could lock a position or raise a lock except by the operator seeding a
pool's own, empty wallet. That covers the owner, operator, fund, every staker and the
contract-wallet staker, in both role layouts, alone or cooperating. Over 1,004 targeted calls
plus the random ones, the old selectors of the four removed functions reached nothing. The
change closes what it set out to close.

One thing stays open, and it comes from state made before V9.3.2, not from the change:

- A position that a pool was pointed at and that was fully locked before V9.3.2 can still be
  moved, whole, by the owner's `migrateBootstrap`.
- The same goes for a partly locked one once its holder has withdrawn down to the locked amount.

This is stated plainly under "Residual" below. I found no contract defect.

### Build checked

- `artifacts/contracts/StakingPoolsV932.sol/OBNStakingPoolsV932.json`:
  - `keccak256(deployedBytecode)` = `0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`
  - 22,557 bytes.
- Checked by the campaign's `assertFrozen()` before and after every file, and with a separate
  `node` hash at 2026-12-25T09:24:28Z, before the first run, and 09:33:53Z, after the last. Both
  gave the same value.
- That is the value pinned in `scripts/governance/v932_release.js` at `c2318b136`. I read that
  pin; I did not edit it.

### What changed in the contract (my reading of `bd57e08ea..c2318b136`)

- **Removed entirely**:
  - `upgradeTo(address,bytes)` and `setVersion`. The inherited `upgradeToAndCall` remains.
  - `setLockedAmount`.
  - `depositForWithLock`.
- **`charityFundBootstrap`**: now `require(msg.sender == charityFundOperator, "Only charityFund")`.
  The fund address no longer passes. The revert text still says "charityFund", which is
  cosmetic.
- **`_enforceCharitySelfStakePolicy`**: the first bootstrap needs `msg.sender ==
  charityFundOperator`.
- **`_applyLockIfNeeded`**: `require(msg.sender == charityFundOperator, …)`.
- **Where `lockedAmount` is still written** (grep of the new source):
  - increases: `_applyLockIfNeeded` (`:577`, reached only from `charityFundBootstrap`) and
    `migrateBootstrap` (`:350-355`, carrying the old wallet's full lock to the new wallet);
  - decreases only: `_afterWithdrawBalanceHooks` (`:738-739`) and `forceExitUserToSelf`
    (`:905-906`).
- **Unchanged**: `charityFund` still receives the 1% slice.

### How the campaign was changed

Only my own campaign files were changed:

- `test/IndependentV932CampaignLib.test.js`
- `test/IndependentV932CampaignDriver.test.js`
- `test/IndependentV932CampaignSelfTest.test.js`

`…A`, `…B` and `…Observations` are unchanged.

1. **Hash pin**: the campaign now expects `0xec092d5e…4f903` and 22,557 bytes.
2. **Model, stage by stage**:
   - The V9.2, V9.3 and V9.3.1 stages keep their old rules:
     - the fund (and from V9.3 on, the operator) may seed;
     - `setLockedAmount` is open: on V9.2 to the fund for anyone; on V9.3 and V9.3.1 to the fund
       for anyone, and to the operator for the pool's wallet only;
     - `updateCharityWallet` has no stake check;
     - `migrateBootstrap` has no full-lock check.
   - On V9.3.2:
     - only the operator seeds;
     - the four removed functions revert as an unknown selector;
     - `WalletStaked` and `NotBootstrap` apply.
3. **Removed functions are still called**:
   - They are encoded with the V9.3.1 ABI and sent as raw call data, so exactly their old
     selectors reach the proxy.
   - A direct call reverts with Hardhat's "function selector was not recognized".
   - Through the contract-wallet harness, the inner revert is empty, because the harness passes
     on the revert data unchanged. Each such case (45) was attributed by replaying the inner
     call as a read-only `eth_call` from the harness address, which gave the same unknown-selector
     result.
4. **New chain-level property, on every successful V9.3.2 transaction**: every `LockedAmountSet`
   event that raises a lock must be one of two things, judged against the verified pre-state:
   - the operator seeding the pool's current wallet from an empty position;
   - `migrateBootstrap` carrying a lock that equals the old wallet's whole stake to the new
     wallet.

   This does not use the model's transition rules.
5. **V9.3.1-stage history carried into V9.3.2**, in every seed:
   - pool 2 pointed at staker D (no lock): **pointed at only**;
   - pool 1 pointed at staker B, then the fund locks B's whole stake: **pointed at and locked in
     full**;
   - a new pool 242 pointed at B, where B stakes 2,000 and the fund locks 500: **pointed at and
     locked in part**;
   - a fund lock of 1,000 of A's 3,000 in pool 239, where A is not the wallet: **ordinary staker
     locked in part**.
6. **Targeted attempts after activation**, in every seed. Each outcome is written in the driver
   and is also checked against the model:
   - every actor calls the four removed selectors (owner, operator and fund against seven
     positions each);
   - every actor except the operator tries to seed;
   - the operator tries to seed a non-wallet, and to raise six staked wallets;
   - owner and operator cooperate: point a pool at a staker, then seed it; seed a fresh wallet,
     then move it onto a staker;
   - each of the four carried-over position kinds above, including moves and withdrawals on
     chain snapshots.
7. **Random steps**:
   - The random generator still sends `setLockedAmount`, `depositForWithLock` and fund seeds.
   - Three new hostile cases:
     - a random removed selector;
     - a seed by someone other than the operator;
     - owner plus operator pointing at a staker, then seeding.
   - After every step, the pointed-only position's lock is read from the chain and must be 0.
8. **Self-test**: two new faults planted in the model, `lockStillOpen` and `fundCanSeed`.

### Results by property (reopened build, 11 seeds)

| Property | Result |
| --- | --- |
| P1 principal | **Holds.** No `Withdraw` event came from anyone but the stake's owner or the owner's `forceExitUserToSelf` (319 successful). |
| P2 rewards | **Holds.** Every mint was exact to the wei. 7,677 ideal-entitlement checks. Maximum over-payment 0 wei. Maximum shortfall 6.2·10¹³ wei (0.000062 OBN) over one position's history. Largest share of the rounding bound used: 98.9%. |
| P3 authority | **Holds, with no exception left on V9.3.2.** The charity-fund qualification of the first report is closed. 0 locks were set through `setLockedAmount` on V9.3.2. Old selectors were refused in 1,004 targeted calls and 17 random hostile calls, plus 266 random `setLockedAmount` and 92 random `depositForWithLock` calls. A seed by anyone but the operator was refused 209 + 23 times (targeted + hostile). The operator's seed of a non-wallet was refused 33 times, and the operator's raise of a staked wallet 77 times. Every successful lock raise on V9.3.2 was legitimate under the property: 44 operator seeds of an empty wallet and 135 `migrateBootstrap` moves. |
| P4 wallet rules | **Holds.** All 135 migrations (random, plus those on snapshots) satisfied the rule on the verified pre-state. All 84 successful V9.3.2 wallet changes had both wallets unstaked. |
| P5 auto-claim | **Holds.** No wallet, pool and month was claimed twice. All 122 prepared claims after a consent change reverted. V9.3.1 claims of the activation month still bind V9.3.2. |
| P6 single calls | **Holds** in 480 comparisons. In 256 `adjustStakes` comparisons, 180 had both sides succeed with identical state, balances and logs, and 76 had both revert with the same reason. Also 57 permutations, 54 claim-then-adjust, 70 `claimMultiple` and 43 `autoClaimFor` comparisons. |

### The closed paths, each with its evidence

- **No lock and no raise of a lock on V9.3.2 except the operator's seed of an empty pool
  wallet.** Every actor was tried, in both variants, alone and cooperating:
  - the owner, the operator, the fund, the executor, the treasury, the pool wallets, a fresh
    address, stakers A, B, D and E, and the contract wallet;
  - in variant B the owner is the operator and the fund also stakes.

  Evidence: the P3 numbers above, the lock-raise property (0 violations), and 0
  `setLockedAmount` locks on V9.3.2. These cooperation sequences were all refused, 11 times each
  (once per seed) or more:
  - pointing a pool at a staker (`WalletStaked`, 22 targeted, 62 hostile);
  - seeding that staker (`not pool charity`);
  - moving a fresh seed onto a staker (`newNonprofit already staked`).
- **The four removed selectors reach nothing, for any actor.** All 1,004 targeted calls and all
  random ones reverted as an unknown selector. After the attempts, in every seed:
  - the ERC-1967 implementation address was unchanged;
  - `version()` still returned `9.3.2`;
  - a full sweep matched the model.
  - `upgradeTo` was aimed at the real V9.3.1 implementation, i.e. a downgrade attempt.
- **A position only pointed at before V9.3.2 is never locked or moved, and can always
  withdraw.** Pool 2's wallet is staker D, unlocked. In every seed, all of these were refused:
  - D's deposit and positive `adjustStakes`: `charity self-stake disabled`;
  - the operator's `depositFor` to D: same;
  - the operator's seed of D: same;
  - the owner's `migrateBootstrap(2, D, …)`: `NotBootstrap`;
  - `updateCharityWallet(2, …)`: `WalletStaked`.

  What succeeded:
  - D's partial withdrawals, by `withdraw` and by `adjustStakes` (22);
  - D's full withdrawal, on a snapshot (11).

  The per-step chain read of D's lock gave 0 in all 3,407 reads. In all 11 seeds D's position
  ended during the random part: 5 times by D's own withdrawal (`withdraw` or `adjustStakes`), 6
  times by the owner's `forceExitUserToSelf`. That returns the stake to D; in 2 of the 6 the
  rewards were forfeited by the flag.
  - Once D has nothing staked, D is still the pool's wallet. The owner may then change the
    wallet, which happened.
  - The operator could also seed D with new tokens. That is the normal seed path, operator funds
    only. It does not touch D's earlier stake, which D already holds.

### Residual: what remains possible for positions locked before V9.3.2

These come only from state made before V9.3.2. On V9.3.2 a wallet position can only ever be a
genuine seed. A lock is placed only on an empty position, a wallet cannot add stake, and a staked
wallet cannot be pointed at. So the cases below cannot arise anew on V9.3.2.

1. **Pointed at and locked in full before V9.3.2** (pool 1, wallet B, B's whole stake locked by
   the fund on V9.3.1).
   - B cannot withdraw any of it (`amount exceeds unlocked`, 22 targeted).
   - The pool cannot be re-pointed while B is staked (`WalletStaked`).
   - The operator cannot raise the lock.
   - **The owner can move the whole position** with `migrateBootstrap(1, B, X)`, for any X that
     has no stake in pool 1. That means stake, lock and reward entitlement, and X becomes the
     wallet.
     - Done on a snapshot in all 11 seeds. N1 received exactly B's stake as a full lock.
     - In the random part the owner's migration moved it in 10 of 11 seeds, onto N1 (4 times),
       N2 (3), C1, C2 and C4. The new wallet can be an address that stakes in other pools.
   - The only other way out is the owner's `forceExitUserToSelf(1, B, …)`, which returns the
     stake to B (11 on snapshots, plus random ones).

   B's own principal can therefore be handed to another address by the owner. That is the
   path the first report's charity-fund qualification fed into, and the reopened build keeps it
   for positions that already existed.
2. **Pointed at and locked in part before V9.3.2** (pool 242, wallet B, 500 of 2,000 locked).
   - The move is refused while lock < stake (`NotBootstrap`, 11 plus 1 at the end of a seed).
   - B can withdraw the unlocked 1,500 but not the locked part.
   - **Once B has withdrawn down to the locked amount (lock = stake), the owner can move the
     remaining locked 500.**
     - Shown on a snapshot in all 11 seeds.
     - Happened in the random part in 7 seeds.
     - Seen as the end-of-seed state in 1 more.
   - The staker's own withdrawal makes the remainder movable.
3. **Fund lock in part on an ordinary staker before V9.3.2** (A in pool 239, 1,000 of 3,000).
   - The lock stays.
   - It cannot be raised: the old selector is gone, and the operator's seed is refused with
     `not pool charity`.
   - It cannot be moved: `migrateBootstrap` is refused with `oldNonprofit not pool charity`, and
     pointing the pool at A is refused with `WalletStaked`.
   - A can withdraw the unlocked 2,000.
   - The locked 1,000 is released only by the owner's `forceExitUserToSelf`, which pays A (11
     on snapshots).

**Whether any such positions exist on mainnet I did not check.** I had no network access and
was told to make no network calls. A read-only scan of the live proxy's `CharityWalletUpdated`
and `LockedAmountSet` history would settle it:
- For each pool, find any wallet change to an address that held a stake in that pool, and any
  lock on such an address.
- Find any lock on an address that was not the pool's wallet at the time.

If none exist, the residual is empty in practice. If some exist, cases 1 and 2 are a decision
for the owner before or after activation. Clearing case 1 with `forceExitUserToSelf` is one
option.

### Model and contract disagreements in the rerun

None between the model and the contract. Three things needed attention during the rerun; all
three were in my test tooling, not the contract:

1. **Empty revert through the contract wallet.** The harness reported the removed-selector
   reverts as "without a reason string". This was resolved by the read-only `eth_call`
   attribution described above.
2. **A count that looked one short.** The lock-raise count appeared one short per seed against
   successful `charityFundBootstrap` calls. The extra call is the V9.2-stage bootstrap in the
   history, which shares the op name and is outside the V9.3.2-only property. The totals
   reconcile exactly.
3. **D's end-of-seed check never ran.** D's position always ended during the random part, so a
   scripted full withdrawal on a snapshot was added, and all four files were rerun. Every number
   in this section comes from that final run.

### Self-test and observation test

- **Self-test** (seed 93299, 900 steps): **10 of 10 planted faults detected; the control
  passes.**
  - The eight original faults.
  - `lockStillOpen`: the model expected V9.3.1 behaviour ("Only charityFund" for the owner); the
    chain answered with an unknown selector.
  - `fundCanSeed`: the model expected the fund's seed to succeed; the chain answered "Only
    charityFund".
- **Observation test** (seed 93290) passes on the new history:
  - order 1: `stakedSince` 4123610400, cumulative 0, `stakeElapsed` 14595;
  - order 2: `stakedSince` 4123624995, cumulative 14595, `stakeElapsed` 14595;
  - every balance, position, reward and vote is equal in the two orders.

### Verified facts and assumptions (rerun)

**Verified by running or reading:**
- the contract diff and the remaining `lockedAmount` writers;
- the artifact hash and size;
- every count above, taken from the final logs;
- that the four campaign files pass;
- that my campaign files were not changed by `c2318b136`.

**Not verified:**
- whether pointed-at or locked positions from before V9.3.2 exist on mainnet;
- anything on any real network.

**Assumptions:**
- the in-process Hardhat network and the OpenZeppelin upgrade plugin behave like the live
  proxy for these calls;
- Hardhat's revert attribution is accurate (cross-checked for the harness with `eth_call`).

### Run logs (scratchpad, not in the repository)

In the reviewing session's temporary folder on the machine that ran them:
- `fin_A.log`
- `fin_B.log`
- `fin_SelfTest.log`
- `fin_Observations.log`
- `fin_hash.log`

---

*Original report for build `0x302ed547…0ff17b` follows, unchanged.*

A seeded, randomized, model-based campaign against the frozen `OBNStakingPoolsV932` build,
with an independent BigInt model that includes reward accounting. The work was done by a Claude
agent that did not build the contract and did not use the repository's review records. It is
local only: in-process Hardhat network, no deployment, no transaction on any real network, no
contract change, no compile (`--no-compile` on every run), no commit.

## Result in one paragraph

Over 11 seeds (two role layouts), 8,800 generated steps and 11,378 contract calls, every check
passed. That is 8,339 calls that succeeded exactly as the model predicted and 3,039 that reverted
with the reason the model predicted. All six requested properties held on every sequence that
ran, with two qualifications, neither a defect:

- **Property 3 as worded does not hold for the charity-fund address.** `setLockedAmount` lets
  `charityFund` lock any wallet's stake (`StakingPoolsV932.sol:373-385`). This is unchanged from
  V9.2 and V9.3.1. The fund operator cannot do it.
- **One property of mine was too strict.** Reordering an `adjustStakes` list can move time
  between `stakedSince` and `cumulativeStakeSeconds`. Their sum (`stakeElapsed`), every balance,
  position, reward and vote are unchanged.

Over 7,472 checks of each paid position against an ideal stake × rate × time entitlement, the
contract never paid more than the ideal (maximum over-payment 0 wei). Every shortfall was inside
the derived rounding bound. Planting eight different faults in the model shows the campaign
detects each of them.

## Build checked

- `artifacts/contracts/StakingPoolsV932.sol/OBNStakingPoolsV932.json`: `keccak256(deployedBytecode)`
  = `0x302ed547c4fa7e26a47f6ba5428235acc8072f40116650b832f228f6230ff17b`, 23,674 bytes.
  The hash was checked before starting, in the `before` and `after` hooks of every campaign
  file, and again at the end (see the last section).
- Upgrade path, as on mainnet: `contracts/StakingPools.sol` (V9.2) proxy, then
  `StakingPoolsV93.sol` with `migrateV93`, then `OBNStakingPoolsV931` with `initializeV931`, then
  `OBNStakingPoolsV932` with `initializeV932`. Stakes made on V9.2 (no checkpoints, no staked-pool
  index) and V9.3.1 auto-claims made in the activation month are carried into V9.3.2.

## How the campaign works

**Model.** I wrote it from my own reading of the code and comments (`IndependentV932CampaignLib.test.js`,
class `Model`). It holds positions, locks, debts, pool accumulators, pool and global totals,
per-wallet totals and checkpoints, the staked-pool bitmap, unique-staker counts, staked-since
statistics, auto-claim consent, nonces, monthly records, the wallet list, every actor's token
balance and the total supply.

- Expected values are computed in BigInt from the model state, the phase schedule and the
  block time of each transaction.
- The only chain inputs to the model are block times and numbers, and the phase table. The
  phase table was rebuilt independently from the V9.2 deployment time and compared once.
- Each operation runs on a clone of the model first. If the model reverts, it predicts that
  reason, and the contract must revert with the same reason.

**Driving.** Each seed starts from `hardhat_reset` at a fixed, seed-dependent date in 2100, and
every staking transaction gets an explicit block time. Each seed therefore reproduces exactly:
variant A was run twice and gave identical counts, amounts and final times. Pools 0, 1, 2, 239,
240 and 241 (out of 242 at the start) form the working set, so the 239/240 bitmap word boundary
is crossed. Pools added during the campaign join the set, up to 13.

**After every transaction:**
- every actor's token balance, the staking contract's balance and the total supply;
- `globalTotalStaked`, `uniqueStakersGlobal`, `poolLength`;
- for every touched pool, and every touched (pool, wallet) and wallet: all the state listed
  under property 1;
- per-address minted amounts (`Transfer` from address 0);
- the ordered `Claim`/`Deposit`/`Withdraw`/`MonthlyAutoClaimed` events with their amounts;
- the direct property assertions described under properties 3 to 5.

**Full sweeps.** Every 20 successful transactions, at stage boundaries and at the end: every
active pool × every actor, the auto-claim wallet list as a set, and model-internal conservation
and wallet-rule invariants.

**Actors.**
- Ordinary stakers A, B, D and E (EOAs), plus H, a contract wallet (`contracts/test/CampaignWalletHarness.sol`,
  existing artifact, not recompiled).
- Pool wallets C1 to C4 with locked starter stakes; spare wallets N1 to N3.
- Owner, fund operator, charity fund, treasury, auto-claim executor and an outsider.
- Variant A: all roles distinct.
- Variant B: the owner is also the fund operator (`migrateV93(..., owner)`), and the charity fund
  and one more wallet also stake as ordinary stakers.

## Properties, as checked

**P1. Principal.** After each transaction, for every pool and wallet the transaction touched,
the contract's values equal the model's:
- `userAmount` and `lockedAmount`;
- the pool's `totalStaked`, `globalTotalStaked` and `totalStakedByUser`;
- `checkpointCount`, and `getPastVotingPower` at the current block, at a random earlier
  checkpoint block and at the block before it;
- `activePoolCount`, and `stakedPools` (complete flag and bits, for each of the two words);
- `uniqueStakersByPool`/`uniqueStakersGlobal`, `stakedSince`, `cumulativeStakeSeconds`, and the
  deposited/withdrawn totals by user and by pool.

The staking contract's token balance equals total principal exactly, which is stronger than
"covers". In full sweeps:
- a pool's total equals the sum of its positions, and the global total equals the sum of pools;
- a lock never exceeds its balance;
- an empty position carries no debt and no lock.

For wallets that staked before V9.3, the expected `totalStakedByUser` is 0 until their first
interaction or `bootstrapCheckpoint`; that interaction writes a checkpoint at the upgrade block.

**P2. Rewards.** Model of intent:
- each staked token earns `bps / 10000` per 365 days in the active phase, and 3% after the last
  phase;
- a pool's emission between two accruals is the sum over phase segments of
  `floor(T·bps·dur / (10000·365 days))`;
- the accumulator adds `floor(gross·1e12 / T)`, and pending is `floor(amt·acc / 1e12) − debt`;
- each payout is split per pool as `floor(88%)`, `floor(10%)`, `floor(1%)` and `floor(1%)`;
- the pool's 10% is minted to the pool's wallet at the time of payout;
- in a multi-pool call, the staker, treasury and fund slices are summed and minted once.

Checked on every successful transaction:
- the amount minted to each address equals the model exactly;
- every actor balance and the total supply equal the model, so total minted equals the sum of
  the four recipients' receipts;
- `userRewardDebt`, `accRewardPerShare`, `lastRewardTime`, `totalClaimedByUser`,
  `totalCharityMintedByPool` and both charity-contribution statistics equal the model.

**Independent of the accumulator.** Each position also carries an ideal entitlement,
`Σ amt·bps·dur / (10000·365 days)`, with no pool totals and no rounding. At every settlement, the
gross paid plus forfeited must satisfy both of the following:
- it must not exceed the ideal by more than (amount changes + 2) wei;
- it must not fall short by more than `accruals·(maxAmount/1e12 + 12) + amount changes + 2` wei.

This bound is derived from the three floors: per segment, per accumulator step and per
settlement.

Pool conservation, checked in sweeps: paid + forfeited + outstanding ≤ accrued + number of
settlements + 1.

Sequence independence: see P6.

**P3. Authority.** Over the whole run:
- Principal leaves a position only through:
  - the wallet's own `withdraw`/`adjustStakes`;
  - `forceExitUserToSelf` sent by the owner, which pays the principal to that wallet.
- This is asserted directly on every `Withdraw` event against the transaction's sender, not
  only through the model.
- The 88% always goes to the position's wallet (exact per-address mints).
- Hostile attempts were made alone and in combination:
  - owner `updateCharityWallet` to a staker, then `migrateBootstrap` onto or from a staker;
  - the operator locking a staker;
  - non-owners calling `claimFor`;
  - the executor calling with consent off or a stale nonce;
  - deposits into a pool wallet's own pool.
- In variant B, owner and operator are one address.

**P4. Wallet rules.**
- `updateCharityWallet` succeeds only when neither the current nor the new wallet holds a stake
  in that pool.
- `migrateBootstrap` moves only a position that is the pool's current wallet's, is locked in
  full, and goes to a wallet with no stake in the pool. Both of these are asserted on the
  verified pre-state of every successful call.
- `migrateBootstrap` moves stake, lock, debt and the ideal entitlement together: the old
  position becomes empty, and the new one equals the old.
- Sweep invariants:
  - a starter-stake position is always at the pool's current wallet and locked in full;
  - a locked stake at any other wallet exists only where the charity fund placed the lock.

**P5. Auto-claim.**
- At most one successful auto-claim per wallet, pool and month, asserted on the chain's
  `MonthlyAutoClaimed` events over the whole run, including the V9.3.1 claims of the activation
  month.
- A prepared claim fails after the wallet turns consent off (`AutoClaimDisabled`), and after
  off-then-on (`StaleConsent`).
- `lastAutoClaimMonth` reports the current month exactly when the pool was claimed this month.
  This was checked for every touched position, through exits and re-entries in the same month.
- The wallet list equals the set of wallets whose consent is on, with the listing rules for
  wallets that opted in on V9.3.1.

**P6. `adjustStakes` against single calls.**
- For random lists (mixed signs, repeated pools, full exit and re-entry in one call, pools 239,
  240 and 241, some invalid lists), one `adjustStakes` call was compared with the same
  `deposit`/`withdraw` calls in one block. The single calls were sent either as one
  contract-wallet batch transaction or as separate EOA transactions mined in one block. The
  comparison started from an EVM snapshot at the same block time.
- Compared: all positions of the caller in every active pool, pool state, wallet statistics,
  votes, bitmap words, global totals, total supply, every actor's balance, and the exact
  sequence of logs (address, topics and data).
- Also compared on the same basis:
  - a permuted list against the original;
  - `claim` then `adjustStakes` against `adjustStakes` alone;
  - `claimMultiple` against single `claim`s, including repeated pools;
  - `autoClaimFor(pids)` against owner `claimFor` per pool. This excludes the monthly record
    and event order, which differ by design.

## Seeds and counts

| Variant | Seeds | Steps each | Result |
| --- | --- | --- | --- |
| A, distinct roles | 93201, 93202, 93203, 93204, 93205, 93206 | 800 | 6 of 6 pass |
| B, owner = fund operator; fund stakes | 93211, 93212, 93213, 93214, 93215 | 800 | 5 of 5 pass |
| Detection self-test | 93299, eight planted model faults + control | up to 900 | 9 of 9 pass |
| Observation, deterministic | 93290 | – | 1 of 1 pass |

Reproduce one seed:

```
CAMPAIGN_SEEDS=93215 BASE_SEPOLIA_URL=https://sepolia.base.org BASE_MAINNET_URL=https://mainnet.base.org \
  npx hardhat test test/IndependentV932CampaignB.test.js --no-compile
```

**Totals over the 11 campaign seeds:**
- 11,378 contract calls: 8,339 succeeded, and 3,039 reverted with the predicted reason.
- 2,662 of the successful calls are the fixture's pool creations (242 per seed).
- 7,472 reward-entitlement checks.
- 437 equivalence runs:
  - 156 contract-wallet batches and 59 EOA same-block runs of `adjustStakes`;
  - 55 permutations, 50 claim-then-adjust, 74 `claimMultiple` and 43 `autoClaimFor`;
  - 80 of the runs had both sides revert with the same reason.
- Time steps: 164 seconds, 149 hours, 193 days, 63 weeks, 140 month boundaries, 62 phase
  boundaries and 2 jumps past the end of the schedule.
- Five seeds ended inside the 3% fallback period after the five phases: 93201, 93202, 93206,
  93211 and 93214. Seeds 93203 and 93215 appended phases with `addPhase` and ran into them.

Calls by function, all seeds (succeeded / reverted as predicted). Rows marked *equiv* are the
kept side of a P6 comparison; *hostile* and *autoScenario* rows are the targeted attempts and
sequences.

| Function | OK | Reverted |
| --- | --- | --- |
| deposit | 802 | 264 |
| depositFor | 255 | 114 |
| withdraw | 668 | 231 |
| adjustStakes | 499 | 507 |
| adjustStakes (equiv) | 240 | 80 |
| claim | 486 | 5 |
| claimMultiple / (equiv) | 336 / 74 | 28 / 0 |
| claimFor | 211 | 35 |
| autoClaimFor / (equiv) | 215 / 43 | 433 / 0 |
| setAutoClaimEnabled | 300 | 71 |
| registerAutoClaimWallets | 85 | 0 |
| setAutoClaimExecutor | 42 | 1 |
| addPool | 2,715 | 11 |
| shutdownPool | 66 | 10 |
| removePool | 39 | 48 |
| forceExitUserToSelf (both flag values) | 340 | 34 |
| updateCharityWallet | 77 | 175 |
| migrateBootstrap | 126 | 144 |
| setLockedAmount (fund, operator, others) | 138 | 141 |
| depositForWithLock / charityFundBootstrap | 28 / 40 | 78 / 81 |
| addPhase | 4 | 30 |
| syncStakedPools | 92 | 0 |
| bootstrapCheckpoint / batchBootstrap | 0 / 36 | 42 / 0 |
| autoScenario: prepared claim after consent off / off-then-on | 0 / 0 | 71 / 71 |
| autoScenario: claim, exit + re-entry, claim again in the month | 53, 62, 2 | 15, 0, 66 |
| hostile attempts (eleven kinds) | 1 | 245 |
| closePool composite (shutdown, forceExit all, remove) | 31 | – |

The single successful "hostile" call was an outsider withdrawing 1 wei of its own stake, which
another wallet had given it with `depositFor`. No function withdraws another wallet's stake, and
the P3 assertion confirms that the `Withdraw` event was the sender's.

The two successful "claim again in the month" calls were not repeats. The model predicted them
from its records (pool not yet claimed in the current month), and the chain-level P5 assertion
over all `MonthlyAutoClaimed` events, which does not use the model, found no wallet, pool and
month claimed twice.

## Results by property

| Property | Result |
| --- | --- |
| P1 principal | **Holds** for every sequence run. |
| P2 rewards | **Holds**: every mint exact to the wei. Maximum over-payment against the ideal: 0 wei. Maximum shortfall for one position: 5.4·10¹³ wei (0.000054 OBN) over that position's whole history. Largest share of the derived rounding bound used: 98.4%, a single accrual on a 2,500-OBN position where the accumulator floor lost about 0.98 of one unit. |
| P3 authority | **Holds, except** that the charity-fund address can lock any wallet's stake (see qualification 1). 27 such locks were placed and then exercised, which showed that a locked ordinary position cannot be withdrawn past its unlocked part, cannot be moved by `migrateBootstrap`, and is released only by `forceExitUserToSelf`, which pays its own wallet. The fund operator could not lock a non-wallet in 46 attempts. No `Withdraw` event ever came from anyone but the owner of that stake or the owner's `forceExitUserToSelf`. `migrateBootstrap` and `updateCharityWallet` never changed an ordinary staker's position; every such attempt reverted (115 attempts in the hostile rows, plus random ones). |
| P4 wallet rules | **Holds**. All 126 successful migrations satisfied the rule on the verified pre-state and moved stake, lock, debt and entitlement exactly. All 77 successful wallet changes had both wallets unstaked. No starter stake was ever found away from its pool's current wallet. |
| P5 auto-claim | **Holds**. No wallet, pool and month was claimed twice in the event log. All 142 prepared claims after a consent change reverted. V9.3.1 claims of the activation month blocked V9.3.2 claims of the same pools in that month, and only that month. |
| P6 single calls | **Holds** in all 215 `adjustStakes` comparisons. In 135, both sides succeeded with identical state, balances and logs. In 80 (invalid lists), both sides reverted with the same reason; for `int256.min`, which has no single-call form, only "both revert" was required. State and balances were identical in all `claimMultiple`, claim-then-adjust and `autoClaimFor` comparisons. Permutations also hold, apart from the `stakedSince`/`cumulativeStakeSeconds` split described below. |

## Where model and contract disagreed, and every place the model follows the code

**The single disagreement** came up in variant B, seed 93215, in a permutation comparison. The
model agreed with the contract; my P6 expectation did not.

- List: `adjustStakes([243,243,239,0], [−524.96…, +1,771.17…, −67,715.05…, +3,212.17…])` from the
  contract wallet, compared with a permutation of it.
- In the original order the wallet's active-pool count never reached zero. In the permuted order
  it exited both of its pools before re-entering.
- `_afterWithdrawBalanceHooks` (`StakingPoolsV932.sol:784-798`) therefore closed the staking
  session: `cumulativeStakeSeconds += now − stakedSince`. `_updateGlobalStakeOnNewPool`
  (`:597-607`) then opened a new one with `stakedSince = now`.
- `stakeElapsed` (`:984-991`), the sum of the two, every balance, position, debt, reward, vote
  and supply were identical.

Why the contract is right: `adjustStakes` is documented to run "exactly the steps of deposit()
or withdraw(), in the order given" (`:815-817`). The same order as separate calls gives the same
result, and P6 against single calls held throughout. No contract in the repository reads these
two fields; they are statistics behind views.

What I changed: the permutation comparison now compares `stakeElapsed` in place of the two split
fields (`IndependentV932CampaignDriver.test.js`, function `equiv`). I did not change the model.
`test/IndependentV932CampaignObservations.test.js` reproduces the case deterministically. It
shows order 1 giving `stakedSince` unchanged with cumulative 0, and order 2 giving
`stakedSince = T` with cumulative 11,800; `stakeElapsed` is 11,800 in both.

**No other disagreement occurred.** The model passed the first trial run unchanged. Between runs
I changed only two things, and neither altered the model's rules:
- pinned block times, for reproducibility;
- added instrumentation and stronger property assertions.

**Flagged: places where the model encodes the code's behaviour, not something I could derive
from intent alone.** Treat each as checked for consistency, not proven right.

1. The accumulator with its floors (1e12 precision, debt floors, per-segment floors). This is an
   implementation choice. It is cross-checked against the ideal entitlement with a derived
   bound; the bound was never exceeded, and the contract never over-paid.
2. The order of `require` checks, which decides which reason is reported when several apply.
   It was read from the code.
3. `forceExitUserToSelf` on an empty position accrues the pool and returns successfully
   (`:918-924`).
4. `autoClaimFor` records a pool as claimed only when the staker's share is above 0
   (`MonthlyAutoClaimUpgradeableV2.sol:213-215`). A pool whose pending is 0 or 1 wei can be
   tried again in the same month; nothing is paid twice.
5. The pool's 10% goes to the wallet current at payout time, including rewards earned while an
   earlier wallet was in place (`_bookSlices`, `:659-661`).
6. The charity fund may lock any wallet's stake, up to its balance (`:373-385`). This contradicts
   P3 as worded; see qualification 1.
7. V9.3.1 claims made in the activation month block V9.3.2 claims for that month only
   (`MonthlyAutoClaimUpgradeableV2.sol:190-212`).
8. `lastAutoClaimMonth` is checked only as "equals the current month if and only if the pool was
   claimed this month". Its documented exactness ends there (`:151-161`).
9. Pre-V9.3 stakers: `totalStakedByUser` reads 0 and there are no checkpoints until their first
   interaction or a bootstrap call. The genesis checkpoint is written at `upgradeBlock`
   (`:1053-1061`).
10. `removePool` points the pool at the treasury (`:247-249`).
11. `migrateBootstrap` pays nothing to the old wallet; the unclaimed entitlement moves to the new
    wallet (`:342-353`).

**Detection power.** Shown without touching the contract
(`test/IndependentV932CampaignSelfTest.test.js`, seed 93299). Each fault below was planted in the
model only, so model and contract disagree exactly where a contract with that fault would. All
eight were caught; the same seed without a fault passes.

| Planted fault | Caught by |
| --- | --- |
| staker share 88.01% | per-address mint check, first payout |
| first phase's rate applied across later phases | ideal-entitlement bound, at op #153 after a phase boundary |
| pool's 10% sent to the treasury | per-address mint check, first payout |
| multi-pool split on summed gross (rounding) | mint check on an `autoClaimFor` across 5 pools |
| claim settles without accruing | ideal-entitlement bound, first claim |
| second auto-claim in a month allowed | chain/model disagreement on `autoClaimFor` |
| `migrateBootstrap` drops the debt | chain/model disagreement on `migrateBootstrap` |
| `forceExitUserToSelf(…, false)` still pays | per-address mint check |

## Qualifications

1. **The charity fund's lock power (P3).** `setLockedAmount` (`StakingPoolsV932.sol:373-385`)
   checks the pool-wallet restriction only for `charityFundOperator`. `charityFund` itself may
   raise the lock on any wallet's position up to its balance, and the lock can never be lowered.
   The effect on an ordinary staker:
   - the locked part cannot be withdrawn;
   - it still earns rewards, paid to that wallet;
   - it cannot be moved;
   - it can be released only by the owner's `forceExitUserToSelf`, which pays that wallet.

   This is the same in V9.2 and V9.3.1 (the V9.3.1→V9.3.2 diff does not touch it), so this build
   does not introduce it. Whether the mainnet charity-fund contract can reach this function is
   outside the contract under test. By my reading, `contracts/ExtendOliveBranch.sol` has no call
   to it, but I did not establish which contract holds the role on mainnet.
2. **Permutation and the staked-since split (P6).** Described above. Statistics only.

## What the campaign does not cover

- No real chain state: no mainnet fork, no Sepolia, no migration of real wallets. The history
  before V9.3.2 is synthetic: six V9.2 stakes, three V9.3 operations and four V9.3.1 operations
  per seed.
- `depositWithPermit`, `sweep`, `setVersion`, `upgradeTo`, a rollback to V9.3.1 and back
  (`reactivateV932`, `_suspendAutoClaimV2`), and the Lens are not exercised.
- Gas: no gas-limit property is checked. `autoClaimFor` was tried with 51 pools (refused) but
  never with exactly 50. No pool ids above 480 were used (third bitmap word), and there are at
  most 13 active pools.
- Adversarial tokens or re-entrant wallets: the token is `OBNToken`, and the only contract wallet
  is a plain batch caller.
- `addPhase` was used only as an append at the current last end, before it is reached. The
  re-pricing cases after the fallback has started (recorded elsewhere as L1) are deliberately
  excluded, because the ideal model assumes no past interval is re-priced.
- Timelock, Safe, governance (`AnnualGovernance`) and the auto-claim executor's off-chain logic.
- Amounts: up to about 150,000 OBN per stake and 1,000,000 OBN starter stakes, with 1-wei and
  small cases included. There are no amounts near `uint208` or overflow limits.
- Between full sweeps, positions the transaction did not touch are checked only through token
  balances and global totals. They are swept every 20 successful transactions and at the end.
- The model was written by reading the code. Properties 3 to 5 have direct assertions on chain
  events and the verified pre-state, but the expected revert reasons and the accumulator
  mirror (flagged items 1 and 2) are derived from the code.

## Verified facts and assumptions

**Verified by running:**
- the artifact hash and size;
- the eleven campaign seeds, the self-test and the observation test, all passing;
- determinism, by running variant A twice with identical summaries;
- every number in this report, taken from the final run logs.

**Assumed, not established here:**
- that the phase schedule and upgrade path in the fixture match mainnet's history closely
  enough to matter (the schedule is taken from the V9.2 initializer);
- which contract is `charityFund` on mainnet.

**Failed runs.** During development, one run failed: the permutation case described above. No
run failed for any other reason. No tool failed.

## Files created (new only; no existing file changed)

- `obn-project/test/IndependentV932CampaignLib.test.js`: model, fixture, checks. It defines no
  tests.
- `obn-project/test/IndependentV932CampaignDriver.test.js`: upgrade path, generators, P6
  comparisons. It defines no tests.
- `obn-project/test/IndependentV932CampaignA.test.js`: variant A, 6 seeds × 800 steps, about 4
  minutes.
- `obn-project/test/IndependentV932CampaignB.test.js`: variant B, 5 seeds × 800 steps, about 3
  minutes.
- `obn-project/test/IndependentV932CampaignSelfTest.test.js`: the planted-fault self-test, about
  2 minutes.
- `obn-project/test/IndependentV932CampaignObservations.test.js`: deterministic reproduction of
  the permutation observation.
- `governance-operations/upcoming/independent_v932_invariant_campaign_2026-12-25.md`: this
  report.

Every file matches `test/*.test.js`, so a whole-suite `npx hardhat test` also runs the campaign
(about 10 minutes). Use `CAMPAIGN_SEEDS`/`CAMPAIGN_OPS` to shorten it.

## Artifact hash at the end

Read at 2026-12-25T08:33:57Z, after the final runs:
`keccak256(deployedBytecode)` = `0x302ed547c4fa7e26a47f6ba5428235acc8072f40116650b832f228f6230ff17b`,
23,674 bytes. Unchanged. `git diff` on tracked files is empty; the only new files are the seven
listed above. The two untracked request files predate this work.
