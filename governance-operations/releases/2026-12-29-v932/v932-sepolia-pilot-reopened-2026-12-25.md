# Staking v9.3.2: Base Sepolia pilot of the reopened build (25 December 2026)

**Every check passed.** The pilot's staking proxy now runs the build reopened on 25 December
2026 (22,557 bytes, compiled runtime hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`, commit `c2318b136`), and
is back on v9.3.2 after a rollback and two returns. No transaction failed. Evidence, with
every transaction: `v932-sepolia-pilot-reopened-2026-12-25.json`.

This is the second pilot round of the day. The first ran the build frozen that morning
(`0x302ed547…0ff17b`) and is recorded in `v932-sepolia-pilot-2026-12-25.md`. The owner then
reopened the build to take out five dead or over-wide entry points (see
`v932-changes-after-audit-2026-12-24.md`, section 5), so the pilot was repeated on the new
build.

Nothing here touched mainnet. The pilot is the September 2026 test deployment on Base
Sepolia: one test key is owner, fund operator, fund and treasury, and there is no Timelock
and no Safe. What that leaves out is listed at the end.

| | |
|---|---|
| Staking proxy (pilot) | `0x94c1ca0eD9bEeb7C65C8E45f4bfd438de57De087` |
| Staking implementation, this round | `0x4A6D3693e4D2BfD290de6c117BD1f992fFe4b9aa` |
| Lens implementation, this round (same build as before) | `0x1d9915f6B00c79bc78368F5480a9D4bc4DB32D92` |
| Staking implementation before (first round) | `0x30fE48aD4AfEA513aCDe00c820082ad6ca4A4ec4` |
| v9.3.1 implementation used for the rollback | `0xcCaa6A4Ae0a2E837233f69B81B5E2Cd1d8443467` |
| Owner transactions | 26, 11,241,679 gas in all |

## What ran, in order

**1. Deployment and upgrade.** Both implementations were deployed, and each one's code was
compared with the reviewed build by the release tooling's own check (`assertCandidateDeployed`)
before the proxy was moved. The staking move used `upgradeToAndCall(impl, reactivateV932())`,
because `initializeV932` had already run on this proxy. After it: version `9.3.2`, the same
upgrade month, three listed wallets, every wallet's record equal to its balances.

**2. The removed entry points reach nothing.** Read without sending, from the owner (who is
also the fund operator and the fund here) and from an outsider:

| Call | Result |
|---|---|
| `setLockedAmount` on an ordinary staker, by the owner | reverted |
| `setLockedAmount` on an ordinary staker, by an outsider | reverted |
| `depositForWithLock`, by the owner | reverted |
| `setVersion("9.9.9")`, by the owner | reverted |
| `upgradeTo(address,bytes)`, by the owner | reverted |
| `charityFundBootstrap` for an ordinary staker, by the operator | `not pool charity` |

None of the four names is in the deployed build's ABI, the version stayed `9.3.2`, and the
staker's locked amount stayed zero. On the pilot the fund and the operator are one address, so
"the fund address is no longer a caller" cannot be shown apart from the operator here; the local
tests show it (`test/V932ClosedPaths.test.js`).

**3. `adjustStakes`.** A pilot wallet staked in pools 0, 1 and 2 sent one call with five
entries: 500 OBN out of pool 2, 250 into each of pools 3 and 4, then 250 out of pool 3 and
250 more into pool 4. One transaction, 501,372 gas
(`0x87020c50…bcd95eef`). Positions, pool totals, voting power, the staked-pools record, the
Lens and the events were as expected. Bad inputs were refused first: empty lists and unequal
lists (`BadArrays`), a zero change (`Cannot stake 0`), more than staked (`Exceeds staked`),
the smallest integer (`Panic 17`).

**4. The phase bound.** Read without sending: 1,001 bps refused (`BpsTooHigh`), 1,000 accepted,
a caller who is not the owner refused.

**5. The wallet-change rules,** on pool 51, added for this purpose and removed at the end.
- Not yet seeded, with one wei staked for the new wallet by an outsider: the change alone is
  refused (`WalletStaked`); the generator's two calls (forced exit of the one wei, then the
  change) go through.
- Seeded with 1,000 test OBN by `charityFundBootstrap`: locked in full.
- Then refused: a change of the seeded pool's wallet by `updateCharityWallet` (`WalletStaked`);
  a change to a wallet that stakes in the pool (`WalletStaked`); moving an ordinary staker's
  position; a move by anyone but the owner; the nonprofit wallet staking more
  (`charity self-stake disabled`) or withdrawing its seed (`amount exceeds unlocked`); an
  outsider depositing for the nonprofit wallet.
- `migrateBootstrap` moved the seed and its lock to the next wallet (453,329 gas); nothing was
  paid to the old wallet and the pool total did not change.
- The pool was shut down, the seed returned by a forced exit, and the pool removed.

**6. The claim worker.** The pilot wallets had made their December claims in the first round,
so only the pool newly staked in step 3 was open. The worker's own v9.3.2 code found it and
claimed it in one sponsored operation through the testnet paymaster
(`0x83f0fdba…d2ef9115`, one claim event, four token transfers). Nothing was left to claim.

**7. Rollback and return,** with the release tooling's call data.
- Rollback: `upgradeToAndCall(v9.3.1 implementation, setVersion("9.3.1"))`. This runs on the new
  build's upgrade function and on v9.3.1's `setVersion`; the new build has neither `setVersion`
  nor the `upgradeTo` wrapper of its own. Version `9.3.1` afterwards. While v9.3.1 was live a
  wallet moved 500 OBN from pool 4 to pool 3 and another opted out.
- Return: `upgradeToAndCall(new implementation, reactivateV932())`. Version `9.3.2`, the upgrade
  month restored, and the records that went stale under v9.3.1 repaired by
  `registerAutoClaimWallets` and `syncStakedPools`.
- Return without call data: the version stays `9.3.1` and auto-claims answer
  `AutoClaimUnavailable` until `reactivateV932()` is sent; every other read works. After
  `reactivateV932()`: version `9.3.2`.

## State at the end

Version `9.3.2` on the new build, 52 pools (pools 50 and 51 removed), three listed wallets,
every record complete and equal to the balances, 0.00038 test ETH left with the deployer.

## Not repeated in this round

- The 52-pool December claim in one sponsored operation (first round, on the previous build):
  the same wallets cannot claim again this month. The claim code is not part of what the
  reopened build changed; the local suites, the invariant campaign and the fork rehearsal cover
  it on the new build.
- A worker run on v9.3.1 during the rollback window, and the monthly limit across the return
  (first round; the fork rehearsal shows the limit kept across a return on the new build).

## Not covered here

As in the first round: the Safe and the Timelock (one test key acts for all roles), mainnet
state (the fork rehearsal covers both), and wallets and apps other than the worker.
