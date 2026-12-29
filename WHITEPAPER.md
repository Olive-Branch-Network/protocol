# Olive Branch Network Whitepaper — Proof-of-Contribution

## Purpose

The Olive Branch Network is a Proof-of-Contribution staking protocol designed to turn ordinary on-chain participation into continuous nonprofit funding while still rewarding users for participating. Users stake OBN into nonprofit-specific pools, earn staking emissions, and help route a defined portion of those emissions toward real-world causes.

The goal is not to ask users to choose between earning and contributing. The goal is to make both happen through the same protocol action.

OBN introduces a contribution layer where staking activity creates transparent, on-chain records tied to the causes users support. Every stake, claim, nonprofit distribution, governance vote, burn, and annual allocation becomes part of a public system that can be tracked, verified, and built upon.

This is the foundation of Proof-of-Contribution: a model where digital assets are not only used for speculation, yield, or governance, but also for measurable contribution.

This paper defines the protocol architecture, token economics, nonprofit pool model, governance structure, upgradeability path, security assumptions, and the end-to-end process for supporting nonprofits through OBN.

---

## 1) Executive Summary

**Mission:** Make contributing the path of least resistance by routing a fixed portion of staking emissions to approved nonprofit pool wallets—automatically, transparently, and verifiably on-chain.

**Core idea:** OBN is built around **Proof-of-Contribution**: a model where users prove participation not only by staking capital, but by continuously helping route value toward real-world nonprofit causes. Every stake, claim, and nonprofit reward flow becomes part of an on-chain contribution layer.

**Mechanism:** Users stake OBN in nonprofit-specific pools. The emission split is fixed in the deployed staking contract: 88% stakers, 10% nonprofit direct, 1% ExtendOliveBranch (annual nonprofit distribution), 1% TheOffering (annual burn-or-give vote).

**Design properties of the deployed contracts:**

- Fixed four-way split (88/10/1/1) at the contract level
- Equal APR per token across all pools at a given time (pool APRs normalize by design)
- Proof-of-Contribution accounting through on-chain nonprofit funding flows and user contribution views
- One charityWallet per pool; no "retire/active" flags on pools
- Locks are created only by nonprofit bootstrap deposits and auto-shrink if balance falls
- Single minter: Only the staking contract can mint OBN after setMinterOnce
- Timestamp-based emission phases with a 10-year declining schedule, then a 3% fallback rate
- Nonprofit self-stake protection, pool lifecycle management, atomic bootstrap migration, emergency force-exit controls

These properties describe the contracts as deployed. Token, Staking, AnnualGovernance, Lens, and OliveAssembly are upgradeable, so an authorized upgrade could change them. Staking carries risk; Section 8.4 lists the risks and trust assumptions.

**Governance & Upgradability:** Timelock-owned UUPS proxies for Token, Staking, AnnualGovernance, Lens, and OliveAssembly. AnnualGovernanceV2 has been live since October 7, 2026: NFT registration and snapshot stake determine square-root voting power for annual allocations. No annual cycle has run yet; the first is planned for September 9, 2027. Broader DAO control remains a future governance step.

---

## 2) Proof-of-Contribution

### 2.1 What Proof-of-Contribution Means

Proof-of-Contribution is the core identity of OBN.

In traditional staking systems, users prove participation by locking capital and earning yield. OBN keeps that staking foundation, but adds a second layer: every user action also helps fund a nonprofit pool. This means participation is not measured only by speculation, ownership, or yield extraction. It is also measured by contribution.

When a user stakes OBN into a nonprofit pool, they are not simply choosing where to earn rewards. They are choosing which cause their participation helps support. When they claim rewards, the protocol automatically mints the nonprofit share to the selected pool's charityWallet. The result is a transparent, on-chain record of contribution generated through ordinary protocol participation.

OBN therefore turns staking into a contribution mechanism.

### 2.2 Why This Matters

Most crypto protocols measure success through liquidity, volume, price, users, and TVL. OBN keeps these metrics, but adds another important measurement: how much value the network routes toward public-good organizations.

This creates a different type of network effect:

- More users create more staking activity
- More staking activity creates more emissions
- More emissions create more nonprofit funding
- More nonprofit funding creates more visible impact
- More visible impact strengthens the protocol's identity and credibility

Proof-of-Contribution aligns self-interest with public good. Users can earn, nonprofits can receive, and the protocol can build transparent contribution history without requiring users to make separate donations.

### 2.3 Contribution as an On-Chain Identity Layer

OBN can track contribution through existing and future protocol views, including:

- charityContributedByUserInPool(pid, user)
- totalCharityContributedByUser(user)
- pool-level charity distributions
- total charity minted to each nonprofit wallet
- time staked and participation history

These metrics allow the protocol to build future contribution dashboards, user impact profiles, nonprofit reporting pages, and governance tools. Over time, Proof-of-Contribution can become an identity layer showing how users participated in the network and which causes they helped support.

This does not require users to sacrifice yield. The protocol is designed so earning and contributing occur in the same action.

---

## 3) Contract Suite

### 3.1 OBNToken (ERC20 + Permit + Votes + Burnable, UUPS)

**Standards:** ERC20, EIP-2612 Permit, ERC20Votes (checkpointed voting power), Burnable.

**Core features:**

- **ERC20Upgradeable:** Standard token transfers, approvals, balances
- **ERC20PermitUpgradeable:** EIP-2612 permit() for gasless approvals
- **ERC20VotesUpgradeable:** Checkpointed voting power for governance (vote delegation, historical lookups)
- **ERC20BurnableUpgradeable:** Users can voluntarily burn tokens
- **UUPSUpgradeable:** Upgradeable with owner authorization
- **OwnableUpgradeable:** Single owner with transfer capability

**Historical genesis mint (one-time at initialize)** of the 1,000,000,000 OBN initial supply. These original mint destinations do not represent current unspent reserve allocations:

- 40% Liquidity — for DEX pool bootstrapping
- 30% Airdrop — early distribution to community
- 10% original charity allocation
- 10% Treasury — for protocol governance and operations
- 10% Team — to the TeamVesting contract with cliff and vesting schedule

Total distribution is hard-coded in `initialize()` and happens atomically; no additional minting occurs during genesis.

**Single-minter model (hard rule):**

- `setMinterOnce(address minterAddr)` sets exactly one minter (the staking contract) and can only be called once
- After calling `setMinterOnce`, the minter cannot be changed unless the contract is upgraded
- Only the minter can call `mint(to, amount)` to distribute staking rewards
- Under this constraint, new OBN is created only as staking rewards. OBN has no maximum supply: supply grows with staking rewards and falls only when tokens are burned

**Upgrade gate:** UUPS with `_authorizeUpgrade` restricted to the owner, which is the Timelock. DAO control is a future step.

**Vote delegation:** Users can `delegate(delegatee)` to direct their token voting power (ERC20Votes pattern). The annual votes do not use this delegation; their voting power comes from staked OBN and NFT registration (Section 3.6).

**Why this structure?**
One-time distribution removes ambiguity about initial supply. A sole minter limits issuance to staking rewards. ERC20Votes keeps the token ready for future token-based governance. Burnability provides a voluntary sink for future integrations. Permit support (EIP-2612) improves UX by eliminating separate approval transactions.

### 3.2 OBNStakingPools (timestamp phases, per-pool accounting, UUPS)

**Reward split (constants in the deployed implementation, BPS):**

- STAKER_BPS = 8_800 → 88% to users
- CHARITY_BPS = 1_000 → 10% to charity wallet (direct, per-action)
- CHARITY_FUND_BPS = 100 → 1% to ExtendOliveBranch
- TREASURY_BPS = 100 → 1% to TheOffering

The `charityFund` address routes to **ExtendOliveBranch** and the `treasury` address routes to **TheOffering**. Both accumulate OBN throughout each annual cycle. AnnualGovernance resolves both balances through community votes at the end of each cycle. See Sections 3.4–3.6 for contract details.

**Emission phases (initialized at deploy):**

- Years 0–2: 10.00% reward rate (8.80% to stakers)
- Years 2–4: 7.50% reward rate (6.60% to stakers)
- Years 4–6: 5.00% reward rate (4.40% to stakers)
- Years 6–8: 2.50% reward rate (2.20% to stakers)
- Years 8–10: 1.25% reward rate (1.10% to stakers)
- After year 10 (from September 4, 2035): 3.00% fallback reward rate (2.64% to stakers), until a new phase is added

The reward rate is a yearly percentage of the staked amount, before the split, and does not include compounding. The Timelock owner may append future phases with `addPhase`. A new phase cannot start before the last one ends, so the first ten years cannot be changed this way; a new phase's rate cannot exceed 1,000 basis points (10%) a year, and if a new phase starts later than the last one ends, no rewards accrue in the gap. Existing phases cannot be edited without a contract upgrade.

**Equal APR per pool:** By construction, per-token APR depends only on the active phase, not on which pool you choose.

**Proof-of-Contribution accounting:** The staking contract exposes user and pool contribution views that allow the protocol to calculate how much nonprofit funding is attributable to each user's participation.

**Data model:** PoolInfo { address charityWallet; uint256 totalStaked; } (one wallet per pool).

#### 3.2.1 Core User Actions

**Bounded, per-pool endpoints:**

- `deposit(pid, amount)` — Stake OBN in a pool
- `depositFor(pid, amount, beneficiary)` — Stake on behalf of another address
- `depositWithPermit(...)` — Stake with ERC20 Permit (no separate approval)
- `withdraw(pid, amount)` — Withdraw unlocked balance
- `adjustStakes(pids, changes)` — Stake into and withdraw from several pools in one transaction: each positive change is deposited and each negative change withdrawn, in the order given, under the same rules as `deposit` and `withdraw`; a zero or failing change reverts the whole call. Deposits need an existing token approval
- `claim(pid)` — Claim pending rewards
- `claimFor(pid, user)` — Owner-only claim on behalf of another address
- `claimMultiple(pids[])` — Claim pending rewards from multiple pools in one transaction
- `setAutoClaimEnabled(bool)` — Set the calling wallet's consent for all its pools
- `autoClaimFor(pids[], user, month, consentNonce)` — Dedicated executor submits an authorized monthly batch

Stakers can opt in on-chain to sponsored monthly autoclaim for all current and future pools held by their wallet. The automation account batches pools with positive claimable user rewards, up to 32 pools per transaction, and pays gas through the configured paymaster. The contract permits one successful automatic claim per wallet and pool per UTC calendar month. Rewards follow the same 88% / 10% / 1% / 1% split and go to the same recipients as manual claims. Users can disable consent at any time; deposits, withdrawals, and manual claims remain available. Autoclaim does not transfer principal, compound rewards, or change voting power.

From V9.3.2 the contract accepts up to 50 strictly ascending pool IDs in one automatic claim (`MAX_AUTO_CLAIM_POOLS`); the automation service keeps its limit of 32. Automatic claims are refused until a V9.3.2 activation (`initializeV932` or `reactivateV932`) has recorded the activation month, and any upgrade away from V9.3.2 clears that record. In the activation month, a pool already claimed automatically for a wallet under V9.3.1 is not claimed again for that wallet. After any rollback of the staking contract, the automation service keeps automatic claims off until the next UTC calendar month begins. `lastAutoClaimMonth` is exact only for the current month; the `MonthlyAutoClaimed` events are the complete claim history.

In a claim over several pools (`claimMultiple` or `autoClaimFor`), the four shares are still calculated and rounded per pool, and each pool's 10% is minted to that pool's charityWallet. The staker's 88% and the two 1% shares are added up across the pools and minted once each per call. `Claim` and `CharityDistributed` events stay per pool; `TreasuryDistributed` and `CharityFundDistributed` report the totals of the call. Contribution records are still kept per user in each pool and per user across all pools.

Consent changes invalidate previously queued requests. Re-enabling does not reset monthly limits. A UTC calendar month is not a rolling 30-day interval; manual claims do not consume the automatic allowance. A pool is eligible when the user share after integer rounding is positive, with no service-level minimum reward threshold. Sponsorship of the opt-in or opt-out transaction depends on wallet support. The owner-only `claimFor` remains independent of autoclaim consent. Deployment and activation status are recorded in Appendix B.

Autoclaim preferences are attached to staking addresses and kept separate from any future identity or voting eligibility system. The executor cannot redirect rewards, withdraw a user's stake, or change their consent.

**Charity mechanics:**

- 10% of rewards is minted per user action (claim, deposit, withdraw) directly to that pool's charityWallet
- 1% is minted to ExtendOliveBranch in the same action; community votes each cycle which approved nonprofit receives that cycle's fixed allocation
- 1% is minted to TheOffering in the same action; community votes each cycle to burn the allocation fixed at cycle start or donate it to ExtendOliveBranch
- No global TVL buffer; splits happen per-action for atomic execution

#### 3.2.2 Pool Lifecycle Management

**Shutdown mechanism:**

- `shutdownPool(pid)` — Blocks NEW deposits; claims and withdrawals continue
- Allows users to exit gracefully without pool removal
- Pool data remains intact for stakers

**Pool removal:**

- `removePool(pid)` — Soft-delete after pool is completely empty (totalStaked == 0)
- No PID reindexing; backward compatible
- **Treasury safety:** Removal points the pool's charityWallet at the treasury address (TheOffering)
- Prevents a later mint for the removed pool from being stranded

#### 3.2.3 Nonprofit Self-Stake Protection

**Policy:** Nonprofits can receive exactly ONE locked bootstrap deposit. All other self-staking is blocked.

**Enforcement:** The `_enforceCharitySelfStakePolicy` function checks:

- Is the beneficiary the pool's charity wallet?
- If yes, is the caller `charityFundOperator` AND is the deposit locked AND is their current balance zero?
- If all true, allow it (first bootstrap). Otherwise, reject.

**Rationale:** Prevents accidental or malicious self-stakes by nonprofits that could break pool reward dynamics or enable attacks.

#### 3.2.4 Atomic Bootstrap Migration

**Function:** `migrateBootstrap(pid, oldNonprofit, newNonprofit)` (owner-only, nonReentrant)

**Atomic guarantees:**

- Preserves pending rewards (verified down to 1 wei tolerance)
- Copies locked amounts safely with overflow prevention
- Updates charity wallet atomically in same transaction
- Deactivates old user's pool counters
- Activates new user if it's their first pool stake

**Preconditions:**

- oldNonprofit IS the pool's current charity wallet
- oldNonprofit ≠ newNonprofit
- oldNonprofit has a positive stake locked in full
- newNonprofit does not already have a stake in this pool

**Purpose:** Enables seamless nonprofit position transfers (e.g., address compromise, wallet rotation) without reward loss or stranding.

**Limits of the check:** The function moves only a position that is locked in full and held by the pool's current charity wallet. Under V9.3.2 only a bootstrap deposit creates a lock, and `updateCharityWallet` (Section 3.2.6) cannot make a wallet that holds a stake in the pool its charity wallet, so an ordinary staker's position cannot be moved this way. The contract does not verify who controls `newNonprofit`. Both functions are owner-only: they can be called only by the OperatorSafe (2-of-3) acting through the 24-hour Timelock, so any such operation is public on-chain for at least a day before it can execute.

#### 3.2.5 Emergency Force Exit

**Function:** `forceExitUserToSelf(pid, user, claimRewards)` (owner-only, nonReentrant)

**Behavior:**

- Force-exits a user from a pool, ignoring locks
- Returns principal to the user immediately
- Optionally mints pending rewards to user; without that option the user's pending rewards are forfeited
- Clears lock, reward debt, and active staker counters

**Use case:** Owner-only emergency control for pool removal when users need recovery; used after a pool is shutdown.

#### 3.2.6 Charity Wallet Updates

**Function:** `updateCharityWallet(pid, newWallet)` (owner-only)

**Allows:** Updating a pool's charity address (e.g., if compromised or rotating to new address), only while neither the current nor the new address holds a stake in that pool. A charity wallet that holds the pool's bootstrap position changes through `migrateBootstrap` (Section 3.2.4).

**Tracked via:** CharityWalletUpdated event.

#### 3.2.7 Lock Management

**Function:** `charityFundBootstrap(pid, amount, beneficiary)` (`charityFundOperator` only) is the only call that creates a lock; it locks the whole deposit. V9.3.2 has no function that sets a lock directly.

**Rules:**

- A lock is created only for the pool's current charity wallet, in a pool that is not shut down, while that wallet holds no stake in the pool
- Cannot exceed user's balance
- Locks auto-shrink if balance drops below lock amount
- Ordinary deposits, including those made through `adjustStakes`, cannot create or raise a lock
- A lock ends only through an owner action: a force exit (Section 3.2.5) releases it, and a bootstrap migration (Section 3.2.4) moves it to the new address

**Observability:**

Analytics reads are surfaced through **OBNStakingLens** (Section 3.7) — the canonical read layer for frontends and dashboards. Pending rewards are read through the Lens; lock, balance, staking-time and contribution reads remain on the staking contract directly:

- Lens `pendingRewards(pid, user)` — Returns GROSS pending amount
- Lens `pendingRewardsMultiple(pids[], user)` — Returns pending amounts for multiple pools plus total
- `unlockedBalance(pid, user)` — Returns balance minus lock
- `stakeElapsed(user)` — Total staking seconds (persists across unstakes)
- `charityContributedByUserInPool(pid, user)` — Total charity minted attributable to user in a pool
- `totalCharityContributedByUser(user)` — Total charity minted attributable to user across all pools

See Section 3.7 for the full OBNStakingLens view surface (getGlobalStats, getPoolStats, getUserPoolView, getPoolAPR, pendingCharityFor).

### 3.3 TeamVesting (linear, cliffed; non-upgradeable)

**Cliff:** ~4 months; **Duration:** ~20 months linear thereafter.

**`release()`:** Streams vested tokens to teamWallet.

**Helpers:** claimableNow, timeUntilCliff, timeUntilNextRelease, nextReleaseTimestamp.

**Safety:** Cannot rescue the vested token; only stray ERC20s.

### 3.4 TheOffering (non-upgradeable)

TheOffering is the protocol's annual burn-or-give vault. The staking contract routes the 1% treasury emission slot to this address. OBN accumulates continuously throughout each annual cycle.

At the end of each cycle, AnnualGovernance executes the community's Phase 1 vote outcome:

- **BURN:** The allocation captured at cycle start is permanently burned, reducing total OBN supply.
- **GIVE:** The allocation captured at cycle start is transferred to ExtendOliveBranch, increasing that cycle's nonprofit distribution.

**Access control:** `timelockOwner` (Timelock) controls admin functions including `emergencySweep`. `governance` (AnnualGovernance) is the only address authorized to call `burn()` or `sendToExtend()`. The `governance` address is initialized to `address(0)` and wired to AnnualGovernance via `setGovernance()` through the Timelock.

**Non-upgradeable:** TheOffering is deployed as a standard contract with no proxy. The constructor arguments (`obn` token address, `extendOliveBranch`, `timelockOwner`) are immutable. If replacement is required, a new vault must be deployed and the staking contract upgraded to re-route emissions: the deployed staking implementation has no function that changes its `treasury` address.

### 3.5 ExtendOliveBranch (non-upgradeable)

ExtendOliveBranch is the protocol's annual nonprofit distribution vault. The staking contract routes the 1% charityFund emission slot to this address. OBN accumulates continuously and may also receive a donation from TheOffering when the community votes GIVE in Phase 1.

At the end of each cycle, AnnualGovernance executes the community's Phase 2 vote: the winning nonprofit pool's charityWallet receives ExtendOliveBranch's fixed cycle allocation in a single transaction.

**Approved nonprofit registry:** ExtendOliveBranch maintains a whitelist of approved recipient addresses. `setApprovedNonprofit(address, bool)` is callable by the Timelock. All pool charity wallets are kept on the whitelist; new pools are approved atomically alongside `addPool` via `schedule_addPool.js`.

**Distribution:** `distributeFromGovernance(to, amount)` is callable only by the `governance` address. The vault does not repeat the whitelist check on this path: AnnualGovernanceV2 validates each recipient when its ballot batch is prepared and only pays the selected ballot member.

**Timelock powers:** Besides the governance path, the Timelock can pay an approved nonprofit directly with `distribute` (whitelist enforced) and can move the vault's whole balance with `emergencySweep`. Both are scheduled Timelock operations, public for at least 24 hours before they can execute.

**Non-upgradeable:** Like TheOffering, deployed with no proxy. Constructor args (`obn`, `timelockOwner`) are immutable, and re-routing the `charityFund` emission slot would likewise need a staking upgrade.

### 3.6 AnnualGovernanceV2 (live implementation; existing UUPS proxy)

AnnualGovernance coordinates the annual decision cycles for both TheOffering and ExtendOliveBranch. Its existing Timelock-owned UUPS proxy was upgraded to AnnualGovernanceV2 on **October 7, 2026, at Base block 52283807**, as recorded in the [repository deployment documentation](README.md#annual-governance). OliveAssembly supplies checkpointed NFT registration for the new voting rules. Deployment does not itself start an annual cycle.

**Cycle structure:** Each annual cycle runs two sequential phases:

1. **Phase 1 — Burn or Give:** Eligible registered stakers vote on TheOffering's allocation captured when the cycle starts. The winning outcome is executed atomically: BURN calls `TheOffering.burn()`; GIVE calls `TheOffering.sendToExtend()`.

2. **Phase 2 — Nonprofit Selection:** Eligible registered stakers select which approved nonprofit receives ExtendOliveBranch's start-of-cycle allocation plus that cycle's GIVE transfer, if any. Later receipts remain for the next cycle. There is no hard ballot cap: permissionless batches process at most 100 pool IDs per call in ascending order, excluding fully removed pools and deduplicating charity wallets. Shutdown pools remain eligible until fully removed. The winning charityWallet receives the fixed allocation via `ExtendOliveBranch.distributeFromGovernance()`.

**Tie-breaking:**

- Phase 1: GIVE only wins if its vote total strictly exceeds BURN's. An exact tie — or zero participation — resolves to BURN.
- Phase 2: the nonprofit with the highest vote total wins; a tie goes to whichever tied nonprofit appears earliest on the ballot. If no votes are cast at all, the balance rolls over to the next cycle instead of being distributed.

**Vote integrity:**

- Eligibility requires one OliveNFT registered in OliveAssembly and at least 1 OBN in aggregate staked balance at `block.number - 1` before cycle start. Both phases share that snapshot; later registration or staking cannot add power to the cycle, and later withdrawals do not erase its entitlement.
- Voting power is the square root of snapshot stake: 100 staked OBN gives 10 voting-power units. The contract computes `floor(sqrt(stakeInWei)) * 1e9`, expressed in 18-decimal units. Extra NFTs in a wallet add no power; historical pre-V2 cycles retain their original linear weighting.
- The voteAdmin Safe starts Phase 1 directly, without a Timelock delay, and prepares the first ballot batch. Anyone can continue preparation and settle each phase. Phase 1 lasts exactly 30 days and cannot settle until ballot preparation is complete; Phase 2 receives a full 30 days from actual Phase 1 settlement.

**Execution:** AnnualGovernance calls TheOffering and ExtendOliveBranch directly. No additional multisig approval is required once a vote concludes — outcomes are enforced by contract.

**Upgradability:** AnnualGovernance is a UUPS proxy. More sophisticated voting mechanics (delegation, quorum requirements, time-weighted voting) can be added through Timelock-governed upgrades as the DAO matures.

**Preparation timing:** Voter eligibility and stake use the previous-block snapshot; fund balances and the pool-history length are captured in the Safe's start transaction. Each pool wallet/removal status and each new recipient approval are read when its batch executes. Later pool IDs are excluded and already-admitted recipients remain fixed, even if their approval is subsequently revoked. An unapproved recipient reverts that batch; the Timelock must repair configuration or cancel the cycle before Phase 1 settlement. Avoid nonprofit configuration changes during preparation.

**Live parameters and safeguards:** `owner` = Timelock; `voteAdmin` = OperatorSafe. Legacy `maxBallotSize` storage is retained for compatibility but does not restrict membership. Governance and OliveAssembly upgrades are blocked throughout active cycles, including preparation. Cancellation is available only before Phase 1 executes. Allocations are accounting reservations in the existing vaults, not segregated custody; a shortfall must be replenished before settlement can succeed.

**OliveAssembly registration:** Approve the Assembly proxy to transfer an OliveNFT, then call `deposit(tokenId)` to register it. Assembly holds one NFT per wallet; registration persists across cycles until withdrawal. The depositor may use `withdraw()`, `withdrawTo(recipient)`, or `withdrawExpected(tokenId, recipient)` without a lock period. Registered NFTs cannot be withdrawn by an administrator. NFT registration does not establish unique human identity.

### 3.7 OBNStakingLens (UUPS proxy)

OBNStakingLens is a dedicated read-only analytics contract. It is the canonical read layer for frontends, dashboards, and off-chain analytics tools. Consolidating analytics reads into a separate upgradeable proxy keeps the staking contract's external surface minimal and stable while analytics capabilities can evolve independently.

**Key views:**

- `getGlobalStats()` — Pool count, total TVL, unique stakers, current rewards-per-second
- `getPoolStats(pid)` — Per-pool statistics: charity wallet, staked amount, staker count, accumulator state
- `getUserPoolView(pid, user)` — User-specific staking data: balance, lock, pending rewards, active status
- `getPoolAPR(pid)` — Current APR for the staker share of a pool
- `pendingCharityFor(pid)` — Legacy per-pool charity bucket; always 0, kept for compatibility
- `getStakedPools(user)` — The pools a wallet is staked in, read from the staking contract's record when that record is complete, otherwise by checking every pool
- `getAutoClaimStatus(user)` — A wallet's auto-claim consent and nonce, the current claim month, the number of wallets listed with auto-claim on, the wallet's pools and which of them were auto-claimed this month

**Access control:** `owner` (Timelock) controls upgrades. The Lens reads from the staking proxy as a view-only caller and holds no funds; the only value it stores is the staking proxy address.

**Initialization:** `initialize(stakingPools, timelock)` — sets the staking proxy address and Timelock owner.

---

## 4) Token Economics & Long-Term Sustainability

### 4.1 Emission math (intuition)

Let the phase APR basis be B (in BPS), global TVL G, and pool TVL P.

**Yearly gross to the pool:** YearlyPoolGross = P × (B / 10,000)

**Stakers receive 88% of that;** the rest routes to the nonprofit charityWallet (10%), ExtendOliveBranch (1%), TheOffering (1%).

**Per-token APR simplifies to** 0.88 × (B / 10,000), **equal across pools** — independent of supply size.

### 4.2 Declining emissions support sustainability

**Sell-pressure decay:** The reward rate steps down over the first ten years, which reduces structural sell pressure over that period. From year 10 the 3% fallback rate applies unless a new phase is added.

**Cause-driven demand:** The protocol creates ongoing alignment between users, nonprofits, and long-term network credibility.

**TVL credibility:** Bootstrap locks create persistent TVL, improving confidence and price discovery.

**Predictability:** With splits and phases on-chain, participants can plan long-term.

**Contribution history:** Proof-of-Contribution adds another form of protocol value: transparent evidence of public-good funding generated through user participation.

### 4.3 Emission split minimalism (1% + 1%)

Users get 88%, direct nonprofit funding accounts for 10%, and the remaining 2% accrues to ExtendOliveBranch and TheOffering — each resolved annually through community governance votes.

Keeping the governance-accumulated streams at 1% each ensures the protocol remains lean and user/charity-centric. Both are resolved on-chain through AnnualGovernance. The Timelock keeps administrative powers over both vaults (Sections 3.4, 3.5 and 8.4); any use of them is public for at least 24 hours before it can execute.

### 4.4 Annual governance streams (1% + 1%)

Both 1% emission streams are governed by AnnualGovernance, each with a clearly defined purpose. V2 captures both balances at cycle start; Phase 2 adds only that cycle's GIVE transfer. Later receipts remain for the next cycle.

**ExtendOliveBranch (1% of emissions):** Accumulates OBN continuously throughout each annual cycle. At the end of each cycle, eligible registered stakers vote in Phase 2 of AnnualGovernance to select which approved nonprofit pool receives the fixed cycle allocation. This provides the community a transparent, recurring mechanism to direct protocol-level resources toward specific causes.

**TheOffering (1% of emissions):** Accumulates OBN continuously. At the end of each cycle, eligible registered stakers vote in Phase 1 of AnnualGovernance to choose between two outcomes: BURN the start-of-cycle allocation (permanently deflationary) or GIVE it to ExtendOliveBranch (additive to that cycle's nonprofit distribution). This vote gives the community a recurring say over this 1% of emissions — a decision that becomes more significant as protocol TVL and annual accumulation grow. It does not set the emission schedule.

The full reward structure:

- The **10% per-action allocation** routes directly and atomically to the selected pool's charityWallet on every claim.
- The **1% ExtendOliveBranch stream** accumulates and is redistributed annually to a governance-selected nonprofit.
- The **1% TheOffering stream** accumulates and is either burned or added to that year's nonprofit distribution.

### 4.5 Burnability (optional sink)

OBN is inflationary via staking, but voluntary burns (e.g., future app fees) can offset issuance—decentralized and market-driven.

---

## 5) Protocol Mechanics & Rationale

### 5.1 Nonprofit distribution

**Per-action model:** On every claim/deposit/withdraw, 10% of the user's pending rewards is minted directly to that pool's charityWallet.

**Atomic execution:** No external calls or global buffers; all splits happen within the user's transaction.

**No allocation contention:** Each pool's charity is independent; no global reallocation function.

**Proof-of-Contribution:** Because charity distribution is tied to user actions and pool selection, the protocol can attribute contribution to specific users and nonprofit pools.

### 5.2 Annual governance streams vs. Nonprofit Seed Reserve

**Nonprofit Seed Reserve:** A 300M OBN allocation funds locked nonprofit seed stakes at 1M OBN each. It is separate from ongoing staking emissions and annual governance allocations. See Section 11 for reserve accounting.

**ExtendOliveBranch (1% of ongoing emissions):** Accumulates continuously. AnnualGovernance Phase 2 votes select which approved nonprofit receives the fixed cycle allocation. The protocol's annual directed-contribution mechanism.

**TheOffering (1% of ongoing emissions):** Accumulates continuously. AnnualGovernance Phase 1 votes choose between burning the start-of-cycle allocation or donating it to ExtendOliveBranch. The protocol's annual supply-policy mechanism.

This three-way distinction is important:

- The **10% nonprofit reward share** is automatic, per-action, and pool-specific.
- The **Nonprofit Seed Reserve** funds bootstrap stakes from allocated holdings.
- The **1% + 1% annual governance streams** are ongoing emissions resolved annually through community votes.

### 5.3 Bootstrap locks

**Policy:** A lock is created only by a bootstrap deposit, which locks the whole deposit; no function can set or lower a lock directly, and locks auto-shrink if the user's balance drops below the stored lock. A lock is not a burn: the owner can still end or move a locked position through a force exit or a bootstrap migration (Sections 3.2.4 and 3.2.5).

**Purpose:** Purely for the bootstrap mechanism. Locks ensure the nonprofit cannot withdraw the seeded principal while letting the beneficiary earn yield day one. This preserves TVL integrity and protects against immediate dumping of seeded tokens.

**User stakes are unlocked by default;** under the deployed contract, users can withdraw their unlocked balance at any time, with no fee, penalty or waiting period.

### 5.4 Emission control

The five phases fully specify issuance for the first ten years; there is no separate "rate knob" for that period. From year 10 the 3% fallback rate applies until the Timelock owner appends a phase with `addPhase`, after the 24-hour public delay. An appended phase's rate cannot exceed 1,000 basis points (10%) a year. No DAO exists yet; a future DAO may take over this power (Section 12.3).

---

## 6) Nonprofits: Wallets, Onboarding & Display

### 6.1 One wallet per pool

Each pool maps to a single charityWallet. This keeps routing deterministic and reporting simple.

### 6.2 Address-first listing

We are indexing public Ethereum addresses that reputable organizations already publish and onboarding them onto our platform.

In addition, we are reaching out to organizations through email and phone to let them know about our platform.

Every charity page shows a clear "No Affiliation / Not Endorsed" banner by default unless a direct relationship or formal acknowledgment exists.


### 6.3 Bootstrap Program

**Objective:** Ensure each newly onboarded charity earns from day one and that pools start with credible TVL.

**Source of funds:** The 300M OBN Nonprofit Seed Reserve funds 1M OBN bootstrap stakes per nonprofit. Community-funded seeding supports continued onboarding as reserves are exhausted; there is no hard pool cap.

**Mechanism:**

1. The OperatorSafe, acting as `charityFundOperator`, calls `charityFundBootstrap(pid, amount, beneficiary)` directly, without a Timelock delay. No other address can make this call.
2. The bootstrap OBN is staked and locked for that nonprofit's pool/beneficiary.
3. The lock prevents the nonprofit from withdrawing the seeded principal, eliminating immediate dump risk while the position earns yield continuously.
4. The nonprofit benefits from both the staker-share yield on its locked bootstrap position and the pool's 10% charity allocation routed to the charityWallet.

**Reporting:** Each bootstrap is transparent on-chain and included in periodic public disclosures.

**Protection:** The `_enforceCharitySelfStakePolicy` ensures each nonprofit can only receive one locked bootstrap position. Future ordinary stakes must come from external users, while nonprofit wallet migrations must follow the protocol's governance-controlled migration process.

### 6.4 Delisting policy

If standards aren't met, we remove the nonprofit from our frontend and stop promoting that pool.

User stakes and pending rewards should be returned to users before the pool is shutdown and removed from the protocol.

**Closing a pool.** When a nonprofit leaves, its pool is shut down: new stakes are blocked, while existing stakers can still unstake and claim, and stakes that remain keep earning under the usual 88/10/1/1 split. Before the pool is removed, every remaining staker is force-exited: `forceExitUserToSelf` returns each stake, with pending rewards, to that staker's own wallet and can send it nowhere else. The nonprofit's locked seed stake is meant to go back to the Nonprofit Seed Reserve. No single function does this: a force exit of the seed would pay the nonprofit's own wallet, so the owner must first move the seed position to a reserve wallet with `migrateBootstrap` (Section 3.2.4) and then force-exit it there. Only then, with nothing left staked, is the pool removed.

OBN is a routing & staking protocol, not a registered nonprofit or certifier. Users should independently verify organizations and consult tax professionals.

---

## 7) Governance & Upgradability

### 7.1 UUPS proxies and authority

Token, Staking, AnnualGovernance, Lens, and OliveAssembly upgrades require Timelock owner authorization. The 2-of-3 OperatorSafe schedules and executes administrative changes through the 24-hour Timelock; only the Safe can execute a ready operation, and the Safe also administers the Timelock's roles. AnnualGovernance and OliveAssembly additionally reject upgrades during active cycles.

The annual allocation contracts are live under the NFT-registered, square-root voting model, but no cycle has run yet; the first is planned for September 9, 2027. The voteAdmin Safe starts cycles; permissionless callers prepare ballots and execute outcomes. This does not transfer protocol upgrade authority to annual voters. Broader DAO control remains a future step.

### 7.2 Hard-coded vs Governed

**Hard-coded or contract-level constraints (requires upgrade to change where applicable):**

- Four-way split: 88% / 10% / 1% / 1%
- 10-year emission schedule (changing every 2 years): 10% → 7.5% → 5% → 2.5% → 1.25% a year, then a 3% fallback rate
- Lock semantics (bootstrap-only, auto-shrink)
- Single-minter in OBNToken
- Nonprofit self-stake policy
- Bootstrap migration atomicity guarantees
- Contribution accounting exposed by contract views

**Governed (no upgrade needed unless a specific implementation requires it):**

- Add pools (`addPool(charityWallet)`)
- Execute bootstrap stakes from the Nonprofit Seed Reserve or an authorized community funding source
- Start AnnualGovernance cycles through the voteAdmin Safe; AnnualGovernanceV2 derives ballot membership through permissionless batches, not discretionary curation
- Append future phases (`addPhase`)
- Shutdown or remove pools
- Spending and usage reporting for TheOffering and ExtendOliveBranch
- Standards for nonprofit onboarding, delisting, replacement, and migration

### 7.3 Governance

The Timelock owner, today the OperatorSafe, decides which nonprofits are included. The default assumption should be that OBN remains centered around nonprofit pools.

### 7.4 AnnualGovernance

AnnualGovernance is the on-chain mechanism for OBN's recurring community decisions, providing defined, contract-enforced cycles for TheOffering and ExtendOliveBranch.

**Cycle structure:**

Each cycle begins when the voteAdmin opens it. Phase 1 and Phase 2 run sequentially.

- **Phase 1 (Burn or Give):** Eligible registered stakers vote on TheOffering's start-of-cycle allocation. BURN permanently reduces supply. GIVE transfers that allocation to ExtendOliveBranch, increasing that cycle's nonprofit distribution.
- **Phase 2 (Nonprofit selection):** Eligible registered stakers vote to select which approved nonprofit pool receives ExtendOliveBranch's fixed cycle allocation. Ballot batches scan eligible pool IDs and validate their charity wallets against the whitelist maintained in ExtendOliveBranch via `setApprovedNonprofit`.

**Tie-breaking:**

- Phase 1: BURN wins by default — GIVE must strictly exceed BURN's vote total to win. A tie (or no votes at all) resolves to BURN.
- Phase 2: the nonprofit with the most votes wins; ties go to whichever tied nonprofit has the lowest ballot index. If no votes are cast, the balance rolls over to the next cycle rather than being distributed.

**Vote integrity:**

- One registered OliveNFT and at least 1 OBN of aggregate stake are required at the previous-block snapshot. Voting power is the square root of snapshot stake, and both phases use the same entitlement (Section 3.6).
- AnnualGovernanceV2 has no hard pool or ballot cap. Each preparation transaction processes at most 100 pool IDs; this work bound is not a membership limit. Phase 2 waits for preparation to complete.
- The Safe starts the cycle once; permissionless keeper calls prepare the ballot and execute phase transitions. Phase 2 receives a full 30 days from actual Phase 1 settlement.

**Execution:**

AnnualGovernance calls `TheOffering.burn()`, `TheOffering.sendToExtend()`, or `ExtendOliveBranch.distributeFromGovernance()` directly. No additional multisig approval is required once a vote concludes — the outcome is enforced by the contract.

**Upgradability:**

AnnualGovernance is a UUPS proxy. The Timelock can upgrade it to support more sophisticated voting mechanics (delegation, quorum requirements, time-weighted power) as the DAO matures.

---

## 8) Security Model

### 8.1 Core principles

- **Checks-Effects-Interactions:** State updates before external calls
- **Reentrancy guards:** nonReentrant on all mutating paths
- **SafeERC20:** Used for all token transfers
- **Precision math:** Math.mulDiv for accurate calculations
- **No unbounded loops:** Per-pool endpoints, bounded updates

### 8.2 Hardening

**Atomic operations:** Bootstrap migration, pool removal, force exit all complete atomically.

**Reward preservation:** Explicit validation that pending rewards are preserved during migration (to 1 wei tolerance).

**Lock overflow prevention:** NewLock ≤ userBalance enforced before setting locked amounts.

**Treasury fallback:** Stranded rewards redirected to treasury instead of lost.

**Emergency controls:** Force exit enables the owner to recover users in emergencies.

### 8.3 Design trade-offs

Equal APR keeps focus on impact, not APR gaming.

Per-action charity minting is atomic but requires every action to mint (gas trade-off).

Appending phases centralizes some discretion in the Timelock owner. The 24-hour public delay gives notice; there is no DAO vote on it today.

AnnualGovernance resolves TheOffering and ExtendOliveBranch balances through transparent, accountable community votes each cycle.

### 8.4 Risks and trust assumptions

OBN is designed so that nonprofit funding comes from newly minted rewards, not from a user's staked principal. That is a statement about where contributions come from. It is not a guarantee against loss.

- **Smart-contract risk:** The contracts may contain defects. The live contracts have not had a third-party security audit.
- **Upgrade risk:** Token, Staking, AnnualGovernance, Lens, and OliveAssembly sit behind Timelock-owned UUPS proxies. An authorized upgrade could change any rule described in this paper, including the reward split, locks, and withdrawals.
- **Administrative keys:** The 2-of-3 OperatorSafe schedules, executes, and cancels Timelock operations, administers the Timelock's roles, and acts directly as `charityFundOperator` and `voteAdmin`. The 24-hour delay and the two-signature requirement reduce this risk; they do not remove it. The current role setup can itself be changed by the Safe.
- **Owner powers over positions:** The owner can force-exit any position, ignoring locks: the principal returns to the staker's own wallet, and pending rewards are forfeited unless the owner chooses to pay them out (Section 3.2.5). The owner can also move a nonprofit's locked bootstrap position to a new wallet with `migrateBootstrap`, which makes that wallet the pool's charity wallet (Section 3.2.4). That function moves only a position that is locked in full and held by the pool's current charity wallet; under V9.3.2 only a bootstrap deposit creates a lock, and `updateCharityWallet` changes a charity wallet only while neither the old nor the new wallet holds a stake in the pool (Section 3.2.6), so an ordinary staker's position cannot be moved. Each of these is an owner action, scheduled by the OperatorSafe through the Timelock and public on-chain for at least 24 hours before it can execute.
- **Vault powers:** The Timelock can sweep either vault's balance, pay an approved nonprofit directly from ExtendOliveBranch, and replace either vault's governance address (Sections 3.4 and 3.5).
- **Market risk:** Staked principal and rewards are OBN. Their market value can fall, so a user who withdraws the same number of tokens may hold less value than they staked. OBN has no maximum supply.
- **Liveness:** Annual cycles need someone to send the start, preparation, and settlement transactions. Monthly autoclaim depends on the automation service running.
- **Nonprofit risk:** OBN does not certify nonprofits (Section 6.4).

---

## 9) Transparency & Reporting

### 9.1 Events

- Deposit, Withdraw, Claim
- AutoClaimPreferenceChanged, AutoClaimExecutorChanged, MonthlyAutoClaimed
- CharityDistributed, CharityFundDistributed, TreasuryDistributed
- LockedAmountSet, CharityWalletUpdated
- PoolAdded, PoolShutdown, PoolRemoved
- PhaseAdded

### 9.2 Views

**OBNStakingLens (canonical analytics read layer):**
- getGlobalStats, getPoolStats, getUserPoolView
- getPoolAPR, pendingCharityFor
- pendingRewards, pendingRewardsMultiple, getStakedPools, getAutoClaimStatus

**OBNStakingPools:**
- unlockedBalance, stakeElapsed, isGloballyStaked
- charityContributedByUserInPool, totalCharityContributedByUser

### 9.3 Proof-of-Contribution reporting

Proof-of-Contribution reporting should become one of OBN's most important transparency layers.

Future dashboards may show:

- total OBN contributed to nonprofits
- total OBN contributed by pool
- total OBN contribution attributable to each user
- lifetime contribution history by wallet
- user contribution across multiple nonprofit pools
- top pools by contribution
- active stakers per pool
- currently staked OBN per pool
- charity emissions over time
- TheOffering accumulation, burn history, and give history by cycle
- ExtendOliveBranch accumulation and nonprofit distribution history by cycle
- AnnualGovernance vote results by cycle

These reports should help users understand not only what they earned, but what their participation helped generate.

### 9.4 Disclosures

OBN should publish periodic public reports covering:

- Nonprofit Seed Reserve balances, seed deployments, and the separate protocol reserve
- bootstraps executed
- nonprofit pool status
- pool additions, removals, or migrations
- direct charity distributions
- TheOffering and ExtendOliveBranch balances, accumulation, and usage by cycle
- Proof-of-Contribution metrics

---

## 10) User Journey

1. **Acquire OBN** — Users acquire OBN through available liquidity sources.
2. **Pick a nonprofit pool by cause** — APR is equal across pools at a given time, so users choose based on mission rather than yield differences.
3. **Stake** — Users stake with `deposit`, stake for another address with `depositFor`, or use Permit where supported.
4. **Earn rewards** — Users earn the staker portion of emissions.
5. **Generate contribution** — The selected nonprofit receives its protocol-defined share when users interact with the pool.
6. **Build Proof-of-Contribution** — User contribution can be tracked across pools and over time.
7. **Withdraw unlocked principal anytime** — Bootstrap locks do not apply to ordinary user stakes. The contract charges no fee and sets no waiting period; the market value of the tokens can differ from when they were staked (Section 8.4).
8. **Vote on TheOffering** — Before the cycle starts, register one OliveNFT in OliveAssembly and stake at least 1 OBN. Eligible wallets vote during Phase 1 on whether TheOffering's fixed allocation is burned or sent to ExtendOliveBranch.
9. **Vote on ExtendOliveBranch** — The same eligible wallets then vote on which approved nonprofit receives ExtendOliveBranch's fixed cycle allocation.

OBN is designed so users do not need to choose between earning and contributing. Both happen through the same protocol action.

---

## 11) Token Supply & Distribution

**Initial Supply:** 1,000,000,000 OBN.

**Historical genesis distribution (on initialize; not current reserve balances):**

- 40% Liquidity
- 30% Airdrop
- 10% original charity allocation
- 10% Treasury
- 10% Team (to TeamVesting; ~4-month cliff, ~20-month linear vest)

The Nonprofit Seed Reserve has a total allocation of **300M OBN**, with **50M OBN** held separately for protocol needs. Treasury and airdrop holdings were consolidated into the seed allocation. At that point, 11M OBN had already funded 11 nonprofit seeds, leaving 289M OBN for 289 additional seeds at 1M OBN each.

**Ongoing issuance:** Only via staking emissions; the staking contract is the sole minter.

**Reward split on emissions:**

- 88% stakers
- 10% selected nonprofit pool
- 1% ExtendOliveBranch (annual nonprofit distribution)
- 1% TheOffering (annual burn-or-give vote)

**Voluntary burn:** Available via burn for future sinks.

---

## 12) Roadmap (Indicative)

### 12.1 Germination

- Form the base protocol concept
- Build and test the smart contracts
- Deploy OBNToken and OBNStakingPools to Base
- Launch initial frontend
- Seed liquidity
- Run early airdrop campaigns
- Integrate Farcaster and Base-native user flows
- Begin public nonprofit wallet indexing
- Establish the initial Proof-of-Contribution narrative

### 12.2 Vegetation

- Implement expanded contribution tracking in the frontend
- Build Proof-of-Contribution dashboards
- Improve nonprofit reporting pages
- Operate annual cycles using deployed AnnualGovernanceV2 and OliveAssembly, with community registration, voting, and permissionless settlement
- Produce educational media
- Onboard additional nonprofits
- Explore partnerships
- Hire essential contributors where possible
- Obtain third-party security audits
- Complete legal and governance work
- Build and test DAO backend/frontend

### 12.3 Bloom

- Deploy DAO and pass governance to the community
- Transfer upgrade authority through timelock governance
- Transfer AnnualGovernance voteAdmin to DAO-controlled address as governance matures
- Maintain the nonprofit network
- Update frontend with DAO features
- Expand contribution reputation and reporting tools
- Maintain and adapt protocol as public-good needs evolve

---

## 13) Appendix — Key Functions

### OBNStakingPools

**User mutations:**

- `deposit(pid, amount)`
- `depositFor(pid, amount, beneficiary)`
- `depositWithPermit(pid, amount, beneficiary, deadline, v, r, s)`
- `adjustStakes(uint256[] pids, int256[] changes)` — Calling wallet only; deposits each positive change and withdraws each negative change, in order; one zero or failing change reverts the whole call
- `charityFundBootstrap(pid, amount, beneficiary)` (`charityFundOperator` only)
- `withdraw(pid, amount)`
- `claim(pid)`
- `claimMultiple(pids[])`
- `setAutoClaimEnabled(bool)` — Calling wallet only
- `registerAutoClaimWallets(users[])` — Open to anyone; lists each given wallet exactly when its auto-claim consent is on, without changing consent
- `syncStakedPools(users[])` — Open to anyone; rewrites each given wallet's staked-pool record from its balances

**Delegated execution:**

- `autoClaimFor(uint256[] pids, address user, uint256 month, uint256 consentNonce)` — Executor-only; requires current consent and month and an activated V9.3.2; 1–50 strictly ascending pool IDs (the automation service sends at most 32)

**Admin mutations:**

- `claimFor(pid, user)` (owner-only; independent of autoclaim consent)
- `setAutoClaimExecutor(executor)` (owner-only; zero pauses automation)
- `initializeV932()` (owner-only, one-time reinitializer called through `upgradeToAndCall` at activation; sets the version string to 9.3.2 and records the activation month, keeping the executor and every wallet's consent)
- `reactivateV932()` (owner-only; called through `upgradeToAndCall` when the proxy returns to V9.3.2 after a rollback; same effect as `initializeV932()`)
- `addPool(charityWallet)`
- `shutdownPool(pid)`
- `removePool(pid)`
- `addPhase(start, end, bps)`
- `updateCharityWallet(pid, newWallet)`
- `migrateBootstrap(pid, oldNonprofit, newNonprofit)`
- `forceExitUserToSelf(pid, user, claimRewards)`
- `upgradeToAndCall(newImplementation, data)` (owner-only; UUPS upgrade)

**Views:**

- `autoClaimExecutor()` — Authorized automation smart account
- `autoClaimPreference(user)` — Consent and consent nonce
- `autoClaimWalletCount()` / `autoClaimWalletAt(index)` — Wallets listed with auto-claim on; a wallet whose consent changed while older code was live is listed correctly once `registerAutoClaimWallets` has run for it
- `currentAutoClaimMonth()` — UTC year × 12 + month (January = 1)
- `lastAutoClaimMonth(pid, user)` — Last successful automatic claim month; exact for the current month only
- `MAX_AUTO_CLAIM_POOLS()` — 50
- `stakedPools(user, index)` — `(complete, bits)` for pools `index × 240` to `index × 240 + 239`; the bits are reliable only when `complete` is true
- `unlockedBalance(pid, user)` — Available to withdraw
- `stakeElapsed(user)` — Total staking seconds
- `poolLength()` — Number of pools
- `charityContributedByUserInPool(pid, user)` — User's charity contributions in a pool
- `totalCharityContributedByUser(user)` — User's total charity contributions across all pools

Display and analytics views such as `getGlobalStats`, `getPoolStats`, `getUserPoolView`, `getUserStats`, and `getPoolAPR` are surfaced through **OBNStakingLens** as the canonical frontend read layer.

### OBNToken

**Mutations:**

- `setMinterOnce(minter)` (owner-only, once)
- `mint(to, amount)` (minter-only)
- Standard ERC20: `transfer`, `approve`, `transferFrom`
- `permit(owner, spender, value, deadline, v, r, s)` — Approval by signature (EIP-2612)
- `burn(amount)` — Voluntary burn
- `delegate(delegatee)` — Vote delegation (ERC20Votes)

**Views:**

- Standard ERC20: `balanceOf`, `allowance`, `totalSupply`
- ERC20Votes: `getVotes`, `getPastVotes`, `checkpoints`
- EIP-2612: `nonces`

### TeamVesting

**Mutations:**

- `release()` — Release vested tokens to teamWallet
- `updateTeamWallet(newWallet)` (owner-only)
- `rescueERC20(token, amount)` (owner-only, excludes vested token)

**Views:**

- `vestedAmount()` — Total vested so far
- `claimableNow()` — Currently claimable
- `timeUntilCliff()` — Cliff countdown
- `timeUntilNextRelease()` — Next release countdown
- `nextReleaseTimestamp()` — Next release time

### TheOffering

**Governance mutations:**

- `burn(amount)` (governance-only) — Burns the fixed cycle allocation after a BURN vote
- `sendToExtend(amount)` (governance-only) — Sends the fixed cycle allocation to ExtendOliveBranch after a GIVE vote

**Admin mutations:**

- `setGovernance(newGovernance)` (timelockOwner-only) — Wires or updates the governance address; `address(0)` pauses it
- `emergencySweep(token, to)` (timelockOwner-only)

### ExtendOliveBranch

**Distribution mutations:**

- `distribute(nonprofit, amount)` (timelockOwner or governance) — Whitelist-enforced
- `distributeFromGovernance(nonprofit, amount)` (governance-only) — Whitelist check intentionally omitted; the recipient was already validated and frozen when its ballot batch was prepared

**Admin mutations:**

- `setApprovedNonprofit(nonprofit, approved)` (timelockOwner-only) — Manages the distribution whitelist
- `setGovernance(newGovernance)` (timelockOwner-only)
- `emergencySweep(token, to)` (timelockOwner-only)

**Views:**

- `approvedNonprofit(nonprofit)` — Whitelist status

### AnnualGovernance

**Vote-admin mutations:**

- `startAnnualCycle(phase1Duration, phase2Duration)` (voteAdmin-only) — Requires both durations to equal 2,592,000 seconds (30 days); snapshots eligibility, stake and fund allocations, freezes the pool-count boundary, and prepares the first ballot batch

**User mutations:**

- `castOfferingVote(cycleId, burn)` — Phase 1 vote
- `castNonprofitVote(cycleId, nonprofit)` — Phase 2 vote

**Permissionless execution:**

- `prepareBallot(cycleId, maxPools)` processes 1 to 100 pool IDs per call during Phase 1
- `executePhase1(cycleId)` / `executePhase2(cycleId)`
- `executeCurrentCycle()` — Advances incomplete ballot preparation or settles the ready phase; anyone may call it

**Owner (Timelock) admin:**

- `cancelCycle(cycleId)` — Only before Phase 1 has executed
- `setVoteAdmin(newAdmin)`
- `setMaxBallotSize(newMax)` (legacy compatibility setting; does not cap V2 ballot membership)

**Views:**

- `currentCycleId()` / `getCycleState(cycleId)` / `getCycleSummary(cycleId)`
- `getBallot(cycleId)` / `getBallotPage(cycleId, offset, limit)` / `getNonprofitVotes(cycleId, nonprofit)`
- `getCyclePreparation(cycleId)` reports preparation progress and completion
- `getCycleFundSnapshot(cycleId)` / `getPhase2Allocation(cycleId)` report fixed monetary allocations
- `getCurrentVoterInfo(user)` reports live eligibility, distinct from an existing cycle snapshot
- `getCycleParticipation(cycleId)` / `getPhase2Result(cycleId)` report participation and confirmed settlement
- `hasVotedPhase1(cycleId, voter)` / `hasVotedPhase2(cycleId, voter)`
- `getVotingPowerForCycle(cycleId, user)` — Cycle-specific NFT eligibility and square-root power; returns power and checkpoint-bootstrap status

### OliveAssembly

- `deposit(tokenId)` registers one approved OliveNFT per wallet in Assembly custody
- `withdraw()` / `withdrawTo(recipient)` / `withdrawExpected(tokenId, recipient)` allow depositor-controlled withdrawal, with no lock period
- `registeredTokenId(user)` / `registeredCount()` report current registrations; the count does not imply staking eligibility
- `getPastRegistration(user, blockNumber)` / `getPastRegisteredCount(blockNumber)` report historical registration snapshots

### OBNStakingLens

Read-only analytics layer; holds no funds. Recreates display/analytics views removed from StakingPoolsV93 — all write calls remain on OBNStakingPools.

**Views:**

- `getUserStats(user)` / `getUserPoolView(pid, user)`
- `pendingRewards(pid, user)` / `pendingRewardsMultiple(pids[], user)`
- `getPoolStats(pid)` / `pendingCharityFor(pid)` / `listPoolsBasic()`
- `getPoolAPR(pid)` / `getGlobalStats()` / `currentRewardsPerSecond()`
- `getStakedPools(user)` / `getAutoClaimStatus(user)` — A wallet's pools, and its monthly auto-claim status (Section 3.7)
- `getVotingPower(user, snapshotBlock)` — Raw checkpointed staking power, without NFT eligibility or square-root weighting; use AnnualGovernanceV2's `getVotingPowerForCycle` for annual voting

**Admin:**

- `upgradeToAndCall(newImplementation, data)` (owner-only)

---

## 14) Final Word

If we are designing the financial rails for future generations, then we should be willing to ask a better question:

Can those rails help create a better world?

Crypto gave us something that did not exist before: the ability to code behavior into money. A digital asset no longer has to sit still. It can move by rule. It can reward by rule. It can route value by rule. It can become more than something people buy, sell, and speculate on.

That should matter.

Olive Branch Network was built from the belief that programmable money should not be indifferent. If we can design tokens to reward liquidity, secure networks, fund treasuries, and power governance, then we can also design them to support organizations doing verifiable good in the world.

OBN is an attempt to prove that contribution can be built directly into the asset itself.

Users do not need to sacrifice their principal to participate. They do not need to make a separate donation. They do not need to choose between earning and helping. When users stake, they earn. When they claim, nonprofits receive. When the network grows, the contribution layer grows with it.

That is Proof-of-Contribution.

The protocol is intentionally simple at its core: users stake into nonprofit pools, rewards are split by contract, and a portion of emissions is routed toward real-world causes. The reward split written into the contract keeps the system honest. ExtendOliveBranch provides the community a recurring way to direct additional nonprofit funding. TheOffering offers stakers a yearly choice between burning supply or extending more value toward nonprofits.

OBN is not built around extraction. It is built around alignment.

Users are rewarded for participating. Nonprofits receive ongoing support. Governance decides how the annual protocol streams are resolved. Every action leaves a transparent on-chain record.

This is not just a staking protocol.

It is a contribution engine.

It is a public-good layer.

It is a serious attempt to answer a question crypto has avoided for too long:

If we can code money to do almost anything, why not code it to do good?

Every stake becomes proof.

Every claim creates a record.

Every pool represents a cause.

And every year, the community decides how far to extend the olive branch.

---

## Appendix B — Deployed Contracts (Base Mainnet)

This reference describes V9.3.2 staking behavior, activated on December 29, 2026 (Base block 76603073, transaction [0xc8169c0dfc117cbc748a3079b8867af85dd9157ea7aad08d7ff6f9c258b10d4d](https://basescan.org/tx/0xc8169c0dfc117cbc748a3079b8867af85dd9157ea7aad08d7ff6f9c258b10d4d)) together with an OBNStakingLens upgrade in one Timelock operation. It also describes the AnnualGovernanceV2 upgrade, activated separately on October 7, 2026 (Base block 52283807). Deployment transactions, proxy activation, and service activation are tracked in the [V9.3.2 release record](governance-operations/2026-12-29-staking-v932-execution-record.json); the earlier V9.3.1 release is tracked in its [operational release record](governance-operations/2026-09-24-staking-v931-autoclaim-record.json).

Use the staking proxy for deposits, claims, withdrawals, and consent changes. `MonthlyAutoClaimUpgradeableV2` and `StakedPoolsIndex` are compiled into the V9.3.2 implementation and are not separately deployed.

| Contract | Type | Address | BaseScan |
|----------|------|---------|----------|
| **OBNToken** | ERC20 (UUPS Proxy) | [0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685](https://basescan.org/address/0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685) | [Verified ✅](https://basescan.org/address/0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685) |
| **OBNStakingPools** | Staking (UUPS Proxy) | [0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2](https://basescan.org/address/0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2) | [Verified ✅](https://basescan.org/address/0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2) |
| **StakingPoolsV932 (v9.3.2 Impl)** | V9.3.2 implementation | [0x1a80f61d052aB54E2bB6d01DD56FF3ba9f15D3F5](https://basescan.org/address/0x1a80f61d052aB54E2bB6d01DD56FF3ba9f15D3F5#code) | [Verified](https://basescan.org/address/0x1a80f61d052aB54E2bB6d01DD56FF3ba9f15D3F5#code) |
| **OBNStakingLens** | Analytics Read Layer (UUPS Proxy) | [0x2ae4df523040c0245a6F84342E4B06850c5bdb9b](https://basescan.org/address/0x2ae4df523040c0245a6F84342E4B06850c5bdb9b) | [Verified ✅](https://basescan.org/address/0x2ae4df523040c0245a6F84342E4B06850c5bdb9b) |
| **OBNTimeLock** | Timelock (non-upgradeable) | [0x86396526286769ace21982E798Df5eef2389f51c](https://basescan.org/address/0x86396526286769ace21982E798Df5eef2389f51c) | [Verified ✅](https://basescan.org/address/0x86396526286769ace21982E798Df5eef2389f51c) |
| **AnnualGovernance** | Governance (UUPS Proxy) | [0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270](https://basescan.org/address/0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270) | [Verified ✅](https://basescan.org/address/0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270) |
| **AnnualGovernanceV2 implementation** | NFT-registered, square-root voting with batched ballot preparation; upgraded 7 October 2026. Use the proxy above for interactions. | [0x000a76f74b47498D6a9A593F9Cb7cfB71d975437](https://basescan.org/address/0x000a76f74b47498D6a9A593F9Cb7cfB71d975437) | [Verified ✅](https://basescan.org/address/0x000a76f74b47498D6a9A593F9Cb7cfB71d975437#code) |
| **OliveAssembly** | Voter registration (UUPS Proxy) | [0xE1ba5a8bC457E60FC2377B1837a40FF85da1578c](https://basescan.org/address/0xE1ba5a8bC457E60FC2377B1837a40FF85da1578c) | [Verified ✅](https://basescan.org/address/0xE1ba5a8bC457E60FC2377B1837a40FF85da1578c#code) |
| **TheOffering** | Accumulator (non-upgradeable) | [0xc75B2a5C7B8F88327D44C223769cFa19cc93E341](https://basescan.org/address/0xc75B2a5C7B8F88327D44C223769cFa19cc93E341) | [Verified ✅](https://basescan.org/address/0xc75B2a5C7B8F88327D44C223769cFa19cc93E341) |
| **ExtendOliveBranch** | Accumulator (non-upgradeable) | [0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B](https://basescan.org/address/0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B) | [Verified ✅](https://basescan.org/address/0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B) |
| **TeamVesting** | Vesting (non-upgradeable) | [0x9428Edd912224778d84D762ebCDA52e1c829aB8d](https://basescan.org/address/0x9428Edd912224778d84D762ebCDA52e1c829aB8d) | [Verified ✅](https://basescan.org/address/0x9428Edd912224778d84D762ebCDA52e1c829aB8d) |
| **OliveNFT** | ERC-721 | [0xB66F67444b09f509D72d832567C2df84Edeb80F8](https://basescan.org/address/0xB66F67444b09f509D72d832567C2df84Edeb80F8) | [Verified ✅](https://basescan.org/address/0xB66F67444b09f509D72d832567C2df84Edeb80F8) |

**Network:** Base Mainnet (Chain ID: 8453)

**Key Notes:**

- OBNToken, OBNStakingPools, AnnualGovernance, OBNStakingLens, and OliveAssembly use the UUPS proxy pattern for Timelock-controlled upgrades
- TeamVesting and OBNTimeLock are non-upgradeable by design
- TheOffering and ExtendOliveBranch are non-upgradeable by design
- Upgrades and owner functions route through OBNTimeLock (24-hour delay), scheduled and executed by the 2-of-3 OPERATOR_SAFE; only the Safe can execute a ready operation
- The OPERATOR_SAFE also acts directly, without the delay, in three roles: it makes nonprofit starter stakes (`charityFundOperator`), starts annual voting cycles (`voteAdmin`), and administers the Timelock's roles

---

**Version:** 9.3.2 Proof-of-Contribution / AnnualGovernanceV2 governance revision

**Date:** December 29, 2026 (V9.3.2 staking revision; previous revision October 13, 2026, with wording corrections December 10 and 11, 2026)

**Canonical Repository:** [github.com/Olive-Branch-Network/protocol](https://github.com/Olive-Branch-Network/protocol)
