## Benchmark of curly-message-python

Node v24.22.3, linux x64. A time is per run: the median of 20 samples, and the range of the samples without their fastest and slowest quarter.

| Row | Kind | 2.0.0 | |
|---|---|--:|---|
| dist/*.whl | size | 89,044 B |  |
| installed curly_message_parser/ | size | 222,067 B |  |
| host conversions: resolving five catalogue messages | count | 9 |  |
| host conversions: one value named 100 times | count | 1 |  |
| tails started: resolving five catalogue messages | count | 5 |  |
| text trees built: resolving five catalogue messages | count | 1 |  |
| str.join calls: 100 000 characters under 10 000 inline defaults | count | 1 |  |
| props entries enumerated: 100 selections over wrapper props of 1 000 entries | count | 1,000 |  |
| frames on the stack: one more read in progress | count | 3 |  |
| registry entries read: a flat message, with 1 000 host modifiers registered | count | 0 |  |
| props texts converted: 100 numbers and 100 plurals over call props | count | 4 |  |
| resolve: five catalogue messages ×20 | time | 2.43 ms (2.43 ms–2.44 ms) |  |
| resolve: a message with no placeholder ×1000 | time | 260 µs (249 µs–263 µs) |  |
| resolve: a flat message ×200 | time | 694 µs (681 µs–711 µs) |  |
| resolve: a selection ×100 | time | 574 µs (556 µs–596 µs) |  |
| resolve: selections holding placeholders ×100 | time | 581 µs (569 µs–589 µs) |  |
| resolve: a selection of 8 options, matched by its last ×100 | time | 490 µs (485 µs–511 µs) |  |
| resolve: a selection that matches no option ×100 | time | 622 µs (604 µs–629 µs) |  |
| resolve: 20 placeholders, half of them selections ×20 | time | 648 µs (640 µs–666 µs) |  |
| resolve: 1 000 distinct messages, each once, on a new parser | time | 15.3 ms (15.1 ms–15.4 ms) |  |
| resolve: a flat message, with host modifiers registered ×200 | time | 720 µs (701 µs–740 µs) |  |
| resolve: a flat message, with 1 000 host modifiers registered ×200 | time | 704 µs (690 µs–722 µs) |  |
| resolve: a list of 1 000 distinct leaves ×5 | time | 1.61 ms (1.58 ms–1.62 ms) |  |
| resolve: 5 000 placeholders | time | 17.1 ms (17 ms–17.3 ms) |  |
| resolve: nested 10 000 levels | time | 7.05 ms (7.02 ms–7.09 ms) |  |
| resolve: inline defaults nested 10 000 levels | time | 68.4 ms (67.8 ms–69.1 ms) |  |
| resolve: 100 000 characters under 10 000 inline defaults | time | 86.2 ms (85.4 ms–87.2 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 2.07 ms (2.05 ms–2.08 ms) |  |
| resolve: a key with 10 000 blanks inside | time | 1.75 ms (1.74 ms–1.75 ms) |  |
| resolve: 1 000 placeholders that never close ×5 | time | 3.6 ms (3.58 ms–3.62 ms) |  |
| resolve: 5 000 options | time | 5.46 ms (5.41 ms–5.5 ms) |  |
| resolve: an option key of 50 000 characters | time | 8.8 ms (8.75 ms–9.05 ms) |  |
| resolve: wrapper props of 5 000 entries | time | 707 µs (675 µs–716 µs) |  |
| resolve: 1 000 selections over wrapper props of 1 000 entries | time | 5.79 ms (5.76 ms–5.82 ms) |  |
| resolve: 1 000 host modifiers over wrapper props of 1 000 entries | time | 7.8 ms (7.75 ms–7.88 ms) |  |
| resolve: 200 wrappers that configure a host modifier over props of 1 000 entries | time | 2.36 ms (2.35 ms–2.39 ms) |  |
| resolve: a host modifier ×200 | time | 1.23 ms (1.21 ms–1.25 ms) |  |
| resolve: kept options read one inside another, to the reentry bound ×10 | time | 1.37 ms (1.36 ms–1.4 ms) |  |
| resolve: a number ×50 | time | 636 µs (612 µs–641 µs) |  |
| resolve: a plural ×50 | time | 743 µs (718 µs–754 µs) |  |
| resolve: a number that is rounded ×50 | time | 1.06 ms (1.05 ms–1.09 ms) |  |
| resolve: a plural of a number that is rounded ×50 | time | 1.16 ms (1.14 ms–1.19 ms) |  |
| resolve: 100 numbers and 100 plurals over call props ×5 | time | 20.2 ms (20.2 ms–20.4 ms) |  |
| resolve: an ago at a tag with extensions ×50 | time | 2.02 ms (2.01 ms–2.04 ms) |  |
| resolve: a date ×50 | time | 1.12 ms (1.11 ms–1.13 ms) |  |
| resolve: a date named in its zone ×50 | time | 3.32 ms (3.3 ms–3.35 ms) |  |
| resolve: a number, a plural and a date over the parser's defaults ×50 | time | 5.57 ms (5.44 ms–5.62 ms) |  |
| create_parser: defaults for a number and a date ×200 | time | 679 µs (669 µs–703 µs) |  |
| create_parser: defaults for a number and a date, then a number ×50 | time | 2.2 ms (2.18 ms–2.23 ms) |  |
| cst: five catalogue messages ×20 | time | 2 ms (1.99 ms–2.01 ms) |  |
| cst: 5 000 placeholders | time | 18.4 ms (18.3 ms–18.8 ms) |  |
| cst: nested 250 levels | time | 1.5 ms (1.45 ms–1.54 ms) |  |
| import curly_message_parser, in a fresh interpreter | time | 28.5 ms (28.1 ms–28.6 ms) |  |
| first Intl call, in a fresh interpreter | time | 74 ms (73.4 ms–74.5 ms) |  |

Passed; nothing was compared.
