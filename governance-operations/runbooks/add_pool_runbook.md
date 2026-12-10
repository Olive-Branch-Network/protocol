# Add and bootstrap one nonprofit pool

Use the portal administrator onboarding checklist, one nonprofit at a time. Wallet migration is out of scope (see charity_wallet_runbook.md). Approval alone creates no pool or membership.

There are three human Safe transactions, each requiring 2-of-3 signatures:
1. Timelock.scheduleBatch of StakingPools.addPool(wallet) and ExtendOliveBranch.setApprovedNonprofit(wallet,true).
2. Timelock.executeBatch of the same operation, after 24 hours.
3. OBNToken.approve(staking,1000000e18) and StakingPools.charityFundBootstrap(actualPid,1000000e18,wallet), atomically.

Only the Safe executes Timelock operations (rule from 2026-12-10, see timelock_executor_runbook.md). The portal issues no file while the Timelock's executor role is open. Transaction 2 is signed in the same sitting as transaction 3. There is no keeper or automatic execution. Never execute while a governance ballot is being prepared. Check currentCycleId and getCyclePreparation; incomplete preparation blocks execution. Recheck immediately before signing: a downloaded file does not freeze chain state.

## Base addresses

| Contract | Address |
|---|---|
| OBNToken | 0x07e5efCD1B5fAE3f461bf913BBEE03a10A20C685 |
| Staking proxy | 0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2 |
| ExtendOliveBranch | 0xE1BbfAf0552ACC183579a3D172e002adF0c66d8B |
| Timelock | 0x86396526286769ace21982E798Df5eef2389f51c |
| OPERATOR_SAFE | 0x066e2FABb036deab7DC58bAde428F819AC3542DD |
| AnnualGovernance | 0x1135d5fEA8098b09b4ED3AFbfFDc7B248359D270 |

Chain ID 8453; delay 86400 seconds. Verify staking owner is Timelock and charityFundOperator is OPERATOR_SAFE. Check Safe funding before onboarding: no pool cap guarantees funding.

## Required order

1. **Approved:** start onboarding in the portal. Verify application registration and wallet. A unique database guard refuses another unfinished onboarding.
2. **Filings imported:** owner starts database add-org, preview first then apply. Run backfill-history with the imported database key, include_unlinked=true, years=10 and max_fetches=60, preview then apply. Repeat bounded runs as needed. No pool id is assigned to the database row yet.
3. **Coverage accepted:** owner reviews the report of stored years, missing years and reasons in the portal and explicitly accepts it with a note. A green workflow is not proof of ten filings. Unsupported countries require a written waiver; a matching independently prepared database row is still required before activation.
4. **Schedule file prepared:** first save the reviewed app content in the portal and run the client generation for it; the portal requires a successful generation run for the saved content before any chain step. Then the portal generates and persists the Safe file, salt and operation id. Verify targets [staking, Extend], values [0,0], data [addPool(wallet), setApprovedNonprofit(wallet,true)], zero predecessor, persisted salt and delay 86400. The estimated PID is not reserved.
5. **Scheduled on-chain:** import schedule JSON, collect 2-of-3 signatures and execute Safe transaction 1. Enter its transaction hash. Portal requires the exact finalized successful CallScheduled events.
6. **Ready after 24 hours:** portal checks the operation timestamp against finalized chain time and checks the ballot. Open the client PR from the already generated content during the delay; do not release it.
7. **Executed, real PID recorded:** download the execute JSON from the portal (issued only while the operation reads as ready), verify it holds the saved arrays, zero predecessor and persisted salt, import it, collect 2-of-3 signatures and execute Safe transaction 2, in the same sitting as bootstrap. Never call the Timelock from a single wallet. Portal validates the finalized matching execution and reads the actual PID from that receipt's PoolAdded event, then verifies the pool wallet. Extend approval is read again when the client PR is recorded as ready, not at this step.
8. **App PR ready:** correct the PR to the actual PID and recheck it. Include ordinary live:true metadata, Oliver names in twelve languages, fallback logo, translations and tests. Follow client/docs/nonprofit-onboarding.md. Owner records the PR URL and confirmation. Do not merge/release yet.
9. **Stake file prepared:** portal requires BOTH userAmount(pid,wallet)==0 and lockedAmount(pid,wallet)==0, matching charity wallet, no shutdown, sufficient Safe balance and no ballot preparation. Any existing position requires reconciliation, not another bootstrap. File has token approve followed by charityFundBootstrap for exactly 1000000000000000000000000 wei.
10. **Stake confirmed (live):** import and independently verify the file, collect 2-of-3 signatures and execute Safe transaction 3. Wait for finalized state. Live means actual PID exists, expected wallet matches, pool is not shut down, and the intended wallet has userAmount >= 1M OBN and lockedAmount == 1M OBN. Additional unlocked stake does not invalidate the starter stake; a second locked million does. Total pool stake is not evidence. Same sitting still includes waiting for finality.
11. **App released:** only now release the tested PR. Verify production pool page, Oliver names and filing reads in twelve languages, plus the existing pools. Owner records production release URL/commit and confirmation in the portal. No hidden or chain-derived pool state is introduced.
12. **Database linked, profile copied, applicant activated:** portal rechecks live state, publishes the sanitized application logo and atomically links the actual PID to the matching unlinked organization, copies only public profile fields and creates applicant membership. Existing linked nonprofits are ineligible.

The portal holds no blockchain signing key and reads chain data only. Its separately authorized server-only GitHub App creates client draft PRs and dispatches generation and checks when an administrator requests them. Filings workflows are started by the owner. Owner acknowledgements are distinguished from chain observations.

## Transaction files and evidence

JSON uses version 1.0, chainId 8453, txBuilderVersion 1.16.5, OPERATOR_SAFE as createdFromSafeAddress, and entries with value "0", encoded data and null contractMethod/contractInputsValues. Calldata matches obn-project/scripts/governance/gen_safe_addPool.js and gen_safe_bootstrap.js for the same inputs. Those scripts are unchanged and are not run by the portal; the portal never invokes their signer or automatic-submission paths.

Retain both files, salt, operation id, transaction hashes, finalized block hashes, actual PID, coverage acceptance and release evidence. Re-downloading preserves operation identity. Do not invent a new salt because a transaction is slow. RPC failure, wrong chain, wallet/PID mismatch, failed receipt or nonfinalized block blocks advancement. Reconcile external execution rather than guessing a stage.

## Cancellation

- Before scheduling: withdraw application, discard unused files. Imported public filings remain.
- After scheduling: portal cancellation cannot revoke an operation. An authorized human must cancel it on-chain and wait for finality first. Only the Safe can execute a ready operation: reject any pending execute proposal too, and reconcile if it already executed.
- After execution: a pool exists and may receive ordinary deposits before bootstrap. It cannot simply be hidden or undone by portal cancellation. The onboarding can be cancelled only after `shutdownPool` (and `removePool` where intended) has executed through the Timelock; record that separately approved shutdown/remediation.
- After any cancelled request: reject every pending Safe proposal for its files on-chain so the nonce is consumed, and tell signers to delete downloaded files. A cancelled operation's file can be scheduled again by a Safe quorum.
- After bootstrap: principal remains locked. removePool requires zero total stake; app rollback does not undo the stake. Preserve claims, withdrawals and history.
- Bootstrap protection is current-balance based, not a permanent one-shot marker, and the contract does not fix the amount to 1M. Never rotate a wallet or repeat bootstrap to work around a failed check.
- Insufficient reserve funds stop this workflow. Community seed funding and upgrades require separate runbooks and approvals.

This runbook changes no contract, script, deployment or existing nonprofit behavior.
