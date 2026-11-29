## Benchmark of curly-message-python

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 1.0.1 | |
|---|---|--:|---|
| dist/*.whl | size | 83,150 B |  |
| installed curly_message_parser/ | size | 203,812 B |  |
| host conversions: resolving five catalogue messages | count | 9 |  |
| host conversions: one value named 100 times | count | 1 |  |
| tails started: resolving five catalogue messages | count | 5 |  |
| text trees built: resolving five catalogue messages | count | 1 |  |
| str.join calls: 100 000 characters under 10 000 inline defaults | count | 1 |  |
| props entries enumerated: 100 selections over wrapper props of 1 000 entries | count | 1,000 |  |
| frames on the stack: one more read in progress | count | 3 |  |
| registry entries read: a flat message, with 1 000 host modifiers registered | count | 0 |  |
| props texts converted: 100 numbers and 100 plurals over call props | count | 4 |  |
| resolve: five catalogue messages ×20 | time | 4.02 ms (4.01 ms–4.04 ms) |  |
| resolve: a message with no placeholder ×1000 | time | 235 µs (228 µs–246 µs) |  |
| resolve: a flat message ×200 | time | 715 µs (685 µs–723 µs) |  |
| resolve: a selection ×100 | time | 630 µs (619 µs–658 µs) |  |
| resolve: selections holding placeholders ×100 | time | 666 µs (635 µs–671 µs) |  |
| resolve: a selection of 8 options, matched by its last ×100 | time | 521 µs (515 µs–531 µs) |  |
| resolve: a selection that matches no option ×100 | time | 657 µs (648 µs–674 µs) |  |
| resolve: 20 placeholders, half of them selections ×20 | time | 644 µs (628 µs–665 µs) |  |
| resolve: 1 000 distinct messages, each once, on a new parser | time | 14.5 ms (14.4 ms–14.7 ms) |  |
| resolve: a flat message, with host modifiers registered ×200 | time | 709 µs (688 µs–718 µs) |  |
| resolve: a flat message, with 1 000 host modifiers registered ×200 | time | 706 µs (692 µs–721 µs) |  |
| resolve: a list of 1 000 distinct leaves ×5 | time | 1.65 ms (1.64 ms–1.68 ms) |  |
| resolve: 5 000 placeholders | time | 16.9 ms (16.8 ms–17 ms) |  |
| resolve: nested 10 000 levels | time | 6.76 ms (6.71 ms–6.81 ms) |  |
| resolve: inline defaults nested 10 000 levels | time | 67.9 ms (67.1 ms–68.4 ms) |  |
| resolve: 100 000 characters under 10 000 inline defaults | time | 86.8 ms (85.8 ms–87.5 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 2.24 ms (2.22 ms–2.29 ms) |  |
| resolve: a key with 10 000 blanks inside | time | 1.9 ms (1.89 ms–1.91 ms) |  |
| resolve: 1 000 placeholders that never close ×5 | time | 3.51 ms (3.39 ms–3.63 ms) |  |
| resolve: 5 000 options | time | 5.5 ms (5.46 ms–5.53 ms) |  |
| resolve: an option key of 50 000 characters | time | 9.77 ms (8.74 ms–9.99 ms) |  |
| resolve: wrapper props of 5 000 entries | time | 682 µs (652 µs–694 µs) |  |
| resolve: 1 000 selections over wrapper props of 1 000 entries | time | 5.73 ms (5.7 ms–5.75 ms) |  |
| resolve: 1 000 host modifiers over wrapper props of 1 000 entries | time | 7.46 ms (7.41 ms–7.5 ms) |  |
| resolve: 200 wrappers that configure a host modifier over props of 1 000 entries | time | 2.18 ms (2.16 ms–2.23 ms) |  |
| resolve: a host modifier ×200 | time | 1.36 ms (1.33 ms–1.39 ms) |  |
| resolve: kept options read one inside another, to the reentry bound ×10 | time | 1.25 ms (1.23 ms–1.3 ms) |  |
| resolve: a number ×50 | time | 1.02 ms (1.01 ms–1.05 ms) |  |
| resolve: a plural ×50 | time | 1.31 ms (1.29 ms–1.32 ms) |  |
| resolve: 100 numbers and 100 plurals over call props ×5 | time | 19.6 ms (19.5 ms–19.8 ms) |  |
| resolve: an ago at a tag with extensions ×50 | time | 1.95 ms (1.78 ms–1.98 ms) |  |
| resolve: a date ×50 | time | 1.98 ms (1.95 ms–2 ms) |  |
| resolve: a date named in its zone ×50 | time | 2.83 ms (2.78 ms–3 ms) |  |
| cst: five catalogue messages ×20 | time | 1.86 ms (1.85 ms–1.87 ms) |  |
| cst: 5 000 placeholders | time | 16.7 ms (16.5 ms–16.9 ms) |  |
| cst: nested 250 levels | time | 1.36 ms (1.31 ms–1.41 ms) |  |
| import curly_message_parser, in a fresh interpreter | time | 24.3 ms (24.2 ms–24.6 ms) |  |
| first Intl call, in a fresh interpreter | time | 63 ms (62.6 ms–63.5 ms) |  |

Passed; nothing was compared.
