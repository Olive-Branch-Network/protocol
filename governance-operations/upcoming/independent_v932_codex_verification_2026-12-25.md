# Staking v9.3.2 independent functional verification

25 December 2026 | staking-v932-multipool | 73213abafafbdeaad6188862f43857cb1026a270

**Verdict on the frozen candidate — FAIL the release gate for insufficient assurance.** The principal-protection property and other required security guarantees remain unestablished. This is a partial functional review. No tested property failed and I have no demonstrated contract change to recommend. Whether a contract change is necessary remains unresolved. Keep the freeze and withhold sign-off pending independent security review.

## Build identity — holds

The first artifact check used ethers Keccak-256 on deployedBytecode in artifacts/contracts/StakingPoolsV932.sol/OBNStakingPoolsV932.json. It returned
`0x302ed547c4fa7e26a47f6ba5428235acc8072f40116650b832f228f6230ff17b`,
23,674 bytes, 902 below 24,576. The linked build-info runtime gave the same hash. Its compiler record says 0.8.28+commit.7893614a, viaIR, optimizer enabled with one run, Cancun. All 28 recorded compiler inputs matched local text, resolving package imports under node_modules. The analogous 27 inputs matched for V931. I relied on the local compiler records and did not independently rebuild. The V932 immutable references are 32 bytes each at offsets 5765 and 6077, matching the release pin. The hash identifies the unpatched template.

The diff statistics from 693340d53 to 8f404c1d9 show 48 insertions in StakingPoolsV932.sol and no changes in the three named shared modules. Source line references below are in that staking file unless specified.

## Principal and reward authority — not established

The intended rule is that ordinary principal stays under its wallet's control except for the documented owner exits, and the staker share goes to that wallet. The ordinary paths bind withdrawals to the sender and reward accounting to the credited user. A payer may credit someone else. That does not give the payer withdrawal authority. Owner exit pays the user but can forfeit rewards. Migration transfers debt with the position, so classification as a starter stake matters for both principal and unpaid rewards.

The contract checks current wallet identity, amount and lock. Full lock is a balance relationship, not a record of original funding or evidence of a specific seed size. The release check separately compares registered wallets and amounts. I did not establish that the stated pre-upgrade exception is unique or that every reachable state preserves the classification. The supplied role assignments put Timelock proposal/execution and fund operation with the same Safe. They cannot be counted as independent approvals. I did not verify live assignments or whether any live wallet satisfies the exception.

### Direct write and permission inventory

| Entry points and lines | Caller, conditions and effects |
|---|---|
| addPool 218, shutdownPool 227, removePool 240 | Owner creates a pool with nonzero wallet. Shutdown marks it closed to deposits. Removal requires zero pool stake, marks both flags and sets the wallet to treasury. No individual principal write. |
| updateCharityWallet 278 | Owner, valid pool, different nonzero replacement, both positions empty. Writes the pool wallet. |
| migrateBootstrap 297–369 | Owner, current nonzero old wallet, different nonzero empty destination, positive fully locked source. Clears old amount, debt and lock through direct writes and withdrawal hooks. Credits amount, debt and lock at destination and changes wallet. |
| setLockedAmount 373–385 | Fund or operator. Operator restricted to pool charity. Fund has broader authority. Lock must be nondecreasing and within balance. Same rule in V931 lines 375 onward. No literal setLockedAmount reference found in ExtendOliveBranch.sol. This text check does not establish deployed behavior. |
| deposit 507, depositFor 514, depositWithPermit 524, adjustStakes 818 | Public. Self for deposit and adjustment, named beneficiary for the other two. Permit uses sender as token owner. Valid open pool, positive deposit, nonzero beneficiary and charity policy. Helpers 588–619 and 681–758 increase amount and set debt for beneficiary. |
| depositForWithLock 537, charityFundBootstrap 551 | Fund or operator, open pool, current charity with zero initial position. Same deposit accounting plus lock increment. Policy at 485–505. |
| withdraw 802, negative adjustment 818 | Sender only. Helpers 759–800 and 835–877 require positive amount within unlocked balance, decrease principal, cap lock and recompute debt. |
| claim 879, claimFor 883, claimMultiple 1012, autoClaimFor in MonthlyAutoClaimUpgradeableV2.sol 183 | Self, owner for specified user, self, or executor for consenting user with current month and nonce respectively. Auto-claim checks sorted bounded pool list and monthly records. Booking at 896 updates debt. Payout helpers 637–679 credit the user's share and the configured recipients. |
| forceExitUserToSelf 910–960 | Owner for nonzero user. Empty balance returns. Otherwise clears amount, debt and lock, transfers principal to user and pays pending slices only if flag true. False forfeits pending rewards. |
| sweep 272, upgrade authority 198–209 | Owner. Sweep excludes staking token and transfers other tokens to treasury. Upgrade authority can replace implementation. Neither is an ordinary position setter. |

## Property decisions

“Holds” applies to the stated scope. Samples support only the cases observed. M denotes V932MultiPool, A the new IndependentV932CodexAccounting test, W and S the selected WalletMigrationBatch and SeedReturnBatch cases below.

| # | Property | Decision and evidence |
|---|---|---|
| 1 | Batch equivalence | **Not established** for every stored value and list. M compared same-block snapshots, selected balances and counters, voting power and logs including repeated exits and re-entry. A checked two bitmap words. No exhaustive storage comparison. |
| 2 | Input handling | **Holds** for rejection and representability. Lines 818–831 reject empty or unequal input. Negative magnitudes use checked negation before unsigned conversion. Minimum int triggers arithmetic panic, not a named application error. Zero follows deposit validation and reverts. M passed these cases. |
| 3 | Reward conservation | **Not established** universally. Shared cores settle entries in order. M compared supply and recipient balances against singles. Lines 637–679 round individual shares down. No independent gross entitlement model or exhaustive reward-funded ordering check. |
| 4 | Reentrancy | **Not established.** The external batch has one nonReentrant guard. Callback and external contract security were outside this review. |
| 5 | Voting integrity | **Not established** against all V931 histories. M checked same-block voting and checkpoint counts on V932. A compared voting power at each sampled receipt block to principal. |
| 6 | Existing rules | **Not established** in full. M passed charity, shutdown, locked withdrawal and monthly exit/re-entry cases. A exercised opt-in and auto-claim. No full wallet-list and nonce history comparison. |
| 7 | Cost | **Not established.** M measured 6,780,023 gas for 50 first stakes and 10,598,914 for 80. Its 130-entry first stake did not fit the configured cap. These measurements do not bound unrelated future calls. |
| 8 | Selectors | **Holds** within compiled ABI including inherited entries. 116 distinct selectors for 116 functions and errors. adjustStakes 0xbe354a19, BadArrays 0xc721de0c, WalletStaked 0x335e3f6b, NotBootstrap 0x3cc3c31e, BpsTooHigh 0xbbf4268d. **Not established** against live proxy dispatch. |
| 9 | Wallet procedure availability | **Not established** for all intervening activity. gen_safe_updateCharityWallet.js checks current stake and builds destination exit with rewards then wallet update. gen_safe_migrateBootstrap.js checks --single-call at 87 and encodes migration alone at 100. Inspected source only. |
| 10 | Starter mobility | **Not established** universally. The deposit policy accepts only a first locked stake for the current charity. Ordinary withdrawals respect locked principal. W and S moved funded positions. |
| 11 | Definition | **Holds** as the positive full-lock predicate at 311–318. **Not established** as historical provenance. Lock writes, deposit, withdrawal, exit and migration are distinguished above. |
| 12 | Approved procedures | **Holds** for selected W and S scenarios. Portal chain.ts line 38 orders destination exit, migration, new approval and old revocation. Return generator orders optional claim, reserve exit, migration, reserve exit, optional removal and revocation. **Not established** for all delay-period activity. |
| 13 | Schedule liveness | **Not established.** Lines 261–270 enforce start before end, nonoverlap and at most 1000 bps. Gaps are permitted. Lines 412–448 use overlap duration, mulDiv and post-final fallback. A rate limit alone gives no tested upper bound on total iteration cost or all arithmetic ranges. |
| 14 | Upgrade | **Holds** for sequential layout and tested forward activation. All 35 entries match recursively by slot, offset, encoding, sizes, members and mapping types after normalizing contract names and charityAccrued to _charityAccruedLegacy. Recomputed ERC-7201 constants for Ownable, Initializable, ReentrancyGuard, MonthlyAutoClaim and StakedPools. MonthlyAutoClaim uses the same root in V931. Lines 162–175 use owner-only reinitializer 932 and owner-only reactivation, both calling _initAutoClaimV2. _authorizeUpgrade is owner-only. **Not established** for rollback and return histories. |
| 15 | Shared features | **Not established** for all indirect effects. Batch calls deposit and withdrawal cores, with no direct invocation of the four listed entry points. A exercised sync and auto-claim. |
| 16 | Release precondition | **Not established** as an execution guarantee. v932_release.js 189–220 checks each ordinary pool's registered address, one million OBN and full lock. Removed pools and shut-down pools pointing to the Safe require zero stake and lock there. Both preparation scripts reference the check. A block snapshot cannot attest to later changes in wallet, stake, lock or pool status. Reconfirm at execution against the intended registry. |
| 17 | Fork evidence | **Holds** for source-level pin and actor checks. V932ReleaseFork.test.js 591–605 calls assertCandidateDeployed, which checks self-address words, normalizes and compares length and full hash. Lines 658–665 require multiple qualifying wallets. JSON records block 74666038 and matching hash. Log reports four passes. **Not established** for independent replay or every assertion's non-vacuity. |

## Local evidence and limits

22 cases passed across four sequential processes. No fork, external chain calls, live transactions, compilation or release operations. Used Node with dotenv.config disabled before loading Hardhat, local hardhat network with forking disabled, Mocha with one file per process and existing artifacts. No environment file or pilot key directory was read.

- M ran all 13 cases.
- A ran one deterministic model test using seed 932, 48 generated operations plus fixed actions, two ordinary users and one locked charity. Touched pools 0, 239, 240 and 241. After each sampled transaction the independent ledger checked every touched pool total, user positions and locks, active counts, both complete bitmap words, wallet totals, votes, global total and token coverage. **Accounting invariants hold for this trace.** Auto-claim, shutdown, owner exits and removal were fixed steps. Unused pools were not individually queried. No proof over arbitrary sequences.
- W ran three cases selected by “clean destination”, “destination with its own” and “still migrates”. S ran five selected by “builds the six”, “operation id”, “returns the seed”, “without removal” and “a stake the reserve”. Both used STAKING_UNDER_TEST=V932. Their static titles say V931, but both call helpers/stakingUnderTest.js which performs the upgrade and checks version 9.3.2.

I relied on installed Hardhat, Ethers, OpenZeppelin, artifacts and the local test fixtures. I sampled the change record, December audit, runbooks, previous review, static-analysis record and rehearsal files for context only. I did not independently validate the Slither dispositions, earlier reviewers' conclusions, live state, governance history, actual signatures, deployed token or proxy, or untouched suites. This work excludes vulnerability discovery, adversarial role combinations and exploit reproductions against the live-system candidate. No severity or corrective patch is assigned to an unestablished property.
