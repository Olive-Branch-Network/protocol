// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";

/// @notice Wallet consent and calendar-month limits for a dedicated claim executor.
/// @dev V9.3.2 revision of MonthlyAutoClaimUpgradeable (which stays frozen as the V9.3.1
/// deployment record). Same ERC-7201 namespace, external interface and events. Monthly
/// per-pool limits are packed into 240-pool bitmap words instead of one slot per pool, and
/// the user's payout is minted once per call instead of once per pool. Fields are only
/// appended to AutoClaimStorage.
abstract contract MonthlyAutoClaimUpgradeableV2 is ReentrancyGuardUpgradeable, OwnableUpgradeable {

    /// @custom:storage-location erc7201:obn.storage.MonthlyAutoClaim
    struct AutoClaimStorage {
        address executor;
        mapping(address => bool) enabled;
        mapping(address => uint256) consentNonce;
        // V9.3.1 per-pool records. Read only during legacyMonth; never written from V9.3.2 on.
        mapping(uint256 => mapping(address => uint256)) lastMonth;
        // V9.3.2: user => pid / 240 => (month << 240) | claimed-pool bits for that month.
        mapping(address => mapping(uint256 => uint256)) claimedWords;
        // V9.3.2: month of the upgrade, during which V9.3.1 records still block repeat claims.
        uint256 legacyMonth;
        // V9.3.2: wallets with auto-claim on, and each wallet's position in that list plus one.
        // Wallets that opted in under V9.3.1 are added by registerAutoClaimWallets.
        address[] wallets;
        mapping(address => uint256) walletIndex;
    }

    // keccak256(abi.encode(uint256(keccak256("obn.storage.MonthlyAutoClaim")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant AUTO_CLAIM_STORAGE =
        0xc6b51576401e3082bd2c422154b886102daceff435e21128d4554e98c947de00;

    /// @notice Most pools one autoClaimFor call may claim. Keeps worst-case gas far below the
    /// 16,777,216 per-transaction cap: a first-ever claim in the upgrade month on pools whose
    /// counters and charity balances are still zero measured ~145k gas per pool, and ~192k
    /// when every pool's charity wallet has delegated its votes (~9.6M at 50). The executor
    /// claims a wallet's remaining pools in further calls.
    uint256 public constant MAX_AUTO_CLAIM_POOLS = 50;
    uint256 private constant WORD_POOLS = 240;
    uint256 private constant WORD_BITS = (1 << WORD_POOLS) - 1;

    error NotAutoClaimExecutor();
    error AutoClaimDisabled();
    error StaleConsent();
    error WrongMonth();
    error InvalidAutoClaimPools();
    error NoClaimableRewards();
    error PreferenceUnchanged();
    error AutoClaimUnavailable();
    error NotStaker();

    event AutoClaimExecutorChanged(address indexed previousExecutor, address indexed executor);
    event AutoClaimPreferenceChanged(address indexed user, bool enabled, uint256 consentNonce);
    event MonthlyAutoClaimed(address indexed user, uint256 indexed pid, uint256 indexed month, uint256 amount);

    function _autoClaimStorage() private pure returns (AutoClaimStorage storage s) {
        assembly { s.slot := AUTO_CLAIM_STORAGE }
    }

    /// @dev Call from the V9.3.2 initializer and from every later activation of code that uses
    /// this module. Records the current month as the upgrade month, so V9.3.1 claims made
    /// earlier in it are not repeated; autoClaimFor refuses to run until a month is recorded.
    /// Recording a later month again is always the stricter setting: V9.3.1 records only block
    /// claims in the month they were written.
    function _initAutoClaimV2() internal {
        _autoClaimStorage().legacyMonth = currentAutoClaimMonth();
    }

    /// @dev Call when the proxy is about to leave this code (from _authorizeUpgrade). Forgets
    /// the upgrade month, so whatever code runs next, auto-claims stay refused on this module
    /// until an activation records the month again. A return from V9.3.1 therefore cannot
    /// repeat a claim V9.3.1 made, even if the return skips the activation call.
    function _suspendAutoClaimV2() internal {
        delete _autoClaimStorage().legacyMonth;
    }

    /// @notice Zero disables automation globally; existing user preferences persist.
    function setAutoClaimExecutor(address executor) external onlyOwner {
        _setAutoClaimExecutor(executor);
    }

    function _setAutoClaimExecutor(address executor) internal {
        AutoClaimStorage storage s = _autoClaimStorage();
        emit AutoClaimExecutorChanged(s.executor, executor);
        s.executor = executor;
    }

    function autoClaimExecutor() public view returns (address) {
        return _autoClaimStorage().executor;
    }

    /// @notice Consent covers all current and future staking pools for this wallet.
    /// Turning off/on invalidates queued operations, but never resets monthly limits.
    function setAutoClaimEnabled(bool enabled) external {
        AutoClaimStorage storage s = _autoClaimStorage();
        require(s.enabled[msg.sender] != enabled, PreferenceUnchanged());
        if (enabled) {
            require(s.executor != address(0), AutoClaimUnavailable());
            require(_hasAutoClaimStake(msg.sender), NotStaker());
        }
        s.enabled[msg.sender] = enabled;
        _syncWalletListing(s, msg.sender);
        emit AutoClaimPreferenceChanged(msg.sender, enabled, ++s.consentNonce[msg.sender]);
    }

    /// @dev Make `user` listed exactly when its consent is on. Safe to repeat.
    function _syncWalletListing(AutoClaimStorage storage s, address user) private {
        uint256 index = s.walletIndex[user];
        if (s.enabled[user]) {
            if (index == 0) {
                s.wallets.push(user);
                s.walletIndex[user] = s.wallets.length;
            }
        } else if (index != 0) {
            address last = s.wallets[s.wallets.length - 1];
            s.wallets[index - 1] = last;
            s.walletIndex[last] = index;
            s.wallets.pop();
            delete s.walletIndex[user];
        }
    }

    /// @notice Bring the on-chain list in line with consent for the given wallets: a wallet
    /// is listed exactly when its auto-claim is on. Open to anyone. Adds wallets that opted in
    /// before V9.3.2, and repairs entries left stale by a period on older code.
    function registerAutoClaimWallets(address[] calldata users) external {
        AutoClaimStorage storage s = _autoClaimStorage();
        for (uint256 i; i < users.length; ++i) _syncWalletListing(s, users[i]);
    }

    /// @notice Number of listed wallets. A wallet is listed exactly when its auto-claim is on,
    /// except for wallets whose consent changed while older code was live and that have not
    /// been passed to registerAutoClaimWallets since.
    function autoClaimWalletCount() external view returns (uint256) {
        return _autoClaimStorage().wallets.length;
    }

    /// @notice Listed wallet at `index`. Order changes when a wallet turns auto-claim off.
    function autoClaimWalletAt(uint256 index) external view returns (address) {
        return _autoClaimStorage().wallets[index];
    }

    function autoClaimPreference(address user) external view returns (bool enabled, uint256 nonce) {
        AutoClaimStorage storage s = _autoClaimStorage();
        return (s.enabled[user], s.consentNonce[user]);
    }

    /// @notice Month this pool was last auto-claimed for `user`. Exact for the current month
    /// (the check the executor relies on). Once a later month is recorded in the pool's
    /// bitmap word, earlier V9.3.2 months for unclaimed pools are no longer retained and the
    /// V9.3.1 record, if any, is returned instead.
    function lastAutoClaimMonth(uint256 pid, address user) external view returns (uint256 month) {
        AutoClaimStorage storage s = _autoClaimStorage();
        month = s.lastMonth[pid][user];
        uint256 word = s.claimedWords[user][pid / WORD_POOLS];
        // The later record wins: V9.3.1 can have claimed after V9.3.2 did, during a rollback.
        if ((word >> (pid % WORD_POOLS)) & 1 != 0 && word >> WORD_POOLS > month) month = word >> WORD_POOLS;
    }

    /// @notice UTC Gregorian month encoded as year * 12 + month (January = 1).
    function currentAutoClaimMonth() public view returns (uint256) {
        // Gregorian civil-date conversion, with March as the first month of a year.
        // timestamp / 86400 bounds every intermediate well below uint256.max.
        unchecked {
            uint256 daysFromCivilEpoch = block.timestamp / 1 days + 719468;
            uint256 era = daysFromCivilEpoch / 146097;
            uint256 dayOfEra = daysFromCivilEpoch - era * 146097;
            uint256 yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36524 - dayOfEra / 146096) / 365;
            uint256 year = yearOfEra + era * 400;
            uint256 dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
            uint256 monthFromMarch = (5 * dayOfYear + 2) / 153;
            uint256 month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
            if (month <= 2) ++year;
            return year * 12 + month;
        }
    }

    /// @notice Only this entry point is delegated. Owner-only claimFor is unchanged.
    /// A delayed operation cannot claim in a later month or after consent changes.
    function autoClaimFor(uint256[] calldata pids, address user, uint256 month, uint256 consentNonce) external nonReentrant {
        AutoClaimStorage storage s = _autoClaimStorage();
        require(msg.sender == s.executor, NotAutoClaimExecutor());
        require(s.enabled[user], AutoClaimDisabled());
        require(s.consentNonce[user] == consentNonce, StaleConsent());
        require(month == currentAutoClaimMonth(), WrongMonth());
        require(pids.length > 0 && pids.length <= MAX_AUTO_CLAIM_POOLS, InvalidAutoClaimPools());
        uint256 legacyMonth = s.legacyMonth;
        require(legacyMonth != 0, AutoClaimUnavailable());
        bool legacy = month == legacyMonth;
        uint256[3] memory payout;
        uint256 total;
        // Strictly increasing pids visit each bitmap word once: load it, update in memory,
        // write it back when the next word starts and after the loop.
        uint256 wordIndex = type(uint256).max;
        uint256 bits;
        bool dirty;
        for (uint256 i; i < pids.length; ++i) {
            uint256 pid = pids[i];
            require(i == 0 || pid > pids[i - 1], InvalidAutoClaimPools());
            if (pid / WORD_POOLS != wordIndex) {
                if (dirty) s.claimedWords[user][wordIndex] = (month << WORD_POOLS) | bits;
                wordIndex = pid / WORD_POOLS;
                dirty = false;
                uint256 word = s.claimedWords[user][wordIndex];
                bits = word >> WORD_POOLS == month ? word & WORD_BITS : 0;
            }
            uint256 bit = 1 << (pid % WORD_POOLS);
            if (bits & bit != 0) continue;
            if (legacy && s.lastMonth[pid][user] == month) continue;
            uint256 amount = _executeAutoClaim(pid, user, payout);
            if (amount == 0) continue;
            bits |= bit;
            dirty = true;
            total += amount;
            emit MonthlyAutoClaimed(user, pid, month, amount);
        }
        if (dirty) s.claimedWords[user][wordIndex] = (month << WORD_POOLS) | bits;
        require(total > 0, NoClaimableRewards());
        _finishAutoClaim(user, payout);
    }

    function _hasAutoClaimStake(address user) internal view virtual returns (bool);
    /// @dev Settle one pool for `user`, adding its deferred mints to `payout`; returns the user's share.
    function _executeAutoClaim(uint256 pid, address user, uint256[3] memory payout) internal virtual returns (uint256);
    /// @dev Mint everything accumulated in `payout`.
    function _finishAutoClaim(address user, uint256[3] memory payout) internal virtual;
}
