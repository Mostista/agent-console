## Per run
| run | pass | hidden | req | input-side | uncached | output | thinking | list $ | dur s | tool calls | ran tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| c1-inventory H-lean-sa-5m r1 | PASS | 10/10 | 6 | 100.0K | 9.9K | 4.7K | 879 | $0.004 | 22 | 9 | y |
| c1-inventory H-lean-sa-5m r2 | PASS | 10/10 | 5 | 88.3K | 11.1K | 6.2K | 2.5K | $0.005 | 28 | 10 | y |
| c1-inventory H-lean-sa-5m r3 | PASS | 10/10 | 5 | 88.9K | 12.0K | 5.7K | 1.4K | $0.005 | 24 | 12 | y |
| c1-inventory H-lean-sa-5m r4 | PASS | 10/10 | 5 | 83.9K | 10.7K | 5.8K | 1.5K | $0.005 | 25 | 10 | y |
| c1-inventory S-lean-med r1 | PASS | 10/10 | 3 | 24.9K | 4.6K | 1.4K | 237 | $0.035 | 18 | 2 | y |
| c1-inventory S-lean-med r2 | PASS | 10/10 | 5 | 47.1K | 6.0K | 2.2K | 199 | $0.050 | 27 | 4 | y |
| c1-inventory S-lean-med r3 | PASS | 10/10 | 3 | 24.9K | 4.3K | 1.6K | 164 | $0.035 | 23 | 2 | y |
| c1-inventory S-lean-med r4 | PASS | 10/10 | 5 | 46.9K | 5.4K | 2.3K | 191 | $0.048 | 24 | 4 | y |
| c2-router H-lean-sa-5m r1 | PASS | 13/13 | 15 | 515.6K | 33.9K | 29.3K | 21.5K | $0.024 | 130 | 14 | y |
| c2-router H-lean-sa-5m r2 | PASS | 13/13 | 7 | 161.3K | 23.0K | 19.7K | 14.3K | $0.014 | 91 | 6 | y |
| c2-router H-lean-sa-5m r3 | PASS | 13/13 | 11 | 371.0K | 33.8K | 29.4K | 23.2K | $0.022 | 131 | 12 | y |
| c2-router H-lean-sa-5m r4 | PASS | 13/13 | 12 | 341.0K | 28.9K | 24.1K | 16.3K | $0.019 | 108 | 14 | y |
| c2-router S-lean-med r1 | PASS | 13/13 | 5 | 51.6K | 9.7K | 4.8K | 1.8K | $0.091 | 44 | 4 | y |
| c2-router S-lean-med r2 | PASS | 13/13 | 7 | 79.9K | 9.7K | 6.8K | 2.5K | $0.114 | 59 | 10 | y |
| c2-router S-lean-med r3 | PASS | 13/13 | 8 | 97.7K | 10.2K | 7.5K | 2.9K | $0.124 | 63 | 11 | y |
| c2-router S-lean-med r4 | PASS | 13/13 | 8 | 89.1K | 8.5K | 6.1K | 2.3K | $0.103 | 70 | 8 | y |

## By config (all tasks pooled)
| config | runs | pass | mean hidden frac | input-side | uncached | output | list $ / run | dur s |
|---|---|---|---|---|---|---|---|---|
| H-lean-sa-5m | 8 | 8/8 | 1.000 | 218.7K ±167.2K | 20.4K ±10.7K | 15.6K ±11.2K | $0.012 ±$0.008 | 70 |
| S-lean-med | 8 | 8/8 | 1.000 | 57.8K ±28.0K | 7.3K ±2.5K | 4.1K ±2.5K | $0.075 ±$0.037 | 41 |

## Relative to S-lean-med (ratio of per-task means, averaged over shared tasks)
| config | shared tasks | input-side x | uncached x | output x | list $ x | pass | base pass |
|---|---|---|---|---|---|---|---|
| H-lean-sa-5m | 2 | 3.44 | 2.64 | 3.54 | 0.15 | 8/8 | 8/8 |
