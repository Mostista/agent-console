# Prefix and prompt-cache audit of the cycle-5 team runs

Date 2026-11-11. Read-only analysis of `evals/.runs/20261110-170549` (multi-2/4/8-team x 3) and `evals/.runs/20261110-163004` (fixit x 5, fixit-live x 5): 19 orchestrators, 41 workers, all `claude-sonnet-5-5`, CLI 2.1.285, lean mode (`--tools`, `--append-system-prompt`, `--exclude-dynamic-system-prompt-sections`, `ENABLE_TOOL_SEARCH=false`, CLAUDE_CODE_DISABLE_* env), workers `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, orchestrators 1h.

Scripts (all in `.tmp/c5/`): `prefix_load.py` (per-call parser of `<run>/transcripts/<agent>.cli.jsonl`: usage from the `message_start` stream event, final output from `message_delta`, deduped by `message.id`), `prefix_audit.py` (all tables below), `prefix_peek.py`, `prefix_alllogs.py`, `prefix_xfolder.py` (cross-folder sharing check). Checks: for all 60 agents the per-call sums equal `tokens.json` usage and `apiTurns` exactly (0 mismatches), and the per-call prices reproduce each agent's CLI `usd` to 1e-16 with Sonnet 5.5 prices per million: input 2, 5m write 2.5, 1h write 4, read 0.2, output 10 (5m vs 1h confirmed per call by `cache_creation.ephemeral_5m/1h_input_tokens`: every worker write is 5m, every orchestrator write 1h).

## Summary

- **Prefix size.** Orchestrator first call: median 7,265 tokens (7,230-8,693; it grows with the scenario prompt), 97% read from cache, 225 written. Worker first call: median 7,493 (7,271-7,831), median 6,699 read (88%), 949 written (570-1,886). The fixed part (tools + system prompt) is 6,709 tokens for an orchestrator and 6,699-6,705 for a worker; the rest is the first message.
- **Worker cache layout** (from the read boundaries): `[0, 5734)` = tool schemas + the static part of Claude Code's system prompt, one cache entry shared by every worker on the account (never missed in these runs); `[5734, ~6705)` = 971 tokens holding the rest of the system prompt and the worker note, which names the parent orchestrator twice (`You are a worker for <name>` ... `That reply goes to <name>`, server/src/agent/subagent.ts:72-74); then the first user message (env block with the cwd, about 225 tokens, plus the brief).
- **Workers share within a run.** The first worker of a run reads 5,734 and writes about 1,750; later workers read 6,705 and write only their own brief (650-1,100). 21 of 23 later workers hit; 2 missed because they were spawned 2-3 s after the first and its write had not landed yet. 6 of 18 first workers also hit, all because a concurrently running eval folder (163007, 170345, 170546) had an orchestrator with the SAME name minutes earlier: the shared block is keyed on the parent's name (proof: the block is 6,699 tokens under `fixit-sonnet-N`, 6,703 under `fixit-live-sonnet-N`, 6,705 under `multi-K-team-sonnet-N`, exactly the token difference of the name written twice).
- **No sharing with the orchestrator.** The orchestrator has another tool list (Read, Glob, Grep, Bash + 7 console tools) and tools come first in the cached prefix, so the two roles never share a byte; the orchestrator's own 6,709-token prefix (no name in it) is shared by every orchestrator and was always warm.
- **No real cache misses.** Over all later calls, 426,548 tokens were written; only 750 of them (2-4 uncached input tokens per call) were re-writes of content that was already cached in the same process. Every write above 2,000 tokens is new content: the previous call's own output (a `Write` of a file, 136k tokens), a long tool result (73k; orchestrator reading worker files, reviewers reading sources), or both (26k). No console message or `[result from]` delivery caused a big write; no gap exceeded 5 minutes.
- **The fixed prefix is cheap per call but paid on every call.** In a multi-4-team run ($0.281) first-call writes are 4%, first-call reads 2%, later writes 22%, later reads 12% (of which 7 points are re-reading the fixed 6.7K prefix), output 60%.

## 1. First three calls

### 1a. By role

| role | n | call | prefix sum (in+write+read) | read from cache | written | read share |
|---|---|---|---|---|---|---|
| orchestrator | 19 | 1 | 7265 (7230-8693) | 7038 (6709-8465) | 225 (223-1982) | 97% |
| orchestrator | 19 | 2 | 7736 (7310-10766) | 7263 (7228-8691) | 506 (80-2073) | 93% |
| worker | 41 | 1 | 7493 (7271-7831) | 6699 (5734-6705) | 949 (570-1886) | 88% |
| worker | 41 | 2 | 9495 (7593-20430) | 7491 (7269-7829) | 2069 (66-13092) | 78% |

- multi-2-team orchestrator first call: n=3, sum median 7551, read median 7323, write median 226
- multi-2-team worker first call: n=6, sum median 7436, read median 6705, write median 746
- multi-4-team orchestrator first call: n=3, sum median 7941, read median 7713, write median 226
- multi-4-team worker first call: n=8, sum median 7520, read median 6220, write median 1362
- multi-8-team orchestrator first call: n=3, sum median 8693, read median 8465, write median 226
- multi-8-team worker first call: n=9, sum median 7667, read median 6705, write median 1067
- fixit orchestrator first call: n=5, sum median 7230, read median 7005, write median 223
- fixit worker first call: n=8, sum median 7376, read median 6699, write median 674
- fixit-live orchestrator first call: n=5, sum median 7265, read median 7038, write median 225
- fixit-live worker first call: n=10, sum median 7532, read median 6703, write median 890

Second-call write is the previous call's own output plus the tool result: for workers median 2,069 (a first `Write` of a whole app is 3-5K tokens).

### 1b. Every agent (input, 5m and 1h write, read, output, prefix sum)

| folder/run | agent | role | start (UTC) | call | input | cache write 5m | cache write 1h | cache read | output | prefix sum |
|---|---|---|---|---|---|---|---|---|---|---|
| multi-2-team/sonnet-1 | multi-2-team-sonnet-1 | orchestrator | 13:05:52 | 1 | 2 | 0 | 226 | 7323 | 755 | 7551 |
|  |  |  |  | 2 | 2 | 0 | 912 | 7549 | 89 | 8463 |
|  |  |  |  | 3 | 2 | 0 | 121 | 8461 | 13 | 8584 |
| multi-2-team/sonnet-1 | kanban-2 | worker | 13:05:58 | 1 | 2 | 810 | 0 | 6705 | 61 | 7517 |
|  |  |  |  | 2 | 2 | 76 | 0 | 7515 | 3404 | 7593 |
|  |  |  |  | 3 | 2 | 3690 | 0 | 7591 | 63 | 11283 |
| multi-2-team/sonnet-1 | tip | worker | 13:05:59 | 1 | 2 | 667 | 0 | 6705 | 1965 | 7374 |
|  |  |  |  | 2 | 2 | 2069 | 0 | 7372 | 341 | 9443 |
| multi-4-team/sonnet-1 | multi-4-team-sonnet-1 | orchestrator | 13:05:52 | 1 | 2 | 0 | 1230 | 6709 | 1328 | 7941 |
|  |  |  |  | 2 | 2 | 0 | 1568 | 7939 | 43 | 9509 |
|  |  |  |  | 3 | 4 | 0 | 522 | 9507 | 85 | 10033 |
| multi-4-team/sonnet-1 | kanban | worker | 13:05:56 | 1 | 2 | 1772 | 0 | 5734 | 3170 | 7508 |
|  |  |  |  | 2 | 2 | 3221 | 0 | 7506 | 100 | 10729 |
|  |  |  |  | 3 | 2 | 162 | 0 | 10727 | 3395 | 10891 |
| multi-4-team/sonnet-1 | listapp | worker | 13:06:00 | 1 | 2 | 870 | 0 | 6705 | 3155 | 7577 |
|  |  |  |  | 2 | 2 | 3258 | 0 | 7575 | 662 | 10835 |
| multi-4-team/sonnet-1 | smallapps | worker | 13:06:02 | 1 | 2 | 739 | 0 | 6705 | 1587 | 7446 |
|  |  |  |  | 2 | 2 | 1594 | 0 | 7444 | 396 | 9040 |
| multi-2-team/sonnet-2 | multi-2-team-sonnet-2 | orchestrator | 13:07:55 | 1 | 2 | 0 | 226 | 7323 | 711 | 7551 |
|  |  |  |  | 2 | 2 | 0 | 875 | 7549 | 67 | 8426 |
|  |  |  |  | 3 | 2 | 0 | 102 | 8424 | 48 | 8528 |
| multi-2-team/sonnet-2 | kanban-3 | worker | 13:08:02 | 1 | 2 | 1746 | 0 | 5734 | 3222 | 7482 |
|  |  |  |  | 2 | 2 | 3272 | 0 | 7480 | 123 | 10754 |
|  |  |  |  | 3 | 2 | 160 | 0 | 10752 | 3503 | 10914 |
| multi-2-team/sonnet-2 | tip-2 | worker | 13:08:03 | 1 | 2 | 658 | 0 | 6705 | 1688 | 7365 |
|  |  |  |  | 2 | 2 | 1792 | 0 | 7363 | 295 | 9157 |
| multi-8-team/sonnet-1 | multi-8-team-sonnet-1 | orchestrator | 13:06:55 | 1 | 2 | 0 | 1982 | 6709 | 1723 | 8693 |
|  |  |  |  | 2 | 2 | 0 | 1967 | 8691 | 51 | 10660 |
|  |  |  |  | 3 | 4 | 0 | 703 | 10658 | 59 | 11365 |
| multi-8-team/sonnet-1 | w-kanban | worker | 13:07:02 | 1 | 2 | 1752 | 0 | 5734 | 3450 | 7488 |
|  |  |  |  | 2 | 2 | 3500 | 0 | 7486 | 97 | 10988 |
|  |  |  |  | 3 | 2 | 159 | 0 | 10986 | 3715 | 11147 |
| multi-8-team/sonnet-1 | w-list | worker | 13:07:05 | 1 | 2 | 949 | 0 | 6705 | 4006 | 7656 |
|  |  |  |  | 2 | 2 | 4056 | 0 | 7654 | 206 | 11712 |
|  |  |  |  | 3 | 2 | 286 | 0 | 11710 | 4719 | 11998 |
| multi-8-team/sonnet-1 | w-expenses | worker | 13:07:09 | 1 | 2 | 1067 | 0 | 6705 | 65 | 7774 |
|  |  |  |  | 2 | 2 | 107 | 0 | 7772 | 5582 | 7881 |
|  |  |  |  | 3 | 2 | 6744 | 0 | 7879 | 369 | 14625 |
| multi-4-team/sonnet-2 | multi-4-team-sonnet-2 | orchestrator | 13:09:07 | 1 | 2 | 0 | 226 | 7713 | 1091 | 7941 |
|  |  |  |  | 2 | 2 | 0 | 1257 | 7939 | 111 | 9198 |
|  |  |  |  | 3 | 2 | 0 | 144 | 9196 | 30 | 9342 |
| multi-4-team/sonnet-2 | kanban-4 | worker | 13:09:13 | 1 | 2 | 1796 | 0 | 5734 | 3292 | 7532 |
|  |  |  |  | 2 | 2 | 3342 | 0 | 7530 | 142 | 10874 |
|  |  |  |  | 3 | 2 | 217 | 0 | 10872 | 3495 | 11091 |
| multi-4-team/sonnet-2 | listtip | worker | 13:09:16 | 1 | 2 | 987 | 0 | 6705 | 3734 | 7694 |
|  |  |  |  | 2 | 2 | 3784 | 0 | 7692 | 191 | 11478 |
|  |  |  |  | 3 | 2 | 212 | 0 | 11476 | 4566 | 11690 |
| multi-2-team/sonnet-3 | multi-2-team-sonnet-3 | orchestrator | 13:11:24 | 1 | 2 | 0 | 226 | 7323 | 829 | 7551 |
|  |  |  |  | 2 | 2 | 0 | 997 | 7549 | 23 | 8548 |
|  |  |  |  | 3 | 4 | 0 | 401 | 8546 | 91 | 8951 |
| multi-2-team/sonnet-3 | kanban-builder | worker | 13:11:31 | 1 | 2 | 1833 | 0 | 5734 | 58 | 7569 |
|  |  |  |  | 2 | 2 | 66 | 0 | 7567 | 3475 | 7635 |
|  |  |  |  | 3 | 2 | 3788 | 0 | 7633 | 652 | 11423 |
| multi-2-team/sonnet-3 | tip-builder | worker | 13:11:33 | 1 | 2 | 683 | 0 | 6705 | 1751 | 7390 |
|  |  |  |  | 2 | 2 | 1855 | 0 | 7388 | 293 | 9245 |
| multi-8-team/sonnet-2 | multi-8-team-sonnet-2 | orchestrator | 13:09:34 | 1 | 2 | 0 | 226 | 8465 | 1793 | 8693 |
|  |  |  |  | 2 | 2 | 0 | 2073 | 8691 | 84 | 10766 |
|  |  |  |  | 3 | 2 | 0 | 163 | 10764 | 11 | 10929 |
| multi-8-team/sonnet-2 | w-kanban-2 | worker | 13:09:42 | 1 | 2 | 1700 | 0 | 5734 | 3381 | 7436 |
|  |  |  |  | 2 | 2 | 3431 | 0 | 7434 | 116 | 10867 |
|  |  |  |  | 3 | 2 | 153 | 0 | 10865 | 3629 | 11020 |
| multi-8-team/sonnet-2 | w-listexp | worker | 13:09:47 | 1 | 2 | 1124 | 0 | 6705 | 4967 | 7831 |
|  |  |  |  | 2 | 2 | 5017 | 0 | 7829 | 185 | 12848 |
|  |  |  |  | 3 | 2 | 240 | 0 | 12846 | 5204 | 13088 |
| multi-8-team/sonnet-2 | w-small | worker | 13:09:50 | 1 | 2 | 960 | 0 | 6705 | 4298 | 7667 |
|  |  |  |  | 2 | 2 | 4348 | 0 | 7665 | 235 | 12015 |
|  |  |  |  | 3 | 2 | 261 | 0 | 12013 | 1699 | 12276 |
| multi-4-team/sonnet-3 | multi-4-team-sonnet-3 | orchestrator | 13:12:28 | 1 | 2 | 0 | 226 | 7713 | 1261 | 7941 |
|  |  |  |  | 2 | 2 | 0 | 1520 | 7939 | 101 | 9461 |
|  |  |  |  | 3 | 2 | 0 | 141 | 9459 | 13 | 9602 |
| multi-4-team/sonnet-3 | kanban-dev | worker | 13:12:33 | 1 | 2 | 1738 | 0 | 5734 | 3641 | 7474 |
|  |  |  |  | 2 | 2 | 3691 | 0 | 7472 | 115 | 11165 |
|  |  |  |  | 3 | 2 | 152 | 0 | 11163 | 3865 | 11317 |
| multi-4-team/sonnet-3 | list-dev | worker | 13:12:36 | 1 | 2 | 1818 | 0 | 5734 | 2107 | 7554 |
|  |  |  |  | 2 | 2 | 2210 | 0 | 7552 | 575 | 9764 |
| multi-4-team/sonnet-3 | small-dev | worker | 13:12:38 | 1 | 2 | 725 | 0 | 6705 | 2648 | 7432 |
|  |  |  |  | 2 | 2 | 2655 | 0 | 7430 | 380 | 10087 |
| multi-8-team/sonnet-3 | multi-8-team-sonnet-3 | orchestrator | 13:12:44 | 1 | 2 | 0 | 226 | 8465 | 1807 | 8693 |
|  |  |  |  | 2 | 2 | 0 | 2034 | 8691 | 79 | 10727 |
|  |  |  |  | 3 | 4 | 0 | 558 | 10725 | 92 | 11287 |
| multi-8-team/sonnet-3 | w1 | worker | 13:12:57 | 1 | 2 | 1829 | 0 | 5734 | 86 | 7565 |
|  |  |  |  | 2 | 2 | 110 | 0 | 7563 | 5204 | 7675 |
|  |  |  |  | 3 | 2 | 5254 | 0 | 7673 | 145 | 12929 |
| multi-8-team/sonnet-3 | w2 | worker | 13:13:00 | 1 | 2 | 980 | 0 | 6705 | 4428 | 7687 |
|  |  |  |  | 2 | 2 | 4478 | 0 | 7685 | 231 | 12165 |
|  |  |  |  | 3 | 2 | 304 | 0 | 12163 | 5108 | 12469 |
| multi-8-team/sonnet-3 | w3 | worker | 13:13:04 | 1 | 2 | 1055 | 0 | 6705 | 2430 | 7762 |
|  |  |  |  | 2 | 2 | 2487 | 0 | 7760 | 399 | 10249 |
| fixit-live/sonnet-1 | fixit-live-sonnet-1 | orchestrator | 12:30:06 | 1 | 2 | 0 | 225 | 7038 | 142 | 7265 |
|  |  |  |  | 2 | 2 | 0 | 279 | 7263 | 256 | 7544 |
|  |  |  |  | 3 | 2 | 0 | 3527 | 7542 | 1010 | 11071 |
| fixit-live/sonnet-1 | css-fixer | worker | 12:30:18 | 1 | 2 | 1765 | 0 | 5734 | 106 | 7501 |
|  |  |  |  | 2 | 2 | 1553 | 0 | 7499 | 1293 | 9054 |
|  |  |  |  | 3 | 2 | 1468 | 0 | 9052 | 906 | 10522 |
| fixit-live/sonnet-1 | js-fixer | worker | 12:30:20 | 1 | 2 | 759 | 0 | 6703 | 171 | 7464 |
|  |  |  |  | 2 | 2 | 2030 | 0 | 7462 | 899 | 9494 |
|  |  |  |  | 3 | 2 | 1022 | 0 | 9492 | 777 | 10516 |
| fixit/sonnet-1 | fixit-sonnet-1 | orchestrator | 12:30:06 | 1 | 2 | 0 | 223 | 7005 | 74 | 7230 |
|  |  |  |  | 2 | 2 | 0 | 80 | 7228 | 55 | 7310 |
|  |  |  |  | 3 | 2 | 0 | 402 | 7308 | 58 | 7712 |
| fixit/sonnet-1 | fixer | worker | 12:30:31 | 1 | 2 | 712 | 0 | 6699 | 131 | 7413 |
|  |  |  |  | 2 | 2 | 1638 | 0 | 7411 | 1126 | 9051 |
|  |  |  |  | 3 | 2 | 2363 | 0 | 9049 | 465 | 11414 |
| fixit/sonnet-1 | reviewer | worker | 12:30:33 | 1 | 2 | 634 | 0 | 6699 | 117 | 7335 |
|  |  |  |  | 2 | 2 | 1988 | 0 | 7333 | 1758 | 9323 |
| fixit-live/sonnet-2 | fixit-live-sonnet-2 | orchestrator | 12:31:48 | 1 | 2 | 0 | 225 | 7038 | 138 | 7265 |
|  |  |  |  | 2 | 2 | 0 | 271 | 7263 | 256 | 7536 |
|  |  |  |  | 3 | 2 | 0 | 3527 | 7534 | 1383 | 11063 |
| fixit-live/sonnet-2 | css-fixer-2 | worker | 12:32:04 | 1 | 2 | 1886 | 0 | 5734 | 106 | 7622 |
|  |  |  |  | 2 | 2 | 1553 | 0 | 7620 | 956 | 9175 |
|  |  |  |  | 3 | 2 | 4238 | 0 | 9173 | 869 | 13413 |
| fixit-live/sonnet-2 | js-fixer-2 | worker | 12:32:07 | 1 | 2 | 768 | 0 | 6703 | 105 | 7473 |
|  |  |  |  | 2 | 2 | 1731 | 0 | 7471 | 805 | 9204 |
|  |  |  |  | 3 | 2 | 3876 | 0 | 9202 | 828 | 13080 |
| fixit-live/sonnet-3 | fixit-live-sonnet-3 | orchestrator | 12:33:10 | 1 | 2 | 0 | 225 | 7038 | 142 | 7265 |
|  |  |  |  | 2 | 2 | 0 | 279 | 7263 | 256 | 7544 |
|  |  |  |  | 3 | 2 | 0 | 3527 | 7542 | 1116 | 11071 |
| fixit-live/sonnet-3 | css-fixer-3 | worker | 12:33:38 | 1 | 2 | 1852 | 0 | 5734 | 109 | 7588 |
|  |  |  |  | 2 | 2 | 2673 | 0 | 7586 | 1259 | 10261 |
|  |  |  |  | 3 | 2 | 1391 | 0 | 10259 | 174 | 11652 |
| fixit-live/sonnet-3 | js-fixer-3 | worker | 12:33:40 | 1 | 2 | 1757 | 0 | 5734 | 179 | 7493 |
|  |  |  |  | 2 | 2 | 2002 | 0 | 7491 | 784 | 9495 |
|  |  |  |  | 3 | 2 | 4598 | 0 | 9493 | 343 | 14093 |
| fixit/sonnet-3 | fixit-sonnet-3 | orchestrator | 12:35:23 | 1 | 2 | 0 | 223 | 7005 | 64 | 7230 |
|  |  |  |  | 2 | 2 | 0 | 506 | 7228 | 57 | 7736 |
|  |  |  |  | 3 | 2 | 0 | 444 | 7734 | 66 | 8180 |
| fixit/sonnet-3 | fixer-3 | worker | 12:35:43 | 1 | 2 | 736 | 0 | 6699 | 85 | 7437 |
|  |  |  |  | 2 | 2 | 1530 | 0 | 7435 | 944 | 8967 |
|  |  |  |  | 3 | 2 | 1350 | 0 | 8965 | 163 | 10317 |
| fixit/sonnet-3 | reviewer-3 | worker | 12:35:45 | 1 | 2 | 570 | 0 | 6699 | 250 | 7271 |
|  |  |  |  | 2 | 2 | 2090 | 0 | 7269 | 887 | 9361 |
| fixit/sonnet-2 | fixit-sonnet-2 | orchestrator | 12:32:21 | 1 | 2 | 0 | 223 | 7005 | 64 | 7230 |
|  |  |  |  | 2 | 2 | 0 | 506 | 7228 | 57 | 7736 |
|  |  |  |  | 3 | 2 | 0 | 444 | 7734 | 72 | 8180 |
| fixit/sonnet-2 | fixer-2 | worker | 12:32:44 | 1 | 2 | 714 | 0 | 6699 | 173 | 7415 |
|  |  |  |  | 2 | 2 | 1935 | 0 | 7413 | 937 | 9350 |
|  |  |  |  | 3 | 2 | 1550 | 0 | 9348 | 666 | 10900 |
| fixit/sonnet-2 | reviewer-2 | worker | 12:32:45 | 1 | 2 | 628 | 0 | 6699 | 272 | 7329 |
|  |  |  |  | 2 | 2 | 3242 | 0 | 7327 | 590 | 10571 |
|  |  |  |  | 3 | 2 | 791 | 0 | 10569 | 177 | 11362 |
| fixit-live/sonnet-4 | fixit-live-sonnet-4 | orchestrator | 12:36:39 | 1 | 2 | 0 | 225 | 7038 | 134 | 7265 |
|  |  |  |  | 2 | 2 | 0 | 263 | 7263 | 256 | 7528 |
|  |  |  |  | 3 | 2 | 0 | 3527 | 7526 | 1109 | 11055 |
| fixit-live/sonnet-4 | css-fixer-4 | worker | 12:37:01 | 1 | 2 | 857 | 0 | 6703 | 256 | 7562 |
|  |  |  |  | 2 | 2 | 3527 | 0 | 7560 | 1019 | 11089 |
|  |  |  |  | 3 | 2 | 1699 | 0 | 11087 | 758 | 12788 |
| fixit-live/sonnet-4 | js-reviewer | worker | 12:37:03 | 1 | 2 | 702 | 0 | 6703 | 171 | 7407 |
|  |  |  |  | 2 | 2 | 2030 | 0 | 7405 | 1157 | 9437 |
|  |  |  |  | 3 | 2 | 1777 | 0 | 9435 | 881 | 11214 |
| fixit/sonnet-4 | fixit-sonnet-4 | orchestrator | 12:37:29 | 1 | 2 | 0 | 223 | 7005 | 64 | 7230 |
|  |  |  |  | 2 | 2 | 0 | 506 | 7228 | 57 | 7736 |
|  |  |  |  | 3 | 2 | 0 | 444 | 7734 | 66 | 8180 |
| fixit/sonnet-5 | fixit-sonnet-5 | orchestrator | 12:38:10 | 1 | 2 | 0 | 223 | 7005 | 76 | 7230 |
|  |  |  |  | 2 | 2 | 0 | 288 | 7228 | 57 | 7518 |
|  |  |  |  | 3 | 2 | 0 | 444 | 7516 | 66 | 7962 |
| fixit/sonnet-5 | fixer-4 | worker | 12:38:27 | 1 | 2 | 1696 | 0 | 5734 | 85 | 7432 |
|  |  |  |  | 2 | 2 | 1530 | 0 | 7430 | 1087 | 8962 |
|  |  |  |  | 3 | 2 | 1614 | 0 | 8960 | 1093 | 10576 |
| fixit/sonnet-5 | reviewer-4 | worker | 12:39:09 | 1 | 2 | 637 | 0 | 6699 | 94 | 7338 |
|  |  |  |  | 2 | 2 | 13092 | 0 | 7336 | 197 | 20430 |
|  |  |  |  | 3 | 2 | 1806 | 0 | 20428 | 291 | 22236 |
| fixit-live/sonnet-5 | fixit-live-sonnet-5 | orchestrator | 12:38:09 | 1 | 2 | 0 | 225 | 7038 | 107 | 7265 |
|  |  |  |  | 2 | 2 | 0 | 124 | 7263 | 256 | 7389 |
|  |  |  |  | 3 | 2 | 0 | 3527 | 7387 | 1286 | 10916 |
| fixit-live/sonnet-5 | css-fixer-5 | worker | 12:38:29 | 1 | 2 | 916 | 0 | 6703 | 106 | 7621 |
|  |  |  |  | 2 | 2 | 1553 | 0 | 7619 | 1102 | 9174 |
|  |  |  |  | 3 | 2 | 6550 | 0 | 9172 | 875 | 15724 |
| fixit-live/sonnet-5 | js-fixer-4 | worker | 12:38:32 | 1 | 2 | 864 | 0 | 6703 | 171 | 7569 |
|  |  |  |  | 2 | 2 | 2030 | 0 | 7567 | 1311 | 9599 |
|  |  |  |  | 3 | 2 | 1424 | 0 | 9597 | 474 | 11023 |

## 2. Cache sharing between workers

| run | order | worker | start | first-call read | first-call write | sum | read = global block only (5734)? |
|---|---|---|---|---|---|---|---|
| multi-2-team/sonnet-1 | 1 | kanban-2 | 13:05:58 | 6705 | 810 | 7517 | no |
| multi-2-team/sonnet-1 | 2 | tip | 13:05:59 | 6705 | 667 | 7374 | no |
| multi-4-team/sonnet-1 | 1 | kanban | 13:05:56 | 5734 | 1772 | 7508 | yes |
| multi-4-team/sonnet-1 | 2 | listapp | 13:06:00 | 6705 | 870 | 7577 | no |
| multi-4-team/sonnet-1 | 3 | smallapps | 13:06:02 | 6705 | 739 | 7446 | no |
| multi-2-team/sonnet-2 | 1 | kanban-3 | 13:08:02 | 5734 | 1746 | 7482 | yes |
| multi-2-team/sonnet-2 | 2 | tip-2 | 13:08:03 | 6705 | 658 | 7365 | no |
| multi-8-team/sonnet-1 | 1 | w-kanban | 13:07:02 | 5734 | 1752 | 7488 | yes |
| multi-8-team/sonnet-1 | 2 | w-list | 13:07:05 | 6705 | 949 | 7656 | no |
| multi-8-team/sonnet-1 | 3 | w-expenses | 13:07:09 | 6705 | 1067 | 7774 | no |
| multi-4-team/sonnet-2 | 1 | kanban-4 | 13:09:13 | 5734 | 1796 | 7532 | yes |
| multi-4-team/sonnet-2 | 2 | listtip | 13:09:16 | 6705 | 987 | 7694 | no |
| multi-2-team/sonnet-3 | 1 | kanban-builder | 13:11:31 | 5734 | 1833 | 7569 | yes |
| multi-2-team/sonnet-3 | 2 | tip-builder | 13:11:33 | 6705 | 683 | 7390 | no |
| multi-8-team/sonnet-2 | 1 | w-kanban-2 | 13:09:42 | 5734 | 1700 | 7436 | yes |
| multi-8-team/sonnet-2 | 2 | w-listexp | 13:09:47 | 6705 | 1124 | 7831 | no |
| multi-8-team/sonnet-2 | 3 | w-small | 13:09:50 | 6705 | 960 | 7667 | no |
| multi-4-team/sonnet-3 | 1 | kanban-dev | 13:12:33 | 5734 | 1738 | 7474 | yes |
| multi-4-team/sonnet-3 | 2 | list-dev | 13:12:36 | 5734 | 1818 | 7554 | yes |
| multi-4-team/sonnet-3 | 3 | small-dev | 13:12:38 | 6705 | 725 | 7432 | no |
| multi-8-team/sonnet-3 | 1 | w1 | 13:12:57 | 5734 | 1829 | 7565 | yes |
| multi-8-team/sonnet-3 | 2 | w2 | 13:13:00 | 6705 | 980 | 7687 | no |
| multi-8-team/sonnet-3 | 3 | w3 | 13:13:04 | 6705 | 1055 | 7762 | no |
| fixit-live/sonnet-1 | 1 | css-fixer | 12:30:18 | 5734 | 1765 | 7501 | yes |
| fixit-live/sonnet-1 | 2 | js-fixer | 12:30:20 | 6703 | 759 | 7464 | no |
| fixit/sonnet-1 | 1 | fixer | 12:30:31 | 6699 | 712 | 7413 | no |
| fixit/sonnet-1 | 2 | reviewer | 12:30:33 | 6699 | 634 | 7335 | no |
| fixit-live/sonnet-2 | 1 | css-fixer-2 | 12:32:04 | 5734 | 1886 | 7622 | yes |
| fixit-live/sonnet-2 | 2 | js-fixer-2 | 12:32:07 | 6703 | 768 | 7473 | no |
| fixit-live/sonnet-3 | 1 | css-fixer-3 | 12:33:38 | 5734 | 1852 | 7588 | yes |
| fixit-live/sonnet-3 | 2 | js-fixer-3 | 12:33:40 | 5734 | 1757 | 7493 | yes |
| fixit/sonnet-3 | 1 | fixer-3 | 12:35:43 | 6699 | 736 | 7437 | no |
| fixit/sonnet-3 | 2 | reviewer-3 | 12:35:45 | 6699 | 570 | 7271 | no |
| fixit/sonnet-2 | 1 | fixer-2 | 12:32:44 | 6699 | 714 | 7415 | no |
| fixit/sonnet-2 | 2 | reviewer-2 | 12:32:45 | 6699 | 628 | 7329 | no |
| fixit-live/sonnet-4 | 1 | css-fixer-4 | 12:37:01 | 6703 | 857 | 7562 | no |
| fixit-live/sonnet-4 | 2 | js-reviewer | 12:37:03 | 6703 | 702 | 7407 | no |
| fixit/sonnet-5 | 1 | fixer-4 | 12:38:27 | 5734 | 1696 | 7432 | yes |
| fixit/sonnet-5 | 2 | reviewer-4 | 12:39:09 | 6699 | 637 | 7338 | no |
| fixit-live/sonnet-5 | 1 | css-fixer-5 | 12:38:29 | 6703 | 916 | 7621 | no |
| fixit-live/sonnet-5 | 2 | js-fixer-4 | 12:38:32 | 6703 | 864 | 7569 | no |

- first worker of a run: 12 of 18 read only the 5734-token global block
- later worker of a run: 2 of 23 read only the 5734-token global block

Notes:
- multi-8-team (the orchestrator chose 3 workers in every run): run 1 w-kanban 5,734 read / 1,752 written, then w-list and w-expenses 6,705 / 949 and 6,705 / 1,067; run 2 w-kanban-2 5,734 / 1,700, then 6,705 / 1,124 and 6,705 / 960; run 3 w1 5,734 / 1,829, then 6,705 / 980 and 6,705 / 1,055. So yes: workers 2 and 3 read the prefix the first one wrote.
- The first worker's write of about 1,750 = the 971-token name-keyed block + its own brief and env block (about 780). The 971 tokens cost $0.0024 at the 5m price and are paid once per orchestrator (1.33 times per multi-4-team run including the one race miss). This block is NOT shared with the orchestrator's prefix.
- Cold start, not visible in the audited folders but in folder 170345: three workers at 13:03:54 read 0 and wrote 7,373-7,494 tokens each ($0.019 each at 5m). That is what the first worker pays when no worker ran in the previous 5 minutes. In the audited runs the global block was always warm because other eval folders ran at the same time, so the tables understate the first run of a lone user by about $0.019 for workers (5m) and up to about $0.03 for the orchestrator (1h, after an hour idle).

## 3. What is in the prefix

### 3a. Tools at init vs tools called

#### orchestrator (19 agents)

- init tool list (19 agents): Bash, Glob, Grep, Read, mcp__console__board, mcp__console__finish, mcp__console__handoff_note, mcp__console__message, mcp__console__request, mcp__console__spawn, mcp__console__team

| tool | calls | agents that called it | calls per agent |
|---|---|---|---|
| Bash | 52 | 18 of 19 | 2.74 |
| mcp__console__spawn | 41 | 18 of 19 | 2.16 |
| Read | 29 | 11 of 19 | 1.53 |
| mcp__console__finish | 24 | 19 of 19 | 1.26 |
| mcp__console__team | 19 | 12 of 19 | 1.00 |
| mcp__console__board | 13 | 6 of 19 | 0.68 |
| Glob | 5 | 5 of 19 | 0.26 |
| mcp__console__message | 2 | 2 of 19 | 0.11 |
| Edit | 2 | 1 of 19 | 0.11 |
| Grep | 1 | 1 of 19 | 0.05 |
| team | 1 | 1 of 19 | 0.05 |
| mcp__console__handoff_note | 0 | 0 of 19 | 0.00 |
| mcp__console__request | 0 | 0 of 19 | 0.00 |

#### worker (41 agents)

- init tool list (41 agents): Bash, Edit, Glob, Grep, Read, WebFetch, WebSearch, Write, mcp__console__board, mcp__console__request

| tool | calls | agents that called it | calls per agent |
|---|---|---|---|
| Bash | 143 | 40 of 41 | 3.49 |
| Write | 80 | 14 of 41 | 1.95 |
| Read | 25 | 13 of 41 | 0.61 |
| Edit | 5 | 4 of 41 | 0.12 |
| Glob | 1 | 1 of 41 | 0.02 |
| WebSearch | 0 | 0 of 41 | 0.00 |
| mcp__console__request | 0 | 0 of 41 | 0.00 |
| Grep | 0 | 0 of 41 | 0.00 |
| mcp__console__board | 0 | 0 of 41 | 0.00 |
| WebFetch | 0 | 0 of 41 | 0.00 |

(`team` without the `mcp__console__` prefix is one slip: an orchestrator called a tool name that does not exist.)

Worker tools defined for all 41 workers and never called: **WebSearch, WebFetch, Grep, mcp__console__board, mcp__console__request**; Glob was called once, Edit 5 times by 4 workers. Orchestrator tools never called: **mcp__console__handoff_note, mcp__console__request**; message 2 calls, Grep 1, Glob 5.

### 3b. Token share (estimate)

Measured boundaries in these runs: worker fixed part 6,705 tokens, of which 5,734 is the global block; orchestrator fixed part 6,709. The split inside is not visible in the logs; it is estimated from the isolated measurements of the same CLI version (2.1.285) in docs/evals/tokens.md section 2b (Haiku 5.5 tokens, scaled to Sonnet by 6,705 / 12,797 = 0.52, the worker's measured ratio) and docs/research/opus-overhead/REPORT.md 2.4 (Sonnet: Read/Glob/Grep + default prompt 4,100; six lean tools 5,862):

| part | worker (6,705) | orchestrator (6,709) | basis |
|---|---|---|---|
| Claude Code default system prompt (lean env, dynamic sections moved out) | ~2.9K (43%) | ~2.9K (43%) | residual of the 4,100 Read/Glob/Grep prefix minus ~1.2K schemas; +-0.5K |
| built-in schemas Read, Glob, Grep | ~1.2K | ~1.2K | |
| built-in Bash, Write, Edit | ~1.76K | Bash only, ~1.0-1.2K | 5,862 - 4,100 |
| built-in WebSearch, WebFetch | ~0.6-0.8K | none | lean A 12,393 vs 10,813 Haiku, and 6,494 vs 5,862 Sonnet |
| console MCP schemas | ~0.13K (board, request) | ~0.53K (7 tools; 1,007 Haiku) | tokens.md 2b |
| console prompt text | ~0.08K (worker note, 357 chars) | ~0.35-0.5K (playbook ~0.25K + protocol note ~0.11K, plus the enabled playbook lines) | tokens.md 2b |
| unexplained | ~0 | ~0.3-0.5K | the orchestrator sum is short; most likely a larger playbook (settings lines on) or a larger system prompt |
| **built-in tools total** | **~3.6K (54%)** | **~2.3K (35%)** | |

First message (not fixed, but in every first call): env block with the cwd, about 225 tokens (the per-run write of every orchestrator first call, 223-226), plus the brief (workers, 250-1,850 chars) or the user's request (orchestrator 168-4,636 chars).

Unused worker tools cost: WebSearch + WebFetch ~0.7K, Grep ~0.35K, board + request ~0.13K, together about 1.2K tokens, 18% of the worker's fixed prefix. Warm, that is 1.2K x $0.2/M = $0.00024 per worker call, $0.0022 per multi-4-team run (9.3 worker calls); cold (first worker after 5 min idle) another 1.2K x $2.5/M = $0.003 once.

## 4. Cache misses and big writes

Rule: a call is listed when its read is lower than the previous call's read + write + input (a real miss: "lost" tokens rewritten) or when its write is above 2000 tokens. Tool-result tokens are chars/3.5.

| run | agent | role | call | read | write | lost (expected read - read) | prev output | tool results before (chars) | console/user msg before (chars) | new CLI turn | gap since prev request | cause |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| multi-2-team/sonnet-1 | kanban-2 | work | 3 | 7591 | 3690 | 2 | 3404 | 551 | 0 | 0 | 21s | own output of previous call (tool input such as a Write) |
| multi-2-team/sonnet-1 | multi-2-team-sonnet-1 | orch | 8 | 10840 | 2722 | 4 | 92 | 6030 | 0 | 0 | 2s | long tool result |
| multi-2-team/sonnet-1 | tip | work | 2 | 7372 | 2069 | 2 | 1965 | 2 | 0 | 0 | 12s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-1 | kanban | work | 2 | 7506 | 3221 | 2 | 3170 | 86 | 0 | 0 | 21s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-1 | kanban | work | 4 | 10889 | 3681 | 2 | 3395 | 551 | 0 | 0 | 17s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-1 | listapp | work | 2 | 7575 | 3258 | 2 | 3155 | 2 | 0 | 0 | 20s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-1 | multi-4-team-sonnet-1 | orch | 8 | 11927 | 2254 | 4 | 188 | 5094 | 0 | 0 | 5s | long tool result |
| multi-2-team/sonnet-2 | kanban-3 | work | 2 | 7480 | 3272 | 2 | 3222 | 86 | 0 | 0 | 18s | own output of previous call (tool input such as a Write) |
| multi-2-team/sonnet-2 | kanban-3 | work | 4 | 10912 | 3914 | 2 | 3503 | 553 | 0 | 0 | 16s | own output of previous call (tool input such as a Write) |
| multi-2-team/sonnet-2 | multi-2-team-sonnet-2 | orch | 9 | 10688 | 2530 | 4 | 92 | 5726 | 0 | 0 | 2s | long tool result |
| multi-8-team/sonnet-1 | w-expenses | work | 3 | 7879 | 6744 | 2 | 5582 | 2239 | 0 | 0 | 28s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-1 | w-kanban | work | 2 | 7486 | 3500 | 2 | 3450 | 86 | 0 | 0 | 20s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-1 | w-kanban | work | 4 | 11145 | 4001 | 2 | 3715 | 551 | 0 | 0 | 17s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-1 | w-list | work | 2 | 7654 | 4056 | 2 | 4006 | 86 | 0 | 0 | 22s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-1 | w-list | work | 4 | 11996 | 5562 | 2 | 4719 | 1644 | 0 | 0 | 21s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-2 | kanban-4 | work | 2 | 7530 | 3342 | 2 | 3292 | 86 | 0 | 0 | 22s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-2 | kanban-4 | work | 4 | 11089 | 3781 | 2 | 3495 | 551 | 0 | 0 | 16s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-2 | listtip | work | 2 | 7692 | 3784 | 2 | 3734 | 86 | 0 | 0 | 23s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-2 | listtip | work | 4 | 11688 | 5518 | 2 | 4566 | 1854 | 0 | 0 | 25s | own output of previous call (tool input such as a Write) |
| multi-2-team/sonnet-3 | kanban-builder | work | 3 | 7633 | 3788 | 2 | 3475 | 553 | 0 | 0 | 20s | own output of previous call (tool input such as a Write) |
| multi-2-team/sonnet-3 | multi-2-team-sonnet-3 | orch | 8 | 10669 | 2390 | 4 | 92 | 5233 | 0 | 0 | 2s | long tool result |
| multi-8-team/sonnet-2 | multi-8-team-sonnet-2 | orch | 2 | 8691 | 2073 | 2 | 1793 | 398 | 0 | 0 | 15s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | multi-8-team-sonnet-2 | orch | 5 | 11636 | 2642 | 4 | 155 | 5940 | 0 | 0 | 2s | long tool result |
| multi-8-team/sonnet-2 | w-kanban-2 | work | 2 | 7434 | 3431 | 2 | 3381 | 86 | 0 | 0 | 19s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | w-kanban-2 | work | 4 | 11018 | 3915 | 2 | 3629 | 551 | 0 | 0 | 16s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | w-listexp | work | 2 | 7829 | 5017 | 2 | 4967 | 86 | 0 | 0 | 29s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | w-listexp | work | 4 | 13086 | 5862 | 2 | 5204 | 1291 | 0 | 0 | 26s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | w-small | work | 2 | 7665 | 4348 | 2 | 4298 | 86 | 0 | 0 | 26s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-2 | w-small | work | 5 | 14014 | 2753 | 2 | 2732 | 31 | 0 | 0 | 14s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-3 | kanban-dev | work | 2 | 7472 | 3691 | 2 | 3641 | 86 | 0 | 0 | 22s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-3 | kanban-dev | work | 4 | 11315 | 4151 | 2 | 3865 | 551 | 0 | 0 | 18s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-3 | list-dev | work | 2 | 7552 | 2210 | 2 | 2107 | 2 | 0 | 0 | 15s | own output of previous call (tool input such as a Write) |
| multi-4-team/sonnet-3 | multi-4-team-sonnet-3 | orch | 5 | 10277 | 2310 | 4 | 90 | 4005 | 1169: [result from small-dev] For siblings: -  | 0 | 3s | mixed: output + tool result + message |
| multi-4-team/sonnet-3 | multi-4-team-sonnet-3 | orch | 10 | 15100 | 2802 | 4 | 92 | 6311 | 0 | 0 | 2s | long tool result |
| multi-4-team/sonnet-3 | small-dev | work | 2 | 7430 | 2655 | 2 | 2648 | 2 | 0 | 0 | 17s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | multi-8-team-sonnet-3 | orch | 2 | 8691 | 2034 | 2 | 1807 | 315 | 0 | 0 | 19s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | multi-8-team-sonnet-3 | orch | 10 | 16565 | 3294 | 4 | 194 | 7216 | 0 | 0 | 4s | long tool result |
| multi-8-team/sonnet-3 | w1 | work | 3 | 7673 | 5254 | 2 | 5204 | 86 | 0 | 0 | 29s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | w1 | work | 5 | 13092 | 6829 | 2 | 5935 | 1709 | 0 | 0 | 29s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | w2 | work | 2 | 7685 | 4478 | 2 | 4428 | 86 | 0 | 0 | 24s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | w2 | work | 4 | 12467 | 5991 | 2 | 5108 | 1688 | 0 | 0 | 24s | own output of previous call (tool input such as a Write) |
| multi-8-team/sonnet-3 | w3 | work | 2 | 7760 | 2487 | 2 | 2430 | 112 | 0 | 0 | 15s | own output of previous call (tool input such as a Write) |
| fixit-live/sonnet-1 | fixit-live-sonnet-1 | orch | 3 | 7542 | 3527 | 2 | 256 | 6738 | 0 | 0 | 2s | long tool result |
| fixit-live/sonnet-1 | js-fixer | work | 2 | 7462 | 2030 | 2 | 171 | 4072 | 0 | 0 | 2s | long tool result |
| fixit/sonnet-1 | fixer | work | 3 | 9049 | 2363 | 2 | 1126 | 2791 | 0 | 0 | 10s | mixed: output + tool result + message |
| fixit/sonnet-1 | fixer | work | 8 | 14492 | 2149 | 2 | 1172 | 352 | 0 | 0 | 7s | mixed: output + tool result + message |
| fixit-live/sonnet-2 | css-fixer-2 | work | 3 | 9173 | 4238 | 2 | 956 | 6058 | 0 | 0 | 7s | mixed: output + tool result + message |
| fixit-live/sonnet-2 | fixit-live-sonnet-2 | orch | 3 | 7534 | 3527 | 2 | 256 | 6738 | 0 | 0 | 5s | long tool result |
| fixit-live/sonnet-2 | js-fixer-2 | work | 3 | 9202 | 3876 | 2 | 805 | 5601 | 0 | 0 | 6s | mixed: output + tool result + message |
| fixit-live/sonnet-3 | css-fixer-3 | work | 2 | 7586 | 2673 | 2 | 109 | 5667 | 0 | 0 | 6s | long tool result |
| fixit-live/sonnet-3 | fixit-live-sonnet-3 | orch | 3 | 7542 | 3527 | 2 | 256 | 6738 | 0 | 0 | 4s | long tool result |
| fixit-live/sonnet-3 | js-fixer-3 | work | 2 | 7491 | 2002 | 2 | 179 | 4037 | 0 | 0 | 4s | long tool result |
| fixit-live/sonnet-3 | js-fixer-3 | work | 3 | 9493 | 4598 | 2 | 784 | 6475 | 0 | 0 | 9s | mixed: output + tool result + message |
| fixit/sonnet-3 | reviewer-3 | work | 2 | 7269 | 2090 | 2 | 250 | 3921 | 0 | 0 | 5s | long tool result |
| fixit/sonnet-2 | reviewer-2 | work | 2 | 7327 | 3242 | 2 | 272 | 6507 | 0 | 0 | 5s | long tool result |
| fixit-live/sonnet-4 | css-fixer-4 | work | 2 | 7560 | 3527 | 2 | 256 | 6738 | 0 | 0 | 4s | long tool result |
| fixit-live/sonnet-4 | fixit-live-sonnet-4 | orch | 3 | 7526 | 3527 | 2 | 256 | 6738 | 0 | 0 | 9s | long tool result |
| fixit-live/sonnet-4 | js-reviewer | work | 2 | 7405 | 2030 | 2 | 171 | 4072 | 0 | 0 | 4s | long tool result |
| fixit/sonnet-5 | reviewer-4 | work | 2 | 7336 | 13092 | 2 | 94 | 27911 | 0 | 0 | 4s | long tool result |
| fixit/sonnet-5 | reviewer-4 | work | 5 | 23667 | 4388 | 2 | 214 | 9962 | 0 | 0 | 5s | long tool result |
| fixit/sonnet-5 | reviewer-4 | work | 6 | 28055 | 2124 | 2 | 1598 | 902 | 0 | 0 | 13s | own output of previous call (tool input such as a Write) |
| fixit-live/sonnet-5 | css-fixer-5 | work | 3 | 9172 | 6550 | 2 | 1102 | 10312 | 0 | 0 | 11s | mixed: output + tool result + message |
| fixit-live/sonnet-5 | fixit-live-sonnet-5 | orch | 3 | 7387 | 3527 | 2 | 256 | 6738 | 0 | 0 | 4s | long tool result |
| fixit-live/sonnet-5 | js-fixer-4 | work | 2 | 7567 | 2030 | 2 | 171 | 4072 | 0 | 0 | 4s | long tool result |

| run | orch big-write tok | orch big-write USD | worker big-write tok | worker big-write USD | real-miss tokens (all agents) |
|---|---|---|---|---|---|
| multi-2-team/sonnet-1 | 2722 | 0.0109 | 5759 | 0.0144 | 0 |
| multi-4-team/sonnet-1 | 2254 | 0.0090 | 10160 | 0.0254 | 0 |
| multi-2-team/sonnet-2 | 2530 | 0.0101 | 7186 | 0.0180 | 0 |
| multi-8-team/sonnet-1 | 0 | 0.0000 | 23863 | 0.0597 | 0 |
| multi-4-team/sonnet-2 | 0 | 0.0000 | 16425 | 0.0411 | 0 |
| multi-2-team/sonnet-3 | 2390 | 0.0096 | 3788 | 0.0095 | 0 |
| multi-8-team/sonnet-2 | 4715 | 0.0189 | 25326 | 0.0633 | 0 |
| multi-4-team/sonnet-3 | 5112 | 0.0204 | 12707 | 0.0318 | 0 |
| multi-8-team/sonnet-3 | 5328 | 0.0213 | 25039 | 0.0626 | 0 |
| fixit-live/sonnet-1 | 3527 | 0.0141 | 2030 | 0.0051 | 0 |
| fixit/sonnet-1 | 0 | 0.0000 | 4512 | 0.0113 | 0 |
| fixit-live/sonnet-2 | 3527 | 0.0141 | 8114 | 0.0203 | 0 |
| fixit-live/sonnet-3 | 3527 | 0.0141 | 9273 | 0.0232 | 0 |
| fixit/sonnet-3 | 0 | 0.0000 | 2090 | 0.0052 | 0 |
| fixit/sonnet-2 | 0 | 0.0000 | 3242 | 0.0081 | 0 |
| fixit-live/sonnet-4 | 3527 | 0.0141 | 5557 | 0.0139 | 0 |
| fixit/sonnet-4 | 0 | 0.0000 | 0 | 0.0000 | 0 |
| fixit/sonnet-5 | 0 | 0.0000 | 19604 | 0.0490 | 0 |
| fixit-live/sonnet-5 | 3527 | 0.0141 | 8580 | 0.0215 | 0 |

Big-write tokens by cause, all runs: own output of previous call: 136484; long tool result: 73373; mixed: output + tool result + message: 26084

All later calls: writes 426548 tokens, of which rewrites of content already cached in the same process: 750 tokens

Real misses (a read below the previous call's read + write): **0 tokens in every run**. Big writes are new content, so they are work, not cache overhead; the only part of them that is overhead is the orchestrator paying the 1h price on them (section 5).

## 5. Cache TTL

| scenario | role | agents | lifetime median (min) | lifetime max (min) | gaps between requests: median (s) | max gap (s) | gaps > 5 min |
|---|---|---|---|---|---|---|---|
| multi-2-team | orchestrator | 3 | 0.8 | 1.0 | 3 | 21 | 0 |
| multi-2-team | worker | 6 | 0.4 | 0.7 | 12 | 21 | 0 |
| multi-4-team | orchestrator | 3 | 1.2 | 1.4 | 5 | 44 | 0 |
| multi-4-team | worker | 8 | 0.6 | 1.1 | 16 | 25 | 0 |
| multi-8-team | orchestrator | 3 | 1.6 | 1.7 | 4 | 40 | 0 |
| multi-8-team | worker | 9 | 1.0 | 1.3 | 6 | 29 | 0 |
| fixit | orchestrator | 5 | 2.0 | 4.9 | 4 | 160 | 0 |
| fixit | worker | 8 | 0.6 | 3.1 | 6 | 93 | 0 |
| fixit-live | orchestrator | 5 | 1.4 | 2.0 | 6 | 64 | 0 |
| fixit-live | worker | 10 | 0.6 | 1.3 | 6 | 14 | 0 |

| scenario | runs | orch write tok/run | USD at 1h (actual) | USD at 5m | saving/run | extra rewrites at 5m (gaps > 5 min) |
|---|---|---|---|---|---|---|
| multi-2-team | 3 | 6280 | 0.0251 | 0.0157 | 0.0094 | 0 |
| multi-4-team | 3 | 7524 | 0.0301 | 0.0188 | 0.0113 | 0 |
| multi-8-team | 3 | 9816 | 0.0393 | 0.0245 | 0.0147 | 0 |
| fixit | 5 | 6755 | 0.0270 | 0.0169 | 0.0101 | 0 |
| fixit-live | 5 | 8263 | 0.0331 | 0.0207 | 0.0124 | 0 |

- Workers live 0.4-1.0 min (median per scenario), at most 3.1 min (reviewer-2); the longest gap between two worker requests is 93 s. The 5m TTL never expired inside a worker.
- Orchestrators live 0.8-2.0 min (max 4.9); the longest gap between two orchestrator requests is 160 s (fixit), 44 s in multi-4-team. **No orchestrator gap exceeded 5 minutes**, so at 5m these runs would have paid zero re-writes and saved 37.5% of the orchestrator's write cost: $0.0113 per multi-4-team run (4.0% of $0.281), $0.0147 per multi-8-team run (3.1%).
- The other side: one gap over 5 minutes re-writes the whole context at 5m (12K context x (2.5 - 0.2)/M = $0.028, more than two runs' saving), and the orchestrator's 6.7K fixed prefix is shared across tasks only while it stays warm: a user who starts tasks 10-50 minutes apart reads it at 1h ($0.0013) but rewrites it at 5m ($0.017). Verdict: for back-to-back eval runs 5m is cheaper; for interactive use 1h is right unless the worker phase and the user's next task come within 5 minutes. A middle option is 5m for the orchestrator only while it has workers running (the gaps there were all under 3 minutes); that needs a CLI restart to change the env, so it is not free.

## 6. Price buckets

| scenario | runs | USD/run (CLI) | (a) first-call writes | (b) first-call reads | (c) later writes | (d) later reads | of which re-read of the fixed prefix | (e) output | uncached input |
|---|---|---|---|---|---|---|---|---|---|
| multi-2-team | 3 | $0.1638 | $0.0062 (4%) | $0.0040 (2%) | $0.0416 (25%) | $0.0224 (14%) | $0.0161 (10%) | $0.0895 (55%) | $0.0001 (0%) |
| multi-4-team | 3 | $0.2814 | $0.0109 (4%) | $0.0048 (2%) | $0.0632 (22%) | $0.0327 (12%) | $0.0201 (7%) | $0.1697 (60%) | $0.0001 (0%) |
| multi-8-team | 3 | $0.4758 | $0.0128 (3%) | $0.0054 (1%) | $0.1044 (22%) | $0.0529 (11%) | $0.0282 (6%) | $0.3002 (63%) | $0.0001 (0%) |
| fixit | 5 | $0.1801 | $0.0041 (2%) | $0.0035 (2%) | $0.0565 (31%) | $0.0430 (24%) | $0.0241 (13%) | $0.0730 (41%) | $0.0001 (0%) |
| fixit-live | 5 | $0.2390 | $0.0070 (3%) | $0.0039 (2%) | $0.0729 (30%) | $0.0502 (21%) | $0.0271 (11%) | $0.1050 (44%) | $0.0001 (0%) |

By role, per run:

| scenario | role | agents/run | calls/agent | (a) | (b) | (c) | (d) | of which prefix re-read | (e) |
|---|---|---|---|---|---|---|---|---|---|
| multi-2-team | orchestrator | 1.0 | 9.3 | $0.0009 | $0.0015 | $0.0242 | $0.0162 | $0.0112 | $0.0163 |
| multi-2-team | worker | 2.0 | 2.8 | $0.0053 | $0.0026 | $0.0174 | $0.0062 | $0.0049 | $0.0732 |
| multi-4-team | orchestrator | 1.0 | 9.3 | $0.0022 | $0.0015 | $0.0279 | $0.0186 | $0.0112 | $0.0219 |
| multi-4-team | worker | 2.7 | 3.5 | $0.0087 | $0.0033 | $0.0353 | $0.0141 | $0.0089 | $0.1478 |
| multi-8-team | orchestrator | 1.0 | 10.3 | $0.0032 | $0.0016 | $0.0360 | $0.0245 | $0.0125 | $0.0281 |
| multi-8-team | worker | 3.0 | 4.9 | $0.0095 | $0.0038 | $0.0684 | $0.0284 | $0.0156 | $0.2721 |
| fixit | orchestrator | 1.0 | 12.0 | $0.0009 | $0.0014 | $0.0261 | $0.0251 | $0.0148 | $0.0242 |
| fixit | worker | 1.6 | 5.4 | $0.0032 | $0.0021 | $0.0304 | $0.0179 | $0.0094 | $0.0488 |
| fixit-live | orchestrator | 1.0 | 8.8 | $0.0009 | $0.0014 | $0.0322 | $0.0181 | $0.0105 | $0.0268 |
| fixit-live | worker | 2.0 | 7.2 | $0.0061 | $0.0025 | $0.0407 | $0.0320 | $0.0166 | $0.0781 |

(a) first-call writes, (b) first-call reads, (c) writes after the first call, (d) reads after the first call, "of which re-read of the fixed prefix" = the first 6,705 (worker) / 6,709 (orchestrator) tokens of every later read, (e) output. Shares are of the CLI's USD.

Multi-4-team: (a) 3.9%, (b) 1.7%, (c) 22.5%, (d) 11.6% (fixed prefix re-read 7.1%), (e) 60.3%. Multi-8-team: (a) 2.7%, (b) 1.1%, (c) 21.9%, (d) 11.1% (fixed prefix re-read 5.9%), (e) 63.1%. All fixed-prefix reads together (b + re-read) are $0.025 per multi-4-team run (8.9%) and $0.034 per multi-8-team run (7.1%).

- multi-4-team: worker calls/run 9.3, orch calls/run 9.3, workers whose first call rewrote the 971-token note block 1.33/run, worker first-call writes 3482 tok/run, orch first-call write 561 tok/run, orch writes 7524 tok/run, orch output 2186 (spawn calls 1227)
- multi-8-team: worker calls/run 14.7, orch calls/run 10.3, workers whose first call rewrote the 971-token note block 1.00/run, worker first-call writes 3805 tok/run, orch first-call write 811 tok/run, orch writes 9816 tok/run, orch output 2809 (spawn calls 1774)

## 7. Overhead items, per multi-4-team run (average of 3 runs, $0.2814 a run), most expensive first

| # | item | tokens per run | USD per run | share | where it comes from |
|---|---|---|---|---|---|
| 1 | Fixed prefix (6.7K tokens) read on every call: 18.6 calls a run (orchestrator 9.3, 2.7 workers x 3.5), of which 14.9 after the first call | ~100K read tokens on later calls + ~24K on first calls | $0.0201 later + $0.0048 first calls = **$0.0249** | 8.9% | tools + system prompt, cached but re-sent per request; split below in 1a-1d |
| 1a | ... built-in tool schemas (worker 8 tools ~3.6K, orchestrator 4 tools ~2.3K) | ~54% / 35% of each prefix | **~$0.011** | 4.0% | `--tools` (LEAN_TOOLS / COORDINATOR_TOOLS, launch.ts:38,44) |
| 1b | ... Claude Code default system prompt (~2.9K per agent) | ~43% | **~$0.011** | 3.8% | `--append-system-prompt` keeps the default prompt (lean mode); ultra (`--system-prompt`) would drop it |
| 1c | ... console MCP schemas (orchestrator 7 tools ~0.53K, worker 2 ~0.13K) | | ~$0.0013 | 0.5% | console-mcp/src/server.ts |
| 1d | ... console prompt text (playbook + protocol note ~0.4K, worker note ~0.08K) | | ~$0.0011 | 0.4% | roles.ts ORCHESTRATOR_PLAYBOOK, protocol.ts PROTOCOL_NOTE, subagent.ts note |
| 2 | Orchestrator writes at the 1h price instead of 5m (7,524 written tokens a run x $1.5/M) | 7,524 | **$0.0113** | 4.0% | setting `orchestratorCacheTtl` = 1h (no `CLAUDE_CODE_PROMPT_CACHE_TTL`); 0 gaps > 5 min in these runs |
| 3 | Worker first-call writes | 3,482 | **$0.0087** | 3.1% | per worker: the brief + env block (2,191 tokens, $0.0055) and, for the first worker of each orchestrator, the 971-token name-keyed system block (1.33 x 971 = 1,291 tokens, $0.0032) |
| 3a | ... of which the parent's name in the worker note (re-writes 971 tokens per orchestrator; the second worker also misses when spawned within ~3 s) | 1,291 | $0.0032 | 1.1% | subagent.ts:72-74 `You are a worker for ${boss}` / `That reply goes to ${boss}`; a fixed word ("your orchestrator") would make the block one cache entry for every worker |
| 4 | Unused worker tools re-read (WebSearch, WebFetch, Grep, board, request; ~1.2K tokens of the worker prefix, 0 calls in 41 workers) | ~11K read | $0.0022 (+$0.003 once when cold) | 0.8% | LEAN_TOOLS adds WebSearch, WebFetch; the console MCP gives workers board, request |
| 5 | Orchestrator first-call write (env block with the run's cwd, 226 tokens, plus the new scenario prompt on the first run of a scenario) | 561 | $0.0022 | 0.8% | `--exclude-dynamic-system-prompt-sections` moves cwd/env into the first message; the cwd differs per run, so it is written every run (in real use the project cwd is constant) |
| 6 | Unused orchestrator tools (handoff_note, request: 0 calls in 19) | ~0.15K x 9.3 calls | $0.0003 | 0.1% | console-mcp tool list for top-level agents |
| - | Not overhead, for scale: output $0.1697 (60%), writes of new content after the first call $0.0632 (22%: own `Write` outputs and long tool results), reads of the growing conversation beyond the fixed prefix $0.0126 (4.5%) | | | | |

Not counted above (one-off, outside these warm runs): a cold worker prefix costs about $0.019 (7.4K tokens at 5m, seen in folder 170345) and a cold orchestrator prefix about $0.03 (7.5K at 1h).
