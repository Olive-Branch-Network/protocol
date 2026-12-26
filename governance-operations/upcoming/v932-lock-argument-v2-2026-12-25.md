# Staking v9.3.2: which stake the owner can move (second version)

25 December 2026. Written by Claude (Claude Code session), the author of the v9.3.2 changes
and of the first version (`v932-lock-argument-2026-12-25.md`, kept unchanged). Codex checked
the first version and judged it unsound as written
(`independent_v932_codex_lock_argument_check_2026-12-25.md`). This version replaces it.
**It has not been checked by anyone but its author.**

Build: `OBNStakingPoolsV932` at commit `c2318b136`, runtime hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`. Line numbers are in
`obn-project/contracts/StakingPoolsV932.sol` at that commit. No contract was changed.

## What changed from the first version, and why

| Codex's objection | Accepted? | What this version does |
| --- | --- | --- |
| The completeness of the starting state was argued in a circle: "the positions read add up to the pool total" shows nothing is missing only if the total is already known to be right. | Yes | The main result no longer needs a complete starting state, a correct pool total, or any fact about another position (Theorem 1). The reconciliation is kept as a consistency reading and is labelled as one. |
| The lock-event history was not read, so the induction had no base. | Yes, for the first version | No induction over the whole state is used any more. What the unread history still leaves open is listed under "Outstanding evidence". |
| The third headline claim covered every movable position, which includes real starter stakes. | Yes | Restated for positions of ordinary origin (Theorem 3). |
| The three conditions describe present accounting, not who paid for the first starter stakes. | Yes | Origin is a separate premise (E3), not established here. |
| Premises were left implicit. | Yes | Listed and numbered below; each result names the ones it uses. |
| The claims row said "write `userRewardDebt` only"; rewards do not follow from the three conditions. | Yes | The table speaks only of the four variables. The statement on rewards is separate, covers recipients only, and says so. |
| The consequence given for a leftover lock cited lines 312 and 352, which are not on the seeding path. | Yes: the first version was wrong | Seeding a wallet that carries a leftover lock does **not** revert. Corrected under "A leftover lock". |
| The reading script reported "passed" with a check not run, did not check the owner or operator, saved no individual values and compared pool ids as text. | Yes | New script `v932_base_state_check.js`; the first script and its result stay as they were. |

## Notation

For a pool `pid` and a wallet `w`: `A` is `userAmount[pid][w]` (the stake), `L` is
`lockedAmount[pid][w]` (the lock), `C(pid)` is `poolInfo[pid].charityWallet` (the pool's own
wallet), `T(pid)` is `poolInfo[pid].totalStaked`.

A position is **movable** when `migrateBootstrap` can act on it: `w = C(pid)` and
`L = A > 0` (lines 303, 307, 312). "Boundary" means the state between two completed calls to
the proxy. A reverted call changes nothing.

## Premises

About the code:

- **P1. Source and bytecode.** The proxy runs the build named above, and that bytecode does
  what the source says. Evidence: two independent compilations reproduce the hash; the tests,
  the randomized campaign, the fork rehearsal and the testnet pilot ran the bytecode. Not
  proved.
- **P2. Write inventory.** `A`, `L`, `C` and `T` are written at these lines and nowhere else:
  `A` 321, 339, 554, 824, 896; `L` 353, 577, 739, 906; `C` 215, 244, 284, 361; `T` 215, 555,
  825, 897. Evidence: Codex reproduced the list from the compiler's syntax tree. The four
  variables are ordinary storage (slots 5, 6 and 12 of the compiler's layout). The 28 source
  files of the build contain no `sstore`; inline slot access appears only for the fixed
  ERC-7201 and ERC-1967 locations and for elements of the checkpoint arrays; `delegatecall`
  appears only in the inherited upgrade path. That no such location collides with a mapping
  entry is the usual assumption about Keccak-256, not something shown here.
- **P3. One call at a time.** While a call runs, the proxy calls only the staking token
  (660, 693, 701, 833, 910, the mints at 625 to 640) and, in `sweep`, a token the owner names
  (269). The staking token as deployed is assumed not to call back into the proxy or the
  Timelock. Every function that writes `A` or `L` is `nonReentrant`. `sweep` writes none of
  the four variables, so a call made from inside it is an ordinary call at a boundary.
- **P4. Token delivery.** A transfer of `n` OBN to `w` by the proxy credits `w` with `n`.
  Needed only to turn "a transfer to `w` is issued" into "`w` receives it".
- **P5. This implementation.** Every result is about an interval during which this build is
  the proxy's implementation. Nothing here binds other code, before or after.

About mainnet state (see "Readings"):

- **E1.** The fund operator is the Operator Safe.
- **E2.** The positions at the pools' own wallets and at the treasury are as read.
- **E3. Origin of the eleven starter stakes.** Each was paid in by the protocol and not by the
  nonprofit wallet that holds it. **Not established here.**
- **E4. Unused pool ids are clean.** For `pid >= poolLength`, `A` and `L` are zero for every
  wallet. v9.3.2 keeps this true (every write is behind a `pid < poolInfo.length` check:
  297, 487, 497, 510, 522, 647, 679, 800, 879). For earlier code it is assumed. It can be
  replaced by a reading of the one wallet before a new pool is seeded.

## Lemma 1: a lock never rises on a held stake

*Uses P1 to P3.* For any `pid`, any `w` and any call: if `A > 0` when the call starts, then
`L` when it ends is not above `L` when it started.

`L` is written at four lines. Line 739 lowers it and line 906 sets it to zero. Line 353 writes
the lock of `newNonprofit`, and is reached only after line 304 has required
`userAmount[pid][newNonprofit] == 0`; nothing in the call writes that value before line 304,
so it was zero when the call started. Line 577 is reached only with the lock flag set. The
flag is `false` at every call site (490, 500, 513, 793) except 526 in `charityFundBootstrap`,
where lines 524 and 525 have required that the beneficiary is `C(pid)` and that its stake is
zero (471 to 479), again before any write. In both cases the hypothesis `A > 0` is false.

## Theorem 1: an unlocked stake cannot be moved or locked

*Uses P1 to P3 and P5; P4 for the last sentence. Uses no fact about any other position, about
the pool's total, about how the state came to be, or about who holds which role.*

Take a position with `A > 0` and `L = 0` at a boundary while this build is the code. Until
`A` next reaches zero:

1. `L` stays 0, by Lemma 1 applied to each call in turn.
2. `A` is lowered at three lines only: 321, 824 and 896. Line 321 is reached only after
   lines 307 and 312 have required `A > 0` and `L = A` for this position, which is false. At
   824 the position's wallet is the caller, and line 833 issues a transfer of the same amount
   to it. At 896 the whole stake is removed, and line 910 issues a transfer of the whole
   stake to the position's wallet.

So the stake of an unlocked position leaves it only by its wallet's own withdrawal or by a
forced exit that sends all of it to that wallet. It is never moved to another wallet and never
locked. By P4 the wallet receives it.

What a staker can check alone: `lockedAmount(pid, wallet)` returns 0.

## Theorem 2: what can be moved is one position per pool

*Uses P1, P2, P5.* At any boundary the movable positions are among `(pid, C(pid))`: at most
one per pool, each read with two calls. No list of stakers is needed to find them.

## Theorem 3: how a position can be movable

*Uses P1 to P3 and P5.* If a position is movable at a boundary, then one of these holds:

- **(I) inherited.** It carried a lock when the current interval of this build began.
- **(II) seeded here.** Since its stake was last zero, all of it arrived in one call:
  `charityFundBootstrap`, in which the tokens are taken from the caller (660) and the caller
  is `charityFundOperator` (521); or `migrateBootstrap`, from a position that was itself
  movable.

Reason. A movable position has `L = A > 0`. If its stake has been positive since the interval
began, Lemma 1 gives a lock at least as large at the start: case (I). Otherwise take the call
that raised its stake from zero; the stake has been positive since, so by Lemma 1 the lock was
positive right after that call. If the lock was already positive before that call (a leftover
lock on an empty position), the position cannot be movable later: seeding gives
`L = leftover + amount > A`, a migration into it reverts at 352, an ordinary deposit is refused
when the wallet is `C(pid)` (479), and a wallet that holds a stake cannot become `C(pid)`
(283, 304; the one exception is the treasury at 244, the protocol's own wallet, read under E2);
nothing lowers the lock to exactly `A` afterwards (739 acts only when the stake
falls, and a stake at or below its lock cannot be withdrawn). So the lock was zero before that
call and positive after it, and by P2 the call reached 577 or 353: case (II). After it nothing
is added: deposits to `C(pid)` are refused (479), and the wallet stops being `C(pid)` only
with an empty position (283), by moving the whole position out (361), or by `removePool`,
after which the pool takes no deposits (239, 488, 498, 511, 523, 648, 791).

**Which inherited positions can ever be moved.** A wallet becomes a pool's own wallet at four
lines: 284 and 361, both only with no stake in that pool (283, 304); 215, for a new pool id;
244, where the wallet is the treasury. So an inherited position can be moved only if, when the
interval began, it was at `C(pid)` of an existing pool, at the treasury, or in an unused pool
id (excluded by E4). The first two are read directly (E2).

**Restated third claim.** While this build is the code, a stake can be moved without its
wallet's consent only if it is (II) a stake the fund operator paid in as a starter stake, or
(I) a position that already carried a lock, at a pool's own wallet, when this build's interval
began. Whether a position of kind (I) is a real starter stake or somebody's own money cannot
be told by the contract: it is a fact about history (E3). Each time other code has run (before
activation, and during any rollback, whatever that code is), kind (I) has to be read again.

## Rewards

Not derived from the above, and about recipients only; the amounts are not covered.
Every payment of the staker's share names the position's own wallet: 661 and 702
(the beneficiary of a deposit), 834 (the caller of a withdrawal), 853 to 854 and 980 to 982
(claims), 195 and 199 (auto-claim, for the wallet the executor names, which must have opted
in), 913 (forced exit with `true`). A forced exit with `false` pays the pending reward to
nobody. The pending reward of a starter stake moves with it (337 to 348). The 10% share goes
to whichever wallet is `C(pid)` when it is paid (623 to 625).

## Readings

Base mainnet, block 75,015,461 (25 December 2026, 10:11:07 UTC), proxy on v9.3.1, read-only,
with `obn-project/scripts/governance/v932_base_state_check.js`. Result, with every individual
value: `v932-base-state-check-2026-12-25.json`.

| Reading | Result | What it supports |
| --- | --- | --- |
| Owner is the Timelock, fund operator is the Operator Safe, staking token is OBN | as expected | E1 |
| Each of the 11 pools' own wallets: stake and lock | 1,000,000 and 1,000,000 in every pool | E2: these are all the positions that can be moved today |
| Treasury's stake and lock in each pool | zero in all 11 | E2 |
| A ledger built only from `Deposit` and `Withdraw` events, against `userAmount`, for 348 (pool, wallet) pairs | equal for every pair | consistency |
| Positions read add up to each pool's total; totals add up to the global total | equal | consistency |
| OBN held by the proxy according to the token contract, against the global total | 212,199,815.5298997 and 212,199,815.5298997: surplus 0 | consistency, from a second contract |
| Locks among the 359 positions read | 11, all at pools' own wallets; none above its balance | consistency |

**What the consistency readings are and are not.** Four ledgers agree: the positions read,
the pool totals, the global total, and the token contract's balance for the proxy. A position
missing from the first would have to be missing from all the others too, including the token
balance, which the staking contract does not keep. That is evidence that no stake is outside
what was read. It is not a proof: a proof needs every past implementation to have kept these
ledgers in step, or a replay of the proxy's whole history. Theorems 1 to 3 do not depend on it.
It matters for one statement only: that no staker today carries a lock left by earlier code
(a frozen stake, which v9.3.2 could neither create nor raise).

## A leftover lock

A wallet with no stake and a positive lock in some pool could exist only if earlier code left
it. None is among the 359 positions read. If one existed, on v9.3.2:

- it cannot make any ordinary stake movable (Theorem 3);
- an ordinary stake that wallet makes later in that pool is frozen up to the leftover amount
  until the owner forces an exit, which pays the wallet;
- a migration into that wallet reverts at 352;
- **seeding that wallet as a pool's own wallet succeeds and leaves `L` above `A`.** That
  starter stake could then not be moved (312), and the only call that clears it is a forced
  exit, which pays the starter stake to the nonprofit wallet. The first version said the
  seeding would revert; that was wrong.

The guard is a reading, not the contract: the lock of the wallet must be zero before it is
seeded. The portal's onboarding check already refuses a wallet with any stake or lock in the
pool; a new pool id is clean under E4.

## Outstanding evidence

| What | Needed for | How |
| --- | --- | --- |
| Who paid each deposit to the 11 pools' own wallets, and that none of them ever withdrew | E3 | the script with an archive endpoint (`seedHistory`), or the 11 seeding transactions looked up by hand |
| Every (pool, wallet) that ever had a `LockedAmountSet` event carries no lock now, except the 11 | "no leftover lock anywhere"; not needed for Theorems 1 to 3 | the script with an archive endpoint (`lockHistory`). It trusts the endpoint to return every log, and earlier code to have emitted the event on every lock write |
| The implementations the proxy has pointed at, and every change of a pool's wallet | context for E3 and E4 | the script with an archive endpoint (`codeHistory`, `walletHistory`) |
| The deployed staking token makes no callback and delivers transfers in full | P3, P4 | compare the token's deployed code with `OBNToken.sol`; not done here |
| A check of this document by someone other than its author | everything | |
| The readings repeated when the upgrade is scheduled and again just before it is executed | E1, E2 at the moment that matters | the script; no archive endpoint needed for these |

## What this does not claim

- Nothing about a different implementation. The owner can install any code after the
  Timelock's 24 hours; these results stop there (P5).
- Nothing about amounts of rewards, about gas, or about whether every approved procedure can
  always be completed.
- Nothing about `adjustStakes` being equivalent to single calls. That rests on tests and the
  randomized campaign, which are samples.
- Not that the eleven locked positions are real starter stakes (E3).
- Not that the stored totals are right (see "Readings").

## How to refute it

1. A write to `A`, `L`, `C` or `T` that is not in P2, or a call path that reaches line 577 or
   353 for a wallet whose stake was positive when the call started (against Lemma 1).
2. On a local chain running this build: a position with a stake and no lock, and any sequence
   of calls by any accounts after which its stake is lower and its wallet neither sent a
   withdrawal nor was sent the difference (against Theorem 1).
3. A movable position, reached on this build from a state with no lock anywhere, whose tokens
   were not all paid in through `charityFundBootstrap` (against Theorem 3).
4. A premise this document uses without listing it.
