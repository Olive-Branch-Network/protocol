# Staking v9.3.2: Base Sepolia pilot of the build to release (25 December 2026)

The frozen build ran on the Base Sepolia pilot on 25 December 2026, at the owner's word.
**Every check passed.** The pilot's proxies now run the frozen staking build and Lens, and
the deployed code was compared with the recorded build before the proxies were moved.

Testnet only. Nothing was sent to Base mainnet, and nothing was pushed, merged or committed.

| | |
| --- | --- |
| Build | `OBNStakingPoolsV932`, compiled runtime hash `0x302ed547c4fa7e26a47f6ba5428235acc8072f40116650b832f228f6230ff17b`, 23,674 bytes |
| Staking implementation on Sepolia | `0x30fE48aD4AfEA513aCDe00c820082ad6ca4A4ec4` |
| Lens implementation on Sepolia | `0xa5AF44CB8fbB62478c1F14594608cca5633D0eE8` (hash `0x7643fc1c…bc29dd`) |
| Pilot staking proxy | `0x94c1ca0eD9bEeb7C65C8E45f4bfd438de57De087` (the September 2026 pilot deployment) |
| Before this round | the build audited on 23 December, implementation `0x22C00552B879dc81467e580768a6f8683327C540` |
| Evidence | `v932-sepolia-pilot-2026-12-25.json`: every transaction hash, block and gas figure, and each result |
| Script | `obn-project/scripts/deploy/autoclaim_pilot_v932_frozen.mjs` (local, not in the repository, like the earlier pilot scripts) |

The pilot is not mainnet in one respect that matters: one test key is the owner, the fund
operator, the fund and the treasury, and there is no Timelock or Safe. The calls are the same;
who sends them and the 24-hour delay are covered on the mainnet fork, not here.

## What ran, in order

**1. Deployment and upgrade.** Both implementations were deployed and each was compared with
the recorded build by the release tooling's own check (`assertCandidateDeployed`) before
anything pointed at it. The Lens proxy was moved first, then the staking proxy, with the
call data of the release tooling's return path (`reactivateV932()`; the proxy's one-time
`initializeV932()` ran in November). After it: version 9.3.2, the month recorded, three
wallets listed, each wallet's staked-pool record equal to its balances.

**2. The claim worker, December claims.** The worker's own v9.3.2 code, taking its wallets
from the on-chain list, claimed through the real testnet paymaster:

| Operation | Calls | Claim events | Token transfers | Gas |
| --- | --- | --- | --- | --- |
| `0xb6f4cd58…63e6a2e0` | 50 pools for one wallet and 2 for another | 52 | 58 | 3,012,970 |
| `0x37209890…19a3b2fb` | 1 pool | 1 | 4 | 333,922 |

Afterwards the worker found nothing left to claim.

**3. `adjustStakes`.** A pilot wallet staked in pools 0 and 2 sent one call with five
entries: `[0, 1, 3, 1, 3]` with changes `[-500, +250, +250, -250, +250]` OBN (transaction
`0x1f576dec…ccd0317e`, 501,395 gas including the token approval). That is a withdrawal, two
stakes into new pools, a full exit from one of them and a second stake into the other, all
in one transaction.

- Positions afterwards: pool 0 down by 500, pool 1 empty, pool 3 at 500.
- The wallet's total stake, the global total and the voting power at that block are
  unchanged; the active-pool count rose by one.
- The staked-pool record and the Lens show pools 0, 2 and 3.
- The five `Withdraw` and `Deposit` events appear in the order of the list.
- The wallet's token balance changed by its reward only (0.000092 OBN).

Refused, read from the chain without sending: empty lists and unequal lists (`BadArrays`), a
zero change ("Cannot stake 0"), a withdrawal above the stake ("Exceeds staked"), and the
smallest signed integer (arithmetic panic, no state change).

**4. The phase bound.** Read without sending, since a phase cannot be removed: a phase at
1,001 bps is refused with `BpsTooHigh`, the same phase at 1,000 bps would be accepted, and a
wallet that is not the owner is refused.

**5. The wallet-change rules,** on pool 50, added for this purpose.

| Case | Result |
| --- | --- |
| Pool not yet seeded, one wei staked for the new wallet by an outsider: a standalone `updateCharityWallet` | refused, `WalletStaked` |
| The same change with the generator's two calls (`forceExitUserToSelf` for the new wallet, then `updateCharityWallet`) | done; the pool's wallet changed |
| Seed: 1,000 test OBN by the fund operator, locked in full | done |
| A standalone `updateCharityWallet` on the seeded pool (the rule added on 25 December) | refused, `WalletStaked` |
| `updateCharityWallet` of another pool to a wallet that stakes in it (the first half of the v9.3.1 route to moving a staker's position) | refused, `WalletStaked` |
| `migrateBootstrap` of an ordinary staker's position | refused, "oldNonprofit not pool charity" |
| `migrateBootstrap` by a wallet that is not the owner | refused |
| The nonprofit wallet stakes more, or withdraws its locked stake, through `adjustStakes` | refused both ways |
| An outsider deposits for the nonprofit wallet | refused, "charity self-stake disabled" |
| The approved change of a seeded pool: clear the new wallet, then `migrateBootstrap` | done (450,969 gas): stake and lock at the new wallet, none at the old, pool total unchanged, nothing paid to the old wallet |
| Closing the pool: shut down, return the starter stake, remove | done; the pool is empty and removed |

The pilot wallets' own records were unchanged by this.

**6. Rollback and return,** with the release tooling's call data.

- **Rollback.** The proxy ran the pilot's v9.3.1 implementation, whose code equals the local
  v9.3.1 build apart from the compiler's metadata; version 9.3.1; the stored month cleared;
  the v9.3.2 Lens kept working and checked every pool.
- **While v9.3.1 was live,** one wallet moved 500 OBN from pool 3 to pool 1 and another
  turned auto-claim off. The worker, on its v9.3.1 path, then auto-claimed three pools for
  the first wallet (`0xbe0f75a7…44258517`).
- **Return with `reactivateV932()`.** Version 9.3.2 and the month recorded again. A repeat
  auto-claim of the pool v9.3.1 had claimed was refused (`NoClaimableRewards`). Before the
  repair calls the list still held the opted-out wallet and the Lens showed pools 0, 2, 3 for
  a wallet staked in 0, 1, 2; after `registerAutoClaimWallets` and `syncStakedPools` every
  record equalled the balances and the list equalled consent.
- **Return without call data.** The proxy reported 9.3.1 on v9.3.2 code, the stored month was
  zero, auto-claims were refused (`AutoClaimUnavailable`) and other reads worked. The owner's
  `reactivateV932()` restored version 9.3.2 and the month.
- **Afterwards** the worker found nothing left to claim, with the removed pool 50 present.

## Two things the pilot showed

**The monthly limit across a rollback, as the runbook says.** Two of the three pools v9.3.1
auto-claimed in the rollback window had already been auto-claimed by v9.3.2 earlier the same
day. v9.3.1 does not read v9.3.2's records, so in the month of a rollback a pool can be
auto-claimed a second time. The repeat pays only what accrued since the first claim. This is
the limit described under "Rollback" in the runbook, now seen on a chain; it is not new.

**One transaction ran out of gas, from the pilot script's own estimate.** The one-wei deposit
of step 5 was first sent with the node's exact estimate and no margin, and reverted
(`0x8334fd99…58f0a03e`; nothing changed on chain). The estimate, 407,637, was made in the
same second the pool had been added, when the pool's accrual has nothing to do; one second
later the same call needs 411,053. The script now adds a margin and the step passed. This
is how accrual has always worked, on v9.3.1 too. Wallets and the claim worker's bundler add a
margin of their own, so it does not point at anything to change, but a tool that sends with
an exact estimate can meet it.

## Not covered here

- The Timelock, the Safe and the 24-hour delay (covered on the mainnet fork).
- The mainnet paymaster's policy, which differs from the testnet one.
- `migrateBootstrap` refusing a position that is only partly locked (`NotBootstrap`). That
  state cannot be produced on v9.3.2; it is covered by the local tests.
- `adjustStakes` sent from an app or a browser wallet. No app calls it yet.
- The portal and the client.
