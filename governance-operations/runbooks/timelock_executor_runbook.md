# Timelock execution: the Safe only

Rule from 2026-12-10, set by the owner: only the Operator Safe executes Timelock operations.
It applies to every later contract change, deployment and rehearsal.

## Status

Done on 2026-12-10. Safe nonce 33, transaction
`0x0409c0663fd18877c05667962b7118c8dcebb61afafca3b2205f540b600925c7`, block 68654276. The check with
`--require` passed at the finalized block: the executor role is held by the Safe only. Record:
`governance-operations/2026-12-10-timelock-executor-safe-only-record.json`.

The steps below are kept as the record of how it was done, and as the procedure for any new
Timelock.

## Why

The Timelock was deployed with its executor role granted to `address(0)`, which lets any wallet
execute an operation once its 24-hour delay has passed. Scheduling always needed the Safe, but
the moment of execution was open to anyone: during ballot preparation, before a planned
cancellation, or apart from the step that must follow it.

## What changes

One Safe transaction with two calls on the Timelock. It is not a contract change and has no
delay, because the Safe holds the Timelock's admin role.

| | Call | Effect |
|---|---|---|
| 1 | `grantRole(EXECUTOR_ROLE, Safe)` | The Safe may execute |
| 2 | `revokeRole(EXECUTOR_ROLE, address(0))` | No other wallet may |

- Safe: `0x066e2FABb036deab7DC58bAde428F819AC3542DD` (2 of 3)
- Timelock: `0x86396526286769ace21982E798Df5eef2389f51c`
- `EXECUTOR_ROLE`: `0xd8aa0f3194971a2a116679f7c2090f6939c8d4e01a2a8d7e41d55e5351469e63`
- File: `governance-operations/2026-12-10-timelock-executor-safe-only.json`

Unchanged: the 24-hour delay, who schedules and cancels (the Safe), and the admin role (the Safe
and the Timelock itself). Operations that are already scheduled fall under the new rule too.

## Before signing

1. No onboarding or wallet change may be waiting between "ready" and "executed". After this
   transaction a ready operation can only be executed through a Safe file.
2. From `obn-project`, run the read-only check. It holds no key and sends nothing:

   ```
   node scripts/governance/check_timelock_executor.cjs
   ```

   Expected: executor held by `address(0)`, the file "holds exactly the two expected calls",
   both calls "would succeed", and `STATE: OPEN`.
3. Open the Timelock on the block explorer and read its RoleGranted and RoleRevoked events. The
   check above only tests the addresses it knows; the events show every holder. At creation the
   roles were: admin to the Timelock and the Safe, proposer and canceller to the Safe, executor
   to `address(0)`. If any other address holds the executor role, stop: it needs its own
   `revokeRole` call in the same transaction.
4. Import the file into the Safe's Transaction Builder. Confirm two transactions, both to the
   Timelock, value 0, decoded as `grantRole` and `revokeRole` with the values in the table.

## Sign and confirm

1. Collect 2 of 3 signatures and execute.
2. Wait a few minutes for finality, then run:

   ```
   node scripts/governance/check_timelock_executor.cjs --require
   ```

   Expected: executor held by the Safe only, and `STATE: only the Safe executes Timelock
   operations.` The command exits with an error in any other state.
3. In the nonprofit portal, open Settings, then Onboarding connection. "Timelock execution" must
   read "Only the Safe can execute an operation."
4. Record the transaction hash and block in this folder, as for other operations.

## What it means afterwards

- Every execution is a Safe transaction: import the execute file, 2 of 3 sign. The portal issues
  the execute file for onboarding and for wallet changes. For other operations, use the
  execute file the matching `gen_safe_*` script writes next to the schedule file.
- Scripts and old notes that send `execute` or `executeBatch` from a single wallet no longer
  work. The files under `releases/` describe the earlier state and are kept as records.
- The annual governance cycle is not affected: `executeCurrentCycle()` belongs to the governance
  contract, not the Timelock, and stays open to any caller.
- A new Timelock, or a rehearsal deployment, grants the executor role to the Safe and never to
  `address(0)`.

## Undo

The Safe can open execution again with one call, `grantRole(EXECUTOR_ROLE, address(0))`, with no
delay. Nothing else is needed, and nothing is lost by the change.

## Proof

`obn-project/test/TimelockExecutorSafeOnly.test.js` runs the file's own bytes against the
deployed Timelock source with the Safe at its real address: before, any wallet executes; after,
a stranger and each single signer are refused and the Safe executes; scheduling, cancelling, the
delay and the admin role are unchanged; the undo call works. The Safe's own signature check and
MultiSend are not part of that test.

`obn-project/test/WalletMigrationBatch.test.js` runs the wallet migration batch on a Timelock under
this rule: the Safe schedules and executes it, and a stranger, the old wallet and the new wallet
are each refused when they try to execute it.
