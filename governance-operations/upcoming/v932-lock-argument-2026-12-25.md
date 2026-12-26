# Staking v9.3.2: why only a nonprofit's starter stake can be moved

25 December 2026. Written by Claude (Claude Code session), the same author as the v9.3.2
changes. **This is an argument to be checked, not an independent result.** It answers the
three properties that Codex's verification of the reopened build left "not established in
their universal form" (`independent_v932_codex_verification_reopen_2026-12-25.md`,
properties 4 to 6).

Build: `OBNStakingPoolsV932` at commit `c2318b136`, runtime hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`. All line numbers are
in `obn-project/contracts/StakingPoolsV932.sol` at that commit. Nothing in the contract was
changed to write this.

## The claim

On v9.3.2 code, starting from the state mainnet is in today:

1. **Locks.** A lock is created or raised only when the Operator Safe seeds a pool's own
   nonprofit wallet that holds no stake in that pool, or when a starter stake is moved by
   `migrateBootstrap`. No call by any account creates or raises a lock on any other position.
2. **Ordinary stake.** A position that is not a starter stake leaves its wallet in two ways
   only: the wallet withdraws it, or the owner forces an exit that pays the whole stake to
   that same wallet. Nobody can move it to another wallet or lock it.
3. **Exceptions.** A position that the owner can move without its wallet's consent must have
   been in a state that v9.3.2 code cannot produce. There are two ways to be in such a
   state: it existed before the upgrade, or it was made while the proxy ran v9.3.1 again
   during a rollback.

The argument is over the conditions each write to storage requires. It does not depend on
which account makes a call, so combinations of roles (the owner, the Safe as fund operator,
the auto-claim executor, a nonprofit, any outsider) need no separate treatment: every
combination is a sequence of the calls in the table below.

## Notation

For a pool `pid` and a wallet `w`:

- `A[pid][w]` is `userAmount`, the stake.
- `L[pid][w]` is `lockedAmount`, the lock.
- `C(pid)` is `poolInfo[pid].charityWallet`, the pool's nonprofit wallet.
- `T(pid)` is `poolInfo[pid].totalStaked`.

A **starter stake** is a position with `L = A > 0` at `C(pid)`.

## The three conditions

- **J1.** `T(pid)` equals the sum of `A[pid][w]` over all wallets.
- **J2.** `L[pid][w] <= A[pid][w]` for every wallet.
- **J3.** If `L[pid][w] > 0`, then `w = C(pid)` and `L[pid][w] = A[pid][w]`.

J3 says: the only locked position in a pool is its nonprofit wallet's, and it is locked in
full. It follows that a pool has at most one locked position.

## Every write

The four variables are written at these lines and nowhere else. The two shared modules
(`MonthlyAutoClaimUpgradeableV2.sol`, `StakedPoolsIndex.sol`) do not mention any of them.

| Variable | Lines |
| --- | --- |
| `userAmount` | 321, 339 (`migrateBootstrap`); 554 (deposit); 824 (withdraw); 896 (forced exit) |
| `lockedAmount` | 353 (`migrateBootstrap`); 577 (lock on deposit); 739 (lowered to the new balance); 906 (cleared on forced exit) |
| `poolInfo[pid].charityWallet` | 215 (`addPool`, a new pool); 244 (`removePool`); 284 (`updateCharityWallet`); 361 (`migrateBootstrap`) |
| `poolInfo[pid].totalStaked` | 215 (zero, new pool); 555; 825; 897 |

`charityFundOperator` (line 990) is never assigned in this contract. It keeps the value set
before v9.3.1, the Operator Safe, until a different implementation is installed.

## Every state-changing function

The build has 86 functions, 29 of which can change state. Assume J1 to J3 hold before the
call. Each row says why they hold after it.

| Function | Who may call | Effect on `A`, `L`, `C` | J1 to J3 afterwards |
| --- | --- | --- | --- |
| `deposit`, `depositFor`, `depositWithPermit`, `adjustStakes` with a positive entry | anyone | `A[pid][b] += amount`, `T += amount` for the beneficiary `b` (554, 555). The lock flag is `false` at every one of these call sites (490, 500, 513, 793), so line 577 is not reached. | If `b = C(pid)` the call reverts (469 to 479: only the first seeding passes). So `b != C(pid)`, and by J3 `L[pid][b] = 0` before and after. |
| `charityFundBootstrap` | `charityFundOperator` only (521, again at 576) | Requires `b = C(pid)` (524) and `A[pid][b] = 0` (471 to 479). `A = amount`, `L += amount` (577). | By J2 the lock was 0, so afterwards `L = A = amount` at `C(pid)`. The tokens come from the caller (660). |
| `withdraw`, `adjustStakes` with a negative entry | the wallet itself | `A[pid][sender] -= amount`, `T -= amount` (824, 825), at most the unlocked part (731 to 734). | By J3 a locked position has nothing unlocked, so the call reverts for it. For an unlocked position the lock stays 0. |
| `forceExitUserToSelf` | owner | `A[pid][user] = 0`, `T -= A` (896, 897); the lock is cleared (739, 906); the whole stake is transferred to `user` (910). | The position is empty. |
| `migrateBootstrap` | owner | Requires `old = C(pid)` (303), `A[pid][new] = 0` (304), `A[pid][old] > 0` (307), `L[pid][old] = A[pid][old]` (312). Moves `A`, the reward debt and the lock from `old` to `new`; sets `C(pid) = new` (361). `T` is unchanged. | `old` ends with `A = L = 0` (319 to 322). By J2 `new` had no lock, so it ends with `L = A` and is the pool's wallet. By J3 no other wallet in the pool had a lock. |
| `updateCharityWallet` | owner | Requires `A[pid][old] + A[pid][new] = 0` (283). Sets `C(pid) = new`. | By J2 and J3 the pool had no lock at all, and still has none. |
| `removePool` | owner | Requires `T(pid) = 0` (237). Sets `C(pid) = treasury`. | By J1 every `A` in the pool is 0, by J2 every lock is 0. The pool is closed to deposits for good (239, 488, 498, 511, 523, 648, 791). |
| `addPool` | owner | A new `pid` with `T = 0`. | Every `A` and `L` of the new `pid` is 0. No existing pool changes. |
| `claim`, `claimFor`, `claimMultiple`, `autoClaimFor` | the wallet; owner; the wallet; the executor | Write `userRewardDebt` only (866). | Unchanged. |
| `shutdownPool`, `addPhase`, `sweep`, `initializeV932`, `reactivateV932`, `setAutoClaimEnabled`, `setAutoClaimExecutor`, `registerAutoClaimWallets`, `syncStakedPools`, `bootstrapCheckpoint`, `batchBootstrap`, `transferOwnership`, `renounceOwnership` | owner or anyone, as declared | None on `A`, `L`, `C`, `T`. `sweep` refuses the staking token (268). | Unchanged. |
| `upgradeToAndCall` | owner | Replaces the code. | Outside this argument: see "What this does not claim". |

That is all 29.

## What follows

**Locks (property 4).** Lines 353 and 577 are the only two that can raise a lock. Line 577 is
reached only from `charityFundBootstrap`: the caller is the Safe, the wallet is the pool's own
and held no stake, and the lock equals the deposit. Line 353 gives the destination of a
migration, which held no stake and no lock, exactly the lock of the starter stake that moved.
A wallet that holds any stake in a pool therefore never gains a lock in it.

**Origin of a starter stake.** A position becomes locked only by those two lines. While it is
locked it cannot grow: a deposit to it reverts at 479 because by J3 it is the pool's wallet,
and a migration into it reverts at 304. So every token in a starter stake was paid in by the
Safe through `charityFundBootstrap`, or was already in a starter stake in the starting state.

**Ordinary stake (property 5).** Take a position with `A > 0` and `L = 0`. Until its stake
next reaches zero:

- its lock stays 0 (previous paragraphs);
- `migrateBootstrap` from it reverts at 312, because `L != A`;
- its wallet cannot become the pool's wallet: line 283 and line 304 both require that the
  wallet holds no stake in the pool, and `addPool` makes a different pool;
- `A` goes down only at 824, where the wallet is the caller and receives the tokens (833),
  and at 896, where the wallet receives its whole stake (910).

Once the stake is zero, none of that wallet's tokens are left in the position, and whatever
is put there later is new.

**Rewards.** The reward debt of a position is written at 559, 832, 866 and 904, and for a
starter stake at 322 and 340. In each of the first three the pending reward is paid to the
position's own wallet (661 or 702; 834; 854, 982 or 199). At 904 it is paid to the wallet when
the owner passes `true` and to nobody when the owner passes `false`.

**Exceptions (property 6).** `migrateBootstrap` is the only call that moves a stake to another
wallet, and it requires `old = C(pid)` and `L = A > 0`. By the origin paragraph, in any state
reached on v9.3.2 from a state where J1 to J3 hold and the locked positions are real starter
stakes, such a position holds the Safe's seed and nothing else. A counter-example therefore
needs a starting state that breaks those conditions, and only other code can make one:

- **(a) before the upgrade.** On v9.3.1 the owner can point a pool at a staker
  (`updateCharityWallet` has no stake check there) and the Safe can then lock that position
  (`setLockedAmount`). If such a position exists when v9.3.2 arrives, it is fully locked at
  its pool's wallet and v9.3.2 cannot tell it from a starter stake.
- **(b) during a rollback.** While the proxy runs v9.3.1 again, the same two calls are
  available, and the state they leave survives a return to v9.3.2.

A position with a partial lock at its pool's wallet (also possible only from v9.3.1) is a
variant of (a): its wallet can withdraw the unlocked part, after which the rest is a starter
stake by the contract's test.

## The starting state on mainnet

Read on 25 December 2026 at block 75,013,548 (10:04:45 UTC), proxy still on v9.3.1, with
`obn-project/scripts/governance/v932_lock_state_read.js`. Result:
`v932-lock-state-read-2026-12-25.json`.

| Check | Result |
| --- | --- |
| In each of the 11 pools, the positions read add up to the pool's total (J1, and nothing staked is outside what was read) | holds, 348 positions read |
| The pool totals add up to `globalTotalStaked` (212,199,815.53 OBN) | holds |
| No lock is above its balance (J2, for every position read) | holds |
| Every locked position is its pool's nonprofit wallet, locked in full (J3) | holds: 11 locked positions, the 11 nonprofit wallets, each 1,000,000 staked and 1,000,000 locked |
| Every lock ever set appears in the `LockedAmountSet` history and is accounted for | **not run**: no public endpoint served logs from the proxy's first blocks |

The analytics index is used for candidate wallets only. On this day it was one position short
(a wallet that staked in pool 8 after the index's last block); the first check failed until
the script also read the `Deposit` events after that block. That is the check working, and it
is why the earlier statement in the records, that no ordinary wallet is locked "among the
indexed wallets", was weaker than this one.

**What the unrun check leaves open.** A wallet with no stake and a leftover lock would not
show in a read of staked positions. On v9.3.1 a lock cannot exceed its balance when set and is
lowered with every withdrawal, so such a leftover would have to come from older code. If one
existed, J2 would fail for that wallet and the consequences on v9.3.2 would be: a later stake
by that wallet in that pool could be partly unwithdrawable until the owner forces an exit, and
that wallet could not take part in a seeding or a migration (both revert at 312 or 352). It
would not let anyone move an ordinary stake, because that still needs `L = A > 0` at the pool's
wallet. The check should be run with an archive endpoint before the upgrade is scheduled.

**The 11 locked positions.** That each is its nonprofit's real starter stake (and not a
staker's own position turned into one, case (a)) rests on the registry of nonprofit wallets
and on `assertNonprofitPositions` in `scripts/governance/v932_release.js`, which compares each
pool's wallet with the registry. Their funding history was not re-read for this record.

## What this does not claim

- **A different implementation.** The owner can install any code after the Timelock's 24
  hours. No property of v9.3.2 binds its successor. Property 5 holds against the owner only as
  long as v9.3.2 is the code, and rests otherwise on the Safe's signers and the delay, as it
  does today.
- **The owner's other powers.** `forceExitUserToSelf` with `false` forfeits a position's
  pending reward. The pending reward of a starter stake moves with it. The 10% share of every
  reward goes to whichever wallet is `C(pid)` when it is paid (623 to 625).
- **Liveness.** A call that reverts keeps J1 to J3. Whether every approved procedure can
  always be completed is a separate question, covered by the procedure tests and rehearsals.
- **The compiler.** The argument is about the source. That the bytecode does what the source
  says rests on the tests, the randomized campaign and the rehearsals, which ran the bytecode.
- **The token.** It assumes the OBN token, as deployed, makes no call to the sender or
  recipient of a transfer or a mint. Every function that writes `A` or `L` is `nonReentrant`.
- **Between the check and the upgrade.** The starting state is a reading at one block. On
  v9.3.1 only the Safe (as fund operator) and the Timelock can create case (a); no nonprofit
  and no outsider can. The reading must be repeated when the upgrade is scheduled and again
  immediately before it is executed, with no wallet change or lock by the Safe in between.

## How to refute it

Any one of these is a counter-example:

1. A state-changing function that is not in the table, or a write to one of the four
   variables at a line that is not listed.
2. A state in which J1 to J3 hold and one call, by any account, after which one of them does
   not.
3. A sequence of calls on v9.3.2, from a state like today's mainnet, after which a wallet
   that never called `withdraw` or `adjustStakes` holds fewer tokens of an ordinary position
   than it staked and has not received the difference.
4. A lock on a position other than a pool's own nonprofit wallet, reached on v9.3.2.
