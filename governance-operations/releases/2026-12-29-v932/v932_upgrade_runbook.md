# OBN — v9.3.2 Upgrade: Cheaper Claims and On-Chain Records (Staking + Lens)

Status (27 December 2026, revision r9): draft, not released; mainnet status HOLD. **The contract changed after the audit of
23 December**: several pools in one transaction (`adjustStakes`), the wallet-change rules and
the phase bound, on 24 and 25 December, and the removal of five entry points when the owner
reopened the build on 25 December (`v932-changes-after-audit-2026-12-24.md`, section 5). **The
build to release is 22,557 bytes with compiled runtime hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`.**
See Evidence for the scope of the runs on this build. The independent reopened verification
recorded insufficient assurance (`independent_v932_codex_verification_reopen_2026-12-25.md`).
The fork rehearsal at Base block 75,099,926 covered the reviewed tooling commit
`f0f3147f`. It exercised both rollback paths and compared state for 214 wallets,
including 208 stakers. Payout transactions were sampled for eight wallets. The
read-only entry scripts still need live preflight checks. No signer or paymaster
approval follows from the fork tests. The archive's one wallet change (pool 5, block
38,401,985) is bound to its Timelock operation `0x86ccf8e9…46fd`, and its reward debt and
every position's principal, lock and reward debt at block 75,099,926 are reconciled from two
providers, by `reconcile-archive.cjs` of the Step 6 tools; it replaces the supplemental
`reconcile.cjs`, which compared the owner between two snapshots only.
Auto-claim is paused for the upgrade and switched back on right after Step 5 (Step 7).
The build frozen that morning (23,674 bytes, `0x302ed547…0ff17b`) was reviewed in four
separate sessions on 25 December (`independent_v932_security_review_2026-12-25.md`),
rehearsed on a mainnet fork and run on the pilot (`v932-sepolia-pilot-2026-12-25.md`); it is
not the build to release. Codex verified the build's identity, storage layout, selectors and input handling in a conversation of its own that day and found no failed property, but left the security properties unestablished (`independent_v932_codex_verification_2026-12-25.md`); the owner has since decided that the reviewing is done by Claude and Codex, with no outside auditor. Everything below that
speaks of the audit, the November reviews or the Sepolia pilot is about the earlier build
(23,283 bytes, `0xad89429b…15dc63`), unless it says otherwise.

Revision r3 (26 December 2026) folds in two read-only audits of the execution plan (the
runbook and its tools; the Timelock, the Safe and signing) and the owner's decisions of that
day: one log source is enough for Step 6; no portal freeze, because the owner approves every
new pool and the Safe signs every wallet change and closure; the paymaster policy is not a
release gate (the owner sets it in CDP); auto-claim goes back on right after the upgrade,
switched by Claude on the owner's go; the 9.3.2 sources are published by a separate commit on
the public `main`. New read-only checks: the Safe and its second control path
(`check-safe.cjs`), the Timelock queue (`check-queue.cjs`) and the Safe transaction hash each
signer compares on the device (`safe-tx-hash.cjs`). Steps 1 to 5 run in fail-closed blocks.
`CHANGES-r3.md`, beside this file, lists every audit item and what became of it.

Revision r4 (26 December 2026) folds in the audit that walked r3 on a Base mainnet fork the
same day. Step 2 is split: 2a deploys only and saves its output, 2b verifies both
implementations on BaseScan with the two reviewed compiler inputs and nothing else, and 5c
checks the proxy pages after the upgrade (owner's standing rule: every new contract and
implementation is verified on BaseScan). The release checkout holds no `.env`; a checkout
check refuses to go on when one is there. Everything is compiled once before release day, and
every `hardhat run` uses `--no-compile`. New blocks record each Safe execution from its
receipt, check the Safe before the second signature, and keep 3d from judging the queue before
the schedule is final. Every evidence file gets a new name per run. Nothing in the contract
changed. `CHANGES-r4.md`, beside this file, lists every finding and where r4 answers it.

Revision r5 (26 December 2026) folds in the review of r4. The second signature waits until
the Safe Transaction Service shows exactly our proposal at the Safe's nonce, not executed,
confirmed only by owners of the Safe (`check-safe.cjs --require-safe-tx`); the Safe's three
owners and its empty guard are pinned and checked. `safe-tx-hash.cjs` shows a hash only when
every check passed, refuses a Transaction Builder operation other than a plain call, and
computes its evidence again from the implementation addresses, never from stored calls. 2a
records the deployer and its nonce before it sends anything, so an interrupted deployment
can be told apart from one that never started. 3b refuses to schedule until both
implementations are verified on BaseScan (evidence of 2b, or the page checklist record). A
BaseScan submission is sent once and never again after a lost answer. The tool hash check is
the first block after the session block. Schedule and activation blocks are read from the
record files instead of being retyped. Nothing in the contract changed. `CHANGES-r5.md`,
beside this file, lists every finding and where r5 answers it.

Revision r6 (26 December 2026) folds in the two reviews of r5 and the fork walk of r5. Only
this text changed: the tools are the r5 tools, file for file, with the same `SHA256SUMS`
digest. The key test and every block from the checkout check on that runs a release tool or
Hardhat now calls `Assert-Tools` before it reads a key or runs anything; the session block
defines it and the tool hash check arms it for this console and this `OBN_TOOLS` folder. 3b
schedules only the pair of addresses that the selected deployment record holds. A deployer
nonce that has not moved is reported as "no transaction visible" and must be read twice
before 2a is run again. The analytics file of 5b is a list of candidates; the check itself
proves it complete. `CHANGES-r6.md`, beside this file, lists every finding of the three
reports and what r6 does with it.

Revision r7 (26 December 2026) answers the independent check of the r6 changes. The tools
are still the r5 tools, with the same digest. One block is new: the BaseScan verification of
an unused implementation, which r6 gave as a loose command. Step 4's message now says that
the run has cleared `EXECUTE_HASH_FILE`. The rest is wording: the cases of a half-finished
deployment, about 20 minutes to finality in Step 6 as in 3d, and where `Assert-Tools`
stands. `CHANGES-r7.md`, beside this file, lists every point of that check and what r7 does
with it.

Revision r9 (27 December 2026) answers the check of the change from r7 to r8, which found
B3 and B8 closed and three sentences of r8 wrong. The tools are still the r5 tools, with the
same digest, and no block changed but one comment. The stop for a deployer transaction that
is not a run of 2a is whole again; a lost staking deployment is found by accounting for
every nonce, not at a fixed nonce; and a schedule or execution record is written a second
time after finality, by the record block itself. `CHANGES-r9.md`, beside this file, lists
every point.

Revision r8 (27 December 2026) answers the second review of the change from r5 to r7. The
tools are still the r5 tools, with the same digest. `Assert-Tools` compares the checked
folder character for character. An unused implementation gets the same browser look as the
scheduled pair. The rest is wording: the cases of a half-finished deployment, the record of a
transaction whose block changed before finality, and the values that Step 1's output is
compared with. `CHANGES-r8.md`, beside this file, lists every point and what r8 does with it.

Before that (23 December 2026): audited on 23 December 2026 with everything
its release touches (`independent_v932_audit_2026-12-23.md`): no critical, high or medium
finding in the contract, the staking bytecode unchanged, and this runbook brought in line
with what changed in December (only the Safe executes Timelock operations, the nonprofit
portal, the analytics repository). Before that, reviewed independently four times: 5 October (NO-GO,
answered), 23 November (no critical or high findings; one medium and five low, fixed), a
re-review of those fixes the same day (fixes correct; rollback procedure wrong, corrected
with a contract change), and a third look at that change (contract: go, no findings above
low). See `independent_v932_review_2026-11-23.md` and
`independent_v932_rereview_2026-11-23.md`. Those November results apply to the earlier
bytecode. Confirm current deployment and scheduling state independently.

Release order: the governance release (OliveAssembly + AnnualGovernanceV2) is already live.
This release is next. v9.4 comes later, after the protocol reaches about 300 nonprofit
pools, so v9.3.2 is built to carry that many pools on its own.

## What changes

One Timelock operation with two calls, executed atomically:

1. Lens proxy `0x2ae4df523040c0245a6F84342E4B06850c5bdb9b`:
   `upgradeToAndCall(<Lens impl>, 0x)`
2. Staking proxy `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2`:
   `upgradeToAndCall(<V9.3.2 impl>, initializeV932())`

The order is no longer a safety requirement. v9.3.2 keeps `charityAccrued()` (it always
returns 0), so the current Lens also works against it. Both calls stay in one batch so the
new Lens reads arrive with the contract they read from.

After the batch, two open follow-up calls fill the new on-chain records for wallets that
were already staked or opted in (Step 6). They need no Timelock or Safe.

**Staking v9.3.2** (`contracts/StakingPoolsV932.sol`, `MonthlyAutoClaimUpgradeableV2.sol`,
`StakedPoolsIndex.sol`):

- **Same payouts.** The 88/10/1/1 split is unchanged: still calculated per pool with the
  same rounding, and each pool's 10% is still minted to that pool's nonprofit in the same
  transaction as its staker's claim.
- **Fewer mints.** Multi-pool claims (`claimMultiple`, `autoClaimFor`) mint the staker's 88%,
  the Offering's 1% and Extend's 1% once per paying claim call. `Claim` and
  `CharityDistributed` stay per pool. The other distribution events carry the call totals.
  Several calls within a transaction can still emit several totals.
- **Cheaper monthly record.** Auto-claim monthly records move from one storage slot per pool
  to one word per 240 pools (same ERC-7201 namespace as v9.3.1). Auto-claims made under
  v9.3.1 earlier in the upgrade month still block repeats that month. `autoClaimFor` refuses
  to run until that upgrade month has been recorded, so the monthly limit cannot be
  bypassed by an upgrade path that skips the initializer. Any upgrade away from this code
  forgets the recorded month, so a later return cannot auto-claim until it is activated
  again: the owner-only `reactivateV932()`, sent as the call data of the return upgrade,
  restores the version string and records the month (see Rollback). **Rule for every later
  upgrade of this proxy:** the upgrade's call data must activate the code it lands on
  (v9.4's `setSeedContract` does; a patched v9.3.2 build needs `reactivateV932()` or its
  own initializer calling the same step). Otherwise the contract works but every auto-claim
  is refused, `version()` gives no sign of it, and the fix is another 24-hour operation.
  `ACTION=verify` (Step 5) detects that state.
- **Larger calls.** The auto-claim limit rises from 32 to 50 pools per call. The
  `lastAutoClaimMonth` getter supports current-month eligibility. A later bitmap month
  can replace earlier history for other pools in the word.
- **Opted-in wallet list.** After registration and reconciliation the list reflects consent.
  `autoClaimWalletCount()` and `autoClaimWalletAt(index)` expose it. Opt-ins add the wallet, opt-outs
  remove it. The open function `registerAutoClaimWallets(address[])` brings the listing
  of the wallets it is given in line with their consent: it adds wallets that opted in under
  v9.3.1, and removes any that are listed with consent off.
- **Staked-pool record.** The contract records which pools each wallet is staked in, one bit
  per pool, 240 pools per word: `stakedPools(wallet, word)` returns `(complete, bits)`. Bits
  follow the balance on every deposit, withdrawal, bootstrap migration and forced exit.
  Stakes from before the upgrade are recorded by the open function
  `syncStakedPools(address[])`, which always rewrites a wallet's record from its balances
  and so can also repair one. On first activation, read every pool while incomplete.
  A first deposit from zero sets completeness without clearing old bits. After rollback
  even a complete record can be stale. Follow the return procedure before trusting it.
- **Stake changes.** `adjustStakes` executes signed changes in order. One failure reverts
  that call. Only the operator can seed. Wallet replacement requires both keys empty.
  Migration requires the source fully locked and the destination empty. Seeds and
  migrations can set destination locks. New phases are capped at 1,000 basis points.
- **Interface.** Removed `migrateV93`, `initializeV931`, `initialize`, `setLockedAmount`,
  `depositForWithLock`, `setVersion` and `upgradeTo(address,bytes)`. Use `upgradeToAndCall`.
  The legacy charity flush is gone. Verify zero legacy buckets before switching.
  The storage slot stays and `charityAccrued` returns zero. Added `adjustStakes`,
  `autoClaimWalletAt`, `autoClaimWalletCount`, `initializeV932`, `reactivateV932`,
  `registerAutoClaimWallets`, `stakedPools`, `syncStakedPools` and `MAX_AUTO_CLAIM_POOLS`.
  New errors are `BadArrays`, `BpsTooHigh`, `NotBootstrap` and `WalletStaked`.
- **Storage.** The regular storage layout is unchanged. New state lives in the auto-claim
  namespace (fields appended) and in a new namespace, `obn.storage.StakedPools`.

**Lens** (`contracts/OBNStakingLens.sol`) keeps the earlier call signatures.
`pendingCharityFor` changes from view to pure.
`pendingCharityFor` and the 6th field of `getPoolStats` return 0 without calling staking.
New reads: `getStakedPools(wallet)` and `getAutoClaimStatus(wallet)` (consent, nonce, claim
month, number of opted-in wallets, the wallet's pools and which were auto-claimed this
month). `getUserStats` reads only the wallet's staked pools once its record is complete.
The frozen baseline `contracts/test/OBNStakingLensV1.sol` matches the live Lens
implementation's executable bytecode (metadata excepted).

## Measured

Local chain, 300 pools, repeat monthly claims (every pool claimed before):

| | v9.3.1 | v9.3.2 |
|---|---|---|
| `claimMultiple`, 100 pools | 7,968,811 gas | 5,543,354 gas |
| `claimMultiple`, 200 pools | 15,821,841 gas | 10,943,853 gas |
| `claimMultiple`, 300 pools | over the per-transaction cap | 16,345,271 gas |
| Monthly auto-claim, 300 pools | 27,357,668 gas, 10 calls | 17,966,258 gas, 6 calls |

(Measured before the re-review's contract change, which added 22 gas to a claim
transaction.)

Base rejects any transaction above 16,777,216 gas. These are repeat claims, the cheapest
case, and a 300-pool one fits with under 3% to spare. A first-ever claim on pools nobody has
claimed costs about 142,000 gas per pool on v9.3.2 (about 118 pools fit), and about 190,000
when the nonprofit wallets have also delegated their token votes (about 88 fit). A
"claim all" action must therefore estimate gas and split, or send at most 50 pools per
transaction. 80 first-ever claims with delegated nonprofit wallets fit (15,186,711 gas in
the re-review's measurement) but leave under 10% of the cap, less than the margin a wallet
adds to its gas limit; 60 are about 11.4M in that worst case, and a wallet's margin of up
to half again puts that over the cap; 50 stay under 10M, and the same margin keeps them
under the cap ("Before any wallet can hold rewards in about 50 pools" below).

Two things shrink that margin over time, so one transaction for 300 pools is not a design
goal and the app must split (Step 8). Both are estimates from opcode costs, made in the
23 December 2026 audit, not measurements: a nonprofit wallet that has delegated its token
votes adds about 31,000 gas to every claim on its pool, not only the first (a new vote
checkpoint each block), which makes a repeat claim about 85,000 gas per pool and lets about
195 such pools fit; and every emission phase that has ended adds about 400 gas per pool to
every claim.

Measured in the same audit on a local chain with 130 pools, every nonprofit wallet
delegated, first-ever claims: one `claim` 228,000 gas; one `withdraw` 341,000;
`claimMultiple` over all 130 pools reverts at the cap; in 60-pool parts 11.40M, 11.33M and
1.99M; `autoClaimFor` in 50-pool calls 9.70M, 9.61M and 5.82M. Payouts were identical to
the wei whichever way the claims were split, and identical to v9.3.1 (30-pool parts, 6.5M
each).

Mainnet fork, live state at block 61,398,870 (11 pools):

| | v9.3.1 | v9.3.2 |
|---|---|---|
| `claimMultiple`, 11 pools | 982,313 | 736,606 |
| Auto-claim, 11 pools | 1,082,891 | 798,969 |
| First-ever stake | 324,623 | 344,979 |
| Stake in an additional pool | 226,187 | 229,322 |
| Full withdrawal from a pool | 294,452 | 297,588 |
| First stake by permit, new wallet (gas estimate) | 392,824 | 413,366 |
| Turn auto-claim on, first wallet on the list (gas estimate) | 79,683 | 148,640 |

Worst-case 50-pool auto-claim, under the cap in every case: 7,470,696 gas for first-ever
claims in the upgrade month on fresh storage; 9,800,449 gas when every nonprofit wallet has
also delegated its token votes (the 5 October review's reproduction, at the 50-pool cap);
9,933,337 in the second reviewer's own worst case at 300 pools.

Cost of the new records: turning auto-claim on cost about 67,000 more gas for the first
wallet on the list (later wallets skip one new storage slot and should pay less; not
measured separately), and a first-ever stake about 20,000 more (about 42,000 when the first pool is pool 240 or
higher). Syncing one earlier staker costs about 80,000 gas at 11 pools and about 816,000 at
300 pools, which is why Step 6 runs straight after the upgrade.

Runtime size (limit 24,576 bytes): v9.3.1 23,660; v9.3.2 22,557 (2,019 spare; the audited
build was 23,283, the build frozen on the morning of 25 December 23,674); Lens 10,184. The v9.4 draft, which shares these modules, is at 24,135 (441 spare) and will need
slimming when that work resumes.

V9.3.2 compiles with the same size-optimised settings as v9.3.1 (0.8.28, viaIR, optimizer
runs=1), set in `hardhat.config.js`. The October governance manifest that once required
that file to stay byte-identical no longer constrains it: that release is executed, and the
file already changed on `main` afterwards.

## Compatibility with what is live

The November compatibility review predates the reopened build. The interface counts
below use the reopened artifacts. Treat gas examples as historical measurements and
verify actual deployed application revisions and gas policies separately.

| What uses the contract | Effect of v9.3.2 | Action |
|---|---|---|
| Contract interface | Excluding constructors, 119 of 126 entries remain, 117 identical. Seven functions are gone. `charityAccrued` becomes pure. `lastAutoClaimMonth` gains an output name. | Check callers against the removal list above, including future upgrade generators. |
| App: stake, unstake, claim, claim all, auto-claim toggle | Same calls, same results. Gas is estimated by the wallet. | None |
| App: card purchase flow | It refuses a step whose gas estimate exceeds a fixed ceiling: 450,000 for the deposit, 150,000 for the auto-claim step. On mainnet state a first stake by permit is estimated at 413,366 gas on v9.3.2, and at about 453,000 on a local chain once the pool is number 240 or higher. The auto-claim step is estimated at 148,640 for the first wallet on the list and about 131,000 after that. **Without the app change, new card deposits would stall once the first stake is in pool 240 or higher, and the auto-claim step would sit within 1% of its ceiling right after the upgrade.** | Ceilings raised to 600,000 and 250,000 in the client branch. **Must be live before the upgrade.** |
| Claim worker | The reviewed client main accepts only 9.3.1: its readiness check fails on 9.3.2. The dual-version worker (client branch `autoclaim-v932-small`: 9.3.1 and 9.3.2, 32 pools a call, rehearsed on both versions' compiled code) reads consent from events and never reads the on-chain list. | **Merged to client `main`, with its first run on 9.3.1 green, before Step 3.** Paused with `AUTOCLAIM_ENABLED=false` for the upgrade and switched back on right after Step 5 (Step 7). Users can claim manually. |
| Analytics worker | Sum the distribution amounts per log. A single multi-pool claim can emit one Extend total. Stake adjustments can emit multiple settlements. | Reconcile actual balances after wallet changes. |
| Governance (AnnualGovernanceV2) | Every staking read it uses is unchanged. The fork rehearsal compares voting power and checkpoints for every staker. | None |
| Lens | Earlier calls remain compatible. Three wallet views can trust stale complete records after return. | Gate those views until recovery is verified. |
| Offering and Extend vaults | One mint to each per paying multi-pool claim call. | Check totals across all calls. |
| Wallets and explorers | A multi-pool claim shows one incoming transfer to the staker instead of one per pool. | None |
| Paymaster policies | Sponsored deposits and opt-ins use about 20,000 and 50,000 more gas. The contract accepts up to 50 pools per auto-claim call. The event-based worker keeps its 32-pool maximum. | Not a release gate (owner, 26 December 2026): the owner sets the card and worker policies in the CDP console. A sponsored transaction refused after the upgrade points there first. |
| Oliver | Version, operator and owner powers, prompt counts and claim limits can change independently. | Update at each relevant change. Test paired prompts before enabling them. |
| Nonprofit portal wallet change | The reviewed portal main has one hash. The pin branch adds a list and checks for exactly the standard fully locked stake. A missing hash blocks new approvals, readiness and schedule or execute files. Recording and cancellation have separate checks. | The list with the 9.3.1 hash only, live before Step 3; the list with both reviewed deployed hashes released during the 24-hour delay, before Step 4 (Step 8, "Order"). Verify finalized and latest reads across the switch. |
| Nonprofit portal closure, if enabled | Shares the wallet-change implementation check. | Test both hashes, the full Safe envelope, Timelock batches and recovery before enabling closure. |
| Nonprofit portal onboarding | No implementation pin. The starter stake must come from the operator. | Verify the Safe and estimate gas. |
| Analytics worker (public `analytics` repository) | Reads `Deposit`, `Withdraw`, per-pool `Claim` and `CharityDistributed`, and adds `CharityFundDistributed` to a network total only. Its figures and checks are unchanged. | None |
| Order of events inside one transaction | `Claim` is now emitted before the token transfers, and the nonprofit's mint comes before the staker's. Totals are the same. Nothing in these repositories matches logs by position. | None |
| `obn-sdk`, `obn-security`, protocol documents | Deployment records, ABIs and documents name the v9.3.1 implementation, the 32-pool limit and per-pool mints. Nothing fails. | Update after the release (Step 8). |

Not checked: anything outside these repositories that reads the contract (third-party
trackers or scripts).

## Addresses

| | Address |
|---|---|
| Staking proxy | `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2` |
| Current staking implementation (v9.3.1) | `0x416dfFfDc4245a9f4C38f05d203AEcaC5E24908f` |
| Lens proxy | `0x2ae4df523040c0245a6F84342E4B06850c5bdb9b` |
| Current Lens implementation | `0x361790d0be4e3b961f02cf1873c36e927c5ebe5d` |
| Timelock (owner of both) | `0x86396526286769ace21982E798Df5eef2389f51c` |
| Operator Safe (2 of 3; the Timelock's only proposer, executor and canceller, and one of its two administrators with the Timelock itself) | `0x066e2FABb036deab7DC58bAde428F819AC3542DD` |
| The Safe's three owners (pinned in the tools; read on chain at block 75,727,857 on 26 December 2026) | `0xD3F6077838a9e4b4c99068BB0ABd6413284EcbD1`, `0x3DCc44Ada2C02Dcc4da030FA0B71Ce737F7b7D19`, `0xf811edd79E0E53D8B0d709950498393c9D0C8b0d` |
| The Safe's guard | none (the guard slot is zero; `check-safe.cjs` refuses any guard) |
| The Safe's only module: a Zodiac Delay modifier | `0xAE37c788183610A57960c931B550dD251A51e157` |
| The Delay modifier's only module (the recovery key) | `0x8431b5FcC175A57564f009909E7272f272581c9C` |
| Auto-claim executor (unchanged) | `0x8cc01b1EA8a1Bb480456AEF2B91B7cBA81A21d27` |

**The Safe's second control path.** Besides its three owners, the Operator Safe has one
module: a Zodiac Delay modifier (an EIP-1167 proxy to the master copy
`0xd54895B1121A2eE3f37b502F507631FA1331BED6`), enabled by Safe transaction 23 in block
47,443,154. The modifier's avatar, target and owner are the Safe. Its own single module is
the key `0x8431b5FcC175A57564f009909E7272f272581c9C`, an account without code. That key can
queue any action for the Safe to perform through the modifier, a Timelock operation
included; once the cooldown of 28 days has passed anyone can execute the queued action, and a
queued action never expires. The Safe's owners veto queued actions, 2 of 3, by calling
`setTxNonce` on the modifier to skip them. On 26 December 2026 nothing had ever been queued
(`queueNonce` = `txNonce` = 0). `check-safe.cjs` reads all of this at Step 3 and Step 4 and
before each Safe transaction of a rollback or a return. It stops when the Safe's modules, or
the modifier's code, avatar, target, owner, only module, cooldown or expiry, differ from the
above, and when anything is queued in the modifier (`queueNonce` above `txNonce`).
A check-safe line naming the recovery key `0x8431b5FcC175A57564f009909E7272f272581c9C` is expected.

## Before you start

- **Independent review.** Record a disposition for each finding, including the
  November reviews, the superseded candidate's security review, the reopened
  verification and the subsequent lock and integration checks. Review every
  later change against the actual build and tooling used.
- **The reviewed build and no other.** `scripts/governance/v932_release.js` records the
  reviewed builds of the staking contract and the Lens (`CANDIDATES`: compiled runtime hash,
  size, positions of the self-address). The upgrade script refuses every action unless the
  local build is that build and the contracts, the governance scripts and the compiler
  settings are committed; it refuses a schedule or execute file unless the deployed
  implementations are that build. Work from a clean checkout of the release commit. The hash
  covers the source text, so `.gitattributes` checks every Solidity file out with LF; a
  checkout made before that rule must be refreshed (delete the `.sol` files and check them
  out again), or the script reports that only the source text differs and stops.
- **Only the Safe executes.** From `obn-project`:
  `node scripts/governance/check_timelock_executor.cjs --require` must pass (the executor
  role is held by the Operator Safe and not by the zero address). Both release scripts
  repeat that check on every action and stop if it fails. That check asks about two
  addresses only. Who else holds a Timelock role can only be read from the Timelock's whole
  log history: see the next point.
- **Every nonprofit wallet holds its locked starter stake and nothing else.** v9.3.2 lets
  `migrateBootstrap` move only a position that is locked in full, lets no wallet that
  stakes in a pool become that pool's nonprofit wallet, and has no function that raises a
  lock: a lock is written only when the Safe seeds a pool's own empty wallet. None of these
  rules can tell how a position that was locked at a nonprofit wallet before v9.3.2 got
  there, so the state must be right when v9.3.2 arrives, and again at a return from a rollback. Both release scripts check it on every action and stop if it fails
  (`assertNonprofitPositions` in `scripts/governance/v932_release.js`): each open pool's wallet
  is the one registered in `scripts/governance/nonprofits.js` and holds exactly 1,000,000 OBN,
  all of it locked; a shut-down pool holds the same, or its starter stake has already been
  returned to the Safe; a removed pool's wallet holds nothing. After an approved wallet
  change or a new pool, update `nonprofits.js` first. Any other difference: find out how it
  came about before going on. On 24 December 2026 all 11 pools were open and exact.
- **No other Timelock operation is waiting, and nobody else holds a Timelock role.** Every
  operation ever scheduled must be executed or cancelled; one left ready stays executable
  after this upgrade. The release tooling's `timelock_history.cjs --require-clean` is a hard
  gate at the start of Step 3 (the block there fails closed). It reads every log of the
  Timelock since its deployment, rebuilds who holds each role and the state of each
  operation and compares current membership and operation state with the chain. It
  requires the Safe as sole proposer, executor and canceller, both the Safe and the
  Timelock as default administrators, only the Timelock in the unused legacy admin role and
  no open operation. The check depends on complete logs. Passed on 25 December 2026 to block
  74,956,450 (`timelock-history-2026-12-25.json`): 18 operations ever scheduled, none open.
  Roles: besides the Safe and the Timelock, only the zero address ever held one, the
  executor role, from the Timelock's deployment (block 35,333,505) to block 68,654,276, when
  the Safe-only rule was applied (any account could execute a ready operation until then).
  `check-queue.cjs --require-clean` repeats the same reconstruction on two state endpoints at
  a finalized block (Step 3). On 26 December 2026 the Safe was at nonce 36 with nothing
  waiting in the Safe Transaction Service (`check-safe.cjs`).
- **No competing operation in flight, and no portal freeze.** The owner decided on 26
  December 2026 not to freeze the portal. Instead, from scheduling (Step 3) to the end of
  Step 6 the owner approves no new pool application, no wallet change and no pool closure.
  That is enough because nothing of the kind can happen without the owner: a new pool needs
  the owner's approval of its application, and every wallet change or closure is a Safe
  transaction the owners sign. A new pool in that window would fail the nonprofit-position
  check of the release scripts (`assertNonprofitPositions`, which compares every pool with
  `scripts/governance/nonprofits.js`) at Step 4 and after, and fixing that needs a commit
  beyond the frozen release commit. Before scheduling, resolve every outstanding operation and
  Safe proposal; `check-safe.cjs` refuses any proposal at or above the Safe's nonce but ours,
  and `check-queue.cjs` any open Timelock operation but ours.
- **Governance release is live.** The governance proxy
  `0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270` points at AnnualGovernanceV2
  `0x000a76f74b47498D6a9A593F9Cb7cfB71d975437` (confirmed on-chain 23 November 2026).
- **Before scheduling**, in this order (Step 8, "Order"): the raised card purchase gas
  ceilings live on the deployed client; the dual-version claim worker merged to client
  `main` with its first run on 9.3.1 green; the portal's implementation list with the 9.3.1
  hash live. Then pause auto-claim and reconcile outstanding requests (Step 7). The
  paymaster policy is not a gate (the owner sets it in CDP).
- **Auto-claim back on** right after Step 5, by Claude on the owner's go (Step 7). The
  worker does not wait for Step 6. For January 2027 the target is the 13th before 20:17
  UTC (Step 7, "Timing around the 14th"). If the 14th cannot be reached, January's
  sponsored claims are skipped: no reward is lost and users can claim by hand.
- **Tests pass** from `obn-project` with mainnet forking off, one file at a time. Hardhat
  loads its configuration for every command, tests included. In a checkout with no `.env`,
  set `$env:BASE_SEPOLIA_URL = 'https://sepolia.base.org'` and `$env:BASE_MAINNET_URL` (a Base
  endpoint; the fork runs below need one that serves archive state) first, or every command
  stops with HH8. The block checks the exit code of every command, in the loops too, and stops
  at the first file that fails, naming it:

  ```powershell
  & {
    $ErrorActionPreference = 'Stop'
    $env:FORK_MAINNET = 'false'
    try {
      node node_modules/mocha/bin/mocha.js --no-config --no-package --no-parallel test/V932Registration.test.cjs test/V932RecoveryState.test.cjs test/V932ReturnPreflight.test.cjs
      if ($LASTEXITCODE -ne 0) { throw 'mocha: test/V932Registration.test.cjs, test/V932RecoveryState.test.cjs or test/V932ReturnPreflight.test.cjs failed: stop' }
      foreach ($t in 'V932','V932MultiPool','V932AdminPaths','V932ReleaseTooling','V932Audit20261223',
                     'V932ClosedPaths','V932RollbackAccounting','IndependentV932ReopenReview',
                     'IndependentV932CodexAccounting','IndependentV932CodexReopenLifecycle',
                     'IndependentV932SecurityAdjust','IndependentV932SecurityAdmin','IndependentV932SecurityUpgrade',
                     'IndependentV932GuardReview','MonthlyAutoClaim','Seed','V94SecurityReview','MigrateBootstrap') {
        npx.cmd hardhat test "test/$t.test.js"
        if ($LASTEXITCODE -ne 0) { throw "test/$t.test.js failed: stop" }
      }
      npx.cmd hardhat test test/IndependentV932Audit.test.cjs
      if ($LASTEXITCODE -ne 0) { throw 'test/IndependentV932Audit.test.cjs failed: stop' }
      # The portal's wallet-change batch and the seed-return batch, on v9.3.2:
      $env:STAKING_UNDER_TEST = 'V932'
      foreach ($t in 'WalletMigrationBatch','WalletMigrationGovernance','SeedReturnBatch') {
        npx.cmd hardhat test "test/$t.test.js"
        if ($LASTEXITCODE -ne 0) { throw "test/$t.test.js (STAKING_UNDER_TEST=V932) failed: stop" }
      }
      'Every release test file passed'
    } finally {
      Remove-Item Env:STAKING_UNDER_TEST -ErrorAction SilentlyContinue
    }
  }
  ```

- **The mainnet-fork rehearsal passes** on a fresh fork, using a current analytics index
  as the staker list (see the evidence section). The index is `state.json` on the `data`
  branch of the public `Olive-Branch-Network/analytics` repository
  (in its checkout, after `git fetch`: `cmd /c "git show origin/data:state.json > <file>"`,
  with a `<file>` path that has no space in it; not the console's
  own `>`, which in Windows PowerShell 5.1 rewrites the file in another encoding (UTF-16, or
  UTF-8 with a byte-order mark) that the fork tests refuse to read); fork at its `cursor`
  block, so the index and
  the fork describe the same moment. The rehearsal first asserts that only the Safe can
  execute, then schedules and executes as the Safe. Run in a disposable checkout
  of the approved commit because the suite writes rehearsal evidence.

  ```powershell
  & {
    $ErrorActionPreference = 'Stop'
    try {
      $env:FORK_BLOCK_NUMBER = '<the cursor block of that state.json>'
      $env:ANALYTICS_STATE = '<path to that state.json>'
      if ($env:FORK_BLOCK_NUMBER -notmatch '^\d+$') { throw 'FORK_BLOCK_NUMBER must be the cursor block of the state.json' }
      if (-not (Test-Path -LiteralPath $env:ANALYTICS_STATE -PathType Leaf)) { throw 'ANALYTICS_STATE must be the path of that state.json' }
      $env:FORK_MAINNET = 'true'
      foreach ($t in 'test/V932ReleaseFork.test.js', 'test/IndependentV932Fork.test.cjs') {
        npx.cmd hardhat test $t --network hardhat
        if ($LASTEXITCODE -ne 0) { throw "$t failed on the fork: stop" }
      }
      'Both fork rehearsal files passed'
    } finally {
      $env:FORK_MAINNET = 'false'
      Remove-Item Env:FORK_BLOCK_NUMBER, Env:ANALYTICS_STATE -ErrorAction SilentlyContinue
    }
  }
  ```

- **Return preflight on the fork.** Exercise the return helpers with a test-only
  provider bound to the in-process Hardhat fork. Verify its Base parent chain
  (8453), fork block and parent hash against the pinned index. Use the fork for
  state, headers and all events after the fork point, including any log range
  that straddles it. Verify the pre-fork history up to that same parent. Keep
  production HTTPS and block-hash checks unchanged. A public RPC cannot supply
  a fork-only block. The ordinary fork batch tests alone do not establish this
  result. Record the empty queue before scheduling, the sole ready return at
  execution, both phase reads, lock history and both record repairs, including a
  second rollback before repair.
- **Keeper paused.** Apply Step 7 before Step 3 and verify the pause again before
  Step 4. Plan both outside the 14th UTC. The versions have different claim records
  and pool limits. Reconcile all earlier submissions before changing code.
- **The membership scan can be served.** Before Step 3, run the membership checker once in
  `--mode pre` (Step 6, "Endpoints", and the tools' README) to prove that the endpoints can
  serve the scan Step 6 needs. Step 6 says this too, but is read after Step 3.
- **The Etherscan key serves Base.** BaseScan is verified through the Etherscan API V2
  (chain 8453) with an etherscan.io API key. On any day before release day, in a console set
  up as in "The release session" (the session block, the tool hash check and the checkout
  check), run this read-only test. It submits nothing. The key is typed at a prompt, is never
  printed, and is removed when the block ends.

  ```powershell
  & {
    $ErrorActionPreference = 'Stop'
    if (-not $env:OBN_TOOLS_CHECKED) { throw 'Run the tool hash check of "The release session" first: the tools are not checked in this console' }
    Assert-Tools
    $code = $null
    $env:BASESCAN_API_KEY = Read-Secret 'Etherscan API key (etherscan.io, API V2)'
    try {
      node "$env:OBN_TOOLS/basescan-key-test.cjs" --out (Join-Path $env:OBN_EVIDENCE ('basescan-key-test-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json'))
      $code = $LASTEXITCODE
    } finally { Remove-Item Env:BASESCAN_API_KEY -ErrorAction SilentlyContinue }
    if ($code -eq 3) {
      'VERIFY-ONLY: the verification-status endpoint answers this key, but its plan cannot read Base pages. 2b and 5c will end with READ-BACK REFUSED, and the BaseScan page checklist is done by hand.'
    } elseif ($code -ne 0) { throw 'The Etherscan key does not serve Base: fix the key or its plan before release day' }
  }
  ```

  PASS (exit 0): the key reads Base pages and the verification-status endpoint answers it;
  2b and 5c compare the pages themselves. The test submits nothing, so it does not prove that
  a submission is accepted: only 2b proves that. VERIFY-ONLY (exit 3): the verification-status
  endpoint answers, but the key's plan refuses to read Base pages (the Etherscan free tier can
  do this). That is enough for release day, with the BaseScan page checklist (Step 2) done by
  hand; a key whose plan reads Base saves that work. FAIL (exit 1): fix the key or its plan
  first.
- **Compiled once, before release day.** On release day nothing compiles: every
  `hardhat run` below uses `--no-compile`. Compile the release checkout once beforehand, in a
  console set up as in "The release session" (compiling downloads solc 0.8.28 and writes
  `artifacts` and `cache`, which git ignores, so the checkout stays clean). Step 1 then
  confirms that the compiled build is the reviewed build; if it is not, or if the artifacts
  are missing, every release action stops.

  ```powershell
  & {
    $ErrorActionPreference = 'Stop'
    foreach ($k in 'BASE_MAINNET_URL','BASE_SEPOLIA_URL') { if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is not set: run the session setup block first" } }
    npx.cmd hardhat compile
    if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: stop' }
  }
  ```

## The release session

Every command below runs in one PowerShell session on the release machine, from the
`obn-project` folder of a clean checkout of the release commit that holds no `.env` (see
"No `.env`" below). Run the session block, the tool hash check and the checkout check, in
that order, in every new console. The session block stops before it asks for any endpoint
key unless its transcript file exists.

That holds also for a console opened from one that is already set up: the session block
defines `Read-Secret` and `Assert-Tools`, which no console inherits, and it forgets any
earlier tool check. The key test and every block from the checkout check on that runs a
release tool or Hardhat calls `Assert-Tools` before it reads a key or runs anything, and
stops unless the tool hash check passed in this console for the `OBN_TOOLS` folder that is
set now. (The test, rehearsal and compile blocks of "Before you start", which run before
release day, do not call it.) "`Assert-Tools` is not recognized" means that the session
block was not run in this console.

```powershell
# No command history for this session (endpoint keys and addresses stay out of it).
Set-PSReadLineOption -HistorySaveStyle SaveNothing
& {
  $ErrorActionPreference = 'Stop'
  # No console counts as checked until the tool hash check passed in it: forget any earlier check.
  Remove-Item Env:OBN_TOOLS_CHECKED -ErrorAction SilentlyContinue; $global:OBN_TOOLS_OK = $null
  # A transcript in a private evidence folder outside every repository. Review it, and
  # remove any endpoint key that an error message printed, before it is shared or archived.
  $env:OBN_EVIDENCE = '<absolute path of a private evidence folder outside every repository>'
  if (-not [IO.Path]::IsPathRooted($env:OBN_EVIDENCE) -or -not (Test-Path -LiteralPath $env:OBN_EVIDENCE -PathType Container)) { throw 'OBN_EVIDENCE must be the absolute path of an existing folder: stop, nothing is recorded' }
  $env:OBN_TRANSCRIPT = Join-Path $env:OBN_EVIDENCE ('session-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.txt')
  Start-Transcript -LiteralPath $env:OBN_TRANSCRIPT -ErrorAction Stop
  # No key is asked for until the transcript file exists.
  if (-not (Test-Path -LiteralPath $env:OBN_TRANSCRIPT -PathType Leaf)) { throw "The transcript $env:OBN_TRANSCRIPT did not start: stop, nothing is recorded" }
  # The read-only tools of this release, outside obn-project (see below).
  $env:OBN_TOOLS = '<absolute path of the folder holding the release tools>'
  $env:OBN_NODE_MODULES = (Get-Location).Path   # obn-project, whose node_modules holds ethers v6
  # Keyed endpoints are typed at a prompt, never on a command line.
  function global:Read-Secret([string]$Prompt) { [Net.NetworkCredential]::new('', (Read-Host -AsSecureString $Prompt)).Password }
  # Called by the key test and by every block from the checkout check on that runs a tool or Hardhat, before the
  # block reads a key or runs anything. A console started from this one inherits the environment, but neither this
  # function nor OBN_TOOLS_OK, so a tool check is never carried over. The folder is compared character for character.
  function global:Assert-Tools { if (-not $env:OBN_TOOLS -or -not $global:OBN_TOOLS_OK -or -not [string]::Equals($global:OBN_TOOLS_OK, ($env:OBN_TOOLS_CHECKED + '|' + $env:OBN_TOOLS), [StringComparison]::Ordinal)) { throw 'The tools are not checked in this console for this OBN_TOOLS folder: run the tool hash check and the checkout check' } }
  $env:BASE_MAINNET_URL = Read-Secret 'Base endpoint for Hardhat (https)'
  # hardhat.config.js also declares base_sepolia and stops (HH8) without its URL. Nothing connects to it.
  $env:BASE_SEPOLIA_URL = 'https://sepolia.base.org'
  $env:STATE_A_URL = 'https://mainnet.base.org';  $env:STATE_A_OPERATOR = 'Base'
  $env:STATE_B_URL = 'https://base.drpc.org';      $env:STATE_B_OPERATOR = 'dRPC'
  $env:LOGS_URL = 'https://base.gateway.tenderly.co'; $env:LOGS_OPERATOR = 'Tenderly'
  "Session set up; transcript $env:OBN_TRANSCRIPT"
}
```

**The tool hash check.** Run it right after the session block, in every new console, before
any other block (the key test of "Before you start" included). It requires `SHA256SUMS` in
`OBN_TOOLS` to hash to the digest written here (the same as in Evidence), to list exactly
28 files, and every listed file to be there and to match its line. Until it passed in this
console, for the `OBN_TOOLS` folder set at that moment, `Assert-Tools` stops the checkout
check, the key test and every step block that runs a tool or Hardhat.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Remove-Item Env:OBN_TOOLS_CHECKED -ErrorAction SilentlyContinue; $global:OBN_TOOLS_OK = $null
  $pinned = 'd32cd298f9eac42acae66dd9a00d785127529d1a3a0da92e412438ce7943e728'   # SHA-256 of SHA256SUMS (the r5 tools, unchanged since), as in Evidence
  $expected = 28                # files listed in SHA256SUMS
  if (-not $env:OBN_TOOLS) { throw 'OBN_TOOLS is not set: run the session block first' }
  $sumsFile = Join-Path $env:OBN_TOOLS 'SHA256SUMS'
  if (-not (Test-Path -LiteralPath $sumsFile -PathType Leaf)) { throw 'OBN_TOOLS holds no SHA256SUMS: these are not the release tools' }
  $digest = (Get-FileHash -LiteralPath $sumsFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($digest -ne $pinned) { throw "SHA256SUMS hashes to $digest, not ${pinned}: these are not the reviewed tools" }
  $sums = @(Get-Content -LiteralPath $sumsFile)
  if ($sums.Count -ne $expected) { throw "SHA256SUMS lists $($sums.Count) files, not $expected" }
  foreach ($line in $sums) {
    if ($line -notmatch '^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$') { throw "Bad line in SHA256SUMS: $line" }
    $want = $Matches[1]; $name = $Matches[2]
    $f = Join-Path $env:OBN_TOOLS $name
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "$name is missing from OBN_TOOLS" }
    if ((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -ne $want) { throw "$name is not the reviewed file" }
  }
  $env:OBN_TOOLS_CHECKED = $digest
  $global:OBN_TOOLS_OK = "$digest|$env:OBN_TOOLS"   # what Assert-Tools compares: this console, this folder
  "$expected tool files match SHA256SUMS $digest"
}
```

**The checkout check.** Run it right after the tool hash check, in every new console:

```powershell
& {
  $ErrorActionPreference = 'Stop'
  if (-not $env:OBN_TOOLS_CHECKED) { throw 'Run the tool hash check first: the tools are not checked in this console' }
  Assert-Tools
  if (-not $env:OBN_TRANSCRIPT -or -not (Test-Path -LiteralPath $env:OBN_TRANSCRIPT -PathType Leaf)) { throw 'No transcript in this console: run the session block first' }
  $here = (Get-Location).Path
  foreach ($f in 'hardhat.config.js', 'scripts/governance/prepare_v932_upgrade.js') {
    if (-not (Test-Path -LiteralPath (Join-Path $here $f) -PathType Leaf)) { throw 'Run the release session from obn-project' }
  }
  # Only whether the file is there is tested. It is never opened or printed.
  if (Test-Path -LiteralPath (Join-Path $here '.env')) { throw 'obn-project/.env exists: move it out of the checkout before going on (Hardhat and addresses.js would load it)' }
  $repo = (Split-Path -Parent $here).TrimEnd('\', '/') + '\'
  foreach ($k in 'OBN_EVIDENCE', 'OBN_TOOLS') {
    $p = [Environment]::GetEnvironmentVariable($k)
    if (-not $p -or -not [IO.Path]::IsPathRooted($p) -or -not (Test-Path -LiteralPath $p -PathType Container)) { throw "$k must be the absolute path of an existing folder" }
    $full = [IO.Path]::GetFullPath($p).TrimEnd('\', '/') + '\'
    if ($full.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) { throw "$k is inside the repository: keep it outside" }
  }
  foreach ($k in 'BASE_MAINNET_URL', 'BASE_SEPOLIA_URL', 'STATE_A_URL', 'STATE_B_URL', 'LOGS_URL') {
    if ([Environment]::GetEnvironmentVariable($k) -notmatch '^https://') { throw "$k must be an https URL" }
  }
  foreach ($k in 'PRIVATE_KEY', 'BASESCAN_API_KEY', 'OBN_STAKING_CONTRACT', 'OBN_TOKEN_CONTRACT', 'TIMELOCK_ADDR',
                 'EXTENDING_OB_ADDR', 'OPERATOR_SAFE', 'TEAM_VESTING_ADDR') {
    if ([Environment]::GetEnvironmentVariable($k)) { throw "$k is set in this session: remove it (Remove-Item Env:$k); the blocks set what they need" }
  }
  'Checkout and session checked: no .env, evidence and tools outside the repository, https endpoints, no key or address override set'
}
```

**Where the blocks run.** Run every block in the Windows PowerShell 5.1 console
(`powershell.exe`, alone or in Windows Terminal). The blocks were parsed and run in 5.1 only;
PowerShell 7 was not tested. Do not use the PowerShell ISE or an editor's integrated console,
and never add an outer redirection (`2>&1`, `*>`): there, the first line a native command
writes to its error stream (a progress line, a Hardhat warning) stops the block. The
transcript keeps the output of every command that is not piped, but not the error text of a
command piped to `Tee-Object` (2a, 3a, 3b, Step 4, 5a and the second-signature check). When
such a command fails, its red text is on screen only: copy it into the release record.

The three public endpoints are
examples that served the checks of 26 December 2026; the two state endpoints must be run by
different operators (different registrable domains, which the tools check), and the log
endpoint must serve `eth_getLogs` over 10,000-block ranges. A keyed endpoint goes in the same
variables through `Read-Secret`. The tools print and record only host names, never paths or
query strings; Hardhat may print a full URL in an error, hence the review of the transcript.

- **Export lines are not PowerShell.** The release scripts print `export SALT="0x…"` and
  `export OP_ID="0x…"` (a bash form). Never paste them: PowerShell has no `export`. The
  blocks below read the values from the output; to set one by hand, retype it as
  `$env:SALT = '0x…'` and `$env:OP_ID = '0x…'`. 3b also prints a bash line starting
  `Monitor: OP_ID=…`: never paste it either. The release scripts' emoji show garbled in the
  console; that changes nothing the blocks read.
- **No `.env`.** `hardhat.config.js` and `scripts/governance/addresses.js` load
  `obn-project/.env` when it exists. Any value the session does not set would then come from it
  silently: a deployer key for every action, or an address override such as `OPERATOR_SAFE`
  (`safe-tx-hash.cjs` would refuse a file made for another Safe, but nothing else would say
  so). The release checkout therefore holds no `.env`, and the checkout check stops when one
  is there. It tests only that the file exists; it never opens or prints it. Move the file out
  of the checkout (git ignores it, so the checkout stays clean either way). Every value the
  blocks need is set in the session: the endpoints by the session block, the deployer key and
  the Etherscan key only inside the blocks that use them.
- **Fail closed.** Each block below runs inside `& { … }` with
  `$ErrorActionPreference = 'Stop'` and checks `$LASTEXITCODE` after every node or
  Hardhat command; a non-zero exit throws and nothing after it runs. Read the output of a
  block that threw before doing anything else.
- **Tools and evidence stay outside `obn-project`.** The release scripts refuse any
  uncommitted or untracked file under `obn-project/contracts`,
  `obn-project/scripts/governance` and `obn-project/hardhat.config.js`, and the checkout
  must stay clean. Keep the read-only tools (`check-safe.cjs`, `check-queue.cjs`,
  `safe-tx-hash.cjs`, `check-membership.cjs`, `reconcile-execution.cjs`,
  `reconcile-archive.cjs`, `build-control.cjs`), the BaseScan tools
  (`basescan-key-test.cjs`, `basescan-verify.cjs`, `basescan-proxy-check.cjs`), and their
  `lib/` and `data/` folders in `OBN_TOOLS`, and every evidence file in `OBN_EVIDENCE`.
  `data/` holds the two reviewed compiler inputs, the only files the BaseScan tools can
  submit. The Safe Transaction Builder files the release
  scripts write go to `governance-operations/` at the top of the checkout, as before.
- **The tools are the reviewed tools.** The tool hash check above runs in every console,
  right after the session block: `SHA256SUMS` must hash to the digest in Evidence and list
  exactly the 28 tool files, and every file must match its line. Until it passed in the same
  console, `Assert-Tools` stops the checkout check, the key test and every later block that
  runs a tool or Hardhat.
- **The deployer key** is needed for Step 2a only; Steps 1, 3, 4 and 5 write files and read
  the chain, and send nothing. Nothing in this runbook asks for an owner's key: the owners
  sign in the Safe app on their own devices.
- **The Etherscan key** (`BASESCAN_API_KEY`, an etherscan.io API key; the Etherscan API V2
  serves Base as chain 8453) is typed with `Read-Secret` inside the key test, 2b and 5c, and
  removed when each block ends. The BaseScan tools never print or write it, and they remove it
  from any explorer answer before showing one. They submit to BaseScan and to nothing else
  (Step 2b). Hardhat's own verify task is not used anywhere: when
  BaseScan refuses its first input, it falls back to the whole build input, which can publish
  files that are not released (such as `contracts/Seed.sol`).

## Step 1 — Read-only preflight

From `obn-project`:

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  $env:FORK_MAINNET = 'false'
  $env:ACTION = 'check'
  npx.cmd hardhat run --no-compile scripts/governance/prepare_v932_upgrade.js --network base
  if ($LASTEXITCODE -ne 0) { throw 'Step 1 preflight failed: stop' }
}
```

It uses the build compiled before release day ("Compiled once") and compiles nothing. It
does not look for a `.env`: the checkout check of the session did, and stopped if one was
there. It checks: chain 8453; only the Safe can execute Timelock operations; the local build of both
contracts is the reviewed build and the release sources are committed (it prints the commit
and both hashes in full; compare them with these: commit
`f0f3147faed4cc84b192f46ab2b9b28d7c23b55d`, staking
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903` (22,557 bytes), Lens
`0x7643fc1c84c2bb383a47041088579c4ceb4a91eab97a96e2c728d8171cbc29dd` (10,184 bytes); another
commit means this is not the rehearsed checkout: stop); both proxies still on the
reviewed implementations (executable code compared; the metadata of the live v9.3.1
implementation cannot be reproduced from a checkout and is left out); Timelock owns both; the Lens points at the staking proxy; version `9.3.1`; the
expected executor; every `charityAccrued` bucket is zero; OpenZeppelin storage validation for
both upgrades; both new implementations under the size limit; every nonprofit wallet holds
its locked starter stake and nothing else ("Before you start"). Stop on any failure.

## Step 2 — Deploy (2a) and verify on BaseScan (2b)

**2a. Deploy.** Spends Base ETH from the deployer; proxies are unchanged. Run it once. Before
anything is sent, the block derives the deployer's address from the key offline (the key is
never printed) and reads the deployer's nonce, `latest` and `pending`, on both state
endpoints; it refuses when the endpoints disagree or a transaction of the deployer is
pending. The first line of the new deployment record in `OBN_EVIDENCE` is
`deployer=<address> chainId=8453 nonceBefore=<n>`, written before the release script runs.
Each line the script prints then goes into the record as it is printed, so the deployment
transactions survive a failure, Ctrl+C or a closed console. The block refuses to run while an
earlier record exists that is not accounted for (see "A half-finished deployment" below), and
always refuses when a record already holds both addresses.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  if (Test-Path -LiteralPath (Join-Path (Get-Location).Path '.env')) { throw 'obn-project/.env exists: run the checkout check' }
  if ($env:STAKING_V932_IMPL -or $env:LENS_V932_IMPL -or $env:DEPLOY_RECORD) { throw 'A deployment is already recorded in this session: never deploy twice' }
  # Earlier records whose transactions were looked up ("A half-finished deployment"), e.g. @('deploy-20270105-101500.txt').
  $reviewed = @()
  foreach ($f in @(Get-ChildItem -LiteralPath $env:OBN_EVIDENCE -Filter 'deploy-*.txt' -File)) {
    $lines = @(Get-Content -LiteralPath $f.FullName | Select-String -Pattern '^(STAKING|LENS)_V932_IMPL=0x[0-9a-fA-F]{40}\s*$')
    if ($lines.Count -ge 2) { throw "$($f.Name) records both implementations: the release is deployed. Never deploy twice; run 2b with DEPLOY_RECORD set to that file" }
    if ($reviewed -notcontains $f.Name) { throw "$($f.Name) is an earlier deployment record: follow 'A half-finished deployment' before deploying again" }
  }
  $utf8 = [Text.UTF8Encoding]::new($false)
  $record = Join-Path $env:OBN_EVIDENCE ('deploy-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.txt')
  if (Test-Path -LiteralPath $record) { throw 'Keep earlier evidence: run the block again in a second' }
  $out = $null; $code = $null
  $rpc = {
    param([string]$url, [string]$method, [object[]]$params)
    $body = ConvertTo-Json -InputObject @{ jsonrpc = '2.0'; id = 1; method = $method; params = $params } -Compress -Depth 5
    $r = Invoke-RestMethod -Uri $url -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60
    if ($null -ne $r.error) { throw "$(([Uri]$url).Authority) ${method}: $($r.error.message)" }
    $r.result
  }
  $env:PRIVATE_KEY = Read-Secret 'Deployer key (Step 2a only)'
  try {
    # The deployer's address, derived offline from the key as hardhat.config.js reads it.
    $deployer = node -e "try { const { ethers } = require(require.resolve('ethers', { paths: [process.env.OBN_NODE_MODULES] })); const k = String(process.env.PRIVATE_KEY || ''); process.stdout.write(new ethers.Wallet(k.startsWith('0x') ? k : '0x' + k).address) } catch { process.stderr.write('The deployer key is not a private key\n'); process.exit(1) }"
    if ($LASTEXITCODE -ne 0 -or "$deployer" -notmatch '^0x[0-9a-fA-F]{40}$') { throw 'No deployer address could be derived from the key: nothing was sent' }
    # Its nonce, latest and pending, on both state endpoints: one value, or nothing is sent.
    $n = @(foreach ($u in $env:STATE_A_URL, $env:STATE_B_URL) {
      if ((& $rpc $u 'eth_chainId' @()) -ne '0x2105') { throw "$(([Uri]$u).Authority) is not Base mainnet: nothing was sent" }
      foreach ($tag in 'latest', 'pending') { [Convert]::ToInt64("$(& $rpc $u 'eth_getTransactionCount' @($deployer, $tag))".Substring(2), 16) }
    })
    if (@($n | Sort-Object -Unique).Count -ne 1) { throw "The deployer's nonce is not one value (latest and pending on both state endpoints: $($n -join ', ')): a transaction of the deployer is pending or the endpoints disagree. Nothing was sent; find out why" }
    $nonceBefore = $n[0]
    [IO.File]::WriteAllText($record, "deployer=$deployer chainId=8453 nonceBefore=$nonceBefore`n", $utf8)
    "Deployer $deployer, nonce $nonceBefore before the deployment"
    $env:ACTION = 'deploy'
    npx.cmd hardhat run --no-compile scripts/governance/prepare_v932_upgrade.js --network base |
      ForEach-Object { [IO.File]::AppendAllText($record, "$_`n", $utf8); $_ } | Tee-Object -Variable out
    $code = $LASTEXITCODE
  } finally { Remove-Item Env:PRIVATE_KEY -ErrorAction SilentlyContinue }
  "Deployment record: $record"
  if ($code -ne 0) { throw 'Deploy failed: look up every deployment transaction in the record on BaseScan before anything else ("A half-finished deployment")' }
  $s = @($out | Select-String -Pattern '^STAKING_V932_IMPL=(0x[0-9a-fA-F]{40})\s*$')
  $l = @($out | Select-String -Pattern '^LENS_V932_IMPL=(0x[0-9a-fA-F]{40})\s*$')
  if ($s.Count -ne 1 -or $l.Count -ne 1) { throw 'Expected one address for each implementation: read the record' }
  $env:STAKING_V932_IMPL = $s[0].Matches[0].Groups[1].Value
  $env:LENS_V932_IMPL = $l[0].Matches[0].Groups[1].Value
  $env:DEPLOY_RECORD = $record
  "STAKING_V932_IMPL=$env:STAKING_V932_IMPL"; "LENS_V932_IMPL=$env:LENS_V932_IMPL"; "DEPLOY_RECORD=$env:DEPLOY_RECORD"
}
```

Record the deployment record's file name, both deployment transactions and both addresses in
the release record now. A new PowerShell session sets them again from that file: set
`$env:DEPLOY_RECORD` to its path and run 2b, which reads both addresses from it.

**A half-finished deployment** (2a threw, or the console closed). Never deploy again before
reading the record. Its first line names the deployer and its nonce before the deployment;
then come the `… deployment transaction: 0x…` lines that were printed. A record with fewer
lines does not mean that nothing was sent: the console can close after a transaction left and
before its line was written. The deployer's nonce decides. Read it with this block (read-only;
it needs no key):

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $record = '<path of the deploy-....txt record>'
  if (-not (Test-Path -LiteralPath $record -PathType Leaf)) { throw "No record at $record" }
  $first = @(Get-Content -LiteralPath $record -TotalCount 1)
  if ($first.Count -ne 1 -or $first[0] -notmatch '^deployer=(0x[0-9a-fA-F]{40}) chainId=8453 nonceBefore=(\d+)\s*$') {
    throw 'The record does not start with the deployer line that 2a writes before it sends anything: 2a refused before deploying, or the record is not from this runbook. Find the deployer address and its transactions on BaseScan by hand'
  }
  $deployer = $Matches[1]; $before = [int64]$Matches[2]
  $rpc = {
    param([string]$url, [string]$method, [object[]]$params)
    $body = ConvertTo-Json -InputObject @{ jsonrpc = '2.0'; id = 1; method = $method; params = $params } -Compress -Depth 5
    $r = Invoke-RestMethod -Uri $url -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60
    if ($null -ne $r.error) { throw "$(([Uri]$url).Authority) ${method}: $($r.error.message)" }
    $r.result
  }
  $rows = @(foreach ($u in $env:STATE_A_URL, $env:STATE_B_URL) {
    if ((& $rpc $u 'eth_chainId' @()) -ne '0x2105') { throw "$(([Uri]$u).Authority) is not Base mainnet" }
    [pscustomobject]@{ host = ([Uri]$u).Authority
      latest = [Convert]::ToInt64("$(& $rpc $u 'eth_getTransactionCount' @($deployer, 'latest'))".Substring(2), 16)
      pending = [Convert]::ToInt64("$(& $rpc $u 'eth_getTransactionCount' @($deployer, 'pending'))".Substring(2), 16) }
  })
  $rows | Format-Table -AutoSize | Out-String
  if ($rows[0].latest -ne $rows[1].latest) { throw 'The state endpoints disagree about the deployer nonce: run the block again in a minute' }
  if (@($rows | Where-Object { $_.pending -ne $_.latest }).Count -gt 0) { "A transaction of the deployer $deployer is still pending: wait, then run this block again. Never send another deployment meanwhile."; return }
  $sent = $rows[0].latest - $before
  if ($sent -eq 0) { "No transaction of the deployer is visible: its nonce is still $before, latest and pending, on both endpoints. A transaction that left this machine a moment ago may not show yet: wait two minutes and run this block again before 2a is run again." }
  elseif ($sent -lt 0) { throw "The deployer's nonce $($rows[0].latest) is below the recorded ${before}: the record is wrong; stop" }
  else { "$sent transaction(s) of the deployer $deployer were confirmed since the record began (nonces $before to $($rows[0].latest - 1)): find each on https://basescan.org/address/$deployer before anything else" }
}
```

Then:

- A transaction still pending: wait for it and run the block again. Never send another
  deployment meanwhile.
- The nonce unchanged: no transaction of the deployer is visible. That is not yet proof that
  nothing was sent: a transaction that left this machine a moment ago may not show, and an
  endpoint's `pending` count does not see every waiting transaction. Wait two minutes and run
  the block again. Still unchanged: add the record's file name to `$reviewed` in the 2a block
  and run 2a again.
- After any second run of 2a, open the deployer's BaseScan page and read every transaction
  from the first record's `nonceBefore` on. Each must be a contract creation that a run of
  2a sent. A creation that succeeded and that the selected record (the one `DEPLOY_RECORD`
  names) does not hold is an unused implementation, whether an earlier record names its
  transaction or not (a first attempt that confirmed late): note its address and transaction
  in the release record and verify it on BaseScan with the block under "An unused
  implementation" below, which refuses any code but the reviewed build. The selected
  record's `nonceBefore` can then be lower than the nonces of its own two transactions,
  because Hardhat takes the nonce from its own endpoint's pending count. 2b does not depend
  on it. The block that completes a record does, and refuses such a record. If that record
  also lost a line, do not go on with it, and keep both records. With fewer than two address
  lines in it: add its file name to `$reviewed`, treat its deployments as unused and run 2a
  again with all three variables unset. With both address lines in it, 2a will not run
  again: have the case reviewed before anything else is sent. Nothing else changes: 2b and
  3b take both addresses from the selected record only.
- A deployment transaction confirmed but failed (BaseScan shows a failed contract creation:
  the nonce is used and that transaction created nothing). If it is the staking deployment,
  first account for every nonce ("The nonce higher" below), then add the record's file name
  to `$reviewed` in the 2a block and run 2a again with both variables unset. If it is the
  Lens, the staking implementation before it was created:
  follow "Only the staking deployment succeeded" below.
- The nonce higher: find every transaction of the deployer from `nonceBefore` on, on its
  BaseScan page, and account for each nonce up to the last confirmed one, failed creations
  included. One run of 2a sends up to two, the staking implementation first and then the
  Lens at the next nonce, each a contract creation. It sends the Lens only after its staking
  deployment succeeded: a run that failed or was interrupted may have sent only the first,
  and a creation that follows a failed creation is not that run's Lens. They start at
  `nonceBefore`, unless an earlier attempt confirmed late ("After any second run of 2a"
  above). Identify each by the transaction hash in the record and its receipt, not by its
  nonce alone. Any transaction of the deployer in that range that you cannot attribute to a
  run of 2a, a contract creation or not: stop and find out who sent it, before 2a is run
  again and before 2b; the deployer key may be in other hands.
- Both deployments succeeded and the record holds both transaction lines and both address
  lines: the release is deployed. Set `$env:DEPLOY_RECORD` to that record and go on with 2b;
  2a refuses to run again.
- Both deployments succeeded, but an address line (or a transaction line) is missing (the
  console closed while the script waited): complete the record with the block below. It
  writes a new record with the old lines and the missing ones, each address taken from the
  `contractAddress` of its confirmed receipt on both state endpoints. Add the old record's file
  name to `$reviewed` in the 2a block, set `$env:DEPLOY_RECORD` to the new file and go on with
  2b, which binds each address to its receipt and the reviewed code.
- Only the staking deployment succeeded (the Lens failed or was never sent): record that
  staking implementation in the release record as unused. Where the record lacks its address
  or transaction line, take both from the deployer's BaseScan page: the creation that the
  record's transaction line names or, where that line is lost too, the successful creation
  that the accounting under "The nonce higher" above attributes to this run. That is not
  always the one at `nonceBefore`: an earlier attempt that confirmed late can hold that
  nonce. Add the record's file name to `$reviewed` in the 2a block and run 2a again
  with both variables unset; it deploys both. The unused deployment is a new contract too,
  so verify it on BaseScan as well, with the block under "An unused implementation" below.

An implementation address enters a deployment record only from the script's own output or,
when that line was lost, as the `contractAddress` of the confirmed deployment receipt next to
its transaction (the block below). Never type an address into a record, or into
`STAKING_V932_IMPL` or `LENS_V932_IMPL` before 2b: 2b reads both from the record and binds each
to its receipt and to the reviewed code, and 3b schedules only addresses that 2b (or the page
checklist) verified.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $old = '<path of the deploy-....txt record>'
  # The two deployment transactions, from the deployer's BaseScan page (nonceBefore, nonceBefore + 1).
  $given = [ordered]@{ OBNStakingPoolsV932 = '<staking deployment transaction>'; OBNStakingLens = '<Lens deployment transaction>' }
  $vars = @{ OBNStakingPoolsV932 = 'STAKING_V932_IMPL'; OBNStakingLens = 'LENS_V932_IMPL' }
  if (-not (Test-Path -LiteralPath $old -PathType Leaf)) { throw "No record at $old" }
  $lines = @(Get-Content -LiteralPath $old)
  if ($lines.Count -lt 1 -or $lines[0] -notmatch '^deployer=(0x[0-9a-fA-F]{40}) chainId=8453 nonceBefore=(\d+)\s*$') { throw 'The record does not start with the deployer line of 2a' }
  $deployer = $Matches[1].ToLowerInvariant(); $before = [int64]$Matches[2]
  $rpc = {
    param([string]$url, [string]$method, [object[]]$params)
    $body = ConvertTo-Json -InputObject @{ jsonrpc = '2.0'; id = 1; method = $method; params = $params } -Compress -Depth 5
    $r = Invoke-RestMethod -Uri $url -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60
    if ($null -ne $r.error) { throw "$(([Uri]$url).Authority) ${method}: $($r.error.message)" }
    $r.result
  }
  $add = @()
  $i = 0
  foreach ($name in @($given.Keys)) {
    $tx = "$($given[$name])".ToLowerInvariant()
    if ($tx -notmatch '^0x[0-9a-f]{64}$') { throw "Not a transaction hash for ${name}: $tx" }
    $created = @(foreach ($u in $env:STATE_A_URL, $env:STATE_B_URL) {
      if ((& $rpc $u 'eth_chainId' @()) -ne '0x2105') { throw "$(([Uri]$u).Authority) is not Base mainnet" }
      $t = & $rpc $u 'eth_getTransactionByHash' @($tx)
      $rc = & $rpc $u 'eth_getTransactionReceipt' @($tx)
      if ($null -eq $t -or $null -eq $rc) { throw "$(([Uri]$u).Authority) has no confirmed transaction $tx" }
      if ("$($rc.transactionHash)".ToLowerInvariant() -ne $tx -or "$($t.hash)".ToLowerInvariant() -ne $tx) { throw "$(([Uri]$u).Authority) answered another transaction than $tx" }
      if ("$($t.from)".ToLowerInvariant() -ne $deployer) { throw "$tx was not sent by the deployer $deployer" }
      if ([Convert]::ToInt64("$($t.nonce)".Substring(2), 16) -ne $before + $i) { throw "$tx has nonce $($t.nonce), not $($before + $i): it is not the $name deployment of 2a" }
      if ($rc.status -ne '0x1' -or $null -ne $rc.to -or "$($rc.contractAddress)" -notmatch '^0x[0-9a-fA-F]{40}$') { throw "$tx is not a successful contract creation" }
      "$($rc.contractAddress)".ToLowerInvariant()
    })
    if ($created[0] -ne $created[1]) { throw "The state endpoints disagree about the contract $tx created" }
    $txLine = @($lines | Where-Object { $_ -match ('^' + $name + ' deployment transaction: (0x[0-9a-fA-F]{64})\s*$') })
    if ($txLine.Count -gt 1 -or ($txLine.Count -eq 1 -and $txLine[0] -notmatch [regex]::Escape($tx))) { throw "The record names another $name deployment transaction than $tx" }
    if ($txLine.Count -eq 0) { $add += "$name deployment transaction: $tx" }
    $adLine = @($lines | Where-Object { $_ -match ('^' + $vars[$name] + '=(0x[0-9a-fA-F]{40})\s*$') })
    if ($adLine.Count -gt 1 -or ($adLine.Count -eq 1 -and $adLine[0].Split('=')[1].Trim().ToLowerInvariant() -ne $created[0])) { throw "The record names another $name address than $($created[0]), the receipt's" }
    if ($adLine.Count -eq 0) { $add += "$($vars[$name])=$($created[0])" }
    $i++
  }
  if ($add.Count -eq 0) { throw 'The record already holds both transactions and both addresses: set DEPLOY_RECORD to it' }
  $new = Join-Path $env:OBN_EVIDENCE ('deploy-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '-completed.txt')
  if (Test-Path -LiteralPath $new) { throw 'Keep earlier evidence: run the block again in a second' }
  [IO.File]::WriteAllLines($new, [string[]]($lines + $add), [Text.UTF8Encoding]::new($false))
  $env:DEPLOY_RECORD = $new
  "Added from the receipts: $($add -join '; ')"
  "DEPLOY_RECORD=$env:DEPLOY_RECORD (add $(Split-Path -Leaf $old) to `$reviewed in 2a)"
}
```

**An unused implementation.** A contract that 2a created and the release does not use (the
cases above) is a new contract too, so it is verified on BaseScan like the others. Set its
address and its deployment transaction in the block, both from the deployer's BaseScan page.
The tool requires, on both state endpoints, that this transaction created this address and
that the code there is the reviewed build, and it submits only the reviewed compiler input.
The block asks for the Etherscan key and removes it again, also when the verification
failed. The evidence file it writes stays in `OBN_EVIDENCE`: only exit 0 makes it a PASS;
after exit 3 it says `READ-BACK REFUSED`, and the hand check below is the evidence. 3b cannot
schedule the address, because the selected deployment record does not hold it.

The block's PASS rests on one answer of the explorer's API, as 2b's does. So after it
reports success, and before 3b, open `https://basescan.org/address/<the unused address>#code`
in a browser: the address bar must show that address, and the page "Contract Source Code
Verified (Exact Match)". Write the address, its deployment transaction and this look into
the release record, for every unused implementation; one that is missing there, or a page
that shows something else, stops the release until it is cleared up. After exit 3, do points
1 to 4 of the BaseScan page checklist for it by hand and keep the screenshot with the
evidence. The block that writes a checklist record is for the scheduled pair only and
refuses an unused address: never change `STAKING_V932_IMPL` or `LENS_V932_IMPL` to satisfy it.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  $fqn = 'contracts/StakingPoolsV932.sol:OBNStakingPoolsV932'   # for an unused Lens: 'contracts/OBNStakingLens.sol:OBNStakingLens'
  $unused = '<address of the unused implementation>'
  $tx = '<its deployment transaction>'
  if ($unused -notmatch '^0x[0-9a-fA-F]{40}$' -or $tx -notmatch '^0x[0-9a-fA-F]{64}$') { throw 'Set $unused and $tx in this block, from the deployer''s BaseScan page' }
  $out = Join-Path $env:OBN_EVIDENCE ('basescan-unused-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json')
  if (Test-Path -LiteralPath $out) { throw 'Keep earlier evidence: run the block again in a second' }
  $code = $null
  $env:BASESCAN_API_KEY = Read-Secret 'Etherscan API key (etherscan.io, API V2)'
  try {
    node "$env:OBN_TOOLS/basescan-verify.cjs" --contract $fqn --address $unused --deploy-tx $tx `
      --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --out $out
    $code = $LASTEXITCODE
  } finally { Remove-Item Env:BASESCAN_API_KEY -ErrorAction SilentlyContinue }
  if ($code -eq 3) { throw 'BaseScan accepted the verification, but this key cannot read Base pages: do the BaseScan page checklist by hand for this contract and note it in the release record' }
  if ($code -ne 0) { throw "The unused implementation $unused is not verified (exit $code): read the FAIL, Stopped or Usage line above, fix the cause and run this block again" }
  "The unused implementation $unused is verified on BaseScan: $(Split-Path -Leaf $out)"
}
```

**2b. Verify both implementations on BaseScan.** Sourcify is not used: BaseScan only. This
block can be run again at any time; it submits only the two reviewed compiler inputs in
`data/` beside the tools. It runs both verifications before it judges either, so the Lens
verification is attempted also when the staking verification failed; each stands alone, and
3b needs both.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  if (-not $env:DEPLOY_RECORD -or -not (Test-Path -LiteralPath $env:DEPLOY_RECORD -PathType Leaf)) { throw "DEPLOY_RECORD is not set or names no file: set it to the 2a record (`$env:DEPLOY_RECORD = '<path of the deploy-....txt file>')" }
  $rec = @(Get-Content -LiteralPath $env:DEPLOY_RECORD)
  $list = @(foreach ($c in @(
      @{ name = 'OBNStakingPoolsV932'; var = 'STAKING_V932_IMPL'; tag = 'v932'; fqn = 'contracts/StakingPoolsV932.sol:OBNStakingPoolsV932' },
      @{ name = 'OBNStakingLens'; var = 'LENS_V932_IMPL'; tag = 'lens'; fqn = 'contracts/OBNStakingLens.sol:OBNStakingLens' })) {
    $tx = @($rec | Select-String -Pattern ('^' + $c.name + ' deployment transaction: (0x[0-9a-fA-F]{64})\s*$'))
    $ad = @($rec | Select-String -Pattern ('^' + $c.var + '=(0x[0-9a-fA-F]{40})\s*$'))
    if ($tx.Count -ne 1 -or $ad.Count -ne 1) { throw "The deployment record does not hold exactly one transaction and one address for $($c.name)" }
    $addr = $ad[0].Matches[0].Groups[1].Value
    $set = [Environment]::GetEnvironmentVariable($c.var)
    if ($set -and $set -ne $addr) { throw "$($c.var) is $set, but the deployment record says $addr" }
    [Environment]::SetEnvironmentVariable($c.var, $addr, 'Process')
    [pscustomobject]@{ name = $c.name; tag = $c.tag; fqn = $c.fqn; address = $addr; tx = $tx[0].Matches[0].Groups[1].Value }
  })
  if ($list.Count -ne 2) { throw 'Expected two implementations' }
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
  $codes = [ordered]@{}
  $env:BASESCAN_API_KEY = Read-Secret 'Etherscan API key (etherscan.io, API V2)'
  try {
    foreach ($c in $list) {
      node "$env:OBN_TOOLS/basescan-verify.cjs" --contract $c.fqn --address $c.address --deploy-tx $c.tx `
        --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --out (Join-Path $env:OBN_EVIDENCE "basescan-$($c.tag)-$stamp.json")
      $codes[$c.name] = $LASTEXITCODE
    }
  } finally { Remove-Item Env:BASESCAN_API_KEY -ErrorAction SilentlyContinue }
  foreach ($k in @($codes.Keys)) { "${k}: exit $($codes[$k])" }
  foreach ($k in @($codes.Keys)) {
    if ($codes[$k] -ne 0 -and $codes[$k] -ne 3) { throw "BaseScan verification of $k did not pass (exit $($codes[$k])): read its FAIL line, fix the cause and run 2b again" }
  }
  if (@($codes.Values | Where-Object { $_ -eq 3 }).Count -gt 0) { throw 'BaseScan accepted the verification, but this key cannot read Base pages: do the BaseScan page checklist by hand for each READ-BACK REFUSED contract and write its checklist record; 3b refuses to schedule without it' }
  'Both implementations are verified on BaseScan with the reviewed inputs, and the pages show nothing else'
}
```

For each implementation `basescan-verify.cjs`:

- takes its compiler input from `data/` beside it, chosen by the contract name:
  `data/v932-input.json` (28 sources) for the staking implementation and
  `data/lensB-input.json` (15 sources) for the Lens. Each must hash to its pin (Evidence) and
  hold exactly the pinned number of sources. The tool has no option for another file, so
  nothing else can be submitted;
- before any request to BaseScan, reads the deployment transaction from the 2a record on both
  state endpoints: it must have succeeded and created exactly this address, both endpoints
  must agree on its block and its code, and the code must be the reviewed build. This ties the
  addresses that Steps 3 to 5 use to the 2a receipts;
- reads the page first. A page already verified for this address is compared, not submitted
  again. A page that shows only a "similar match" (the same code verified at another
  address) is not a verification of this one, so the input is submitted;
- submits once. It sends the same input again only when BaseScan answered that nothing was
  accepted: that it has not indexed the code yet (for about five minutes) or that the rate
  limit was reached. When the answer to a submission is lost (a network error, a timeout, a
  server error or an answer that is not JSON), the submission may have reached BaseScan, so
  the tool never sends it again in that run: it stops with "run 2b again; it compares the page
  first". A rerun reads the page first and compares a page that is already verified instead of
  submitting; if BaseScan has not finished the lost submission by then, the rerun submits the
  same reviewed input once more, which is harmless (it is the only input the tool can submit);
- checks the status for up to ten minutes, then reads the page back and compares it with the
  input file by file: Exact Match for this address, contract name, compiler
  `v0.8.28+commit.7893614a`, optimizer and runs, EVM version and settings, no constructor
  arguments, no libraries, not marked as a proxy, and exactly the input's files with the same
  contents. An Exact Match at an address whose code 2b has checked to be the reviewed runtime,
  metadata hash included, already binds every source file and every compiler setting: the
  metadata hash is a hash of all of them.

Exit 0 (PASS) for both: go on. Exit 1 (FAIL): read the FAIL line. A refused key, an endpoint
error or a status still pending after ten minutes: fix the cause and run 2b again; it can
only submit the same input. "Fail - Unable to verify" means BaseScan compiled the reviewed
input to other code: stop and find out why, and never submit any other input. A page that is
already verified for this address with other files (anyone can submit sources for any
address): a rerun cannot change that. Stop, record what the page shows, and ask the owner
(BaseScan support can reset a verification). Exit 3 (READ-BACK REFUSED): BaseScan answered
that the contract is verified, but this key's plan refuses to read Base pages (the key test
said VERIFY-ONLY). Do the checklist below by hand and write its record. Start Step 3 only
after both implementations passed, or passed the checklist: the signers read these pages, and
3b refuses to schedule until `OBN_EVIDENCE` holds, for each of `STAKING_V932_IMPL` and
`LENS_V932_IMPL`, a 2b evidence file (`basescan-*.json`, tool `basescan-verify`) with result
`PASS` for exactly that address and contract, or a checklist record for it.

**BaseScan page checklist** (by hand, when 2b or 5c ends with READ-BACK REFUSED). Open
`https://basescan.org/address/<address>#code` for each new implementation, check each point,
and keep a screenshot of the page with the evidence:

1. "Contract Source Code Verified (Exact Match)". Not "Similar Match", not "Partial Match".
2. Contract name `OBNStakingPoolsV932` or `OBNStakingLens`; compiler
   `v0.8.28+commit.7893614a`.
3. Optimization enabled with 1 run (staking) or 500 runs (Lens); EVM version cancun (or
   default); no constructor arguments; no libraries. The sources declare the MIT license;
   record the license the page shows. A different value there is recorded, not a
   verification failure (the page's license field is chosen by whoever submitted).
4. "File 1 of 28" for the staking implementation, "File 1 of 15" for the Lens, with the file
   names of the `sources` in `data/v932-input.json` or `data/lensB-input.json`. No
   `contracts/Seed.sol`, nothing under `contracts/test/`, no V94 file.
5. After Step 5 only (5c), on each proxy's page (`0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2`,
   `0x2ae4df523040c0245a6F84342E4B06850c5bdb9b`): "Read as Proxy" names the new
   implementation. If it still names the earlier one, use "More" → "Is this a proxy?" →
   "Verify" and confirm that it finds the new implementation.

**Checklist record.** When points 1 to 4 passed for an implementation, write its record with
this block (one run per implementation; a new file each time). 3b accepts the record only for
the address that `STAKING_V932_IMPL` or `LENS_V932_IMPL` holds. The file is
`basescan-checklist-<contract name>-<UTC time>.txt` and its first line reads exactly
`BaseScan checklist points 1 to 4 passed for <address> (<contract name>)`.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $name = '<OBNStakingPoolsV932 or OBNStakingLens>'
  $address = '<the implementation address whose page was checked>'
  $license = '<the license the page shows>'
  $var = @{ OBNStakingPoolsV932 = 'STAKING_V932_IMPL'; OBNStakingLens = 'LENS_V932_IMPL' }[$name]
  if (-not $var) { throw 'Name the contract: OBNStakingPoolsV932 or OBNStakingLens' }
  $want = [Environment]::GetEnvironmentVariable($var)
  if ($want -notmatch '^0x[0-9a-fA-F]{40}$') { throw "$var is not set: run 2b with DEPLOY_RECORD set first (it sets both from the record)" }
  if ($address -ne $want) { throw "$address is not $var ($want): check the page of the address 2b used" }
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $now = (Get-Date).ToUniversalTime()
  $file = Join-Path $env:OBN_EVIDENCE ("basescan-checklist-$name-" + $now.ToString('yyyyMMdd-HHmmss', $inv) + '.txt')
  if (Test-Path -LiteralPath $file) { throw 'Keep earlier evidence: run the block again in a second' }
  $text = "BaseScan checklist points 1 to 4 passed for $want ($name)`nLicense the page shows: $license`nChecked by hand on https://basescan.org/address/$want#code, recorded $($now.ToString('yyyy-MM-ddTHH:mm:ssZ', $inv))`n"
  [IO.File]::WriteAllText($file, $text, [Text.UTF8Encoding]::new($false))
  "Checklist record: $file"
}
```

**Web-form fallback.** If the API cannot be used on release day (the key test fails and no
other key is at hand), verify with BaseScan's own form and the same two files:

1. Run the tool hash check of "The release session"; it covers both files in `data/`.
2. Open `https://basescan.org/verifyContract?a=<implementation address>`. Compiler type
   "Solidity (Standard-Json-Input)", compiler `v0.8.28+commit.7893614a`, license MIT (the
   license the sources declare).
3. Upload exactly `data/v932-input.json` from `OBN_TOOLS` for the staking implementation, or
   `data/lensB-input.json` for the Lens. No constructor arguments. If the form asks for the
   contract name, give `contracts/StakingPoolsV932.sol:OBNStakingPoolsV932` or
   `contracts/OBNStakingLens.sol:OBNStakingLens`. Never upload another file, never a file from
   `artifacts/build-info`, and never pick files by hand ("Single file" or "Multi-part").
4. Then run 2b with a key: it compares the page and submits nothing for a page already
   verified, and it must end with PASS for both implementations. Without a key that reads
   Base pages, do the page checklist above and write its checklist record. 3b accepts
   nothing else.

**Portal list.** Make sure the portal supports a reviewed list and requires exactly the
standard fully locked position. Step 3 prints the deployed hash after checking the
candidate code and self-address. Keep the v9.3.1 hash and add the new deployed hash to
`IMPLEMENTATION_HASHES` in `lib/migration/chain.ts`. Release and verify the two-hash
portal during the 24-hour delay, **before Step 4** (a push to the portal's `main` deploys
production, so it needs the owner's yes). Never substitute the compiler hash for a deployed
hash.

## Step 3 — Schedule (Safe transaction 1)

**3a. Gates.** The Timelock queue must be clean and the Safe exactly as recorded. Both
checks fail closed; stop on any failure and find out why before going on.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  # Nothing of an earlier run counts: SAFE_NONCE and the variables this block sets start empty.
  foreach ($k in 'SAFE_NONCE','OUT','TO_BLOCK','LOGS_RPC_URL','STATE_RPC_URL') { [Environment]::SetEnvironmentVariable($k, $null, 'Process') }
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
  # The release tooling's own gate: every Timelock log since deployment, roles and operations.
  try {
    $env:LOGS_RPC_URL = $env:LOGS_URL; $env:STATE_RPC_URL = $env:STATE_A_URL
    $env:OUT = Join-Path $env:OBN_EVIDENCE "timelock-history-$stamp.json"
    node scripts/governance/timelock_history.cjs --require-clean
    if ($LASTEXITCODE -ne 0) { throw 'timelock_history --require-clean failed: read its output (an endpoint error, an open operation or an unexpected role)' }
  } finally {
    foreach ($k in 'OUT','TO_BLOCK','LOGS_RPC_URL','STATE_RPC_URL') { [Environment]::SetEnvironmentVariable($k, $null, 'Process') }
  }
  # The same reconstruction on two state endpoints at a finalized block.
  node "$env:OBN_TOOLS/check-queue.cjs" --require-clean --logs $env:LOGS_URL --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL `
    --out (Join-Path $env:OBN_EVIDENCE "queue-clean-$stamp.json")
  if ($LASTEXITCODE -ne 0) { throw 'check-queue --require-clean failed' }
  # The Safe, its Delay modifier and the Safe Transaction Service.
  node "$env:OBN_TOOLS/check-safe.cjs" --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --out (Join-Path $env:OBN_EVIDENCE "safe-$stamp.json") | Tee-Object -Variable safeOut
  if ($LASTEXITCODE -ne 0) { throw 'check-safe failed' }
  $s = @($safeOut | Where-Object { "$_" -match '^\{"result":' })[0] | ConvertFrom-Json
  if ($s.result -ne 'PASS' -or "$($s.safeNonce)" -notmatch '^\d+$') { throw 'check-safe printed no PASS with the Safe nonce' }
  $env:SAFE_NONCE = [string]$s.safeNonce
  "SAFE_NONCE=$env:SAFE_NONCE"
}
```

`check-safe.cjs` requires: SafeL2 1.4.1, 2 of 3 owners, and the owners exactly the three
pinned in the tools (`0xD3F6…cbD1`, `0x3DCc…7D19`, `0xf811…8b0d`, read on chain on 26
December 2026; in any order), and no guard (a guard is a contract that can refuse or change
every Safe execution; it prints the owners and the nonce); the Safe's modules exactly `[0xAE37…e157]` (the Delay modifier); the modifier's code
the proxy to its master copy, its avatar, target and owner the Safe, its modules exactly
`[0x8431…1c9C]`, cooldown 28 days, no expiry; nothing queued in it (`queueNonce` equal to
`txNonce`); and in the public Safe Transaction Service no proposal at or above the Safe's
nonce. If the service does not answer, `--no-tx-service "<reason>"` turns that one check
into a recorded skip: then read the queue in the Safe app by eye and record what it showed.
A check-safe line naming the recovery key `0x8431b5FcC175A57564f009909E7272f272581c9C` is expected.
`check-queue.cjs` takes about 4,000 log requests (13 minutes on 26 December 2026); the release tooling's gate
about as many. The release tooling's gate reads up to 1,200 blocks before the head (about
four minutes on Base), not a finalized block; `check-queue.cjs` reads to a finalized block
and then checks that no Timelock log arrived between that block and the head, which covers
the gap. When the gate stops, read its output first: an endpoint error stops it too.

**3b. Write the schedule file.** Only after 2b passed for both implementations. Before you
run it, open both implementation pages in a browser
(`https://basescan.org/address/<address>#code`), compare the address in the address bar with
the deployment record, and see "Contract Source Code Verified (Exact Match)" on each: 2b's
PASS rests on one answer of the explorer's API, and this look is a second, independent one.
The block first requires both addresses to be the pair that the selected deployment record
holds (`DEPLOY_RECORD`; an unused deployment can have a PASS of its own and is never
scheduled). Then it requires, for each implementation, a 2b evidence file with result `PASS`
for exactly that address and contract, or a checklist record for it (Step 2). Without these
it stops before the release script runs.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  foreach ($k in 'STAKING_V932_IMPL','LENS_V932_IMPL') { if ([Environment]::GetEnvironmentVariable($k) -notmatch '^0x[0-9a-fA-F]{40}$') { throw "$k is not set: run 2b with DEPLOY_RECORD set (it sets both from the deployment record)" } }
  # The pair is the one the selected deployment record holds: an unused deployment can have a PASS of its own.
  if (-not $env:DEPLOY_RECORD -or -not (Test-Path -LiteralPath $env:DEPLOY_RECORD -PathType Leaf)) { throw "DEPLOY_RECORD is not set or names no file: set it to the deployment record of this release (`$env:DEPLOY_RECORD = '<path of the deploy-....txt file>') and run 2b" }
  $rec = @(Get-Content -LiteralPath $env:DEPLOY_RECORD)
  foreach ($k in 'STAKING_V932_IMPL','LENS_V932_IMPL') {
    $ad = @($rec | Select-String -Pattern ('^' + $k + '=(0x[0-9a-fA-F]{40})\s*$'))
    if ($ad.Count -ne 1 -or $ad[0].Matches[0].Groups[1].Value -ne [Environment]::GetEnvironmentVariable($k)) { throw "$k is not the address that the deployment record $(Split-Path -Leaf $env:DEPLOY_RECORD) holds: run 2b with DEPLOY_RECORD set to the record of this release, and never type an implementation address" }
  }
  # Both implementations verified on BaseScan: a 2b PASS for exactly this address and contract, or the checklist record.
  foreach ($c in @(@{ var = 'STAKING_V932_IMPL'; name = 'OBNStakingPoolsV932'; fqn = 'contracts/StakingPoolsV932.sol:OBNStakingPoolsV932' },
                   @{ var = 'LENS_V932_IMPL'; name = 'OBNStakingLens'; fqn = 'contracts/OBNStakingLens.sol:OBNStakingLens' })) {
    $a = [Environment]::GetEnvironmentVariable($c.var)
    $pass = @(foreach ($f in @(Get-ChildItem -LiteralPath $env:OBN_EVIDENCE -Filter 'basescan-*.json' -File)) {
      try { $e = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json } catch { continue }
      if ($e.tool -eq 'basescan-verify' -and $e.result -eq 'PASS' -and $e.contract -eq $c.fqn -and "$($e.address)" -eq $a) { $f.Name }
    })
    $hand = @(foreach ($f in @(Get-ChildItem -LiteralPath $env:OBN_EVIDENCE -Filter "basescan-checklist-$($c.name)-*.txt" -File)) {
      if (@(Get-Content -LiteralPath $f.FullName -TotalCount 1)[0] -eq "BaseScan checklist points 1 to 4 passed for $a ($($c.name))") { $f.Name }
    })
    if ($pass.Count -eq 0 -and $hand.Count -eq 0) { throw "$($c.var) $a is not verified on BaseScan: no 2b PASS and no checklist record for it in OBN_EVIDENCE. Run 2b (or, after READ-BACK REFUSED, the page checklist and its record) before scheduling" }
    "$($c.name) $a verified on BaseScan: $(@($pass + $hand) -join ', ')"
  }
  foreach ($k in 'SALT','OP_ID','SCHEDULE_JSON') { [Environment]::SetEnvironmentVariable($k, $null, 'Process') }
  $env:TIMELOCK_DELAY = '86400'   # addresses.js reads the delay from the environment; the release needs exactly 86400
  $env:ACTION = 'schedule'
  npx.cmd hardhat run --no-compile scripts/governance/prepare_v932_upgrade.js --network base | Tee-Object -Variable out
  if ($LASTEXITCODE -ne 0) { throw 'Schedule step failed: stop' }
  $j = @($out | Select-String -Pattern 'Schedule Safe JSON: (.+\.json)\s*$')
  $s = @($out | Select-String -Pattern '^\s*export SALT="(0x[0-9a-fA-F]{64})"\s*$')
  $o = @($out | Select-String -Pattern '^\s*export OP_ID="(0x[0-9a-fA-F]{64})"\s*$')
  if ($j.Count -ne 1 -or $s.Count -ne 1 -or $o.Count -ne 1) { throw 'Expected one schedule file, one SALT and one OP_ID' }
  $env:SCHEDULE_JSON = $j[0].Matches[0].Groups[1].Value.Trim()
  $env:SALT = $s[0].Matches[0].Groups[1].Value
  $env:OP_ID = $o[0].Matches[0].Groups[1].Value
  "SCHEDULE_JSON=$env:SCHEDULE_JSON"; "SALT=$env:SALT"; "OP_ID=$env:OP_ID"
}
```

The script re-checks both candidates' deployed bytecode, against the local build and against
the recorded reviewed build, and writes
`governance-operations/<date>-staking-v932-lens-schedule.json`. Record `SALT` and `OP_ID`
in the release record now; every run generates a new salt, so never regenerate an operation
already scheduled. The script itself only checks that the delay is at least the Timelock's
minimum; `TIMELOCK_DELAY` set to exactly 86400 above, and `safe-tx-hash.cjs` below, make it
exactly the minimum.

**3c. The hash each signer compares.**

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  [Environment]::SetEnvironmentVariable('SCHEDULE_HASH_FILE', $null, 'Process')
  foreach ($k in 'SCHEDULE_JSON','SALT','OP_ID','STAKING_V932_IMPL','LENS_V932_IMPL','SAFE_NONCE') {
    if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is not set: retype it from the release record (SAFE_NONCE: run 3a again; the implementations: run 2b with DEPLOY_RECORD set)" }
  }
  # The release scripts write no operation field. Refuse a file that names anything but a plain call.
  foreach ($t in @((Get-Content -LiteralPath $env:SCHEDULE_JSON -Raw | ConvertFrom-Json).transactions)) {
    if ($null -ne $t.PSObject.Properties['operation'] -and "$($t.operation)" -ne '0') { throw 'The schedule file asks for an operation other than a plain call: do not import it' }
  }
  $file = Join-Path $env:OBN_EVIDENCE ('safe-tx-hash-schedule-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json')
  node "$env:OBN_TOOLS/safe-tx-hash.cjs" --json $env:SCHEDULE_JSON --step schedule --salt $env:SALT --op-id $env:OP_ID `
    --kind upgrade --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL `
    --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --expect-nonce $env:SAFE_NONCE --out $file
  if ($LASTEXITCODE -eq 2) { throw 'safe-tx-hash refused its arguments (read the Usage line): nothing was checked' }
  if ($LASTEXITCODE -ne 0) { throw 'The schedule file does not bind: do not sign' }
  $env:SCHEDULE_HASH_FILE = $file
  "SCHEDULE_HASH_FILE=$env:SCHEDULE_HASH_FILE"
}
```

Every run writes a new evidence file, also when the check fails, so the block can be run
again (a nonce that moved since 3a: run 3a, then 3c). `SCHEDULE_HASH_FILE` names the file of
the last run that passed; the next blocks read it. `safe-tx-hash.cjs` refuses the file unless it is for Base and the Operator Safe and holds exactly one plain
transaction to the Timelock with value 0 and raw data (two or more transactions would go
out as a MultiSend delegatecall; an `operation` field other than 0 is refused), and the data
is `scheduleBatch` of exactly the two reviewed calls rebuilt from the two addresses,
predecessor zero, the saved `SALT` and a delay of exactly 86400 s, giving `OP_ID`; and the
Safe's nonce read on both state endpoints must be the one 3a read. Only when all of these
pass does it compute and print the Safe transaction for that nonce (36 on 26 December 2026):
to the Timelock, value 0, **operation 0 (Call)**, zero gas and refund fields, and its domain
hash, message hash and `safeTxHash` (EIP-712, chain 8453, the Safe as verifying contract).
A run that fails prints no hash and its evidence file holds none (`"result": "FAIL"`). **No
hash of a failed or interrupted run may be used for signing**: only the PASS file that
`SCHEDULE_HASH_FILE` names counts (the block sets it only after a PASS).

Import the JSON into the Operator Safe's Transaction Builder on Base and confirm:

- One transaction, a plain call (not "Multi Send", not a delegatecall), to the Timelock.
- Outer call: Timelock `scheduleBatch`, value 0, delay 86400.
- Two targets, in order: the Lens proxy, then the staking proxy. Values 0.
- Call 1: `upgradeToAndCall(<LENS_V932_IMPL>, 0x)`.
- Call 2: `upgradeToAndCall(<STAKING_V932_IMPL>, 0x4b4ed284)`. The inner data is exactly the
  4-byte selector of `initializeV932()`, with no arguments.
- Neither old implementation address appears as a candidate.
- The Safe app's nonce and "Safe Tx Hash" equal the printed nonce and `safeTxHash`.

**Every signer compares on the signing device**, before signing: the `safeTxHash` (or, on a
hardware wallet that shows typed data as two hashes, the domain hash and the message hash)
with the printed values, read from the evidence file or the transcript, not from a chat
message. Any difference: do not sign. Before the second signature, run the block below with
`$step = 'schedule'`: exactly our proposal must wait, at the Safe's nonce, not executed, with
at least one confirmation and only owners' confirmations. Then sign 2-of-3 and execute. The
24-hour delay starts when this confirms on-chain.

**Before the second signature** (Step 3 with `$step = 'schedule'`, Step 4 with
`$step = 'execute'`). It computes the step's evidence file again offline and requires a PASS
for this step and `OP_ID`. Then `check-safe.cjs --require-safe-tx <that safeTxHash>` must
pass: the Safe Transaction Service answered (a declared-unavailable or failed read fails
here), it shows exactly one proposal at or above the Safe's nonce, that proposal hashes to our
`safeTxHash` when recomputed, sits at the Safe's nonce read on chain, is not executed, and
carries at least one confirmation, each by one of the Safe's three owners. The confirmations'
signatures are not checked here; the Safe checks them when the transaction is executed. The
block prints that the second owner may sign only after the tool passed and the nonces agree.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  $step = 'schedule'                                   # 'execute' in Step 4
  if ($step -ne 'schedule' -and $step -ne 'execute') { throw "Unknown step $step" }
  $file = if ($step -eq 'schedule') { $env:SCHEDULE_HASH_FILE } else { $env:EXECUTE_HASH_FILE }
  if (-not $env:OP_ID) { throw 'OP_ID is not set: retype it from the release record' }
  if (-not $file -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Set the safe-tx-hash evidence file of the $step step (printed by 3c or Step 4)" }
  node "$env:OBN_TOOLS/safe-tx-hash.cjs" --evidence $file | Tee-Object -Variable lines
  if ($LASTEXITCODE -ne 0) { throw 'That evidence file does not pass: read the FAIL, Stopped or Usage line above; do not give the second signature' }
  $e = @($lines | Where-Object { "$_" -match '^\{"result":' })[0] | ConvertFrom-Json
  if ($e.result -ne 'PASS' -or $e.step -ne $step -or "$($e.opId)".ToLowerInvariant() -ne $env:OP_ID.ToLowerInvariant() -or "$($e.safeTxHash)" -notmatch '^0x[0-9a-f]{64}$') {
    throw 'The evidence is not a PASS of this step and OP_ID: do not give the second signature'
  }
  node "$env:OBN_TOOLS/check-safe.cjs" --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --require-safe-tx $e.safeTxHash `
    --out (Join-Path $env:OBN_EVIDENCE ("safe-before-second-signature-$step-" + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json')) | Tee-Object -Variable safeOut
  if ($LASTEXITCODE -ne 0) { throw "Exactly our proposal must wait in the Safe Transaction Service, at the Safe's nonce, not executed, confirmed only by owners: read the FAIL, Stopped or Usage line above; do not give the second signature" }
  $s = @($safeOut | Where-Object { "$_" -match '^\{"result":' })[0] | ConvertFrom-Json
  if ($s.result -ne 'PASS' -or $null -eq $s.requiredSafeTx -or "$($s.requiredSafeTx.safeTxHash)" -ne "$($e.safeTxHash)") { throw 'check-safe did not confirm our proposal: do not give the second signature' }
  if ([string]$s.safeNonce -ne [string]$e.nonce) { throw "The Safe's nonce is $($s.safeNonce), not $($e.nonce) of the transaction being signed: do not give the second signature" }
  if ([string]$s.requiredSafeTx.nonce -ne [string]$e.nonce) { throw "Our proposal waits at nonce $($s.requiredSafeTx.nonce), not $($e.nonce) of the transaction being signed: do not give the second signature" }
  "Exactly $($e.safeTxHash) (nonce $($e.nonce)) waits, confirmed by $(@($s.requiredSafeTx.confirmations) -join ', '): the second owner may sign"
}
```

**Record the execution.** Once the Safe transaction is executed, take the **Base transaction
hash** of the transaction that executed it from BaseScan (its `to` is the Operator Safe, or a
relay contract that called it). It is not the Safe Tx Hash: that one is an EIP-712 hash with
no receipt. Put it in the block below with `$step = 'schedule'`. The block computes the
step's evidence file again, reads the receipt and its block on both state endpoints, requires
that the receipt is of the transaction asked for and the header of the receipt's block,
success and one `ExecutionSuccess` log of the Operator Safe that carries the evidence's
`safeTxHash`, and writes a record file. It sets `SCHEDULE_TX`, `SCHEDULE_BLOCK` and
`SCHEDULE_RECORD` (Step 4: `EXECUTE_TX`, `EXECUTE_BLOCK`, `EXECUTE_RECORD`, and
`EXECUTED_UTC` from the block's own time).

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  $step = 'schedule'                                                     # 'execute' after Step 4
  $tx = '<Base transaction hash of the Safe execution, from BaseScan>'   # not the Safe Tx Hash
  if ($step -ne 'schedule' -and $step -ne 'execute') { throw "Unknown step $step" }
  if ($tx -notmatch '^0x[0-9a-fA-F]{64}$') { throw 'Not a transaction hash' }
  $tx = $tx.ToLowerInvariant()
  $file = if ($step -eq 'schedule') { $env:SCHEDULE_HASH_FILE } else { $env:EXECUTE_HASH_FILE }
  if (-not $env:OP_ID) { throw 'OP_ID is not set: retype it from the release record' }
  if (-not $file -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Set the safe-tx-hash evidence file of the $step step" }
  node "$env:OBN_TOOLS/safe-tx-hash.cjs" --evidence $file | Tee-Object -Variable lines
  if ($LASTEXITCODE -ne 0) { throw 'That evidence file does not pass: read the FAIL, Stopped or Usage line above' }
  $e = @($lines | Where-Object { "$_" -match '^\{"result":' })[0] | ConvertFrom-Json
  if ($e.result -ne 'PASS' -or $e.step -ne $step -or "$($e.opId)".ToLowerInvariant() -ne $env:OP_ID.ToLowerInvariant()) { throw 'The evidence is not a PASS of this step and OP_ID' }
  $safeTxHash = "$($e.safeTxHash)".ToLowerInvariant()
  $read = {
    param([string]$url, [string]$method, [object[]]$params)
    $body = ConvertTo-Json -InputObject @{ jsonrpc = '2.0'; id = 1; method = $method; params = $params } -Compress -Depth 5
    $r = Invoke-RestMethod -Uri $url -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60
    if ($null -ne $r.error) { throw "$(([Uri]$url).Authority) ${method}: $($r.error.message)" }
    $r.result
  }
  $num = { param([string]$hex) [Convert]::ToInt64($hex.Substring(2), 16) }
  $safe = '0x066e2fabb036deab7dc58bade428f819ac3542dd'
  $success = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e'   # ExecutionSuccess(bytes32,uint256)
  $rows = @(foreach ($u in $env:STATE_A_URL, $env:STATE_B_URL) {
    $rc = & $read $u 'eth_getTransactionReceipt' @($tx)
    if ($null -eq $rc) { throw "$(([Uri]$u).Authority) has no receipt for $tx (a Safe Tx Hash has none; or wait for inclusion)" }
    if ("$($rc.transactionHash)".ToLowerInvariant() -ne $tx) { throw "$(([Uri]$u).Authority) answered the receipt of $($rc.transactionHash) when asked for $tx" }
    if ($rc.status -ne '0x1') { throw 'The transaction reverted' }
    $ok = @($rc.logs | Where-Object { "$($_.address)".ToLowerInvariant() -eq $safe -and $_.topics[0] -eq $success -and
      (("$($_.data)".Length -ge 66 -and "$($_.data)".Substring(0, 66).ToLowerInvariant() -eq $safeTxHash) -or ($_.topics.Count -gt 1 -and "$($_.topics[1])".ToLowerInvariant() -eq $safeTxHash)) })
    if ($ok.Count -ne 1) { throw "The receipt holds no ExecutionSuccess of the Operator Safe for $safeTxHash" }
    $b = & $read $u 'eth_getBlockByNumber' @($rc.blockNumber, $false)
    if ($null -eq $b -or (& $num "$($b.number)") -ne (& $num $rc.blockNumber)) { throw "$(([Uri]$u).Authority) answered another block than $($rc.blockNumber), the receipt's block" }
    $f = & $read $u 'eth_getBlockByNumber' @('finalized', $false)
    [pscustomobject]@{ host = ([Uri]$u).Authority; block = (& $num $rc.blockNumber); blockHash = "$($rc.blockHash)".ToLowerInvariant()
      headerHash = "$($b.hash)".ToLowerInvariant(); time = (& $num $b.timestamp); finalized = (& $num $f.number) }
  })
  foreach ($r in $rows) { if ($r.blockHash -ne $r.headerHash) { throw "$($r.host): the receipt's block hash is not the hash of block $($r.block)" } }
  if ($rows[0].block -ne $rows[1].block -or $rows[0].blockHash -ne $rows[1].blockHash -or $rows[0].time -ne $rows[1].time) { throw 'The state endpoints disagree about the receipt' }
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $utc = [DateTimeOffset]::FromUnixTimeSeconds($rows[0].time).UtcDateTime
  $record = [ordered]@{ step = $step; tx = $tx; safeTxHash = $safeTxHash; opId = "$($e.opId)"; block = $rows[0].block; blockHash = $rows[0].blockHash
    utc = $utc.ToString('yyyy-MM-ddTHH:mm:ssZ', $inv); finalizedAtRecord = ($rows | ForEach-Object { $_.finalized } | Measure-Object -Minimum).Minimum
    hosts = @($rows | ForEach-Object { $_.host }) }
  $out = Join-Path $env:OBN_EVIDENCE ("record-$step-" + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss', $inv) + '.json')
  if (Test-Path -LiteralPath $out) { throw 'Keep earlier evidence: run the block again in a second' }
  [IO.File]::WriteAllText($out, (ConvertTo-Json -InputObject $record -Compress), [Text.UTF8Encoding]::new($false))
  if ($step -eq 'schedule') { $env:SCHEDULE_TX = $tx; $env:SCHEDULE_BLOCK = [string]$rows[0].block; $env:SCHEDULE_RECORD = $out }
  else { $env:EXECUTE_TX = $tx; $env:EXECUTE_BLOCK = [string]$rows[0].block; $env:EXECUTE_RECORD = $out; $env:EXECUTED_UTC = $utc.ToString('yyyy-MM-dd', $inv) }
  ConvertTo-Json -InputObject $record -Compress
}
```

Keep the record file with the evidence and copy the transaction hash and block into the
release record. The blocks that need the schedule block (3d) or the activation block (Step
6's membership check) read it from the record file, never from a retyped number: a new
session sets `$env:SCHEDULE_RECORD` (or `$env:EXECUTE_RECORD`) to the record file's path, or
runs this block again; `SCHEDULE_TX` and `EXECUTE_TX`, when set, must be the transaction the
record names.

The record is written when the transaction is first seen, before its block is finalized. So
run this block a second time, with the same `$step` and `$tx`, once that block is finalized
(on Base about 20 minutes later): for the schedule before 3d, for the execution before the
membership check of Step 6. It needs the step's hash file variable, as the first run did.
The second run writes a new record and sets the variables to it. Its `finalizedAtRecord`
must be at or above its `block`; if it is not, wait and run the block again. Then compare
`block` and `blockHash` with the first record. If either differs, the chain reorganized
before finality: note both records in the release record and go on with the new one, and
after an execution run 5a and 5b again. If the block now stops with "has no receipt", the
transaction is no longer on the chain: stop and find out what happened before any further
step. 5a and 5b may run before the second record: 5a compares the month of the execution
with the contract's own, and 5b takes the execution block from the receipt, not from the
record.

**3d. Read the queue back.** Once the schedule block is finalized, run the record block a
second time (the paragraph above) and then 3d: on Base that is about 20
minutes after the schedule confirms (1,223 s measured on 26 December 2026), so between about
25 and 60 minutes after it. The block takes the schedule block from the schedule record file of the record
block (`SCHEDULE_RECORD`; its transaction must be `SCHEDULE_TX` when that is set), then
checks on both state endpoints that the finalized block has reached it; before that it stops
with "wait and run 3d again" and the queue is not judged.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  foreach ($k in 'OP_ID','SALT','STAKING_V932_IMPL','LENS_V932_IMPL') { if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is not set: retype it from the release record" } }
  # The schedule block, from the record file of the schedule (never retyped).
  if (-not $env:SCHEDULE_RECORD -or -not (Test-Path -LiteralPath $env:SCHEDULE_RECORD -PathType Leaf)) { throw 'SCHEDULE_RECORD is not set: run the record block of Step 3 with $step = ''schedule'', or set it to that record-schedule-....json file' }
  $r = Get-Content -LiteralPath $env:SCHEDULE_RECORD -Raw | ConvertFrom-Json
  if ($r.step -ne 'schedule' -or "$($r.block)" -notmatch '^\d+$' -or "$($r.tx)" -notmatch '^0x[0-9a-f]{64}$') { throw "$env:SCHEDULE_RECORD is not a schedule record" }
  if ("$($r.opId)" -ne $env:OP_ID) { throw "$env:SCHEDULE_RECORD records operation $($r.opId), not OP_ID" }
  if ($env:SCHEDULE_TX -and "$($r.tx)" -ne $env:SCHEDULE_TX) { throw "$env:SCHEDULE_RECORD records $($r.tx), not SCHEDULE_TX $env:SCHEDULE_TX" }
  $scheduleBlock = [int64]$r.block
  foreach ($u in $env:STATE_A_URL, $env:STATE_B_URL) {
    $body = ConvertTo-Json -InputObject @{ jsonrpc = '2.0'; id = 1; method = 'eth_getBlockByNumber'; params = @('finalized', $false) } -Compress
    $f = [Convert]::ToInt64((Invoke-RestMethod -Uri $u -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60).result.number.Substring(2), 16)
    if ($f -lt $scheduleBlock) { throw "Finalized block $f on $(([Uri]$u).Authority) is before the schedule block ${scheduleBlock}: wait and run 3d again. Do not cancel anything." }
  }
  node "$env:OBN_TOOLS/check-queue.cjs" --require-only $env:OP_ID --state waiting --salt $env:SALT `
    --kind upgrade --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL `
    --logs $env:LOGS_URL --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL `
    --out (Join-Path $env:OBN_EVIDENCE ('queue-after-schedule-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json'))
  if ($LASTEXITCODE -ne 0) { throw 'The queue is not exactly our operation: read every FAIL line. Logs after the read block mean: run 3d again a few minutes later. Otherwise find out why before cancelling from the Safe' }
}
```

It requires exactly one open operation, `OP_ID`, still waiting, scheduled in one transaction
with exactly the two reviewed calls, predecessor zero, the saved salt and a delay of exactly
86400 s, and the Timelock's ready time equal to the schedule block's time plus 86400 s; it
prints that ready time. A failure that says Timelock logs arrived after the read block means
the read block is behind a recent change: run 3d again a few minutes later, and do not cancel
anything. Any other difference: read every FAIL line, find out why, and only then cancel the
operation from the Safe: one call to the Timelock, `cancel(OP_ID)`, built in the Safe app.
`safe-tx-hash.cjs` covers the schedule and the execute step only, so both signers compare the
target (the Timelock), the function and the operation id on their devices by eye. Then
start Step 3 again. Cancelling loses no funds; it costs a new 24-hour delay.

## Step 4 — Execute (Safe transaction 2; only the Safe can execute)

After the delay, in the same session (same `STAKING_V932_IMPL`, `LENS_V932_IMPL`, `SALT`
and `OP_ID`; in a new session retype them from the release record as `$env:NAME = '…'`).
Before anything else confirm that the portal release with the v9.3.2 hash is live and that
the Step 7 pause and reconciliation still hold. Run this block until the first signature is
given. Once our execute proposal waits in the Safe Transaction Service, this block stops at
`check-safe.cjs` (it allows no waiting proposal): from then on use the "Before the second
signature" block of Step 3 with `$step = 'execute'`, not this block. A run of this block
that stops there has cleared `EXECUTE_HASH_FILE`, as every run does once it has passed the
tool check: set it again to the file that the earlier, complete run printed as
`EXECUTE_HASH_FILE=` (it is in the transcript) before the second-signature block. As in 3c, a
run that fails gives no hash to sign from (a FAIL line of `check-safe.cjs` may name the hash
of the waiting proposal: that is no signing evidence), and only the PASS file that
`EXECUTE_HASH_FILE` names may be used for signing.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  foreach ($k in 'EXECUTE_HASH_FILE','SAFE_NONCE') { [Environment]::SetEnvironmentVariable($k, $null, 'Process') }
  foreach ($k in 'STAKING_V932_IMPL','LENS_V932_IMPL','SALT','OP_ID') { if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is not set: retype it from the release record as `$env:$k = '0x...'" } }
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
  node "$env:OBN_TOOLS/check-safe.cjs" --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --out (Join-Path $env:OBN_EVIDENCE "safe-$stamp.json") | Tee-Object -Variable safeOut
  if ($LASTEXITCODE -ne 0) { throw "check-safe failed: read the FAIL, Stopped or Usage line above. If our own execute proposal already waits (the first signature was given), do not reject it: use the 'Before the second signature' block with 'execute' instead of this block. This run has cleared EXECUTE_HASH_FILE: first set it again to the file that the earlier, complete run printed as EXECUTE_HASH_FILE= (it is in the transcript)" }
  $s = @($safeOut | Where-Object { "$_" -match '^\{"result":' })[0] | ConvertFrom-Json
  if ($s.result -ne 'PASS' -or "$($s.safeNonce)" -notmatch '^\d+$') { throw 'check-safe printed no PASS with the Safe nonce' }
  $env:SAFE_NONCE = [string]$s.safeNonce
  node "$env:OBN_TOOLS/check-queue.cjs" --require-only $env:OP_ID --state ready --salt $env:SALT `
    --kind upgrade --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL `
    --logs $env:LOGS_URL --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --out (Join-Path $env:OBN_EVIDENCE "queue-ready-$stamp.json")
  if ($LASTEXITCODE -ne 0) { throw 'The queue is not exactly our ready operation: do not execute' }
  [Environment]::SetEnvironmentVariable('EXECUTE_JSON', $null, 'Process')
  $env:ACTION = 'execute'
  npx.cmd hardhat run --no-compile scripts/governance/prepare_v932_upgrade.js --network base | Tee-Object -Variable out
  if ($LASTEXITCODE -ne 0) { throw 'Execute step failed: stop' }
  $j = @($out | Select-String -Pattern 'Execute Safe JSON: (.+\.json)\s*$')
  if ($j.Count -ne 1) { throw 'Expected one execute file' }
  $env:EXECUTE_JSON = $j[0].Matches[0].Groups[1].Value.Trim()
  # The release scripts write no operation field. Refuse a file that names anything but a plain call.
  foreach ($t in @((Get-Content -LiteralPath $env:EXECUTE_JSON -Raw | ConvertFrom-Json).transactions)) {
    if ($null -ne $t.PSObject.Properties['operation'] -and "$($t.operation)" -ne '0') { throw 'The execute file asks for an operation other than a plain call: do not import it' }
  }
  $file = Join-Path $env:OBN_EVIDENCE "safe-tx-hash-execute-$stamp.json"
  node "$env:OBN_TOOLS/safe-tx-hash.cjs" --json $env:EXECUTE_JSON --step execute --salt $env:SALT --op-id $env:OP_ID `
    --kind upgrade --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL `
    --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --expect-nonce $env:SAFE_NONCE --out $file
  if ($LASTEXITCODE -eq 2) { throw 'safe-tx-hash refused its arguments (read the Usage line): nothing was checked' }
  if ($LASTEXITCODE -ne 0) { throw 'The execute file does not bind: do not sign' }
  $env:EXECUTE_HASH_FILE = $file
  "EXECUTE_HASH_FILE=$env:EXECUTE_HASH_FILE"
}
```

`check-queue.cjs --state ready` requires exactly one open operation, `OP_ID`, ready, with
its schedule exactly as read back in 3d. The release script checks readiness and that the
candidates and salt reproduce `OP_ID`, then writes the `executeBatch` JSON;
`safe-tx-hash.cjs` binds it to the same calls, salt and operation id and prints the Safe
transaction at the Safe's nonce (37 if nothing else used the Safe since Step 3). Import the
JSON into the Operator Safe's Transaction Builder and check, as in Step 3: one plain call to
the Timelock, `executeBatch` with the same targets and both calls, the Safe app's nonce
and Safe Tx Hash equal to the printed ones. Every signer compares the hashes on the signing
device; before the second signature run the "Before the second signature" block of Step 3
with `$step = 'execute'`. Sign 2-of-3 and execute. No other account can execute the
operation, and execution cannot change the scheduled calls.

Then run the "Record the execution" block of Step 3 with `$step = 'execute'` and the Base
transaction hash of the execution. It sets `EXECUTE_TX`, `EXECUTE_BLOCK`, `EXECUTE_RECORD`
and `EXECUTED_UTC` (the UTC date of the execution block's own time, not the local date) and
writes the record file with the block number and hash. Step 6 reads the activation block
from that file.

**If Step 3 or Step 4 is interrupted.** The release scripts write each Safe file once
(`<UTC date>-staking-v932-lens-schedule.json`, `...-execute.json`) and refuse to overwrite
it (`EEXIST`).

- Step 3, output lost after the file was written: do not run the schedule again. The file
  holds the operation id in its description (`opId: 0x…`) and the salt as the fifth
  argument of the `scheduleBatch` data; set `$env:SCHEDULE_JSON` to the file's path and
  `$env:SALT` and `$env:OP_ID` from it, and let 3c confirm that both bind (3c writes a new
  evidence file on every run). A schedule run on another day writes a second file with a new
  salt. A file alone is no proposal; if the stale file was also imported and proposed, reject
  that proposal in the Safe. `check-safe.cjs` refuses a second proposal and `check-queue.cjs`
  a second open operation.
- Step 4, a second execute file the same day: rename the earlier file in
  `governance-operations/` (keep it with the evidence) and run the block again; the Safe's
  nonce is read again, and the evidence goes to a new file. After the first signature, use
  the "Before the second signature" block instead (see above).
- No hash from a failed or interrupted run may be used for signing. A failed run prints no
  hash and writes none; a run interrupted before it printed `SCHEDULE_HASH_FILE=` or
  `EXECUTE_HASH_FILE=` does not count, whatever its file holds: run the block again. Only the
  PASS file named by `SCHEDULE_HASH_FILE` or `EXECUTE_HASH_FILE` counts.
- Lost variables in a new session: set `SCHEDULE_HASH_FILE` and `EXECUTE_HASH_FILE` by hand
  to the file that 3c or Step 4 printed as `SCHEDULE_HASH_FILE=` or `EXECUTE_HASH_FILE=` (in
  the transcript), for example `$env:EXECUTE_HASH_FILE = '<path>'`, and `SCHEDULE_RECORD`
  and `EXECUTE_RECORD` to the record files. The files of failed runs sit beside it; the
  second-signature and record blocks compute the file again from the implementation
  addresses it stores and refuse anything but a PASS for the step and `OP_ID`. Evidence
  written by the r3 or r4 tools (format 1) is not computed again: run 3c or Step 4 again.
- A Safe execution that reverts on chain changes nothing: with zero `safeTxGas` and
  `gasPrice`, as these files have, Safe 1.4.1 reverts the whole transaction when the inner
  call fails (`GS013`), so the nonce is not used and the signed transaction can be executed
  again once the cause is understood. A second execution of an executed operation reverts
  in the Timelock.

## Step 5 — Verify

**5a. Read the state after the execution.** `EXECUTED_UTC` comes from the record block of
Step 4.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  foreach ($k in 'STAKING_V932_IMPL','LENS_V932_IMPL','EXECUTED_UTC') { if (-not [Environment]::GetEnvironmentVariable($k)) { throw "$k is not set: in a new session retype the two addresses from the release record; EXECUTED_UTC is set by the record block of Step 3 run with 'execute'" } }
  $vf = Join-Path $env:OBN_EVIDENCE ('verify-after-execution-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json')
  if (Test-Path -LiteralPath $vf) { throw 'Keep earlier evidence: run the block again in a second' }
  $env:ACTION = 'verify'
  npx.cmd hardhat run --no-compile scripts/governance/prepare_v932_rollback.js --network base | Tee-Object -Variable out
  if ($LASTEXITCODE -ne 0) { throw 'Verify failed' }
  $rows = @($out | Where-Object { "$_" -match '^\{"verifiedBlock":' })
  if ($rows.Count -ne 1) { throw 'Expected one verification record' }
  $v = $rows[0] | ConvertFrom-Json
  if ($v.version -ne '9.3.2') { throw "version() is $($v.version), not 9.3.2" }
  if ("$($v.stakingImplementation)".ToLowerInvariant() -ne $env:STAKING_V932_IMPL.ToLowerInvariant()) { throw "The staking proxy points at $($v.stakingImplementation), not STAKING_V932_IMPL" }
  if ("$($v.lensImplementation)".ToLowerInvariant() -ne $env:LENS_V932_IMPL.ToLowerInvariant()) { throw "The Lens proxy points at $($v.lensImplementation), not LENS_V932_IMPL" }
  if ($v.onV931Implementation -ne $false -or $v.lensOnEarlierImplementation -ne $false) { throw 'A proxy is still on its earlier implementation' }
  $d = [DateTime]::ParseExact($env:EXECUTED_UTC, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
  if ([int]$v.autoClaimUpgradeMonth -ne ($d.Year * 12 + $d.Month)) { throw "autoClaimUpgradeMonth $($v.autoClaimUpgradeMonth) is not the execution block's UTC month" }
  if ([int]$v.currentAutoClaimMonth -lt [int]$v.autoClaimUpgradeMonth) { throw 'The current month is before the activation month' }
  [IO.File]::WriteAllText($vf, $rows[0], [Text.UTF8Encoding]::new($false))
  $rows[0]
}
```

The block requires a successful exit and the one verification record, version 9.3.2, the
staking proxy on `STAKING_V932_IMPL` and the Lens on `LENS_V932_IMPL` (neither on its
earlier implementation), and `autoClaimUpgradeMonth` equal to the UTC month of the
execution block, encoded as year × 12 + month (January is 1). Compare the reported block and
hash with independent evidence.
Verification checks both implementations, owners, wiring, executor and month at
the reported block. It compares baseline executables without compiler metadata
and requires the complete reviewed runtime for each new implementation.
Use a reviewed checkout with the baseline artifacts. The activation month must be
zero on v9.3.1 and between one and the current UTC month on v9.3.2. An earlier
positive month still needs independent confirmation from the activation receipt.
Contract verification does not authorize a worker restart. Keep the Step 7 pause.

- ERC-1967 implementation slots: staking = `STAKING_V932_IMPL`, Lens = `LENS_V932_IMPL`.
- `version()` = `9.3.2`; `owner()` = Timelock; `autoClaimExecutor()` = the executor above;
  `MAX_AUTO_CLAIM_POOLS()` = 50; `charityAccrued(pid)` = 0.
- `initializeV932()` reverts (already used).
- Lens `getPoolStats(pid)` works for every pool; `pendingCharityFor(pid)` = 0;
  `getStakedPools(wallet)` returns a known staker's pools.
- Spot-check stakes, `totalStakedByUser` and voting power for a few wallets against a
  pre-upgrade read.
- Frontend: nonprofit profile page loads (it calls `getPoolStats`).
- Portal: a wallet-change preflight no longer reports "Staking implementation changed".

Then write the record, as earlier releases did:
`governance-operations/<date>-staking-v932-execution-record.json` with the deployment,
schedule and execute transactions and blocks, the operation id and salt, both implementation
addresses and the hashes of their code, and the `ACTION=verify` output (the evidence files
of 2a, 2b, the record blocks, 5a, 5b and 5c hold all of these). Move this runbook
and the files beside it to `governance-operations/releases/<date>-v932/`.

### 5b. Reconcile the execution

`ACTION=verify` reads the state after the execution. The execution itself is reconciled
separately with the read-only `reconcile-execution.cjs` of the release tools (see "The
release session" for where they live and how they load ethers). It binds the execution to the one Timelock
operation recomputed from the reviewed calls and the saved `SALT`, and checks every position
across the execution block. The analytics `state.json` (exported as in "Before you start")
is its list of candidate positions and nothing more: the tool reads each one on chain at
both blocks and requires every pool's positions to add up to the pool's total, so a list
that misses a position fails with "the position set is incomplete" and cannot pass. Take
the newest index from before the execution. Any index works when its positions, with those
the tool adds itself (every pool's nonprofit wallet; this upgrade moves no position) and
those given with `--positions-file`, cover every position that holds a balance at either
block. An index from after the execution can miss a position that was closed since, and
fails if it holds a pool added since. To add missing positions, write their `pid:wallet`
keys as a JSON array in a file and add `--positions-file <file>` to the command.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  $tools = $env:OBN_TOOLS
  $positions = '<absolute path to the analytics state.json>'
  $evidence = Join-Path $env:OBN_EVIDENCE ('execution-upgrade-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json')
  foreach ($p in $tools, $positions, $evidence) {
    if (-not [IO.Path]::IsPathRooted($p)) { throw "Use an absolute path: $p" }
  }
  if (Test-Path -LiteralPath $evidence) { throw 'Keep earlier evidence. Choose a new file.' }
  foreach ($k in 'SCHEDULE_TX','EXECUTE_TX') {
    if ([Environment]::GetEnvironmentVariable($k) -notmatch '^0x[0-9a-fA-F]{64}$') { throw "$k must be the Base transaction hash (not the Safe Tx Hash)" }
  }
  node "$tools/reconcile-execution.cjs" --kind upgrade `
    --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL --salt $env:SALT `
    --schedule-tx $env:SCHEDULE_TX --execute-tx $env:EXECUTE_TX `
    --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --logs $env:LOGS_URL `
    --positions $positions --out $evidence
  if ($LASTEXITCODE -ne 0) { throw 'Execution reconciliation failed: read the FAIL lines' }
}
```

`--schedule-tx` and `--execute-tx` take the Base transaction hashes that the record blocks of
Steps 3 and 4 set (`SCHEDULE_TX`, `EXECUTE_TX`). Given a Safe Tx Hash instead, the tool
stops: no receipt exists for it.

Require `PASS` on all four checks and keep the evidence file and the printed lines.

- **timelock**: the operation id recomputed from the two reviewed calls (Lens
  `upgradeToAndCall(<LENS_V932_IMPL>, 0x)`, staking `upgradeToAndCall(<STAKING_V932_IMPL>,
  initializeV932())`), predecessor zero and `SALT`; its `CallScheduled` and `CallSalt` in the
  Step 3 receipt with a delay of at least the minimum read at that block; the Timelock's own
  ready time equal to schedule time plus delay and the operation done at the execution
  block; `CallExecuted` for that id only; the executor role closed and held by the Operator
  Safe; both proxies owned by the pinned Timelock before and after.
  **receipt.to is the Operator Safe, not the Timelock**, because the Safe makes the call
  (the schedule receipt may even name a relay contract that called the Safe). The tool
  identifies the executor from the Safe's own `SafeMultiSigTransaction` log: a plain call to
  the Timelock with exactly the `executeBatch` data, followed by `ExecutionSuccess` with the
  Safe transaction hash it recomputes (EIP-712, chain 8453). The schedule must show the same
  for `scheduleBatch`. A direct call is refused under the Safe-only rule.
- **implementations**: the staking proxy moved from v9.3.1 to `STAKING_V932_IMPL` and the
  Lens from its baseline to `LENS_V932_IMPL`, one `Upgraded` each; `version()` is 9.3.2.
- **positions**: principal, lock and reward debt of every position (from the analytics
  state, plus every nonprofit wallet) read at the block before and at the execution block on
  both state endpoints; every one unchanged; pool sums equal pool totals, their sum equals
  `globalTotalStaked`, custody covers it, and reward debt is at most amount × accumulator
  everywhere. The execution itself may emit only `Upgraded` and `Initialized`. A position
  touched by another transaction in the same block fails the check; review that
  transaction and pass it with `--accept-touched <hash>` only after review.

### 5c. BaseScan: both proxies on the new implementations

After 5a passed. `basescan-proxy-check.cjs` asks BaseScan to read each proxy's implementation
slot again (`--refresh`: an explorer request, not a chain transaction) and records its answer.
Then each proxy's page must show a proxy of the new implementation given here (never the
earlier one; while the page still shows the earlier one it is read again for about a
minute), and each new implementation's page must still equal its reviewed input, file by
file, as in 2b. The pages decide the result; BaseScan's answer to the re-read request only
helps it catch up.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Assert-Tools
  foreach ($k in 'STAKING_V932_IMPL','LENS_V932_IMPL') { if ([Environment]::GetEnvironmentVariable($k) -notmatch '^0x[0-9a-fA-F]{40}$') { throw "$k is not set: retype it from the release record" } }
  $code = $null
  $env:BASESCAN_API_KEY = Read-Secret 'Etherscan API key (etherscan.io, API V2)'
  try {
    node "$env:OBN_TOOLS/basescan-proxy-check.cjs" --staking-impl $env:STAKING_V932_IMPL --lens-impl $env:LENS_V932_IMPL --refresh `
      --out (Join-Path $env:OBN_EVIDENCE ('basescan-proxies-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.json'))
    $code = $LASTEXITCODE
  } finally { Remove-Item Env:BASESCAN_API_KEY -ErrorAction SilentlyContinue }
  if ($code -eq 3) { throw 'This key cannot read Base pages: do the BaseScan page checklist by hand for both proxies and both implementations, and record it' }
  if ($code -ne 0) { throw 'BaseScan does not show both proxies on the verified new implementations: read the FAIL lines; wait a few minutes and run 5c again' }
  'BaseScan shows both proxies on the new implementations, each verified with its reviewed input'
}
```

Exit 0: done. Exit 1: read the FAIL lines. A proxy page that still shows the earlier
implementation usually catches up within minutes: run 5c again later, or use "Is this a
proxy?" on the proxy's page (checklist point 5). A re-read request whose answer was lost (a
network error, a timeout or a server error) is not sent again: run 5c again; the pages
decide. An implementation page that no longer
matches its input: stop and ask the owner. Exit 3 (READ-BACK REFUSED): do the BaseScan page
checklist by hand, points 1 to 5, for both implementations and both proxies.

## Step 6 — Fill the on-chain records

This step describes first activation. For any return use the rollback section.
Earlier stakers may have incomplete records, and consent may predate the list.
Use complete consent history and staking balances to check these records. The
event-based worker discovers wallets independently of the two new indexes.

**The planner's counts are not enough.** The planner reads `optedIn` and `listed` only
for wallets it was given or that are already listed. A wallet whose consent is on but
that no input names is in neither count, so `optedIn = listed` and `toRegister = 0` can
both hold while that wallet stays off the list. The final check of this step is
therefore the read-only membership checker, which rebuilds consent from the chain
itself and compares by address.

**The tools.** `check-membership.cjs`, `reconcile-execution.cjs`, `reconcile-archive.cjs`,
`build-control.cjs`, `check-safe.cjs`, `check-queue.cjs` and `safe-tx-hash.cjs`, with their
`lib/` and `data/` folders, read the chain over JSON-RPC and can send nothing: the client
refuses every method that is not a read (`check-safe.cjs` also makes one GET to the public
Safe Transaction Service). The BaseScan tools of Steps 2b and 5c read the chain the same
way, and otherwise talk only to the Etherscan API V2 (verification requests to BaseScan,
never a chain transaction). They need Node 22 or later and ethers v6; `OBN_NODE_MODULES`
points at a folder whose `node_modules` holds ethers (the release session sets it to
`obn-project`). Their tests run offline with `node --test` (see their README). Keep them and
their evidence outside `obn-project` ("The release session"); give them absolute paths (the
blocks below refuse relative ones); they never overwrite an evidence file.

**Endpoints.** The membership check needs two state endpoints from different operators
(archive reads at the chosen block: `eth_call`, `eth_getStorageAt`, headers and receipts)
and one log endpoint that serves `eth_getLogs` over the whole range from block 51,788,354 at
the chosen `--log-range`. **One log source is enough for Step 6** (owner, 26 December
2026), declared with `--one-log-source`; the evidence then records "one log source". The
reason: no claim depends on the list this step fills. `autoClaimFor` checks only the
wallet's consent and consent nonce, never the list, and the claim worker reads consent from
events, never the list; `registerAutoClaimWallets` is open to anyone and safe to repeat, so a
wallet missed now can be listed at any later time at no risk. If two log endpoints are given
instead (`--logs2`), they must have different registrable domains (two host names of one
operator do not count) and different declared operators. Every endpoint's operator is
declared (`--rpc-operator`, `--rpc2-operator`, `--logs-operator`) and recorded. Receipts are
read from a state endpoint whose registrable domain differs from the log endpoint's. Before
Step 3, run the checker once in `--mode pre` to prove the endpoints can serve the scan. On 26
December 2026 no free public endpoint served wide log ranges except one operator (see the
tools' README).

1. Bring the two off-chain indexes past the activation block.
   - Analytics: start the daily workflow of the public `analytics` repository by hand and
     take `state.json` from its `data` branch once it has published. Its cursor must be at
     or after the Step 4 execution block.
   - Claim worker journal: **optional** (r3). The final check no longer needs it: the
     consent scan of step 2, read at a finalized block at or after activation, is what covers
     activation, and the worker indexes on its own once auto-claim is back on (Step 7). If
     the worker's view is wanted in the evidence, download its latest durable journal
     artifact, keep it untouched and give it as `--journal` (and `AUTOCLAIM_STATE`); it is
     checked at its own cursor, before or after activation. Never advance a copy with a
     simulation for this step, and never upload a copy as the durable journal.
   - Record the SHA-256 of every file used (`Get-FileHash -Algorithm SHA256`) with the
     evidence.
2. Build the consent input from the complete consent history. A wallet can be opted in
   with no stake and missing from the analytics state (and from a journal). Supplying any file disables the planner's
   automatic consent scan. The scan clears `ANALYTICS_STATE`, `AUTOCLAIM_STATE`,
   `WALLETS_FILE` and `REPAIR_FROM_BLOCK`, so it runs in a second Windows PowerShell console:
   open it in `obn-project`, run the session block there (it starts its own transcript), the
   tool hash check and the checkout check, then this block, after activation is finalized. Use
   fresh private output paths. Ignore the calls from this scan. The block stops at the first
   error and writes nothing if any check fails. It reads the logs from the session's log
   endpoint (`LOGS_URL`).

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     Assert-Tools
     Set-StrictMode -Version Latest
     $file = '<absolute path for a new consent-wallets.json>'
     $summary = '<absolute path for a new consent-summary.json>'
     foreach ($p in $file, $summary) {
       if (-not [IO.Path]::IsPathRooted($p)) { throw "Use an absolute path: $p" }
       if (Test-Path -LiteralPath $p) { throw 'Keep earlier evidence. Choose a new file.' }
     }
     foreach ($key in 'ANALYTICS_STATE','AUTOCLAIM_STATE','WALLETS_FILE','REPAIR_FROM_BLOCK') {
       [Environment]::SetEnvironmentVariable($key, $null, 'Process')
     }
     foreach ($key in 'BASE_MAINNET_URL','BASE_SEPOLIA_URL','LOGS_URL') {
       if ([Environment]::GetEnvironmentVariable($key) -notmatch '^https://') { throw "$key is not set: run the session setup block in this console first" }
     }
     $env:LOG_RPC_URL = $env:LOGS_URL
     $env:START_BLOCK = '51788354'
     $env:LOG_RANGE = '10000'
     $env:LOG_CONCURRENCY = '1'
     $env:READ_BLOCK = 'finalized'
     $out = npx.cmd hardhat run --no-compile scripts/governance/v932_register_wallets.js --network base
     if ($LASTEXITCODE -ne 0) { throw 'Consent scan failed' }
     $rows = @($out | Where-Object { $_ -match '^\{"block":' })
     if ($rows.Count -ne 1) { throw 'Expected one consent summary' }
     $scan = $rows[0] | ConvertFrom-Json
     if ($scan.source -ne 'events' -or $scan.readBlock -ne 'finalized' -or $scan.version -ne '9.3.2' -or
         $scan.history.fromBlock -ne 51788354 -or $scan.history.toBlock -ne $scan.block -or
         @($scan.history.wallets).Count -lt 1) { throw 'Check consent coverage' }
     $utf8 = [Text.UTF8Encoding]::new($false)
     [IO.File]::WriteAllText($summary, $rows[0], $utf8)
     [IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject @($scan.history.wallets) -Compress), $utf8)
     $scan | Select-Object block,blockHash,version,implementation,candidates,optedIn
     'WALLETS_FILE SHA-256 ' + (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
   }
   ```

   **Record the printed SHA-256 of `consent-wallets.json` now**, in the release record. Every
   later step compares the file with it; a file that changed after it was written is refused.
   If addresses must be added later, write a new file and record its hash, and keep the old
   file and hash with the evidence.

   Keep every address that changed consent, including later opt-outs. At rehearsal block
   75,099,926 the history held 24 distinct addresses; 23 of them had consent on, and 2 of
   those 23 held no stake (24 wallets in all, not 25). Derive fresh counts on release day.

   Print the unsigned calls with the analytics state and `WALLETS_FILE` (and the journal,
   if one is used) in the main release session with `REPAIR_FROM_BLOCK` unset. Include any
   additional reconciliation addresses in the wallet file while retaining all addresses from
   the scan. Save the output: the membership check reads the planner's summary line from it.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     Assert-Tools
     $env:ANALYTICS_STATE = '<absolute path to the analytics state.json>'
     $journal = ''   # optional: '<absolute path to the untouched durable journal>'
     $env:WALLETS_FILE = '<absolute path to the checked consent-wallets.json>'
     $recorded = '<SHA-256 recorded when consent-wallets.json was written>'
     $plan = '<absolute path for a new planner output file>'
     if ($journal) { $env:AUTOCLAIM_STATE = $journal } else { [Environment]::SetEnvironmentVariable('AUTOCLAIM_STATE', $null, 'Process') }
     $inputs = @($env:ANALYTICS_STATE, $env:WALLETS_FILE) + @($journal | Where-Object { $_ })
     foreach ($p in $inputs + $plan) {
       if (-not [IO.Path]::IsPathRooted($p)) { throw "Use an absolute path: $p" }
     }
     foreach ($p in $inputs) {
       if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Missing input: $p" }
     }
     if (Test-Path -LiteralPath $plan) { throw 'Keep earlier evidence. Choose a new file.' }
     if ((Get-FileHash -LiteralPath $env:WALLETS_FILE -Algorithm SHA256).Hash.ToLowerInvariant() -ne $recorded.ToLowerInvariant()) {
       throw 'WALLETS_FILE is not the file recorded when it was written'
     }
     [Environment]::SetEnvironmentVariable('REPAIR_FROM_BLOCK', $null, 'Process')
     $env:READ_BLOCK = 'finalized'
     $env:CHECK_RECORDS = 'true'
     $out = npx.cmd hardhat run --no-compile scripts/governance/v932_register_wallets.js --network base
     if ($LASTEXITCODE -ne 0) { throw 'Planner failed' }
     [IO.File]::WriteAllLines($plan, [string[]]$out, [Text.UTF8Encoding]::new($false))
     $rows = @($out | Where-Object { $_ -match '^\{"block":' })
     if ($rows.Count -ne 1) { throw 'Expected one planner summary' }
     $p = $rows[0] | ConvertFrom-Json
     $used = @("$($p.source)" -split '\+')
     foreach ($f in @('ANALYTICS_STATE','WALLETS_FILE') + @(if ($journal) { 'AUTOCLAIM_STATE' })) {
       if ($used -notcontains $f) { throw "The planner did not use $f" }
     }
     if ($p.version -ne '9.3.2' -or $p.checkedWholeRecords -ne $true) { throw 'Check the planner summary: version 9.3.2 and checkedWholeRecords' }
     $out
   }
   ```

   The first line identifies the snapshot, input scope and counts. Check the expected
   implementation and version, `source=ANALYTICS_STATE+WALLETS_FILE` (with
   `AUTOCLAIM_STATE` if a journal was given) and `checkedWholeRecords=true`. The next line gives batch sizes, followed by unsigned
   calls with `to`, zero value and `data`. A read at `latest` is provisional. For final
   verification require a finalized block at or after activation and the repair receipts.
3. Send each printed call from any funded account, as a raw transaction: to the staking
   proxy `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2`, value 0, with the printed `data` (up
   to about 3.3 KB of hex) pasted into the wallet's raw data field. Before sending each one,
   check that `to` is the staking proxy and that `data` starts with one of three selectors:
   `0x0b8aefc5` (`registerAutoClaimWallets(address[])`), `0x723bb563`
   (`syncStakedPools(address[])`) or `0xf09758e0` (`batchBootstrap(address[])`, item 5).
   Neither of the first two can record anything false: one lists a wallet exactly when its
   consent is on, the other only writes what balances show. On the fork audit of 26
   December 2026 the planner printed seven calls for 208 stakers, and all seven succeeded:
   one registration of 23 wallets (about 1.15M gas), five sync calls (about 2.50M gas for
   each call of 50 wallets, less for the last) and one `batchBootstrap`; about 11.7M gas in
   all. The script sizes sync calls from the pool count, because one wallet's sync reads
   every pool.
4. Rerun the plan (step 2, a new output file each time) on a finalized block
   covering all receipts (on Base about 20 minutes after the last one confirmed) until
   `toRegister` and `toSync` are zero. Then run the
   membership check at **the planner's exact block** (it takes the block and hash from the
   planner's summary line and refuses another block). It takes the activation block from
   the execution record: if the "Record the execution" block of Step 3 was not yet run a
   second time with `$step = 'execute'`, after finality, run it first:

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     Assert-Tools
     $tools = $env:OBN_TOOLS
     $mode = 'post'                                  # 'return' after a return (Rollback)
     # The activation block, from the record file of the execution (Step 4's record block; after
     # a return, the record of the return's execution). Never retyped.
     if (-not $env:EXECUTE_RECORD -or -not (Test-Path -LiteralPath $env:EXECUTE_RECORD -PathType Leaf)) { throw 'EXECUTE_RECORD is not set: set it to the record-execute-....json file of the execution' }
     $r = Get-Content -LiteralPath $env:EXECUTE_RECORD -Raw | ConvertFrom-Json
     if ($r.step -ne 'execute' -or "$($r.block)" -notmatch '^\d+$' -or "$($r.tx)" -notmatch '^0x[0-9a-f]{64}$') { throw "$env:EXECUTE_RECORD is not an execute record" }
     if ($env:EXECUTE_TX -and "$($r.tx)" -ne $env:EXECUTE_TX) { throw "$env:EXECUTE_RECORD records $($r.tx), not EXECUTE_TX $env:EXECUTE_TX" }
     if ($env:OP_ID -and "$($r.opId)" -ne $env:OP_ID) { throw "$env:EXECUTE_RECORD records operation $($r.opId), not OP_ID" }
     $activation = [string]$r.block
     $plan = '<absolute path to the last planner output file>'
     $summary = '<absolute path to consent-summary.json>'
     $control = "$tools/data/control-archive-75099926.json"
     $evidence = '<absolute path for a new membership evidence file>'
     $optional = @()
     if ($env:AUTOCLAIM_STATE) { $optional += @('--journal', $env:AUTOCLAIM_STATE) }
     foreach ($p in @($tools, $plan, $summary, $evidence, $env:WALLETS_FILE, $env:ANALYTICS_STATE) + @($env:AUTOCLAIM_STATE | Where-Object { $_ })) {
       if (-not [IO.Path]::IsPathRooted($p)) { throw "Use an absolute path: $p" }
     }
     if (Test-Path -LiteralPath $evidence) { throw 'Keep earlier evidence. Choose a new file.' }
     node "$tools/check-membership.cjs" --mode $mode `
       --rpc $env:STATE_A_URL --rpc2 $env:STATE_B_URL --logs $env:LOGS_URL --one-log-source `
       --rpc-operator $env:STATE_A_OPERATOR --rpc2-operator $env:STATE_B_OPERATOR --logs-operator $env:LOGS_OPERATOR `
       --planner-summary $plan --activation-block $activation `
       --expect-implementation $env:STAKING_V932_IMPL `
       --wallets-file $env:WALLETS_FILE --wallets-file-sha256 '<recorded SHA-256>' `
       --analytics $env:ANALYTICS_STATE --consent-scan $summary --control $control @optional --out $evidence
     if ($LASTEXITCODE -ne 0) { throw 'Membership check failed: read the FAIL line' }
   }
   ```

   Require exit 0, every check `PASS` (the journal check may be a skip), `"releaseEvidence":true`
   and `"logSources":"one log source"` on the result line (or `"two log sources"` when a
   second log endpoint of another operator was given with `--logs2` and `--logs2-operator`
   instead of `--one-log-source`). Archive the evidence file, the printed output (it lists
   the sorted listed addresses at the planner's block) and every input. The check proves, at
   that finalized block:
   - both state endpoints, of two declared operators with different registrable domains,
     agree on the block hash, version 9.3.2 and the expected implementation; the planner
     read the same block and hash;
   - the log endpoint returns `AutoClaimPreferenceChanged` and `Upgraded` events from block
     51,788,354 to the read block (with two log endpoints, identical lists from both), every
     event's block hash matches the state endpoints, and every event is in its receipt, read
     from a state endpoint of another operator than the log endpoint;
   - per wallet the events alternate on, off, on with nonces 1, 2, 3 and no gap, and
     `autoClaimPreference` on both state endpoints equals the last event for every wallet
     named by the events, any input, the list or the control set; a wallet whose nonce is
     not zero but has no event means the log endpoints dropped its history;
   - every wallet with consent on is in at least one input, and the on-chain list read
     with `autoClaimWalletAt` is exactly the set of enabled wallets, by address;
   - `WALLETS_FILE` has the recorded SHA-256 and holds every consent-scan wallet; the
     consent scan was read at or after activation on 9.3.2 and agrees with the replay at its
     block; the analytics state agrees and its cursor is at or after activation; a journal,
     if given, agrees with the replay at its own cursor;
   - positive control: all 24 wallets of the archived history at block 75,099,926 are in
     the replay with their archived state (23 enabled). A log source that drops events
     cannot pass this;
   - the planner reports `listed` and `optedIn` equal to the replay's enabled count,
     `toRegister=0`, `toSync=0` and `checkedWholeRecords=true`.

   On failure, stop and read the `FAIL` line. A wallet reported as enabled but missing
   from every input goes into a new `WALLETS_FILE` (record its hash), then repeat from
   step 2's plan. A lagging analytics cursor means indexing again (step 1); a consent scan
   read before activation means running step 2's scan again. Any disagreement between
   endpoints, a scan gap or a failed positive control means the evidence is unusable:
   change endpoints and repeat, never relax the check. What the check cannot prove: a
   wallet that the log endpoint omits **and** that no input, no list entry and no control
   entry names would stay unseen. The nonce read of every named wallet and the positive
   control make that unlikely; and such a wallet loses nothing, because no claim reads the
   list, and it can be registered by anyone whenever it is found. Keep all inputs and
   results for the next return.
5. The script also reports `toBootstrap` and prints a `batchBootstrap` call for stakers from
   before v9.3 that have not deposited, withdrawn or voted since. This is not new in v9.3.2
   and the call can be sent on v9.3.1 too, at any time. Such a wallet's first deposit,
   withdrawal or vote reads every pool to write its first voting checkpoint: about 25,000
   gas at 11 pools, about 1.2M at 300 pools, which the app's card flow would refuse. Sending
   the call while pools are few removes that for good. On 23 December 2026 one wallet was in
   this state (`0x0a60e17d5c98d491809cd8a15370c53806eec1ec`, one pool).

## Step 7 — Keeper

### First activation: the owner's plan (26 December 2026)

The owner asked for auto-claim to go back on as soon as the upgrade is done, and for Claude
to do the switching on the owner's go. In this order:

1. **Actions minutes.** Before any merge or dispatch in `client`, read this month's Actions
   usage and the organization's budget (GitHub billing; the private repositories share a
   monthly allowance, and scheduled jobs stop when it runs out). Stop and ask the owner if
   the claim day's runs would not fit.
2. **Before Step 3: the dual-version worker on `main`.** Merge the pull request "Auto-claim
   worker: claim on staking 9.3.1 and 9.3.2" (client branch `autoclaim-v932-small`), on the
   owner's explicit word for that pull request, and confirm its first run on 9.3.1: a
   `check_only` dispatch (worker tests and the read-only readiness check) and then the next
   daily index run at 20:17 UTC, both green, the daily run with its journal artifact uploaded.
   The live worker refuses 9.3.2 (its readiness check fails), so it must not be on `main`
   when the upgrade executes.
3. **Pause for the upgrade, before Step 3.** Set the repository variable
   `AUTOCLAIM_ENABLED` to `false`
   (`gh variable set AUTOCLAIM_ENABLED --body false --repo Olive-Branch-Network/client`) and
   apply the pause and reconciliation rule below: no run queued or in progress, the last
   journal artifact preserved, nothing submitted and unresolved.
4. **Right after Step 5 passes** (version 9.3.2, the expected implementations, the
   activation month): set it back to `true`
   (`gh variable set AUTOCLAIM_ENABLED --body true --repo Olive-Branch-Network/client`) and
   start a `check_only` dispatch
   (`gh workflow run monthly_autoclaim.yml --repo Olive-Branch-Network/client --ref main -f check_only=true`).
   Require it green: the worker tests and the read-only readiness check, now on 9.3.2. The
   next daily run at 20:17 UTC indexes the paused interval; confirm it is green and uploaded
   its journal. Report both runs to the owner.

The worker does not wait for Step 6: it reads consent from `AutoClaimPreferenceChanged`
events and never reads the on-chain list (`autoClaimFor` does not read it either). For the
first activation these four steps stand in for "Verification before restarting the worker"
below: the worker was rehearsed on both versions' compiled code (its pull request), runs on
9.3.1 in production before the upgrade, and its readiness check runs on 9.3.2 before any
claim day. After a rollback or a return every point of that section applies, as does the
month-end pause after a rollback.

### Timing around the 14th

Verified against the workflow on client `main` (`c18a4a5e`,
`.github/workflows/monthly_autoclaim.yml`) and its `vercel.json`, and against the worker:

- Claims happen only on the 14th, UTC. The workflow runs every half hour through the 14th
  (07 and 37 minutes past each hour), and the site's scheduler dispatches four send runs
  that day (00:20, 06:20, 12:20 and 18:20 UTC), because GitHub delivers the schedule late
  or drops it. On every other day one run at 20:17 UTC only indexes; the site also
  dispatches a `check_only` run on the 13th at 12:20 UTC.
- A run claims only if `AUTOCLAIM_ENABLED` is `true` when it starts (the `claim` job is
  skipped otherwise; a dispatched run still validates). Before each submission the worker
  checks again that it is still the 14th, UTC, and stops otherwise ("Claim window closed
  before submission"). There is no catch-up: on any later day the worker only indexes and
  flags the missed day. Each run indexes from its journal's cursor before claiming, so a
  run on the 14th also covers a pause that ended late on the 13th.

For January 2027:

- **Target:** Step 5 passed and the switch back on before **13 January, 20:17 UTC**, so that
  day's index run catches up first. Working back: Step 3's Safe transaction confirms at
  least 24 hours before Step 4, so schedule by about midday on 12 January and execute on
  the 13th.
- **Last moment for January's sponsored claims:** Step 4 executed and Step 5 passed before
  **14 January, 00:00 UTC**, then the switch back on at once; the runs of the 14th then
  index and claim. Steps 3 and 4 never fall on the 14th (the pause must cover them, and no
  run may be in flight across the switch).
- **Otherwise** (Step 3 later than about midday on 12 January): keep the pause through the
  whole 14th and execute on 15 January (UTC) or later. January's sponsored claims are then
  skipped. No reward is lost: rewards keep accruing, every user can claim by hand at any
  time, and the run of 14 February claims everything accrued since each pool's last claim.

### Pause and reconciliation rule for every change of implementation

Apply this rule before scheduling the first upgrade, a rollback or a return. Keep it
in effect through the delay, execution, finality and the checks for that direction.
Plan outside the 14th UTC. The contract checks the month. The worker enforces the day.

1. Set `AUTOCLAIM_ENABLED=false` in the client repository. Stop other senders, including
   manual runs outside Actions. This variable gates the workflow. A direct worker
   invocation with `AUTOCLAIM_SEND=true` can still send. Check scheduled, backup and
   manual dispatches, queued jobs, jobs already running and pending executor operations.
   Wait for the last run to finish and preserve its journal artifact. Cancelling a run
   can lose the latest journal. A pause cannot recall a submitted operation.
2. Compare the durable journal with executor history, operation status and receipts.
   Check for missing artifacts, `submitting`, `broadcast`, prior lost responses and
   claims in the current month. Record wallet, pools, month, consent nonce, attempt,
   version, operation hash if known and receipt block. Keep the pause if the first
   request's outcome is uncertain. Do not submit another operation to find a missing
   hash, erase an entry, bootstrap over history or infer non-dispatch from a timeout.
   A successful local simulation, a monthly record or a failed repeat cannot identify
   the original operation. Read-only lookups of known hashes can proceed. A
   versionless entry needs independent evidence of its history.
3. Recheck immediately before execution. If emergency governance action cannot wait
   for reconciliation, record the outstanding risk and keep every sender stopped
   through investigation. A final state check leaves time for a change before inclusion.
4. **After every rollback, keep all auto-claim senders off through the end of the
   rollback's UTC calendar month.** Record the execution block, hash, timestamp and
   earliest restart at 00:00 UTC on the first day of the next month. Use the chain
   timestamp, including when scheduling and execution straddle a month boundary.
   A return to v9.3.2 in the same month does not lift this pause. A further rollback
   starts a new pause. Do not shorten it based on a journal, wallet count, RPC logs
   or storage reads. Ordinary user claims remain available.
5. The date is only the earliest possible restart. Reconcile outstanding operations,
   complete the checks below and verify the active implementation. For a return,
   also verify reactivation and both record repairs. Restore the usual 14th UTC
   schedule without sending a catch-up claim outside the window.

### Recovering a lost response while paused

**The reviewed workflow has no way to restore a locally resolved journal.** Keep
submissions disabled if the latest trusted artifact needs correction. A local
file change, a dry run, an unrelated artifact or bootstrap cannot establish a
corrected durable history. Rehearse the entire recovery and subsequent restore
before relying on the worker on either version.

- Keep the original artifact, run and attempt identifiers, its digest, the worker
  revision and a separate record of the evidence for each correction. Check that
  the journal and users are objects keyed by job and address respectively.
  Stop on an array, malformed checkpoint, inconsistent status or missing history.
- If reviewing the experimental resolver, use only an isolated copy for
  `node resolve.mjs <journal file>`. A clean listing does not settle any attempt.
  Keep credentials and private service URLs out of evidence text.
- Bind any proposed resolution to the exact original attempt on Base, chain 8453.
  Compare the executor, operation hash, ordered calls, target, value and calldata
  with the account history. Check prior attempts with identical calls. Confirm the
  result and any paid pools against the receipt and chain history. A failed lookup
  or a client timeout cannot prove that nothing was dispatched. Keep the pause
  when a pending or late operation remains possible.
- Before restarting, verify that the authorized recovery path preserves the latest
  trusted state, changes only the reviewed entry and retains the evidence. Prove
  that the next scheduled selection restores that exact successor. Never test
  selection by enabling live submissions.

### Verification before restarting the worker

These checks apply to restoring automation after a rollback or a return (for the first
activation see "First activation: the owner's plan" above). The Step 7 pause and
reconciliation above remain required before scheduling and execution.

- Start from the reviewed client main event-based worker, with both staking
  versions allowed and at most 32 pools per call. Verify the exact deployed
  revision. Leave the experimental rollback detector and resolver out. Rehearse
  on both versions with the intended signer and sponsorship settings.
- In the reviewed workflow a manual `check_only=true` on main can validate while
  disabled. The claim job, including its simulation step, is gated by
  `AUTOCLAIM_ENABLED`. Leave it disabled. Run `npm run check` and a separate
  `AUTOCLAIM_SEND=false` simulation of the same worker in a controlled environment.
  Use an isolated copy of the latest journal for the simulation. Keep the durable
  original. The simulation can write its copy. Neither check reconciles open
  submissions or proves a completed entry agrees with live state.
- Use the Step 5 verifier to compare the implementation, version, executor,
  activation month, chain month and finalized execution receipt. Verify the actual
  call data and initializer history separately. v9.3.1 needs the baseline address,
  matching label and zero activation month. v9.3.2 needs the reviewed runtime with
  its own address at both immutable sites, the matching label and a nonzero month
  no later than the current one. Compare that month to the activation block's UTC
  month even after rollover. Verify the endpoint can serve storage and code at the
  requested blocks. A reported block number alone cannot establish freshness.
- Keep `AUTOCLAIM_START_BLOCK` at the original v9.3.1 activation. Resume the
  finalized consent event scan from the trusted journal cursor and hash. Check
  every interval during the pause, including opt-ins before v9.3.2 and opt-outs
  during rollback. Compare `indexedThrough`, `optedInWallets` and individual
  preferences to independent event and on-chain evidence at the same block.
  Verify direct stake, current month, previous claims and eligible pools for
  representative wallets. The worker requires no list checkpoint.
- Confirm `poolsPerCall` stays at most 32 on both versions, even though v9.3.2
  accepts 50. Keep the reviewed `AUTOCLAIM_MAX_CALLS_PER_OP` and
  `AUTOCLAIM_OP_GAS_BUDGET`. A smaller gas budget can reduce the batch.
  Verify the full operation against the sponsorship policy. Check that a
  version outside the approved pair fails both readiness and submission.

### Stop reasons and next checks

| Observation | Keep submissions paused and investigate |
| --- | --- |
| Unknown code, wrong label or executor, zero or future activation month on v9.3.2, nonzero month on v9.3.1, or state changed during a run | Compare the implementation slot, code, activation storage, initializer, owner, executor and execution receipts. Verify first activation used `initializeV932`, rollback used `setVersion("9.3.1")` and return used `reactivateV932`. Follow the reviewed governance path for any correction. Do not choose a call from the error text alone. |
| Stale cursor, changed block hash or incomplete consent coverage | Rebuild coverage on an isolated journal copy. Check all intervening events and receipts before restoring automation. |
| Window closed, simulation or signer failure | Establish whether dispatch occurred. Retry only after proven non-dispatch or terminal failure and a fresh check of unpaid pools, consent and month. |
| Unknown, inconsistent or incomplete journal entry, no hash or a disagreement between historical and live records | Resolve the original request from independent account history. Check all affected pools and current consent across versions. A dry run or a green summary does not clear this condition. |
| Known hash, dropped or pending operation, failed receipt, missing event or state mismatch | Reconcile by hash and receipt. Check each paid pool at its receipt block. Keep a hashless job on hold until resolved. |

The worker never waits for Step 6 or for the return's record repairs: it takes consent
from events and claims through `autoClaimFor`, and neither reads the on-chain list. After
the first activation it resumes as in "First activation: the owner's plan". After a
rollback or a return, resume only after the applicable pause period, verified state,
complete journal reconciliation, the worker's own consent coverage (its journal) and the
checks for that direction. Verify the first subsequent run and its uploaded journal. A
missed 14th leaves that month's sponsored claims to the next month's run. Manual claims
remain available.

## Step 8 — App, Oliver and records

Verify the actual client and worker revisions. The worker decodes staking events.
Check receipt handling, wallet prompts and the approval path on both versions.

**Order.** The client and portal changes prepared on 26 December 2026 (pull request texts
with the release notes) go out in this order:

| When | Change | Note |
| --- | --- | --- |
| Before Step 3 | client: card purchase gas ceilings (600,000 and 250,000) | Must be live before scheduling (compatibility table). |
| Before Step 3 | client: dual-version auto-claim worker | Step 7, "First activation". |
| Before Step 3 | portal: implementation list, with the 9.3.1 hash only, and the exact starter stake | A push to the portal's `main` deploys production: the owner's yes first. |
| During the 24-hour delay (after Step 3, before Step 4) | portal: the 9.3.2 hash added to the list (Step 3 prints it; read it again independently as keccak256 of the code at `STAKING_V932_IMPL`, which is fixed once Step 2 confirms, so the pull request can be prepared before Step 3) | Production deploy: the owner's yes first. |
| After Step 5 | client: Oliver's version text (9.3.1 to 9.3.2 in twelve languages), the reviewed change of 23 files and 48 lines only | On 26 December 2026 the Oliver work tree held more than that (32 files, among them the knowledge snapshot pinned to the unpublished release commit, the review hashes and the client `README.md`). Split it before any merge: the version text here; the knowledge switch as its own change, reviewed again, after the public sources are merged (below). |
| After Oliver's text, once the public sources are merged | the protocol documents (drafts r4: `documents/post-activation-r4` and `documents/translations-r4`), `obn-sdk`, `obn-security`, the client `README.md` and the client's reviewed copies of the protocol documents | Below. |
| Last | client: Oliver's knowledge sources and snapshot, regenerated from the protocol `main` commit that holds the public sources and the documents | Below ("Oliver"). Never from a branch commit or the unpublished release commit. |

The other prepared client changes (several nonprofits in one `adjustStakes` transaction in
the app and Oliver; Oliver's two live readings) are not part of this order: each says when
it may ship.

**The 9.3.2 sources on the public `main`.** The release commit `f0f3147f` also holds
unpublished v9.4 and Seed drafts, so it is not pushed. The owner chose on 26 December 2026
the recommended way instead: a new commit on public `main` with only the 9.3.2 files, each
byte-identical to the same path in the release commit. It is prepared locally (branch
`v932-public-sources`, made from public `main`): 68 files, the four release contracts and
the live Lens's source the upgrade tests use, `.gitattributes`, the release, rollback,
registration and state-check scripts, the two changed Safe generators, the 9.3.2 tests,
the wallet-change runbook update and the 9.3.2 evidence records; not `hardhat.config.js`,
not this runbook and nothing that carries later work. This runbook, moved with the
execution record (Step 5), is published in its own pull request on the owner's word, as
part of this step.

1. After Step 5, on the owner's word, push the branch and open the pull request to the
   public protocol repository; merge it on the owner's word.
2. A squash merge gives a new commit hash. The published documents' source links and the
   Oliver knowledge snapshot name **the merged commit** (the execution record keeps the
   release commit `f0f3147f`, whose 9.3.2 files the merged commit holds byte for byte):
   regenerate the Oliver snapshot from protocol `main` after the merge and after the
   documents, never from the branch commit.
3. Rebuild from the merged commit in a disposable checkout and compare the runtime hashes
   with the pinned ones: `0xec092d5e…9f4903` (staking, 22,557 bytes) and `0x7643fc1c…29dd`
   (Lens, 10,184 bytes). The owner agreed to this rebuild on 26 December 2026. The public
   `hardhat.config.js` does not carry the release settings for the staking contract:
   compile `OBNStakingPoolsV932` with solc 0.8.28+commit.7893614a, optimizer runs 1, viaIR,
   EVM version cancun, and the Lens with the project default (runs 500, viaIR, cancun).
   Record the result; a difference stops the document release.

**Prepared before Step 4, released only if a rollback executes.** List each in the release
record; do not build them unless needed (Rollback, step 5):

- client: the revert of Oliver's version text (the same 23 files and 48 lines, 9.3.2 back
  to 9.3.1 in all twelve languages);
- protocol: the revert of the r4 document changes (`README.md`, `WHITEPAPER.md`, `THESIS.md`
  and `docs/THESIS.md` together, and their translations), with the Oliver knowledge
  snapshot pinned back to the commit before them;
- `obn-sdk`: the deployment record and ABIs back to v9.3.1; `obn-security`: the evidence
  entry for the rollback; the client `README.md` and the client's reviewed copies of the
  protocol documents.

**At activation and after the execution record is available**

- Documents and records that name the old version: the protocol `README.md`,
  `WHITEPAPER.md`, `THESIS.md` and `docs/THESIS.md` (edit both thesis copies together) and
  their translations (version 9.3.1, the implementation address, the 32-pool limit,
  `_mintSlices` and the removed one-time functions, the Lens function list); `obn-sdk`
  (rerun `scripts/generate.cjs` for the deployment record and ABIs); the `obn-security`
  evidence repository (its README's "Updating after a deployment or upgrade"); the client
  `README.md`. Then sync the reviewed copies of the protocol documents in the client.
- Oliver: the answers and knowledge sources that name V9.3.1 or the 32-pool limit. Switch
  Oliver's knowledge sources only after the protocol `main` holds the new files (the merged
  public-sources commit above); a source file that does not exist there yet makes every
  live refresh fail. Distinguish the
  contract's 50-pool capacity from the worker's 32-pool limit. Regenerate the bundled
  snapshot from the published commit and compare each changed source against its
  explanation before updating review hashes. Verify the links to `StakingPoolsV932.sol`,
  `MonthlyAutoClaimUpgradeableV2.sol` and the new Lens. A local preview referencing
  an unpublished commit must stay offline. Release version-specific answers only
  after execution and revert them if staking rolls back.
- The new Lens reads are unavailable on the earlier Lens. An incomplete record triggers
  a full scan on the new Lens. A stale complete record after a rollback bypasses this
  fallback. Avoid relying on `getUserStats`, `getStakedPools` or `getAutoClaimStatus`
  until the return checks pass. Use direct balances while coverage is uncertain.

**Before any wallet can hold rewards in about 50 pools (not needed at 11):**

- "Claim all" sends every pool in one `claimMultiple` (profile page, Oliver). Split it into
  separate transactions of at most **50 pools**: first-ever claims on pools whose nonprofit
  wallet has delegated its votes cost about 190,000 gas each (50 pools about 9.8M), and a
  wallet may add up to half again to its own estimate, which puts 60 pools over Base's
  16,777,216 cap. For a Base Account each part must be its own `sendCalls`: several calls
  in one batch are one transaction under the same cap. A split claim is safe to stop and
  repeat; an already-claimed pool pays nothing and does not revert.
- "Stake to each" and "unstake from each" in Oliver batch one call per pool the same way
  and pass the cap at about 55 to 70 pools.
- The app reads each pool for each wallet in several places (profile, pool list, Oliver's
  wallet view). At 300 pools that is up to about 900 calls per refresh for Oliver, all of
  which must succeed. The Lens reads above reduce each to two or three requests.

## Emission phases after the release: three rules

v9.3.2 bounds the rate of a phase at 1,000 basis points and nothing else about it. The owner
(the Timelock, on the Safe's proposal) can still harm the schedule in three ways, all of them
also possible on v9.3.1 (review of 25 December 2026, L1). Until the contract is hardened in
v9.4, every `addPhase` proposal is checked against these rules before it is signed:

1. **A phase starts exactly where the last one ended.** The contract accepts a later start;
   the gap in between pays nothing.
2. **A phase has a real end date.** An end at the largest number can never be followed by
   another phase.
3. **Not after the last phase has run out without a plan.** Once the 3% fallback is paying
   (after the last phase's end, in 2035), a new phase changes what pools that have not been
   touched since then are owed for the time already passed: a phase starting later turns it
   into a gap paying nothing, a phase starting at the old end re-prices it at the new rate.
   Add the next phase before the last one ends. If that was missed, add two phases in one
   operation: a first one from the old end to a date after the operation will execute, at
   the fallback's own rate (300), so the time already passed keeps the rate it was earning;
   then the new phase from that date.

Phases are never removed, and each ended phase adds a little gas to every reward
calculation (about 7,500 gas per ended phase per pool touched), so phases are added
sparingly: years apart, as in the live schedule of five.

## Rollback

There is no on-chain rollback of the data changes, but v9.3.1's logic can be restored by a
Timelock operation, 24 hours after it is scheduled. `scripts/governance/prepare_v932_rollback.js`
builds both directions and checks the live state first (`DIRECTION=rollback` or `return`,
with `ACTION=check`, `schedule`, `execute` as in Steps 3 and 4, and `ACTION=verify`
afterwards). Prior fork results cover older tooling. Rehearse the history checks and
registration again before relying on them. Rollback targets the fixed v9.3.1 address.
Return requires the reviewed candidate build and committed release sources, including
`v932_repair_history.js`. Preserve all execution receipts, block numbers and hashes.

Pause before scheduling either direction and through the full delay and verification.
After any rollback the Step 7 month-end pause applies even on an early return. A pause
covering the entire 14th UTC skips that month's automatic run. Users can still claim.

**Rolling back**

1. Apply the Step 7 pause and reconciliation rule.
2. Schedule and execute the rollback batch, both as Safe transactions (only the Safe can
   execute): one call,
   `upgradeToAndCall(0x416dfFfDc4245a9f4C38f05d203AEcaC5E24908f, setVersion("9.3.1"))`.
   Reset the version string in the same call. The v9.3.1 initializer cannot run
   again. The worker accepts both labels. Use the independent verification checks
   to catch a label and code mismatch. An omitted call needs a new Timelock operation.
   Before signing, check in the Safe Transaction Builder as in Step 3: target is the
   Timelock, one inner call to the staking proxy, and its inner data starts with
   `0x788bc78c` (`setVersion`) and encodes the string `9.3.1`. Keep `SALT`, `OP_ID` and
   `ROLLBACK_LENS` the same for `ACTION=execute`; the script refuses a mismatch.
   The same read-only checks as Steps 3 and 4 apply, with `--kind rollback` (add
   `--rollback-lens` when the batch also moves the Lens):
   - before the schedule is signed: `check-queue.cjs --require-clean` and `check-safe.cjs`
     (3a), then `safe-tx-hash.cjs --step schedule --kind rollback` on the schedule file,
     compared on every signing device (3c), and `check-safe.cjs --require-safe-tx` (the
     "Before the second signature" block) before the second signature;
   - within an hour after it confirms: `check-queue.cjs --require-only <rollback OP_ID>
     --state waiting --kind rollback` (3d);
   - before the execution is signed: `check-safe.cjs`, `check-queue.cjs --require-only
     <rollback OP_ID> --state ready --kind rollback`, and `safe-tx-hash.cjs --step execute
     --kind rollback` on the execute file (Step 4).
   Record the Base transaction hashes of both Safe executions.
   Use this revision's forms of these checks: the session block, the tool hash check and the checkout check in every console, and `Assert-Tools` first in every block that runs a tool or Hardhat; `--no-compile` on
   every `hardhat run`; a new `--out` file for every `safe-tx-hash.cjs` run, signing only
   from a run that passed (a failed run shows no hash) and setting `SCHEDULE_HASH_FILE` or
   `EXECUTE_HASH_FILE` to that run's file; the "Before the second signature" and "Record the
   execution" blocks of Step 3 with `OP_ID` set to the rollback's operation id; and the
   finality check of 3d, which reads the schedule block from the rollback's schedule record,
   before reading the queue back.
   The rollback deploys nothing, so there is nothing new to verify on BaseScan; after it,
   the staking proxy's BaseScan page should show v9.3.1 again.
3. The Lens stays where it is: the v9.3.2 Lens works against both staking versions and
   checks every pool while v9.3.1 is live. `ROLLBACK_LENS=true` adds the Lens to the batch
   if the Lens itself is the problem.
4. Require `ACTION=verify` to exit successfully with version 9.3.1,
   `onV931Implementation: true`, zero activation month and the intended Lens.
   Follow Step 7 for the paused checks and earliest permitted restart. While
   `AUTOCLAIM_ENABLED=false` the workflow does not index at all (its claim job does
   not run); when restarted, the worker resumes indexing consent from its saved cursor.
   It must catch up before claiming. Estimate coverage over the whole interval.
   At 10,000 blocks per request allow roughly 43 requests per elapsed day, and at
   the default of 100 roughly 4,320. Validate throughput and budget on an isolated
   copy well before the next eligible 14th. Never enable live runs just to catch up
   during the pause.
5. Gate v9.3.2-only actions, including `adjustStakes`, at the change. Recheck any
   queued calldata, calls above 32 pools and old approvals. The portal can still
   recognize the v9.3.1 hash. Keep competing changes paused during the transition.
   Release the reverts prepared before Step 4 (Step 8): Oliver's version text back to
   9.3.1 first, then the documents, `obn-sdk`, `obn-security` and the client copies.
6. Record balances, debts, votes, nonprofit positions, locks and phases at the
   switch. Compare to the expected state at a common block. Reconcile the rollback
   execution as in Step 5 ("Reconcile the execution"), with `--kind rollback
   --staking-impl <the v9.3.2 implementation being left>` (add `--rollback-lens` if the
   batch also moved the Lens), the rollback's `SALT` and the Base transaction hashes of
   both Safe executions (not the Safe Tx Hashes). It binds the operation to
   `upgradeToAndCall(0x416dfFfDc4245a9f4C38f05d203AEcaC5E24908f, setVersion("9.3.1"))`,
   requires version 9.3.1 afterwards and requires principal, lock and reward debt of
   every position unchanged across the switch. Verify each legacy
   charity bucket is zero on v9.3.1. The v9.3.2 getter always returns zero.
   The old code restores broader lock, seed, wallet and phase powers. Maintain
   the v9.3.2 restrictions operationally, review intervening governance actions
   and repeat the historical lock and funding checks before any return.

What a rollback costs:

- **Monthly limit.** v9.3.1 cannot read v9.3.2's monthly bits. It could settle a
  pool again that month. Both implementations advance the same reward debt, so
  this claims only the new pending balance. Extra settlement changes timing,
  can change rounding and can cost sponsorship. Enforce the Step 7 pause.
- **The two new records go stale.** v9.3.1 maintains neither the opted-in list nor
  staked-pool bits. Save the rollback execution block even if a return is not planned.
  Do not discard evidence of an earlier unrepaired rollback.

**Returning to v9.3.2**

1. Pause the keeper and reconcile any unresolved signer operation. Prepare the Step 6
   files and a funded account. Establish the last verified baseline for balances, locks,
   consent and records. Identify the **earliest unrepaired rollback execution block**
   from the proxy's `Upgraded` events and receipts. Use it for all the following runs.
   Do not use the schedule block, latest rollback alone or the analytics cursor.

   ```powershell
   $env:REPAIR_FROM_BLOCK = '<earliest unrepaired rollback execution block number>'
   $env:LOG_RPC_URL = '<HTTPS Base endpoint with full Timelock and staking log coverage>'
   ```

   Set `LOG_RPC_URL` explicitly for each history scan. There is no public fallback.
   Use a state endpoint that serves historical code, storage, block headers and
   contract calls at the initial snapshot throughout **both** long scans. Check
   archive coverage and rate limits first. If a snapshot ages out, stop and
   repeat with a capable endpoint. Never substitute latest state for a pinned read.
   The staking scan covers both boundary blocks and all intervening activity, including repeated
   rollbacks. Budget for the full range at each run. The default `LOG_RANGE` is 100
   blocks per request. Use a larger tested range if supported. Reconcile the printed
   upgrade sequence to independent receipts and verify endpoint coverage. A valid
   later rollback block can still omit an earlier window. If completeness is uncertain,
   keep the worker and record-dependent reads paused and investigate the missing history.
2. Apply the Step 7 pause and reconciliation rule before scheduling the return.
   Use `prepare_v932_rollback.js` with `DIRECTION=return` for `check`, `schedule` and
   `execute`. Run the read-only checks of Steps 3 and 4 around each Safe transaction, with
   `--kind return --staking-impl <V9.3.2 impl>` (and `--lens-impl <LENS_V932_IMPL>` when the
   batch first restores the Lens): `check-queue.cjs --require-clean` and `check-safe.cjs`
   before the schedule is signed, `safe-tx-hash.cjs` on each file, `check-queue.cjs
   --require-only <return OP_ID> --state waiting` within an hour after the schedule and
   `--state ready` before the execution is signed. Each scans Timelock logs from deployment, compares roles and
   operations with on-chain state and checks the tail for intervening activity.
   Use `TIMELOCK_LOG_RANGE` for the separate Timelock scan (default 10,000 blocks).
   Require an empty queue for `check` and `schedule`. For `execute` require only
   the exact ready return operation with its saved `OP_ID` and `SALT`. If the
   Timelock changes during the scan, repeat the checks.

   Before signing, reconcile the Safe's Timelock history and outstanding proposals
   independently. Count distinct scheduled operation ids through the same block,
   including cancelled and executed operations. Compare this count to
   `operationsChecked`. A batch can contain several calls, and a cancelled id can
   be scheduled again. Use `timelock_history.cjs` at `TO_BLOCK=checkedThrough`
   with independent log and state endpoints and `OUT` set to a fresh evidence file.
   Compare the block hash, exact ids, status, role grants and receipts as well
   as the count. Omit `--require-clean` when the intended return is already
   scheduled and verify that it is the only open operation. Stop on discrepancies
   or incomplete history. Clear `TO_BLOCK` and `OUT` before unrelated runs.

   Compare every printed phase with the approved schedule. The script checks
   the five original phases and reads every appended phase, requiring contiguous
   dates, a positive duration, an end below the uint256 maximum and at most
   1,000 bps. Apply the emission policy above to timing and fallback history.
   The script rechecks phases, active implementations, wiring, owners, executor,
   zero activation month, empty legacy charity buckets and nonprofit positions.
   It checks lock keys from `LockedAmountSet` and both sides of `CharityWalletUpdated`. Investigate
   a lock outside the current wallet or above the stake. Syncing cannot change a lock.
   A lock untouched since before the scan needs an earlier census. The automatic
   check after `returnCheckBlock` covers Timelock events only. Independently
   check staking `LockedAmountSet`, `CharityWalletUpdated` and `Upgraded` events
   from the next block through `checkedThrough` and onward to the latest block
   before signing. If any appeared, review the changes and repeat the return
   preflight from the original repair start. Check the actual
   latest state again before signing, including the retained Lens and its wiring,
   executor, legacy buckets, roles, registry, competing operations and any intervening
   activity. Keep the same Safe parameters. If the Lens was rolled back the batch
   first restores it. The staking call is
   `upgradeToAndCall(<V9.3.2 impl>, reactivateV932())`. The initializer cannot run twice.
   `reactivateV932()` restores the version string and records the month, so auto-claims
   v9.3.1 made that month stay binding. In the Safe Transaction Builder the inner data is
   exactly `0x44acdf92`. If the call data is left out, the contract works but refuses every
   auto-claim and still reports version 9.3.1, until the owner calls `reactivateV932()`,
   which is another 24-hour operation. Keep `SALT`, `OP_ID`, `STAKING_V932_IMPL` (and
   `LENS_V932_IMPL` if used) the same for `ACTION=execute`. Record the execution block.
   Run `ACTION=verify` and the independent Step 5 comparisons at the return, including
   the activation month, intended implementation addresses and configured executor.
   Reconcile the return execution as in Step 5 ("Reconcile the execution"), with
   `--kind return --staking-impl <V9.3.2 impl>` (add `--lens-impl <LENS_V932_IMPL>` when the
   batch first restores the Lens), the return's `SALT` and the Base transaction hashes of
   both Safe executions (not the Safe Tx Hashes).
   It requires the staking call to be exactly `upgradeToAndCall(<V9.3.2 impl>,
   0x44acdf92)`, version 9.3.2 afterwards and every position unchanged in principal, lock
   and reward debt.
3. Keep the same `REPAIR_FROM_BLOCK` and logs endpoint. Set the Step 6 file inputs:
   the analytics state with its cursor at or after the return execution block (Step 6,
   step 1), and `WALLETS_FILE` from the consent scan of Step 6, step 2, run again after the
   return is finalized (its `version` must be 9.3.2). A journal is optional, as in Step 6.
   Include earlier candidates and any missing addresses in `WALLETS_FILE`; when the file
   changes, write a new one and record its SHA-256 as in Step 6. Run the read-only planner
   after the return. A `latest` run can identify work early, but is provisional. The final
   verification must use `finalized`.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     Assert-Tools
     if (-not $env:REPAIR_FROM_BLOCK -or -not $env:LOG_RPC_URL) { throw 'Set REPAIR_FROM_BLOCK and LOG_RPC_URL as in step 1' }
     $env:CHECK_RECORDS = 'true'
     $env:READ_BLOCK = 'latest'
     npx.cmd hardhat run --no-compile scripts/governance/v932_register_wallets.js --network base
     if ($LASTEXITCODE -ne 0) { throw 'Provisional planner run failed' }
   }
   ```

   Require `checkedWholeRecords` and coverage `declared-rollback-range`.
   Inspect the inputs in `source`, the block and hash, both boundaries, each upgrade
   and the printed log wallets. Require `ANALYTICS_STATE` and `WALLETS_FILE` (and
   `AUTOCLAIM_STATE` if a journal is used), including the preserved consent addresses,
   together with `rollbackHistory`. The script
   adds deposit and withdrawal users, both
   sides of wallet changes, lock and preference changes to the candidate files and
   listed wallets. This includes people who fully exited, moved, opted out or changed
   pools without changing their count. Extra candidates are expected. A file-only
   run with `CHECK_RECORDS=true` is insufficient. An active count mismatch needs
   investigation before relying on any record-dependent view.

   Verify each open call and its receipt. Rerun with identical inputs and the original
   start, even if a wallet has since disappeared from the latest index. Repeat until
   `toRegister` and `toSync` are zero on a finalized block covering the return and
   all repair receipts. Archive inputs, coverage and results. If another rollback
   intervenes, keep the earliest outstanding start. A zero only covers the candidates
   actually checked. The log provider can omit events without raising an error.

   Run the final planner with this block. It is Step 6's plan with `REPAIR_FROM_BLOCK`
   kept and checked instead of cleared; nothing in it is to be edited but the values in
   angle brackets. Save the output to a new file.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     Assert-Tools
     $recordedRepair = '<earliest unrepaired rollback execution block, as recorded in step 1>'
     if ($env:REPAIR_FROM_BLOCK -ne $recordedRepair) { throw "REPAIR_FROM_BLOCK is '$env:REPAIR_FROM_BLOCK', not the recorded $recordedRepair" }
     if (-not $env:LOG_RPC_URL) { throw 'LOG_RPC_URL is not set: keep the logs endpoint of step 1' }
     $env:ANALYTICS_STATE = '<absolute path to the analytics state.json, cursor at or after the return>'
     $journal = ''   # optional: '<absolute path to the untouched durable journal>'
     $env:WALLETS_FILE = '<absolute path to the checked consent-wallets.json>'
     $recorded = '<SHA-256 recorded when that consent-wallets.json was written>'
     $plan = '<absolute path for a new planner output file>'
     if ($journal) { $env:AUTOCLAIM_STATE = $journal } else { [Environment]::SetEnvironmentVariable('AUTOCLAIM_STATE', $null, 'Process') }
     $inputs = @($env:ANALYTICS_STATE, $env:WALLETS_FILE) + @($journal | Where-Object { $_ })
     foreach ($p in $inputs + $plan) {
       if (-not [IO.Path]::IsPathRooted($p)) { throw "Use an absolute path: $p" }
     }
     foreach ($p in $inputs) {
       if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Missing input: $p" }
     }
     if (Test-Path -LiteralPath $plan) { throw 'Keep earlier evidence. Choose a new file.' }
     if ((Get-FileHash -LiteralPath $env:WALLETS_FILE -Algorithm SHA256).Hash.ToLowerInvariant() -ne $recorded.ToLowerInvariant()) {
       throw 'WALLETS_FILE is not the file recorded when it was written'
     }
     $env:READ_BLOCK = 'finalized'
     $env:CHECK_RECORDS = 'true'
     $out = npx.cmd hardhat run --no-compile scripts/governance/v932_register_wallets.js --network base
     if ($LASTEXITCODE -ne 0) { throw 'Planner failed' }
     [IO.File]::WriteAllLines($plan, [string[]]$out, [Text.UTF8Encoding]::new($false))
     $rows = @($out | Where-Object { $_ -match '^\{"block":' })
     if ($rows.Count -ne 1) { throw 'Expected one planner summary' }
     $p = $rows[0] | ConvertFrom-Json
     $used = @("$($p.source)" -split '\+')
     foreach ($f in @('ANALYTICS_STATE','WALLETS_FILE','rollbackHistory') + @(if ($journal) { 'AUTOCLAIM_STATE' })) {
       if ($used -notcontains $f) { throw "The planner did not use $f" }
     }
     if ($p.coverage -ne 'declared-rollback-range' -or $p.checkedWholeRecords -ne $true -or $p.version -ne '9.3.2') {
       throw 'The planner did not cover the rollback history with whole records on 9.3.2'
     }
     $out
   }
   ```

4. Run the membership check of Step 6, step 4, at the final planner's block with
   `$mode = 'return'` and `EXECUTE_RECORD` set to the record file of the return's execution
   (the "Record the execution" block of Step 3 run with `$step = 'execute'` and `OP_ID` the
   return's operation id); the block reads the activation block from it. Return mode also
   requires the planner's coverage `declared-rollback-range` and `rollbackHistory` in its
   `source`. The consent scan must be read at or after the return block, on 9.3.2; a
   journal is optional and checked at its own cursor. Require exit 0, every check `PASS`
   (the journal check may be a skip) and `"releaseEvidence":true`. Archive the evidence
   file and the printed sorted list.
5. Keep the worker's original start block and trusted journal cursor. Verify
   consent history through the latest finalized return and compare direct state,
   repaired records and dry-run wallet coverage. Complete the restart checks
   in Step 7. Repair starts at the earliest unrepaired rollback. Clear the
   repair settings before an unrelated operation.

## Evidence

- On the build to release (22,557 bytes, `0xec092d5e…9f4903`), all of 25 December 2026:
  `v932-fork-rehearsal.json` and `v932-fork-rehearsal-2026-12-25.log` (mainnet fork, block
  74,666,038, 4 of 4); `v932-sepolia-pilot-reopened-2026-12-25.md` and `.json`;
  `v932-static-analysis-reopened-2026-12-25.md` and `.json`;
  `independent_v932_reopen_review_2026-12-25.md` with `test/IndependentV932ReopenReview.test.js`;
  the rerun at the top of `independent_v932_invariant_campaign_2026-12-25.md`;
  `test/V932ClosedPaths.test.js`. Summary: `v932-changes-after-audit-2026-12-24.md`, section 5.
  The entries below that are dated 25 December and do not name this build are about the
  build frozen that morning (`0x302ed547…0ff17b`).
- `v932-sepolia-pilot-2026-12-25.md` and `.json` cover the superseded `0x302ed547…`
  candidate on Base Sepolia, 25 December 2026. Deployed code compared with the recorded build. The worker's
  December claims through the testnet paymaster (52 pools in one operation); `adjustStakes`;
  the wallet-change rules on a pool added for it; the phase bound; rollback, return and the
  return without call data. The repeat auto-claim after a rollback described under
  "Rollback" was seen there.
- `v932-static-analysis-2026-12-25.md` and `.json` cover Slither on `0x302ed547…`, on the
  live v9.3.1 source for comparison, and its upgrade check from one to the other; every
  result in the release's source files read against the code. No result calls for a change.
- `test/V932.test.js` (23 tests): v9.3.1 and v9.3.2 produce identical balances, accounting
  and per-pool events for the same actions (to the wei); upgrade safety; monthly limits
  across the upgrade month and the 240-pool word boundary; per-call cap; the opted-in list;
  the staked-pool record through deposits, withdrawals, bootstrap migration, forced exit, a
  120-step mixed sequence and the 240-pool boundary; a rollback to v9.3.1 and return with
  the release tooling's own call data, the version string and monthly limit kept and both
  records repaired; a return that skips the activation call refuses auto-claims until the
  owner reactivates; Lens compatibility and the new Lens reads; gas and size budgets.
- `test/IndependentV932Audit.test.cjs` (5 tests, written by the October reviewer and
  updated): the 50-pool cap with every nonprofit wallet delegated; a direct v9.3.1 to v9.4
  upgrade no longer bypasses the monthly limit, with or without the activation call.
- `test/V932ReleaseFork.test.js`: on a Base mainnet fork, the exact batch from
  `scripts/governance/v932_release.js` is scheduled by the impersonated Safe and executed
  after 24 hours. Starting from the same state and timestamps, a v9.3.1 branch and a v9.3.2
  branch run the same real-wallet actions; every indexed live staker's positions, pending
  rewards, totals, checkpoints and balances, every pool and Lens view, and every per-pool
  event and payout must match. The follow-up calls of Step 6 are then sent from an
  unrelated account and every wallet's record is checked against its balances and consent.
  Since 23 December 2026 it first asserts that the executor role is not open and that the
  Safe holds it, and the impersonated Safe executes every batch as well as scheduling it.
  Result: `v932-fork-rehearsal.json`.
  Passed again 23 December 2026 at Base block 73,805,953 (the analytics index's own cursor
  block), after `main` was merged into the draft, with Safe-only execution: 11 pools, 208
  indexed stakers, 214 wallets compared, all states, events and payouts identical; 208
  wallets synced in 5 calls and all 22 opted-in wallets listed; the same-month repeat
  refused; rollback and return through the Timelock as below. The figures that follow are
  from the first full run.
  Passed 23 November 2026 at Base block 61,398,870, rerun after the re-review's changes:
  11 pools, 208 indexed stakers (214 wallets with protocol and test addresses), all states,
  events and payouts identical. Census: per pool, the indexed wallets' balances sum to the
  pool total, the grand total equals `globalTotalStaked`, and every wallet's
  `activePoolCount` equals its number of staked pools, so no stake sits outside the index.
  208 wallets synced and all 21 opted-in wallets listed, all matching; a repeat of a real 14
  November mainnet auto-claim was refused in the same month on both versions. A second fork test
  confirmed a v9.3.1 auto-claim earlier in the upgrade month still blocks a repeat after the
  upgrade. A third ran a rollback and a return through the Timelock with the batches of
  `prepare_v932_rollback.js`: the proxy reported 9.3.1 on the live v9.3.1 implementation,
  the v9.3.2 Lens kept working, and after the return the proxy reported 9.3.2, a pool
  v9.3.1 had auto-claimed that month stayed refused, and the open calls brought both
  records back in line.
- `test/IndependentV932Fork.test.cjs`: the reviewer's own batch and sampled-payout
  comparison, passed at the same block (10 pools sampled), and again on 23 December 2026 at
  block 73,805,953 (11 pools sampled).
- Keeper, 23 November 2026, on a local fork node of the same block reporting chain 8453:
  the worker with v9.3.2 support planned the December claims in simulation before and after
  the upgrade batch and the Step 6 calls. Both runs produced the same 10 two-wallet
  operations covering the same 20 wallets and 87 wallet-pool claims. On v9.3.2 the run
  started with no indexed wallets at all and took every wallet from the on-chain list.
- Second independent review, 23 November 2026: `independent_v932_review_2026-11-23.md`.
  It included a 180-action randomized payout differential and model checks of the monthly
  words, the opted-in list and the staked-pool record at 300 pools.
- Re-review of the fixes made after it, 23 November 2026:
  `independent_v932_rereview_2026-11-23.md`. It found the six fixes correct and the
  rollback procedure wrong on the version string and the record repair; the contract,
  tooling, worker and this runbook were changed in response. A third look at those changes
  (same file) passed the contract with no finding above low, after a 450-step random model
  of claims, rollbacks and returns and a run of the rollback script on a mainnet fork, and
  found a defect in the worker change, since fixed.
- Security review of the superseded `0x302ed547…` candidate on 25 December 2026.
  `independent_v932_security_review_2026-12-25.md`. Three separate sessions (several pools
  in one call; who can touch a position; upgrade, rollback and release tooling) and a fourth
  on the one function changed afterwards. No finding in the contract above low; the one low
  finding that was a step back from v9.3.1 was closed in the contract. Their tests are kept:
  `IndependentV932SecurityAdjust` (7), `IndependentV932SecurityAdmin` (10),
  `IndependentV932SecurityUpgrade` (15), `IndependentV932GuardReview` (8).
- Mainnet-fork rehearsal of `0x302ed547…` on 25 December 2026 at Base block 74,666,038
  (the analytics index's cursor block), commit `47c14a034`, four of four: the upgrade with
  identical state, events and payouts for 214 wallets in 11 pools; the earlier auto-claim of
  the month honoured; rollback and return; and the December changes against live state
  (several pools in one call against the same single calls, the wallet-change rules for
  every pool, both approved procedures through the Safe and the delay, the phase bound).
  See `v932-fork-rehearsal-2026-12-25-candidate-302ed547.json` and the matching
  candidate log. The unsuffixed JSON and log now describe the reopened build.
  The Step 1 preflight pass was reported in prose. Retain the next actual output.
- Audit of the whole release, 23 December 2026: `independent_v932_audit_2026-12-23.md`.
  Six separate reviews: contract security, gas and size, the app and Oliver, the portal and
  its automation with analytics, and the merged claim worker twice. No finding in the
  contract above low and no change to the bytecode. It found that this runbook and the fork
  rehearsal still assumed an open Timelock executor, that the portal would refuse wallet
  changes after the upgrade, and that the worker trusted a staked-pool record it had not
  proved; all three are corrected. The reviewer's own checks are kept as
  `test/V932Audit20261223.test.js` (9 tests).
- Base Sepolia pilot, 23 November 2026, first with the build from before the re-review's
  contract change (the differences are the activation on return, the suspension on leaving,
  and one view), on the September pilot deployment (staking proxy
  `0x94c1ca0eD9bEeb7C65C8E45f4bfd438de57De087`, owned by a test key, no Timelock): the proxies
  were upgraded to this draft (staking implementation
  `0x217d6538b028d6c67e04c94D0F2AA343573D180e`, Lens `0x99EDaA621b529096674C4d0340974950734E121a`),
  the two follow-up calls were sent, and the pilot was grown to 50 pools. The worker's
  v9.3.2 code, taking its wallets from the on-chain list only, then claimed 46 pools for
  one wallet in a single operation sponsored by the real testnet paymaster: transaction
  `0x0817a68aca768032ffae2b60ca55f5a02383eaf4e797dad1c6f3e7397994d8e3`, 3,978,977 gas, 46
  claim events and 49 token transfers (46 nonprofit mints plus one each for the staker, the
  treasury and the fund). The 4 pools v9.3.1 had auto-claimed for that wallet earlier in the
  month were left out, as were two wallets already claimed that month. Opting a wallet out
  and in again changed the on-chain list from 3 to 2 to 3. Mainnet uses a different
  paymaster policy, which this does not prove.
- Base Sepolia rollback rehearsal, 24 November 2026 (UTC), same pilot, with the final
  build: staking implementation `0x22C00552B879dc81467e580768a6f8683327C540`, runtime hash
  `0xad89429bbbf99a81af8a01eed4d44b61500f836fd80126afe044a705e515dc63`, the bytecode the third
  review passed. The pilot has no Timelock, so the owner key sent the same calls directly,
  with the call data of `scripts/governance/v932_release.js`.
  - Rollback (`0xbc8c9715148126e1da9aa496509d5ee8738578d601a040017602ae3656b83e1a`): the
    proxy ran the pilot's v9.3.1 implementation, whose code matches the local v9.3.1 build,
    and reported 9.3.1; the stored upgrade month was cleared; the v9.3.2 Lens kept working
    and checked every pool.
  - While v9.3.1 was live, one wallet moved its stake from pool 1 to pool 2 and another
    turned auto-claim off. The worker, on its v9.3.1 path, auto-claimed the new pool through
    the real testnet paymaster
    (`0xd35ea5983379a2726c7784c60446e5a709e1e1b5bd9277a7149d0a5fb8160ecd`).
  - Return with `reactivateV932()`
    (`0x9c2092e3d3022c0f036ae3aecf63821b51d79c016e5d7bea96f7d864be1e4087`): the proxy
    reported 9.3.2 and the month was recorded again; an auto-claim of the pool v9.3.1 had
    claimed was refused (`NoClaimableRewards`). Before the repair calls the list still held
    the opted-out wallet and the Lens showed pools 0 and 1 for a wallet staked in 0 and 2;
    after `registerAutoClaimWallets` and `syncStakedPools` every record equalled balances
    and the list equalled consent.
  - A second rollback, then a return with no call data
    (`0x6b670eed59a4ceca82455d66950245a02850c7e378451df8f5817f2796eaaff6`): the proxy
    reported 9.3.1 on v9.3.2 code, the stored month was zero and auto-claims were refused
    (`AutoClaimUnavailable`) while other reads worked. The owner's `reactivateV932()`
    (`0x4c63f3cdeb20b1ca88be52bdb108d122728889bf4e5305b7ba86a85a35404b32`) restored version
    9.3.2 and the month.
  - Afterwards the worker found nothing left to claim this month.
  Not covered: the Timelock and Safe. The mainnet fork impersonated the Safe, so neither
  the Safe Transaction Builder files nor `execTransaction` with the owners' signatures were
  exercised there; r3's `safe-tx-hash.cjs` instead reproduces the Safe transaction hash of
  every one of the Operator Safe's 37 recorded transactions (its tests), and the Timelock
  calls are bound by `check-queue.cjs` and `reconcile-execution.cjs`. Also not covered: the mainnet scripts
  `prepare_v932_rollback.js` and `v932_register_wallets.js` (mainnet addresses only; the
  first was run on a fork by the third reviewer), and the worker's list-from setting (the
  pilot drives the worker's claim code directly; that setting is covered by `run.test.mjs`).
- **Read-only checks of 26 December 2026 (r3), Base mainnet**, evidence in the tools'
  `live/r3/` folder: `check-safe.cjs` at block 75,610,666
  (`0x7042c12bff5682062b6a92ee1862a0c8740e30989e5e6fd7f8328e851e4a8779`) on
  `mainnet.base.org` and `base.drpc.org`: all checks passed; SafeL2 1.4.1, 2 of 3, nonce 36,
  no guard; modules exactly the Delay modifier; its modules exactly the recovery key (no
  code), cooldown 28 days, no expiry, nothing queued; no proposal at or above nonce 36 in
  the Safe Transaction Service.
  A check-safe line naming the recovery key `0x8431b5FcC175A57564f009909E7272f272581c9C` is expected.
  `check-queue.cjs --require-clean` at block 75,610,666
  (`0x7042c12bff5682062b6a92ee1862a0c8740e30989e5e6fd7f8328e851e4a8779`), logs from
  `base.gateway.tenderly.co`: all checks passed; roles exactly as expected (the Safe
  proposer, executor, canceller and administrator; the Timelock administrator); minimum
  delay 86400 s, one change in the logs (block 35,333,505); 89 Timelock logs in 4,028
  ranges; 18 operations, 15 executed, 3 cancelled, none open; no Timelock log from the read
  block to the head (75,618,739). `safe-tx-hash.cjs` on a sample schedule file
  (implementations `0x11…11` and `0x22…22`, the audit's sample salt; not the release, never
  to be signed) at the live nonce 36: operation
  `0x54f26d77f4f5eee8c30ee7b3623bc81251aea68c999b51baf6714f4c93bfc781` (the id the live
  Timelock's `hashOperationBatch` gave the same batch in the governance audit), domain hash
  `0x90d1a3412d686bee6c722e46f39be7a09317a8208231afd0d3b5fb7c027a6211`, message hash
  `0x7bf0a9688f008581eea82381004ebc4cc21460da48b501fc345307f7513167e3`, `safeTxHash`
  `0xd50588c878d76f037416d90a36e47f3a46a5bf06a7037e47a3310ebdd040c676`.
- **Fork audit of r3, 26 December 2026.** r3's blocks were run in a Windows PowerShell 5.1
  console against a Hardhat node forking Base mainnet at block 75,518,409 (release commit
  `f0f3147f`), with the Safe's owners impersonated and the Safe Transaction Service
  simulated. Steps 1 to 5, the reconciliation and Step 6 worked, apart from the findings that
  r4 answers (`CHANGES-r4.md`); Step 2's verification could not run as written. The audit's
  drafts of the record block and the 3d finality check were run there too. Not covered by a
  fork: BaseScan itself, signing in the Safe app, and live finality and timing.
- **The fork walk of r5, and what r6 to r9 changed after it.** The whole release path of r5
  was walked once on a Base mainnet fork on 26 December 2026 (block 75,518,409, with the
  Safe's owners impersonated and the Safe Transaction Service and BaseScan simulated): every
  block passed and every failure path that was tried refused. r6, r7, r8 and r9 were written
  after that walk. Their block changes are the `Assert-Tools` call in 21 blocks, the
  deployment-record comparison in 3b, the block that verifies an unused implementation (r7)
  and the wording of messages. Every block was parsed in Windows PowerShell 5.1, and the
  paths that `test/manifest-r9.test.cjs` names were run there with stubs; not every changed
  message was run (5a's was not), and nothing of this was run on a fork. The live Safe Transaction Service was read
  once with the r5 tool on 26 December 2026: the transaction at Safe nonce 35, already
  executed, with two confirmations by pinned owners. That confirmed the answer shape that
  the second-signature check reads, on an executed transaction; a proposal that still waits
  was read only from the simulated service.
- **The BaseScan tools (r4, r5)** were tested offline with a simulated Etherscan API and
  simulated state endpoints (`test/basescan.test.cjs`). The r4 key test was run once against
  the Etherscan API V2 on 26 December 2026 and passed (it read Base pages and the
  verification-status endpoint answered); nothing has been submitted to BaseScan yet, so only
  2b on release day proves a submission. Run the r5 key test again well before release day. The two compiler
  inputs in `data/` are the inputs that compiled to both pins in the rebuild of 26 December
  2026, with their own SHA-256 below.
- **The release tools (r5, unchanged since).** SHA-256 of every file, as listed in the tools' `SHA256SUMS`
  (28 files; its own SHA-256 is `d32cd298f9eac42acae66dd9a00d785127529d1a3a0da92e412438ce7943e728`, the digest the tool hash check of "The
  release session" pins). Changed in r5: `basescan-key-test.cjs`, `basescan-verify.cjs`,
  `check-safe.cjs`, `lib/constants.cjs`, `lib/etherscan.cjs`, `lib/safe.cjs`,
  `lib/txservice.cjs`, `reconcile-execution.cjs` and `safe-tx-hash.cjs`; every other file is
  the r4 file (`CHANGES-r5.md`). The tool hash check compares them before use.

  | File | SHA-256 |
  | --- | --- |
  | `basescan-key-test.cjs` | `df1b6dc1bbba2663379c32d9f8d789c691aeaa9aedd8b203270cb5e8b6f36b9a` |
  | `basescan-proxy-check.cjs` | `d9e5439b5c7d83f9cd8525ea9b128244fc1c696531b9825e0bbe5b4d2c93e74c` |
  | `basescan-verify.cjs` | `3d95244c0130a62ace1e310ac2901477093af8a0da5cd94080b27f48dbfffd55` |
  | `build-control.cjs` | `536270e3d4c6268adbf775ea120afd7f038fd9445cd420bd6552830c2c4f616c` |
  | `check-membership.cjs` | `cacb313b2c4b3c6a603997785ac0c767ece4d3ba5089f41a3a7e53e49508be14` |
  | `check-queue.cjs` | `bd02fdecdc2840baf5ca72d45c245e655a6f92bb25ca9bf539fa40c52328eb9d` |
  | `check-safe.cjs` | `ff5ff81852f35ff51e64bc041f7a0c3e90a0e27cd637530adc6d4ca02b03c58f` |
  | `data/control-archive-75099926.json` | `3e652a5b8ad6aaa1654d71687cfa8e2b8ec1b374bd68656d9fc26919c4b474db` |
  | `data/lensB-input.json` | `5c666f012c39240f1a7093d376db807c4c299ea0591a84606adc940814de8a09` |
  | `data/v932-input.json` | `6bbc892ca55cccbabc8b32f34f63e406594478633cfbcc301d32ea75f9014e5d` |
  | `lib/args.cjs` | `415e56f511d2f3bdd69a273a149b744f8703eb78ea6b21315141719573caf06b` |
  | `lib/calls.cjs` | `d8031dee6dc57373b6c5494b12eacb0cc00d39d69202cf152c6b9fada6da7d7e` |
  | `lib/consent.cjs` | `30fd5470ca9828dec6b7a8e4437340310d9fabece0f5a7a3b32b6f22eb2da9d7` |
  | `lib/constants.cjs` | `add0b9dab49c45c7f3d70cbd8c078c636a7ee7037197b264b50f12438d05e8fc` |
  | `lib/endpoints.cjs` | `826ef5a3227b7e2244619970cd2177e4db2a5927bcb3843500be2c69bb893cd9` |
  | `lib/env.cjs` | `5f320d5d9f1f79482fd8783a16ba76efd84df3531c82d4f100a524c30e41aadb` |
  | `lib/etherscan.cjs` | `f328a5fd454fc9df3a26fc50107110831fd83d0d742d27b1b1bfb6f21050cf18` |
  | `lib/membership.cjs` | `85e4d5a8dbde1ee7ba86c9b1834be6cc39823efb03a7fe67a0e36690a3e0d2ad` |
  | `lib/positions.cjs` | `8972b75b503badab0cdc33087b364fe82a731e286be7f175d009a2fd62951132` |
  | `lib/queue.cjs` | `8dae55d1369785b9446d88739d81b3246e34f3027fd203698f4bc1a82f9d8f0e` |
  | `lib/rpc.cjs` | `7b3359ffac20782329d9fa0f1c8c7d60d9d0271cb8b513eda803639d156cbfb7` |
  | `lib/safe.cjs` | `4d33ecefc4cca2e871d5eb000c16cfb32c147a60ad45e70666211b3909f64b8b` |
  | `lib/timelock.cjs` | `4ee826f6aab6245248361ed735176b626a0c3a67ba4092f58bad98bab659d260` |
  | `lib/txservice.cjs` | `20e9c6222d4a0b3b2e17ab6b179120301b0ec48366b1d1d639cc316a28a298f0` |
  | `lib/util.cjs` | `45de01a98e53ea9803e1d8b86071ef166003697c0609ca3c13f38b2e4b60b6be` |
  | `reconcile-archive.cjs` | `86311cb8251cfbf2b6c6d6c0970e3a4881bdcc33f4903a510f4125cf60d907d2` |
  | `reconcile-execution.cjs` | `c6b1b2fbdbb90ec4f25f8364b2036b350dc43bb1d3921b57c94ce0db1499df64` |
  | `safe-tx-hash.cjs` | `5d5089cb693a6be251360af88c45a4ba8de6e1c1c4e30ac3b9c04ad5de4ea1fc` |
- This is an engineering review and test record, not an independent audit.
