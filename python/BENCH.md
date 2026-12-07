## Benchmark of curly-message-python

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 2.1.0 | |
|---|---|--:|---|
| dist/*.whl | size | 89,516 B |  |
| installed curly_message_parser/ | size | 222,314 B |  |
| host conversions: resolving five catalogue messages | count | 9 |  |
| host conversions: one value named 100 times | count | 1 |  |
| tails started: resolving five catalogue messages | count | 5 |  |
| text trees built: resolving five catalogue messages | count | 1 |  |
| str.join calls: 100 000 characters under 10 000 inline defaults | count | 1 |  |
| props entries enumerated: 100 selections over wrapper props of 1 000 entries | count | 1,000 |  |
| frames on the stack: one more read in progress | count | 3 |  |
| registry entries read: a flat message, with 1 000 host modifiers registered | count | 0 |  |
| props texts converted: 100 numbers and 100 plurals over call props | count | 4 |  |
| typical messages of the set left unkept, each admitted | count | 0 |  |
| resolve: five catalogue messages ×20 | time | 2.94 ms (2.91 ms–3.05 ms) |  |
| resolve: a message with no placeholder ×1000 | time | 360 µs (344 µs–364 µs) |  |
| resolve: a flat message ×200 | time | 942 µs (897 µs–951 µs) |  |
| resolve: a selection ×100 | time | 762 µs (750 µs–838 µs) |  |
| resolve: selections holding placeholders ×100 | time | 794 µs (774 µs–814 µs) |  |
| resolve: a selection of 8 options, matched by its last ×100 | time | 698 µs (645 µs–717 µs) |  |
| resolve: a selection that matches no option ×100 | time | 820 µs (800 µs–891 µs) |  |
| resolve: 20 placeholders, half of them selections ×20 | time | 927 µs (858 µs–933 µs) |  |
| resolve: 1 000 distinct messages, each once, on a new parser | time | 22.3 ms (22.2 ms–22.5 ms) |  |
| resolve: a flat message, with host modifiers registered ×200 | time | 926 µs (908 µs–958 µs) |  |
| resolve: a flat message, with 1 000 host modifiers registered ×200 | time | 927 µs (901 µs–949 µs) |  |
| resolve: a list of 1 000 distinct leaves ×5 | time | 2.2 ms (2.19 ms–2.21 ms) |  |
| resolve: 5 000 placeholders | time | 21.2 ms (21.1 ms–21.4 ms) |  |
| resolve: nested 10 000 levels | time | 8.93 ms (8.72 ms–9.05 ms) |  |
| resolve: inline defaults nested 10 000 levels | time | 87.7 ms (86.4 ms–89.7 ms) |  |
| resolve: 100 000 characters under 10 000 inline defaults | time | 111 ms (111 ms–114 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 2.68 ms (2.67 ms–2.69 ms) |  |
| resolve: a key with 10 000 blanks inside | time | 2.28 ms (2.27 ms–2.3 ms) |  |
| resolve: 1 000 placeholders that never close ×5 | time | 4.58 ms (4.54 ms–4.68 ms) |  |
| resolve: 5 000 options | time | 7.11 ms (7.02 ms–7.17 ms) |  |
| resolve: an option key of 50 000 characters | time | 11.6 ms (11.5 ms–11.8 ms) |  |
| resolve: wrapper props of 5 000 entries | time | 878 µs (872 µs–885 µs) |  |
| resolve: 1 000 selections over wrapper props of 1 000 entries | time | 7.64 ms (7.62 ms–7.7 ms) |  |
| resolve: 1 000 host modifiers over wrapper props of 1 000 entries | time | 11.2 ms (11 ms–11.3 ms) |  |
| resolve: 200 wrappers that configure a host modifier over props of 1 000 entries | time | 3.64 ms (3.62 ms–3.77 ms) |  |
| resolve: a host modifier ×200 | time | 1.68 ms (1.61 ms–1.71 ms) |  |
| resolve: kept options read one inside another, to the reentry bound ×10 | time | 1.78 ms (1.76 ms–1.78 ms) |  |
| resolve: a number ×50 | time | 956 µs (940 µs–1.01 ms) |  |
| resolve: a plural ×50 | time | 1.07 ms (1.02 ms–1.12 ms) |  |
| resolve: a number that is rounded ×50 | time | 1.39 ms (1.36 ms–1.43 ms) |  |
| resolve: a plural of a number that is rounded ×50 | time | 1.48 ms (1.47 ms–1.53 ms) |  |
| resolve: 100 numbers and 100 plurals over call props ×5 | time | 24.5 ms (24.3 ms–24.6 ms) |  |
| resolve: an ago at a tag with extensions ×50 | time | 2.35 ms (2.32 ms–2.39 ms) |  |
| resolve: a date ×50 | time | 1.6 ms (1.55 ms–1.62 ms) |  |
| resolve: a date named in its zone ×50 | time | 4.07 ms (4.01 ms–4.15 ms) |  |
| resolve: a number, a plural and a date over the parser's defaults ×50 | time | 6.47 ms (6.39 ms–6.48 ms) |  |
| create_parser: defaults for a number and a date ×200 | time | 849 µs (842 µs–875 µs) |  |
| create_parser: defaults for a number and a date, then a number ×50 | time | 2.43 ms (2.42 ms–2.47 ms) |  |
| resolve: the 10 000 typical messages of the set, once each, kept | time | 204 ms (204 ms–206 ms) |  |
| cst: five catalogue messages ×20 | time | 2.66 ms (2.63 ms–2.68 ms) |  |
| cst: 5 000 placeholders | time | 22.3 ms (21.7 ms–22.6 ms) |  |
| cst: nested 250 levels | time | 1.85 ms (1.84 ms–1.96 ms) |  |
| import curly_message_parser, in a fresh interpreter | time | 31.6 ms (31.5 ms–31.7 ms) |  |
| first Intl call, in a fresh interpreter | time | 83.1 ms (82.1 ms–83.4 ms) |  |

Passed; nothing was compared.
