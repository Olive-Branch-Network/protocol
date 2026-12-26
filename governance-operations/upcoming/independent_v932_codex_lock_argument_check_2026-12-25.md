# Independent check of the v9.3.2 lock argument

25 December 2026 · staking-v932-multipool · source c2318b136

**Verdict on the argument — unsound as written.** The saved reconciliation does not independently establish the induction base. The third headline claim also omits the restriction to ordinary stake. These are defects in the argument. I observed no violation of J1–J3 in the local sample. This is not a release verdict.

The first artifact check returned the required Keccak-256
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`.
I compared the full Git source to the local file and compiler input, traversed the compiler syntax tree for direct writes, compared the ABI and table, reviewed the argument and reader, and recalculated the saved JSON aggregates. Lines below refer to StakingPoolsV932.sol unless otherwise stated.

## A. Write inventory — correct for direct writes, not checked for arbitrary indirect writes

The syntax tree reproduces the following inventory. Line 215 initializes two fields with one push.

| State | Lines |
|---|---|
| A | 321, 339, 554, 824, 896 |
| L | 353, 577, 739, 906 |
| C | 215, 244, 284, 361 |
| T | 215, 555, 825, 897 |

The two named shared modules use their own namespace pointers. I found no direct reference assigning these staking fields there. The operator declaration at 990 does not establish its value. I did not prove absence of arbitrary storage aliasing across inherited or delegated code.

## B. Function inventory — correct

Filtering out pure and view functions yielded 29 of 86 ABI functions. I extracted and deduplicated the names in the table's first column and compared both sets. There were 29 distinct names, no omissions and no extras. The table groups several names per row. upgradeToAndCall is counted but explicitly outside the preservation argument.

## C. Every row for every caller and argument — not checked

The transition arithmetic in the sampled paths is consistent with J1–J3. Ordinary credits raise A and T equally. For a new seed, J2 and zero A imply zero initial L. A nonzero lock under J3 leaves no unlocked amount. A withdrawal or owner exit reduces A and T together. Migration preserves T and transfers an equal amount and lock to the designated replacement. The old lock is cleared by the hook at 319 and 739. The empty-wallet update at 283 and empty-pool removal at 237 rely on nonnegative balances. A new pool also needs fresh mapping entries, a premise about unused identifiers beyond J1–J3 for existing pools.

The claims row should say “no change to A, L, C or T.” Its statement “write userRewardDebt only” is too broad. For example, _bookClaim calls _accruePool and _bookSlices at 862–867, and auto-claim has separate monthly bookkeeping. This wording does not by itself invalidate preservation of the four fields.

A completed call and an intermediate write are different boundaries. For repeated pool IDs the induction must apply after each completed entry, with reverted transactions discarded. The test samples repeated entries. I did not verify all roles, aliases, external calls, or every input combination.

## D. Inferences — incorrect as stated

1. **Lock increases.** The two identified increase sites are 353 and 577. The Safe identity additionally relies on the operator value, and the no-prior-lock conclusion relies on J2. Say “while its balance remains positive” to delimit the lifetime of an existing position.
2. **Origin.** J3 classifies the present position. It does not encode the payer or funding history. Preservation of legitimate origin needs a separate base premise for each initial seed, followed by tracking fresh funding and migrations. Registry identity and a standard amount are evidence of present configuration only.
3. **Ordinary principal.** The transfer instructions at 833 and 910 name the sender and exiting user respectively. Delivery of the full amount assumes token semantics. The statement about a wallet becoming C also relies on the zero-total removal case at 237–244. J3 alone does not say every current charity with positive A has positive L. Its implication runs from positive L.
4. **Rewards.** J1–J3 contain no reward debt, accumulator or mint information. The recipient argument separately needs booking, payout routing and token behavior. The conclusion concerns the staker share and is subject to the stated false-flag forfeiture. I did not prove reward arithmetic.
5. **Exceptions.** The third headline claim quantifies over any position movable without its wallet's consent. That includes a legitimate new starter stake under the document's own definition. Normal operator seeding and authorized migration are expressly supported at 516–526 and 301–361, and exercised by the new test. Restrict the sentence to positions of ordinary origin. Also distinguish time intervals from implementations. “Before activation or during an interval running other code” describes the boundary. Identifying all such code as V931 needs independent implementation history. The exclusivity claim for ordinary positions remains unverified.

## E. Starting state — incorrect as an unconditional completeness claim

I parsed the saved snapshot for block 75,013,548, timestamp 2026-12-25T10:04:45Z. All 11 recorded per-pool sums match their recorded totals. Exact integer addition gives 212,199,815.5298997 OBN, matching the saved global value. The positive-position counts sum to 348. The file reports 348 candidate pairs, 11 locks and a balance and lock of 1,000,000 OBN for each listed charity. These are aggregate checks. Individual responses are absent from the JSON. I did not replay the RPC calls.

Let S be the sum for distinct observed pairs in a pool and U the sum for omitted pairs. The reader checks S = T. To deduce U = 0 by subtraction requires T = S + U, precisely J1. If J1 is independently known, nonnegativity makes this an effective completeness check for positive balances. Otherwise the comparison shows agreement with a stored counter. Agreement with a second global counter does not enumerate the underlying mapping. Independently establish the historical accounting invariant or completeness of the candidate population before treating this as proof of J1. The sum also assumes one entry per numeric pool and address. The reader deduplicates strings, so canonical numeric pool identifiers are a data assumption.

The reader pins multicalls to a block number, collects index pairs, pool wallets and later depositors, and optionally includes historical lock pairs. Lines 153–177 check sums and lock predicates on those candidates. “Not run” is expressly accepted in passed. The saved true flag therefore does not mean all checks ran. The script records owner, operator and version without validating expected values. It does not independently authenticate the registry, standard funding amount or payer history.

**Missing history.** Even assuming J1, an omitted zero-balance position contributes nothing to the sum. A positive residual lock there would contradict both J2 and J3. The induction then has no base for that state. I did not verify the claimed downstream consequences or the assertion that only earlier implementations could have produced it. The cited lines 312 and 352 are migration checks. Neither is on the seed path. They cannot justify the stated seeding conclusion. This is a citation and proof gap, not an observed residual lock.

An archive run would expand the candidate set. Its coverage still depends on index.startBlock reaching the first relevant block, complete log delivery and event emission for historical lock writes. Finding the currently observed locks in the returned events does not certify all intervening logs. No archive run was performed.

## F. Exclusions and dependencies — incorrect as a complete list

Add explicit premises for independent population coverage or prior J1, canonical unique pairs, historical lock-event coverage, authentic initial seed provenance, fresh unused pool entries, correct operator identity and stable implementation for each induction interval. For actual payment, require transfers and mints to credit the intended amount and recipient. Absence of callbacks alone does not imply payment. State that the invariants apply at completed operation boundaries. Re-establish the base after every interval running other code. The record already acknowledges some of these issues in its narrative but does not discharge them.

## Executable sample and limits

IndependentV932CodexLockArgument.test.js passed one local Hardhat test with 50 checked transitions. It used two pools, ten tracked addresses, four pool creation and seeding steps, 40 deterministic generated operations with seed 75013548, one migration, one shutdown and two deposit/owner-exit pairs. It recomputed J1–J3 over the fixture after each step and compared principal to a separate ledger. It checked proxy-to-user token transfer amounts for ordinary withdrawals, same-pool exit/re-entry and owner exits with both reward flags. It also checked global principal and coverage. The fixture models only legitimate seeded charity positions.

I used one no-compile, non-forked Hardhat process with dotenv loading disabled. No public RPC or transaction, artifact writes, contract edits or release actions. This is a bounded functional sample. It excludes adversarial call-sequence discovery, exhaustive all-role testing and exploit reproductions. No failing local trace was observed. The verdict rests on the logical and evidentiary gaps above, independent of the passing sample.
