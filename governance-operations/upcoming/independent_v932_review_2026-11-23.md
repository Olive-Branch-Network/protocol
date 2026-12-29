# Second independent review: staking v9.3.2 + Lens and the claim worker (23 November 2026)

A separate Claude session reviewed the revised draft against
`v932-review-request-2026-11-23.md`, working only on local Hardhat chains. It was told to
treat the author's tests and claims as claims to verify, and it made no changes to the
repositories. This file records its findings and what was done about each. It is an
engineering review, not a formal audit.

## Verdict

No critical or high finding. One medium and five low findings, none needing a redesign.
Contracts: conditional go, the conditions being the items marked "before deploying" below.
Claim worker: go to deploy ahead of the upgrade.

## Findings and dispositions

| | Finding | Disposition |
|---|---|---|
| M1 | A staked-pool record wrongly marked complete could not be repaired (`syncStakedPools` skipped complete records), and the assumption behind "first stake marks complete" (`activePoolCount == 0` means no balance anywhere) was only checked for indexed wallets. Effect if it ever happened: the Lens and the worker would miss a pool; funds and manual claims unaffected. | Fixed both ways. `syncStakedPools` now always rewrites a record from balances, so anyone can repair one. The fork rehearsal now proves the indexed wallets hold every stake (per pool, their balances sum to the pool total, and the grand total equals `globalTotalStaked`) and that `activePoolCount` matches each wallet's staked pools. |
| L1 | After a rollback to v9.3.1 and a return to v9.3.2, the recorded upgrade month was stale, so a pool v9.3.1 auto-claimed that month could be auto-claimed again. | Fixed. The upgrade month is now re-recorded whenever the activation runs, and a new owner-only `recordAutoClaimUpgradeMonth()` is included in the Timelock batch that returns to this code. Tested. Runbook updated. |
| L2 | "At most 200 pools per claim-all" was a repeat-claim figure, not a worst case. First-ever claims on untouched pools cost about 142,000 gas per pool (about 118 fit), and about 190,000 when the nonprofit wallets have delegated votes (about 88 fit). | Runbook corrected: a claim-all should estimate gas and split, or use a fixed ceiling of 80 pools. |
| L3 | The post-upgrade script sent 50 wallets per sync call, which stops fitting in a transaction at about 130 pools. | Fixed. The script sizes sync calls from the pool count (about 8M gas per call). |
| L4 | The worker accepted an `AUTOCLAIM_LIST_FROM_BLOCK` earlier than the upgrade, which would silently drop opt-ins made in between. | Fixed. The worker and its readiness check refuse a block at which the proxy did not yet report 9.3.2. |
| L5 | After a period on v9.3.1, a wallet could be listed twice, or stay listed with consent off. | Fixed. Listing is now idempotent, and `registerAutoClaimWallets` brings any wallet's listing in line with its consent, adding or removing. Tested. |

Informational points, all addressed: the worker now stops if the staking version changes
during a run, before reserving anything further; it reads the opted-in list at the chain
head, so it does not fail while the upgrade block is still unfinalized; the runbook's
precondition wording was corrected; a dead constant was removed. The reviewer confirmed
that `AssemblyDependencyGuardAudit.test.cjs` fails for a reason unrelated to this release
(it pins the governance implementation that has since been replaced).

## What the reviewer verified independently

- Both ERC-7201 namespace constants and the `initializeV932()` selector `0x4b4ed284`.
- Storage: all 35 regular entries identical between v9.3.1 and v9.3.2; across a real upgrade
  only the version string's slot changed; OpenZeppelin validation passes.
- Payout equivalence: a randomized differential of 180 actions per branch after 40 shared
  ones, including 1-wei stakes, a nonprofit staking in its own pool, duplicate pool ids,
  forced exits and consent toggles. Transfers, events, reverts and final state matched.
- No reentrancy or accounting gap from minting totals at the end of a multi-pool claim.
- Monthly words: 90 random calls over 9 months (1,089 claim events) across the upgrade month
  and the 239/240 boundary; no pool claimed twice in a month on the normal path.
- Opted-in list: a 400-step model check with hostile input; no duplicates, no listed wallet
  with consent off, no lost wallet.
- Staked-pool record: a 320-step model check at 300 pools, both words, with open syncs and
  bootstrap migration; the record matched balances throughout; no path crosses zero without
  a hook; sync cannot be raced.
- Gas at 300 pools: worst 50-pool auto-claim 9,933,337 (about 59% of Base's cap); first stake
  into pool 240 or higher 384,075.
- Lens reads correct with no record, an incomplete record and a complete one.
- October findings: F1 fixed (contract cap 50, worker bounds each call by its gas budget);
  F2 fixed for the monthly limit, with L1 as the residual, now closed.
- The worker: only the two exact version strings are accepted; a job with 33 to 50 pools on
  9.3.1 stops before any external call; journal keys and idempotency are unchanged.

## What it took on trust

Everything that needs mainnet or a fork: the 208-staker comparison, the Lens baseline
matching live bytecode, real paymaster and bundler behaviour, and the worker's simulated
December plan. The v9.4 Seed logic was out of scope.

## Conditions it set, and their status

Before deploying the implementation:
1. Close M1. Done, by both the code change and the census.
2. Fix or document L1. Fixed and documented.
3. Correct the claim-all guidance and the script batch size. Done.

For the worker:
1. Hold `AUTOCLAIM_MAX_POOLS_PER_CALL=32` until an operation with more than 32 pools has gone
   through the real paymaster and bundler. In the runbook, Step 7.
2. Add the L4 validation. Done.

The fixes themselves have been tested by the author but not re-reviewed independently.
