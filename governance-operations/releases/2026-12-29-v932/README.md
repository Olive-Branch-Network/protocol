# Staking V9.3.2 upgrade archive — December 2026

Staking V9.3.2 and the staking Lens went live on Base mainnet on 29 December 2026. One
Timelock operation upgraded both proxies; the Operator Safe scheduled and executed it. These
files are retained for provenance; do not resubmit the schedule or execute payloads. The
runbook and the evidence are historical snapshots, not the current state. For what happened,
read the execution record.

| | |
|---|---|
| Staking implementation | `0x1a80f61d052aB54E2bB6d01DD56FF3ba9f15D3F5` (proxy `0x2C4Bd5B2a48a76f288d7F2DB23aFD3a03b9E7cD2`) |
| Lens implementation | `0xD9E21bF7F5AA6591F1516330C89DcC8499Db4BE6` (proxy `0x2ae4df523040c0245a6F84342E4B06850c5bdb9b`) |
| Scheduled | 27 December 2026, 12:13:48 UTC, transaction `0x167bd5361c2511e9d1e53edba10061b08d6d76f6cadcaa1ca289625f9c91c360`, block 75916266 |
| Executed | 29 December 2026, 02:23:10 UTC, transaction `0xc8169c0dfc117cbc748a3079b8867af85dd9157ea7aad08d7ff6f9c258b10d4d`, block 76603073 |
| Timelock operation | `0x62dca97730c042f901f059e71924dc08b6ad60215e4612b3fb073798b171d79b` |
| Public sources | commit [`860c482c8471ac38fb8e190f2df36f15389b3785`](https://github.com/Olive-Branch-Network/protocol/commit/860c482c8471ac38fb8e190f2df36f15389b3785), pull request [16](https://github.com/Olive-Branch-Network/protocol/pull/16) |

Both implementations are verified on BaseScan. Every value above is taken from the execution
record.

## Records

These three stay at the top level of `governance-operations/`, where the protocol documents
link the execution record.

- [Confirmed execution record](../../2026-12-29-staking-v932-execution-record.json):
  deployments, schedule, execution, verification, reconciliation, the BaseScan checks, the
  activation and the calls that filled the on-chain records.
- [Unsigned Safe schedule payload](../../2026-12-27-staking-v932-lens-schedule.json): the
  Timelock `scheduleBatch` call, Safe nonce 36.
- [Unsigned Safe execute payload](../../2026-12-28-staking-v932-lens-execute.json): the
  Timelock `executeBatch` call, Safe nonce 37. Named for the day it was written.

## Runbook

- [Release runbook](v932_upgrade_runbook.md): revision r9 of 27 December 2026, the last
  revision and the one the release followed. SHA-256
  `22fa97ac7fd1d9a9f4fa40b2cf71ba0a9ad9c5194ef2ccffc0cd50904aef7259`.

This is the public edition. It differs from the working original (SHA-256
`e2d30de4d697e96772d3a39d74bccc00be85184da43137e9e96c747bf86c75fe`) in two ways, and is one
line shorter for it. One sentence that appears three times (lines 322, 1214 and 2797 of the
original) is shortened: the original also said there who holds the Safe's recovery key. And
nine passages that mention work which is not released are shortened (lines 111 to 112, 149,
256 to 257, 414, 704, 1112, 2261, 2343 and 2667 to 2668 of the original); in one of them two
test names leave a list. Nothing else is changed.

The runbook was written before the release and for the release checkout. Its status line
still reads "draft, not released", its timing plan is for January 2027, and it names working
notes, tests, review files and checking tools that are not in this repository.
`v932-fork-rehearsal.json`, which it names, is in `upcoming/` (below).

## Compiler inputs

The runbook pins a set of read-only checking tools by hash (the SHA-256 of their
`SHA256SUMS` file is `d32cd298f9eac42acae66dd9a00d785127529d1a3a0da92e412438ce7943e728`).
They are operational tooling and are not published here. The two compiler inputs among them
are, unchanged:

- [`compiler-inputs/v932-input.json`](compiler-inputs/v932-input.json): the standard JSON
  input of the staking implementation, 28 sources, as verified on BaseScan. SHA-256
  `6bbc892ca55cccbabc8b32f34f63e406594478633cfbcc301d32ea75f9014e5d`. The runbook calls it
  `data/v932-input.json`.
- [`compiler-inputs/lensB-input.json`](compiler-inputs/lensB-input.json): the standard JSON
  input of the Lens implementation, 15 sources, as verified on BaseScan. SHA-256
  `5c666f012c39240f1a7093d376db807c4c299ea0591a84606adc940814de8a09`. The runbook calls it
  `data/lensB-input.json`.
- [`.gitattributes`](.gitattributes): keeps the runbook and the two inputs byte for byte in
  every checkout (no end-of-line conversion).

Compiled with solc 0.8.28+commit.7893614a, they give the runtime hashes in the execution
record.

## Evidence

The released build is 22,557 bytes with compiled runtime hash
`0xec092d5e40d9f4342f3474ca37d3412b8a8a1847584b9811d9bc1943879f4903`. Files that name another
build are about a superseded candidate.

- [Second independent review, 23 November 2026](independent_v932_review_2026-11-23.md): of the
  earlier draft.
- [Functional verification by Codex](independent_v932_codex_verification_2026-12-25.md): of
  the candidate `0x302ed547…0ff17b`. Verdict: fails the release gate for insufficient
  assurance.
- [Invariant campaign](independent_v932_invariant_campaign_2026-12-25.md): with its rerun on
  the released build.
- [Timelock history](timelock-history-2026-12-25.json): roles and all 18 operations to Base
  block 74956450, none open.
- [Fork rehearsal log, released build](v932-fork-rehearsal-2026-12-25.log)
- [Fork rehearsal result](v932-fork-rehearsal-2026-12-25-candidate-302ed547.json) and
  [log](v932-fork-rehearsal-2026-12-25-candidate-302ed547.log), candidate `0x302ed547…0ff17b`.
- [Fork rehearsal result](v932-fork-rehearsal-2026-12-25-candidate-fb018dcb.json) and
  [log](v932-fork-rehearsal-2026-12-25-candidate-fb018dcb.log), candidate `0xfb018dcb…0cc14b`.
- [Base Sepolia pilot, released build](v932-sepolia-pilot-reopened-2026-12-25.md) and its
  [steps and results](v932-sepolia-pilot-reopened-2026-12-25.json).
- [Base Sepolia pilot](v932-sepolia-pilot-2026-12-25.md) and its
  [steps and results](v932-sepolia-pilot-2026-12-25.json), candidate `0x302ed547…0ff17b`.
- [Static analysis, released build](v932-static-analysis-reopened-2026-12-25.md) and its
  [results](v932-static-analysis-reopened-2026-12-25.json).
- [Static analysis](v932-static-analysis-2026-12-25.md) and its
  [results](v932-static-analysis-2026-12-25.json), candidate `0x302ed547…0ff17b`.

The files above were moved here unchanged from `governance-operations/upcoming/`. Where one
of them names a path in that folder, that was its place when it was written.

Six files of this release stay in `governance-operations/upcoming/`: a test and two scripts
under `obn-project/` name three of them at that path, and the two lock arguments name the
other three beside them.

- [Fork rehearsal result, released build](../../upcoming/v932-fork-rehearsal.json): written
  and read by `obn-project/test/V932ReleaseFork.test.js`.
- [First lock argument](../../upcoming/v932-lock-argument-2026-12-25.md): named by
  `obn-project/scripts/governance/v932_lock_state_read.js`.
- [Second lock argument](../../upcoming/v932-lock-argument-v2-2026-12-25.md): named by
  `obn-project/scripts/governance/v932_base_state_check.js`.
- [Check of the first lock argument by Codex](../../upcoming/independent_v932_codex_lock_argument_check_2026-12-25.md).
  Verdict: unsound as written; the second lock argument replaces the first.
- [Mainnet state read for the first lock argument](../../upcoming/v932-lock-state-read-2026-12-25.json):
  Base block 75013548.
- [Mainnet state read for the second lock argument](../../upcoming/v932-base-state-check-2026-12-25.json):
  Base block 75015461.
