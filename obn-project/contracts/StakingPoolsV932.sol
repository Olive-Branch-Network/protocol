// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Checkpoints} from "@openzeppelin/contracts/utils/structs/Checkpoints.sol";

import "./interfaces/IOBNMintable.sol";
import "./interfaces/IStakingPools.sol";
import "./MonthlyAutoClaimUpgradeableV2.sol";
import "./StakedPoolsIndex.sol";

/**
 * @title OBNStakingPools
 * @notice Timestamp-based emissions where each user's pending reward is the GROSS amount.
 *         On claim/deposit/withdraw we mint: 88% to user, 10% to pool charity,
 *         1% to charity fund, 1% to treasury.
 *
 *         v9.3.2: the split is still computed per pool, with the same rounding, and each
 *         pool's 10% is still minted to that pool's charity at claim time. Multi-pool claims
 *         (claimMultiple, autoClaimFor) add up the user, treasury and charity-fund slices and
 *         mint each total once. Removes the legacy charityAccrued flush (all buckets were
 *         zero and nothing increments them) and the executed migrateV93/initializeV931.
 *         Also removed: the charity fund address as a caller (the fund operator alone seeds a
 *         pool); setLockedAmount (a stake is locked only by charityFundBootstrap, as the seed of
 *         a pool's own charity wallet, so no caller can lock any other stake);
 *         depositForWithLock (a duplicate of charityFundBootstrap); setVersion (the version
 *         string changes through activation only); and the upgradeTo(address,bytes) wrapper
 *         around upgradeToAndCall.
 *
 * @dev Upgrade-only implementation: the live proxy was initialized at deployment (see the
 *      note where the v9.2 initialize() used to be).
 * @custom:oz-upgrades-unsafe-allow missing-initializer
 */
contract OBNStakingPoolsV932 is
    Initializable,
    UUPSUpgradeable,
    ReentrancyGuardUpgradeable,
    OwnableUpgradeable,
    IStakingPools,
    MonthlyAutoClaimUpgradeableV2,
    StakedPoolsIndex
{
    using SafeERC20 for IOBNMintable;
    using SafeERC20 for IERC20;
    using Checkpoints for Checkpoints.Trace208;

    // ---------- Fixed split (BPS) ----------
    uint256 public constant STAKER_BPS       = 8800; // 88%
    uint256 public constant CHARITY_BPS      = 1000; // 10%
    uint256 public constant CHARITY_FUND_BPS = 100;  // 1%
    uint256 public constant TREASURY_BPS     = 100;  // 1%
    uint256 public constant TOTAL_BPS        = 10000;

    // ---------- Emission fallback ----------
    // Applied once all defined phases are exhausted. Protocol continues at this
    // rate until governance adds new phases via addPhase() or upgrades the contract.
    uint256 public constant FALLBACK_EMISSION_BPS = 300; // 3%

    // ---------- Types ----------
    struct PoolInfo {
        address charityWallet;
        uint256 totalStaked;
    }

    struct Phase {
        uint256 start;
        uint256 end;
        uint256 bps; // annualized BPS (e.g., 1000 = 10%)
    }

    // ---------- Config ----------
    IOBNMintable public stakingToken;
    address public treasury;     // receives 1%
    address public charityFund;  // receives 1%
    string public version;

    // ---------- Emission schedule ----------
    Phase[] public phases;

    // ---------- Pools / Users ----------
    PoolInfo[] public poolInfo; // pid => PoolInfo

    mapping(uint256 => mapping(address => uint256)) public userAmount;     // pid => user => staked
    mapping(uint256 => mapping(address => uint256)) public userRewardDebt; // pid => user => debt vs acc

    // Per-pool accumulators
    mapping(uint256 => uint256) public accRewardPerShare; // pid => acc (1e12), now GROSS
    mapping(uint256 => uint256) public lastRewardTime;    // pid => last accrual timestamp

    // ---------- Global ----------
    uint256 public globalTotalStaked;

    // ---------- Charity (legacy per-pool accrual kept for layout/back-compat) ----------
    /// @custom:oz-renamed-from charityAccrued
    mapping(uint256 => uint256) private _charityAccruedLegacy; // legacy bucket, slot kept for layout; v9.3.2: unused

    /// @notice Always zero. Kept so the V9.3.1 Lens and other readers keep working after the upgrade.
    function charityAccrued(uint256) external pure returns (uint256) {
        return 0;
    }

    // ---------- Permanent locks ----------
    mapping(uint256 => mapping(address => uint256)) public lockedAmount;

    // ---------- Stats ----------
    mapping(address => uint256) public totalClaimedByUser; // tracks ONLY what was minted to user
    mapping(address => uint256) public totalDepositedByUser;
    mapping(address => uint256) public totalWithdrawnByUser;

    mapping(uint256 => uint256) public totalDepositedByPool;
    mapping(uint256 => uint256) public totalWithdrawnByPool;
    mapping(uint256 => uint256) public totalCharityMintedByPool; // NOW becomes "real" via _mintSlices increments

    mapping(uint256 => uint256) public uniqueStakersByPool;               // pid => count
    uint256 public uniqueStakersGlobal;                                   // count of addresses with activePoolCount > 0
    mapping(uint256 => mapping(address => bool)) private _isActiveStaker; // pid => user => active>0

    /// @notice Number of pools in which a user currently has a non-zero stake.
    mapping(address => uint256) public activePoolCount;
    /// @notice Timestamp when a user first became globally staked (activePoolCount moved 0 -> 1). Resets to 0 when it returns to 0.
    mapping(address => uint64) public stakedSince;

    // ==== Persistent cumulative staking time (does NOT reset on full unstake) ====
    mapping(address => uint256) public cumulativeStakeSeconds;

    // ---------- Pool lifecycle (shutdown/remove) ----------
    mapping(uint256 => bool) public poolRemoved; // true => deposits disabled; removal requires totalStaked==0

    // ---------- Events ----------
    event PoolAdded(uint256 indexed pid, address charityWallet);
    event PoolShutdown(uint256 indexed pid); // deposits disabled; claims/withdraws allowed
    event PoolRemoved(uint256 indexed pid);  // soft delete after empty
    event Deposit(address indexed user, uint256 indexed pid, uint256 amount);
    event Withdraw(address indexed user, uint256 indexed pid, uint256 amount);
    event Claim(address indexed user, uint256 indexed pid, uint256 amountUser); // amount minted to user
    event PhaseAdded(uint256 start, uint256 end, uint256 bps);

    event CharityAllocated(uint256 indexed pid, uint256 amount);    // legacy (not used by new accrual)
    event CharityDistributed(uint256 indexed pid, uint256 amount);  // minted to pool charity
    event TreasuryDistributed(uint256 amount);
    event CharityFundDistributed(uint256 amount);

    event LockedAmountSet(uint256 indexed pid, address indexed user, uint256 amount);
    event CharityWalletUpdated(uint256 indexed pid, address indexed oldWallet, address indexed newWallet);

    // v9.3
    event Migrated(address indexed treasury, address indexed charityFund, address indexed charityFundOperator);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    // v9.3.2: the original v9.2 initialize() is omitted. The live proxy was initialized at
    // deployment and this implementation is only ever used through upgrades of it; dropping the
    // dead initializer frees ~1.1 KB of bytecode for v9.4. Fresh test deployments start from
    // StakingPoolsV93 and upgrade.

    /// @notice Atomically activate V9.3.2 during the Timelock upgrade from V9.3.1.
    ///         Executor, consent and V9.3.1 monthly records are preserved.
    function initializeV932() external reinitializer(932) onlyOwner {
        version = "9.3.2";
        _initAutoClaimV2();
    }

    /// @notice Activate this code again when the proxy returns to it after a rollback to
    ///         V9.3.1, where initializeV932 cannot run a second time. Sent as the call data of
    ///         that upgrade. Restores the version string and records the month, so auto-claims
    ///         V9.3.1 made this month stay binding.
    function reactivateV932() external onlyOwner {
        version = "9.3.2";
        _initAutoClaimV2();
    }

    function _stakedPoolCount() internal view override returns (uint256) {
        return poolInfo.length;
    }

    function _isStakedIn(uint256 pid, address user) internal view override returns (bool) {
        return userAmount[pid][user] > 0;
    }

    function _hasAutoClaimStake(address user) internal view override returns (bool) {
        return activePoolCount[user] > 0;
    }

    function _executeAutoClaim(uint256 pid, address user, uint256[3] memory payout) internal override returns (uint256) {
        return _bookClaim(pid, user, payout);
    }

    function _finishAutoClaim(address user, uint256[3] memory payout) internal override {
        _flushSlices(user, payout);
    }

    /// @dev Leaving this code suspends auto-claims on it until it is activated again (see
    ///      reactivateV932); a later version's activation must record the month as well.
    function _authorizeUpgrade(address) internal override onlyOwner {
        _suspendAutoClaimV2();
    }


    // =========================
    // Admin
    // =========================

    function addPool(address charityWallet) external onlyOwner {
        require(charityWallet != address(0), "Invalid charity");
        poolInfo.push(PoolInfo({charityWallet: charityWallet, totalStaked: 0}));
        uint256 pid = poolInfo.length - 1;
        lastRewardTime[pid] = block.timestamp; // init per-pool timer
        emit PoolAdded(pid, charityWallet);
    }

    /// @notice Put the pool into "shutdown": blocks NEW deposits; claims/withdraws continue so users can exit.
    function shutdownPool(uint256 pid) external onlyOwner {
        require(pid < poolInfo.length, "Invalid pool");
        if (!poolRemoved[pid]) {
            poolRemoved[pid] = true;
            emit PoolShutdown(pid);
        }
    }

    /**
     * @notice Soft-remove a pool after it is empty. No PID reindexing.
     * Deposits are already blocked by shutdown; we also clear the charity wallet as a defensive measure.
     * HARDENED: Set charity wallet to treasury instead of zero to prevent stranded rewards.
     */
    function removePool(uint256 pid) external onlyOwner {
        require(pid < poolInfo.length, "Invalid pool");
        require(poolInfo[pid].totalStaked == 0, "Pool not empty");

        poolRemoved[pid]       = true;
        poolFullyRemoved[pid]  = true;  // v9.3: explicit ballot-ineligibility flag for AnnualGovernance

        // HARDENED: Set to treasury instead of zero, so future claims/rewards can be minted
        address old = poolInfo[pid].charityWallet;
        poolInfo[pid].charityWallet = treasury;
        emit PoolRemoved(pid);
        emit CharityWalletUpdated(pid, old, treasury);
    }

    /// addPhase: the rate is above MAX_PHASE_BPS.
    error BpsTooHigh();

    /// The highest yearly emission rate a phase may set: 10%, the rate of the first phase.
    uint256 internal constant MAX_PHASE_BPS = 1000;

    /// @notice Add a new emission phase using timestamps.
    function addPhase(uint256 start, uint256 end, uint256 bps) external onlyOwner {
        require(start < end, "Invalid");
        if (bps > MAX_PHASE_BPS) revert BpsTooHigh();
        uint256 len = phases.length;
        if (len > 0) {
            require(start >= phases[len - 1].end, "Must be contiguous");
        }
        phases.push(Phase(start, end, bps));
        emit PhaseAdded(start, end, bps);
    }

    function sweep(address token, uint256 amount) external onlyOwner {
        require(token != address(stakingToken), "Cannot sweep staking token");
        IERC20(token).safeTransfer(treasury, amount);
    }

    /// @notice Update the charity wallet for a pool (e.g., if compromised or rotating wallets).
    function updateCharityWallet(uint256 pid, address newWallet) external onlyOwner {
        require(pid < poolInfo.length, "Invalid pool");
        require(newWallet != address(0), "Invalid wallet");
        address old = poolInfo[pid].charityWallet;
        require(newWallet != old, "Same wallet");
        // Neither wallet may hold a stake in this pool.
        // The current wallet: a pool whose wallet holds its bootstrap changes wallet through
        // migrateBootstrap only; a change made here would leave that stake behind at the old wallet.
        // The new wallet: a wallet that stakes in this pool can never become its nonprofit wallet, so
        // the position migrateBootstrap moves is never an ordinary staker's.
        if (!(userAmount[pid][old] + userAmount[pid][newWallet] == 0)) revert WalletStaked();
        poolInfo[pid].charityWallet = newWallet;
        emit CharityWalletUpdated(pid, old, newWallet);
    }

    /// @notice Migrate bootstrap position from one nonprofit address to another.
    ///         Preserves pending rewards by copying the amount and rewardDebt.
    ///         Does NOT mint to the old address.
    ///         Pool and global staking totals remain unchanged.
    function migrateBootstrap(
        uint256 pid,
        address oldNonprofit,
        address newNonprofit
    ) external onlyOwner nonReentrant {
        require(pid < poolInfo.length, "Invalid pool");
        require(oldNonprofit != address(0), "oldNonprofit=0");
        require(newNonprofit != address(0), "newNonprofit=0");
        require(oldNonprofit != newNonprofit, "Same address");

        address currentCharity = poolInfo[pid].charityWallet;
        require(oldNonprofit == currentCharity, "oldNonprofit not pool charity");
        require(userAmount[pid][newNonprofit] == 0, "newNonprofit already staked");

        uint256 amtOld = userAmount[pid][oldNonprofit];
        require(amtOld > 0, "no bootstrap at old");

        uint256 debtOld = userRewardDebt[pid][oldNonprofit];
        uint256 lockOld = lockedAmount[pid][oldNonprofit];
        // Only the nonprofit's bootstrap moves: a position that is locked in full.
        if (!(lockOld == amtOld)) revert NotBootstrap();

        _accruePool(pid);

        // v9.3: initialize oldNonprofit genesis checkpoint before balance is zeroed
        _initializeCheckpointIfNeeded(oldNonprofit);

        _afterWithdrawBalanceHooks(pid, oldNonprofit, 0);

        userAmount[pid][oldNonprofit] = 0;
        userRewardDebt[pid][oldNonprofit] = 0;
        // Lock and lock event already handled by _afterWithdrawBalanceHooks above.

        // v9.3: update oldNonprofit checkpoint after balance is zeroed
        totalStakedByUser[oldNonprofit] -= amtOld;
        _stakeCheckpoints[oldNonprofit].push(uint48(block.number), uint208(totalStakedByUser[oldNonprofit]));

        uint256 balBeforeNew = userAmount[pid][newNonprofit];

        _accountUniqueStaker(pid, newNonprofit, balBeforeNew);
        _updateGlobalStakeOnNewPool(pid, newNonprofit, balBeforeNew);

        // v9.3: initialize newNonprofit genesis checkpoint after activePoolCount is set, before balance increases
        _initializeCheckpointIfNeeded(newNonprofit);

        uint256 pendingBefore = ((amtOld * accRewardPerShare[pid]) / 1e12) - debtOld;

        userAmount[pid][newNonprofit] = balBeforeNew + amtOld;
        userRewardDebt[pid][newNonprofit] = userRewardDebt[pid][newNonprofit] + debtOld;

        uint256 pendingAfter =
            ((userAmount[pid][newNonprofit] * accRewardPerShare[pid]) / 1e12) - userRewardDebt[pid][newNonprofit];

        require(
            pendingAfter >= pendingBefore && pendingAfter <= pendingBefore + 1,
            "pending rewards not preserved"
        );

        if (lockOld != 0) {
            uint256 newLock = lockedAmount[pid][newNonprofit] + lockOld;
            require(newLock <= userAmount[pid][newNonprofit], "lock would exceed balance");
            lockedAmount[pid][newNonprofit] = newLock;
            emit LockedAmountSet(pid, newNonprofit, newLock);
        }

        // v9.3: update newNonprofit checkpoint after balance increases
        totalStakedByUser[newNonprofit] += amtOld;
        _stakeCheckpoints[newNonprofit].push(uint48(block.number), uint208(totalStakedByUser[newNonprofit]));

        poolInfo[pid].charityWallet = newNonprofit;

        emit CharityWalletUpdated(pid, oldNonprofit, newNonprofit);
    }

    // =========================
    // Emissions / Accrual (timestamp-based)
    // =========================

    function currentRewardsPerSecond() public view returns (uint256) {
        if (globalTotalStaked == 0) return 0;
        uint256 nowTs = block.timestamp;
        uint256 len = phases.length;
        uint256 denom = TOTAL_BPS * (365 days);
        for (uint256 i = 0; i < len; i++) {
            Phase memory ph = phases[i];
            if (nowTs >= ph.start && nowTs < ph.end) {
                return Math.mulDiv(globalTotalStaked, ph.bps, denom);
            }
        }
        // Safety net: once all defined phases are exhausted the protocol continues
        // at FALLBACK_EMISSION_BPS (3%) indefinitely. Governance can change the
        // effective rate at any time by appending new phases via addPhase().
        if (len > 0 && nowTs >= phases[len - 1].end) {
            return Math.mulDiv(globalTotalStaked, FALLBACK_EMISSION_BPS, denom);
        }
        return 0;
    }

    /// Sum raw gross reward for a pool across phases between [t0, t1).
    function _sumRewardAcrossPhases(uint256 t0, uint256 t1, uint256 poolStake) internal view returns (uint256 total) {
        if (t1 <= t0 || poolStake == 0) return 0;
        uint256 len = phases.length;
        if (len < 1) return 0;

        uint256 cursor = t0;
        uint256 denom = TOTAL_BPS * (365 days);

        for (uint256 i = 0; i < len && cursor < t1; i++) {
            Phase memory ph = phases[i];

            if (ph.end <= cursor || ph.start >= t1) continue;

            uint256 segStart = cursor < ph.start ? ph.start : cursor;
            if (segStart >= t1) break;

            uint256 segEnd = ph.end < t1 ? ph.end : t1;
            if (segEnd <= segStart) { cursor = ph.end; continue; }

            uint256 dur = segEnd - segStart;
            total += Math.mulDiv(poolStake, ph.bps * dur, denom);
            cursor = segEnd;
        }

        // Safety net: once all defined phases are exhausted the protocol continues
        // at FALLBACK_EMISSION_BPS (3%) indefinitely. Governance can change the
        // effective rate at any time by appending new phases via addPhase().
        if (cursor < t1) {
            Phase memory lastPh = phases[len - 1];
            uint256 fallbackStart = cursor > lastPh.end ? cursor : lastPh.end;
            if (fallbackStart < t1) {
                uint256 dur = t1 - fallbackStart;
                total += Math.mulDiv(poolStake, FALLBACK_EMISSION_BPS * dur, denom);
            }
        }
    }

    /// @notice Public wrapper for OBNStakingLens. phases[] is already public so this adds no new attack surface.
    function sumRewardAcrossPhases(uint256 t0, uint256 t1, uint256 poolStake) external view returns (uint256) {
        return _sumRewardAcrossPhases(t0, t1, poolStake);
    }

    /// Accrue rewards for a single pool (EFFECTS ONLY).
    function _accruePool(uint256 pid) internal {
        uint256 last = lastRewardTime[pid];
        uint256 nowTs = block.timestamp;
        if (nowTs <= last) return;

        uint256 staked = poolInfo[pid].totalStaked;
        if (staked == 0) {
            lastRewardTime[pid] = nowTs;
            return;
        }

        uint256 rewardGross = _sumRewardAcrossPhases(last, nowTs, staked);
        if (rewardGross == 0) {
            lastRewardTime[pid] = nowTs;
            return;
        }

        accRewardPerShare[pid] += Math.mulDiv(rewardGross, 1e12, staked);

        lastRewardTime[pid] = nowTs;
    }

    // =========================
    // Policy: charity self-stake freeze (bootstrap-only)
    // =========================

    function _isPoolCharity(uint256 pid, address addr) internal view returns (bool) {
        return addr == poolInfo[pid].charityWallet;
    }

    function _enforceCharitySelfStakePolicy(
        uint256 pid,
        address beneficiary,
        bool lockThisDeposit
    ) internal view {
        if (!_isPoolCharity(pid, beneficiary)) return;

        uint256 curr = userAmount[pid][beneficiary];
        // Only charityFundOperator seeds a pool (v9.3.2: the charityFund address no longer may)
        bool firstBootstrap = (
            msg.sender == charityFundOperator &&
            lockThisDeposit == true &&
            curr == 0
        );

        require(firstBootstrap, "charity self-stake disabled");
    }

    // =========================
    // User actions — CEI with per-claim 88/10/1/1 split
    // =========================

    function deposit(uint256 pid, uint256 amount) external nonReentrant {
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        _enforceCharitySelfStakePolicy(pid, msg.sender, false);
        _depositCore(pid, amount, msg.sender, false);
    }

    function depositFor(uint256 pid, uint256 amount, address beneficiary)
        external
        nonReentrant
    {
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        _enforceCharitySelfStakePolicy(pid, beneficiary, false);
        _depositCore(pid, amount, beneficiary, false);
    }

    function depositWithPermit(
        uint256 pid,
        uint256 amount,
        address beneficiary,
        uint256 deadline,
        uint8 v, bytes32 r, bytes32 s
    ) external nonReentrant {
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        _enforceCharitySelfStakePolicy(pid, beneficiary, false);
        _depositCorePermit(pid, amount, beneficiary, false, deadline, v, r, s);
    }

    function charityFundBootstrap(uint256 pid, uint256 amount, address beneficiary)
        external
        nonReentrant
    {
        // v9.3.2: charityFundOperator only (the charityFund address no longer may)
        require(msg.sender == charityFundOperator, "Only charityFund");
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        require(_isPoolCharity(pid, beneficiary), "not pool charity");
        _enforceCharitySelfStakePolicy(pid, beneficiary, true);
        _depositCore(pid, amount, beneficiary, true);
    }

    // ---------- Internal helpers ----------

    struct DepCalcs {
        uint256 acc;
        uint256 balBefore;
        uint256 debtBefore;
        uint256 pending; // GROSS
    }

    function _accrueAndComputePending(uint256 pid, address user) internal returns (DepCalcs memory d) {
        _accruePool(pid);
        d.acc        = accRewardPerShare[pid];
        d.balBefore  = userAmount[pid][user];
        d.debtBefore = userRewardDebt[pid][user];
        d.pending    = ((d.balBefore * d.acc) / 1e12) - d.debtBefore;
    }

    function _accountUniqueStaker(uint256 pid, address user, uint256 balBefore) internal {
        if (balBefore == 0 && !_isActiveStaker[pid][user]) {
            _isActiveStaker[pid][user] = true;
            uniqueStakersByPool[pid] += 1;
        }
    }

    function _bumpBalancesOnDeposit(uint256 pid, address user, uint256 amount, uint256 acc, uint256 balBefore) internal {
        userAmount[pid][user]       = balBefore + amount;
        poolInfo[pid].totalStaked  += amount;
        globalTotalStaked          += amount;
        totalDepositedByUser[user] += amount;
        totalDepositedByPool[pid]  += amount;
        userRewardDebt[pid][user]   = ((balBefore + amount) * acc) / 1e12;
    }

    function _updateGlobalStakeOnNewPool(uint256 pid, address user, uint256 balBefore) internal {
        if (balBefore == 0) {
            uint256 prev = activePoolCount[user];
            activePoolCount[user] = prev + 1;
            _noteStakedPool(user, pid, prev == 0);
            if (prev == 0) {
                stakedSince[user] = uint64(block.timestamp);
                uniqueStakersGlobal += 1;
            }
        }
    }

    function _applyLockIfNeeded(uint256 pid, address user, uint256 amount, bool lockThisDeposit) internal {
        if (lockThisDeposit) {
            require(msg.sender == charityFundOperator, "Only charityFund");
            lockedAmount[pid][user] += amount;
            emit LockedAmountSet(pid, user, lockedAmount[pid][user]);
        }
    }

    /// Single-pool payout (deposit/withdraw/forceExit): book the split, then mint it.
    function _mintSlices(address to, uint256 pendingGross, uint256 pid) internal {
        uint256[3] memory payout;
        _bookSlices(to, pendingGross, pid, payout);
        _flushSlices(to, payout);
    }

    /// Split a user's GROSS pending in one pool as 88/10/1/1 and record:
    /// - user claimed amount
    /// - charity minted by pool (all-time)
    /// - user->pool charity contribution
    /// - user total contributions across all pools
    ///
    /// The pool charity's 10% is minted here, at claim time. The user's 88% and the 1%/1%
    /// slices are added to `payout` ([user, treasury, charityFund]) and minted once by
    /// _flushSlices, so a multi-pool claim mints each of them once. Every slice is still
    /// rounded per pool exactly as in v9.3.1, so totals are identical.
    ///
    /// CEI: internal accounting is updated before the charity mint.
    function _bookSlices(address to, uint256 pendingGross, uint256 pid, uint256[3] memory payout)
        internal
        returns (uint256 userShare)
    {
        if (pendingGross == 0) return 0;

        userShare         = Math.mulDiv(pendingGross, STAKER_BPS, TOTAL_BPS);        // 88%
        uint256 charity   = Math.mulDiv(pendingGross, CHARITY_BPS, TOTAL_BPS);       // 10%

        if (userShare > 0) {
            totalClaimedByUser[to] += userShare;
            payout[0] += userShare;
            emit Claim(to, pid, userShare);
        }
        payout[1] += Math.mulDiv(pendingGross, TREASURY_BPS, TOTAL_BPS);              // 1%
        payout[2] += Math.mulDiv(pendingGross, CHARITY_FUND_BPS, TOTAL_BPS);          // 1%

        if (charity > 0) {
            totalCharityMintedByPool[pid] += charity;
            charityContributedByUserInPool[pid][to] += charity;
            totalCharityContributedByUser[to] += charity;

            address cw = poolInfo[pid].charityWallet;
            require(cw != address(0), "charity=0");
            stakingToken.mint(cw, charity);
            emit CharityDistributed(pid, charity);
        }
    }

    /// Mint the user, treasury and charity-fund totals booked by _bookSlices.
    function _flushSlices(address to, uint256[3] memory payout) internal {
        if (payout[0] > 0) {
            stakingToken.mint(to, payout[0]);
        }
        if (payout[1] > 0) {
            stakingToken.mint(treasury, payout[1]);
            emit TreasuryDistributed(payout[1]);
        }
        if (payout[2] > 0) {
            stakingToken.mint(charityFund, payout[2]);
            emit CharityFundDistributed(payout[2]);
        }
    }

    function _depositCore(uint256 pid, uint256 amount, address beneficiary, bool lockThisDeposit) internal {
        require(amount > 0, "Cannot stake 0");
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        require(beneficiary != address(0), "beneficiary=0");

        DepCalcs memory d = _accrueAndComputePending(pid, beneficiary);

        // v9.3: initialize genesis checkpoint using pre-deposit balances (userAmount not yet changed)
        _initializeCheckpointIfNeeded(beneficiary);

        _accountUniqueStaker(pid, beneficiary, d.balBefore);
        _bumpBalancesOnDeposit(pid, beneficiary, amount, d.acc, d.balBefore);
        _updateGlobalStakeOnNewPool(pid, beneficiary, d.balBefore);
        _applyLockIfNeeded(pid, beneficiary, amount, lockThisDeposit);
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        _mintSlices(beneficiary, d.pending, pid);

        // v9.3: update running total and push checkpoint with post-deposit balance
        totalStakedByUser[beneficiary] += amount;
        _stakeCheckpoints[beneficiary].push(uint48(block.number), uint208(totalStakedByUser[beneficiary]));

        emit Deposit(beneficiary, pid, amount);
    }

    function _depositCorePermit(
        uint256 pid,
        uint256 amount,
        address beneficiary,
        bool lockThisDeposit,
        uint256 deadline,
        uint8 v, bytes32 r, bytes32 s
    ) internal {
        require(amount > 0, "Cannot stake 0");
        require(pid < poolInfo.length, "Invalid pool");
        require(!poolRemoved[pid], "Pool shutdown");
        require(beneficiary != address(0), "beneficiary=0");

        DepCalcs memory d = _accrueAndComputePending(pid, beneficiary);

        // v9.3: initialize genesis checkpoint using pre-deposit balances (userAmount not yet changed)
        _initializeCheckpointIfNeeded(beneficiary);

        _accountUniqueStaker(pid, beneficiary, d.balBefore);
        _bumpBalancesOnDeposit(pid, beneficiary, amount, d.acc, d.balBefore);
        _updateGlobalStakeOnNewPool(pid, beneficiary, d.balBefore);
        _applyLockIfNeeded(pid, beneficiary, amount, lockThisDeposit);

        IERC20Permit(address(stakingToken)).permit(
            msg.sender,
            address(this),
            amount,
            deadline,
            v, r, s
        );

        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        _mintSlices(beneficiary, d.pending, pid);

        // v9.3: update running total and push checkpoint with post-deposit balance
        totalStakedByUser[beneficiary] += amount;
        _stakeCheckpoints[beneficiary].push(uint48(block.number), uint208(totalStakedByUser[beneficiary]));

        emit Deposit(beneficiary, pid, amount);
    }

    // ---------- Withdraw / Claim ----------

    struct WLocals {
        uint256 userBal;
        uint256 locked;
        uint256 available;
        uint256 acc;
        uint256 debt;
        uint256 pending; // GROSS
        uint256 newBal;
    }

    function _loadAndCheckWithdraw(uint256 pid, address user, uint256 amount)
        internal
        view
        returns (uint256 userBal, uint256 locked, uint256 available)
    {
        userBal = userAmount[pid][user];
        require(userBal >= amount, "Exceeds staked");

        locked = lockedAmount[pid][user];
        if (locked > userBal) locked = userBal;
        available = userBal - locked;
        require(amount <= available, "amount exceeds unlocked");
    }

    function _afterWithdrawBalanceHooks(uint256 pid, address user, uint256 newBal) internal {
        if (lockedAmount[pid][user] > newBal) {
            lockedAmount[pid][user] = newBal;
            emit LockedAmountSet(pid, user, newBal);
        }

        if (newBal == 0 && _isActiveStaker[pid][user]) {
            _isActiveStaker[pid][user] = false;
            uniqueStakersByPool[pid] -= 1;
        }

        if (newBal == 0) {
            _noteUnstakedPool(user, pid);
            uint256 prev = activePoolCount[user];
            if (prev > 0) {
                uint256 next = prev - 1;
                activePoolCount[user] = next;
                if (next == 0) {
                    uint64 since = stakedSince[user];
                    if (since != 0) {
                        cumulativeStakeSeconds[user] += (block.timestamp - uint256(since));
                    }
                    stakedSince[user] = 0;
                    uniqueStakersGlobal -= 1;
                }
            }
        }
    }

    function withdraw(uint256 pid, uint256 amount) external nonReentrant {
        _withdrawCore(pid, amount);
    }

    /// adjustStakes: the two lists are empty or of different lengths.
    error BadArrays();
    /// updateCharityWallet: the pool's current wallet or the new wallet holds a stake in that pool.
    error WalletStaked();
    /// migrateBootstrap: the position at the old wallet is not locked in full.
    error NotBootstrap();

    /// @notice Stake into and unstake from several pools in one transaction: a positive
    ///         `changes[i]` is deposited into `pids[i]`, a negative one is withdrawn from it.
    /// @dev Each entry runs exactly the steps of deposit() or withdraw(), in the order given,
    ///      for msg.sender, and emits the same events; one failing entry reverts the whole
    ///      call. The contract sets no limit on the number of pools: the transaction gas cap does.
    function adjustStakes(uint256[] calldata pids, int256[] calldata changes) external nonReentrant {
        if (pids.length == 0 || pids.length != changes.length) revert BadArrays();
        for (uint256 i = 0; i < pids.length; i++) {
            uint256 pid = pids[i];
            int256 change = changes[i];
            if (change < 0) {
                _withdrawCore(pid, uint256(-change));
            } else {
                require(pid < poolInfo.length, "Invalid pool");
                require(!poolRemoved[pid], "Pool shutdown");
                _enforceCharitySelfStakePolicy(pid, msg.sender, false);
                _depositCore(pid, uint256(change), msg.sender, false);
            }
        }
    }

    /// The body of withdraw(), unchanged, shared with adjustStakes().
    function _withdrawCore(uint256 pid, uint256 amount) internal {
        require(pid < poolInfo.length, "Invalid pool");
        require(amount > 0, "Zero amount");

        WLocals memory w = WLocals({
            userBal: 0,
            locked: 0,
            available: 0,
            acc: 0,
            debt: 0,
            pending: 0,
            newBal: 0
        });

        (w.userBal, w.locked, w.available) = _loadAndCheckWithdraw(pid, msg.sender, amount);
        _accruePool(pid);

        w.acc     = accRewardPerShare[pid];
        w.debt    = userRewardDebt[pid][msg.sender];
        w.pending = ((w.userBal * w.acc) / 1e12) - w.debt;

        // v9.3: initialize genesis checkpoint before balance changes (userAmount still reflects pre-withdrawal)
        _initializeCheckpointIfNeeded(msg.sender);

        w.newBal = w.userBal - amount;
        userAmount[pid][msg.sender] = w.newBal;
        poolInfo[pid].totalStaked   -= amount;
        globalTotalStaked           -= amount;
        totalWithdrawnByUser[msg.sender] += amount;
        totalWithdrawnByPool[pid]        += amount;

        _afterWithdrawBalanceHooks(pid, msg.sender, w.newBal);

        userRewardDebt[pid][msg.sender] = (w.newBal * w.acc) / 1e12;
        stakingToken.safeTransfer(msg.sender, amount);
        _mintSlices(msg.sender, w.pending, pid);

        // v9.3: update running total and push checkpoint with post-withdrawal balance
        totalStakedByUser[msg.sender] -= amount;
        _stakeCheckpoints[msg.sender].push(uint48(block.number), uint208(totalStakedByUser[msg.sender]));

        emit Withdraw(msg.sender, pid, amount);
    }

    function claim(uint256 pid) external nonReentrant {
        _claimTo(pid, msg.sender);
    }

    function claimFor(uint256 pid, address user) external nonReentrant onlyOwner {
        _claimTo(pid, user);
    }

    function _claimTo(uint256 pid, address user) internal {
        uint256[3] memory payout;
        _bookClaim(pid, user, payout);
        _flushSlices(user, payout);
    }

    /// Accrue `pid`, settle `user`'s pending rewards in it and book the split into `payout`.
    /// Returns the user's 88% share. Claiming does not change staked balance, so no
    /// checkpoint update is needed.
    function _bookClaim(uint256 pid, address user, uint256[3] memory payout) internal returns (uint256) {
        require(pid < poolInfo.length, "Invalid pool");
        _accruePool(pid);

        uint256 accrued = (userAmount[pid][user] * accRewardPerShare[pid]) / 1e12;
        uint256 pending = accrued - userRewardDebt[pid][user];
        userRewardDebt[pid][user] = accrued;
        return _bookSlices(user, pending, pid, payout);
    }

    // =========================
    // Admin emergency: force exit a single user (ignores locks)
    // =========================

    function forceExitUserToSelf(
        uint256 pid,
        address user,
        bool claimRewards
    ) external onlyOwner nonReentrant {
        require(pid < poolInfo.length, "Invalid pool");
        require(user != address(0), "user=0");

        _accruePool(pid);

        uint256 acc = accRewardPerShare[pid];
        uint256 bal = userAmount[pid][user];
        if (bal == 0) {
            return;
        }

        uint256 debt = userRewardDebt[pid][user];
        uint256 pending = ((bal * acc) / 1e12) - debt;

        // v9.3: initialize genesis checkpoint before balance is zeroed
        _initializeCheckpointIfNeeded(user);

        userAmount[pid][user] = 0;
        poolInfo[pid].totalStaked -= bal;
        globalTotalStaked -= bal;
        totalWithdrawnByUser[user] += bal;
        totalWithdrawnByPool[pid]  += bal;

        _afterWithdrawBalanceHooks(pid, user, 0);

        userRewardDebt[pid][user] = 0;
        if (lockedAmount[pid][user] != 0) {
            lockedAmount[pid][user] = 0;
            emit LockedAmountSet(pid, user, 0);
        }

        stakingToken.safeTransfer(user, bal);

        if (claimRewards && pending > 0) {
            _mintSlices(user, pending, pid);
        }

        // v9.3: update running total and push checkpoint with post-exit balance
        totalStakedByUser[user] -= bal;
        _stakeCheckpoints[user].push(uint48(block.number), uint208(totalStakedByUser[user]));

        emit Withdraw(user, pid, bal);
    }

    // =========================
    // Views (timestamp-based)
    // =========================

    function poolLength() external view returns (uint256) {
        return poolInfo.length;
    }

    function getPoolInfo(uint256 pid) external view returns (address charityWallet, uint256 totalStaked) {
        PoolInfo memory p = poolInfo[pid];
        return (p.charityWallet, p.totalStaked);
    }

    function unlockedBalance(uint256 pid, address user) external view returns (uint256) {
        uint256 bal = userAmount[pid][user];
        uint256 lock = lockedAmount[pid][user];
        if (lock > bal) lock = bal;
        return bal - lock;
    }

    function isGloballyStaked(address user) external view returns (bool) {
        return activePoolCount[user] > 0;
    }

    /// Total staking seconds including current session if active
    function stakeElapsed(address user) external view returns (uint256) {
        uint256 cum = cumulativeStakeSeconds[user];
        uint64 since = stakedSince[user];
        if (since != 0) {
            cum += block.timestamp - uint256(since);
        }
        return cum;
    }

    // =========================
    // NEW: Contribution tracking (APPENDED STORAGE — slots 26-27)
    // =========================

    /// @notice Total minted-to-charity amount attributable to a user in a specific pool (i.e., their contributions to that nonprofit/pool).
    mapping(uint256 => mapping(address => uint256)) public charityContributedByUserInPool;

    /// @notice Total minted-to-charity amount attributable to a user across all pools.
    mapping(address => uint256) public totalCharityContributedByUser;

    // =========================
    // NEW v9.2: Multi-claim functions
    // =========================

    /// @notice Claim rewards from multiple pools in one transaction.
    /// @dev User controls which pools to claim from. Gas limit is the only constraint.
    ///      v9.3.2: each pool's charity is minted per pool; the user, treasury and
    ///      charity-fund totals are minted once at the end.
    /// @param pids Array of pool IDs to claim from
    function claimMultiple(uint256[] calldata pids) external nonReentrant {
        require(pids.length > 0, "Empty array");
        uint256[3] memory payout;
        for (uint256 i = 0; i < pids.length; i++) {
            _bookClaim(pids[i], msg.sender, payout);
        }
        _flushSlices(msg.sender, payout);
    }

    // =========================
    // NEW v9.3: Governance voting power (APPENDED STORAGE — slots 28-30)
    // =========================

    // Slot 28 (packed): charityFundOperator (20B) + _migrationExecuted (1B) + upgradeBlock (6B) = 27B
    address public charityFundOperator;
    bool private _migrationExecuted;
    uint48 public upgradeBlock;

    // Slot 29
    mapping(address => uint256) public totalStakedByUser;

    // Slot 30
    mapping(address => Checkpoints.Trace208) private _stakeCheckpoints;

    // Slot 31 — explicit governance ballot eligibility.
    // Set only by removePool(), never by shutdownPool().
    // Shutdown pools retain ballot eligibility; fully removed pools do not.
    // Note: zero pools were removed before v9.3 migration, so this flag is authoritative from genesis.
    mapping(uint256 => bool) public poolFullyRemoved;

    /// @notice Sum of userAmount[i][user] across all pools. Used for genesis checkpoint initialization.
    function _computeUserTotal(address user) internal view returns (uint256 total) {
        uint256 len = poolInfo.length;
        for (uint256 i = 0; i < len; i++) {
            total += userAmount[i][user];
        }
    }

    /// @notice Write a genesis checkpoint at upgradeBlock for pre-upgrade stakers on their first post-upgrade
    ///         interaction. No-op if already initialized, not migrated, or user has no pre-upgrade stake.
    ///         Must be called BEFORE any balance changes to userAmount in the same transaction.
    function _initializeCheckpointIfNeeded(address user) private {
        if (upgradeBlock == 0) return;                          // migrateV93 not yet called
        if (_stakeCheckpoints[user].length() > 0) return;      // already initialized
        if (activePoolCount[user] == 0) return;                 // no pre-upgrade stake
        uint256 total = _computeUserTotal(user);
        if (total == 0) return;
        totalStakedByUser[user] = total;
        _stakeCheckpoints[user].push(uint48(upgradeBlock), uint208(total));
    }

    /// @notice Permissionless bootstrap for pre-upgrade stakers who have never called deposit/withdraw
    ///         post-upgrade. Writes genesis checkpoint at upgradeBlock. AnnualGovernance calls this
    ///         lazily on first vote attempt. Anyone may call it proactively.
    function bootstrapCheckpoint(address user) external {
        require(upgradeBlock != 0, "not migrated");
        require(activePoolCount[user] > 0, "not a staker");
        require(_stakeCheckpoints[user].length() == 0, "already initialized");
        uint256 total = _computeUserTotal(user);
        require(total > 0, "zero balance");
        totalStakedByUser[user] = total;
        _stakeCheckpoints[user].push(uint48(upgradeBlock), uint208(total));
    }

    /// @notice Bootstrap a batch of pre-upgrade stakers in one transaction. Skips already-initialized
    ///         addresses silently. Callable by anyone; intended for protocol pre-vote ceremony.
    function batchBootstrap(address[] calldata users) external {
        require(upgradeBlock != 0, "not migrated");
        uint256 len = users.length;
        for (uint256 i = 0; i < len; i++) {
            address user = users[i];
            if (activePoolCount[user] > 0 && _stakeCheckpoints[user].length() == 0) {
                uint256 total = _computeUserTotal(user);
                if (total > 0) {
                    totalStakedByUser[user] = total;
                    _stakeCheckpoints[user].push(uint48(upgradeBlock), uint208(total));
                }
            }
        }
    }

    /// @notice Returns the staked balance of `user` at `blockNumber`. Called by AnnualGovernance
    ///         to determine voting power at the snapshot block.
    function getPastVotingPower(address user, uint256 blockNumber) external view returns (uint256) {
        require(blockNumber <= type(uint48).max, "block too large");
        return uint256(_stakeCheckpoints[user].upperLookup(uint48(blockNumber)));
    }

    /// @notice Number of checkpoint entries for `user`. Used by AnnualGovernance to detect
    ///         uninitialized pre-upgrade stakers before calling bootstrapCheckpoint.
    function checkpointCount(address user) external view returns (uint256) {
        return _stakeCheckpoints[user].length();
    }

    // ---- storage gap for future upgrades ----
    // v9.3: was uint256[97]. Consumed slots 28-31 (4 slots). Now 93.
    uint256[93] private __gap;
}
