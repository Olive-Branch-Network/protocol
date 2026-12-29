// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice On-chain record of the pools each wallet is staked in, so a reader can learn a
/// wallet's pools in one or two reads instead of asking about every pool.
/// @dev Added in StakingPools V9.3.2. One bit per pool, 240 pools per word, the same pool
/// numbering as the monthly auto-claim words: pool `pid` is bit `pid % 240` of word `pid / 240`.
///
/// The staking contract calls _noteStakedPool when a wallet's balance in a pool leaves zero
/// and _noteUnstakedPool when it returns to zero, so every bit follows the balance from the
/// upgrade on. Stakes that existed before the upgrade are not recorded until syncStakedPools
/// runs for that wallet. A reader must therefore check `complete` and fall back to reading
/// each pool while it is false. syncStakedPools always rewrites a record from the balances,
/// so it also repairs a record that no longer matches them.
abstract contract StakedPoolsIndex {

    /// @custom:storage-location erc7201:obn.storage.StakedPools
    struct StakedPoolsStorage {
        // wallet => pid / 240 => staked-pool bits. Bit 255 of word 0 marks the record complete.
        mapping(address => mapping(uint256 => uint256)) words;
    }

    // keccak256(abi.encode(uint256(keccak256("obn.storage.StakedPools")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant STAKED_POOLS_STORAGE =
        0x8b9560499204a91f90ab55b37a5366438ebc3e5e58b16cdb13d67f62a9542300;

    uint256 private constant WORD_POOLS = 240;
    uint256 private constant WORD_BITS = (1 << WORD_POOLS) - 1;
    uint256 private constant COMPLETE = 1 << 255;

    function _stakedPoolWords(address user) private view returns (mapping(uint256 => uint256) storage words) {
        StakedPoolsStorage storage s;
        assembly { s.slot := STAKED_POOLS_STORAGE }
        return s.words[user];
    }

    /// @dev `user`'s balance in `pid` just left zero. `firstPool` is true when the wallet had
    /// no stake in any pool before this: its record is then empty, so it is complete from here.
    function _noteStakedPool(address user, uint256 pid, bool firstPool) internal {
        mapping(uint256 => uint256) storage words = _stakedPoolWords(user);
        uint256 index = pid / WORD_POOLS;
        uint256 bits = 1 << (pid % WORD_POOLS);
        if (firstPool) {
            if (index == 0) bits |= COMPLETE;
            else words[0] |= COMPLETE;
        }
        words[index] |= bits;
    }

    /// @dev `user`'s balance in `pid` just returned to zero.
    function _noteUnstakedPool(address user, uint256 pid) internal {
        _stakedPoolWords(user)[pid / WORD_POOLS] &= ~(1 << (pid % WORD_POOLS));
    }

    /// @notice Rebuild the given wallets' records from their balances and mark them complete.
    /// Open to anyone: it only writes what the balances show. Used for wallets that staked
    /// before V9.3.2, and to repair any record that no longer matches the balances.
    function syncStakedPools(address[] calldata users) external {
        uint256 pools = _stakedPoolCount();
        for (uint256 i; i < users.length; ++i) {
            address user = users[i];
            mapping(uint256 => uint256) storage words = _stakedPoolWords(user);
            for (uint256 first; first < pools; first += WORD_POOLS) {
                uint256 end = first + WORD_POOLS < pools ? first + WORD_POOLS : pools;
                uint256 word = first == 0 ? COMPLETE : 0;
                for (uint256 pid = first; pid < end; ++pid) {
                    if (_isStakedIn(pid, user)) word |= 1 << (pid - first);
                }
                words[first / WORD_POOLS] = word;
            }
        }
    }

    /// @notice Pools `user` is staked in, for pools `index * 240` to `index * 240 + 239`.
    /// @return complete False while stakes from before V9.3.2 may be missing (see syncStakedPools).
    /// @return bits     Bit `n` is set when the wallet is staked in pool `index * 240 + n`.
    function stakedPools(address user, uint256 index) external view returns (bool complete, uint256 bits) {
        mapping(uint256 => uint256) storage words = _stakedPoolWords(user);
        complete = words[0] & COMPLETE != 0;
        bits = words[index] & WORD_BITS;
    }

    function _stakedPoolCount() internal view virtual returns (uint256);
    function _isStakedIn(uint256 pid, address user) internal view virtual returns (bool);
}
