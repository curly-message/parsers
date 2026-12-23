## Benchmark of curly-message-python

Node v24.24.0, linux x64. A time is per run: the median of 30 samples from 6 processes, and the range of the samples without their fastest and slowest quarter. A count is the lowest of 4 readings.

| Row | Kind | 2.2.0 | |
|---|---|--:|---|
| dist/*.whl | size | 92,975 B |  |
| installed curly_message_parser/ | size | 229,125 B |  |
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
| resolve: five catalogue messages ×20 | time | 2.98 ms (2.94 ms–3.04 ms) |  |
| resolve: a message with no placeholder ×1000 | time | 362 µs (347 µs–369 µs) |  |
| resolve: a flat message ×200 | time | 930 µs (897 µs–955 µs) |  |
| resolve: a selection ×100 | time | 834 µs (783 µs–855 µs) |  |
| resolve: selections holding placeholders ×100 | time | 804 µs (781 µs–871 µs) |  |
| resolve: a selection of 8 options, matched by its last ×100 | time | 672 µs (632 µs–706 µs) |  |
| resolve: a selection that matches no option ×100 | time | 854 µs (802 µs–890 µs) |  |
| resolve: 20 placeholders, half of them selections ×20 | time | 869 µs (858 µs–931 µs) |  |
| resolve: 1 000 distinct messages, each once, on a new parser | time | 22.3 ms (21.9 ms–22.6 ms) |  |
| resolve: a flat message, with host modifiers registered ×200 | time | 919 µs (903 µs–955 µs) |  |
| resolve: a flat message, with 1 000 host modifiers registered ×200 | time | 909 µs (904 µs–925 µs) |  |
| resolve: a list of 1 000 distinct leaves ×5 | time | 2.2 ms (2.19 ms–2.21 ms) |  |
| resolve: 5 000 placeholders | time | 21.7 ms (21.6 ms–21.7 ms) |  |
| resolve: nested 10 000 levels | time | 9.03 ms (8.91 ms–9.13 ms) |  |
| resolve: inline defaults nested 10 000 levels | time | 89 ms (88.4 ms–89.7 ms) |  |
| resolve: 100 000 characters under 10 000 inline defaults | time | 113 ms (112 ms–114 ms) |  |
| resolve: a placeholder of 10 000 blanks | time | 2.67 ms (2.64 ms–2.69 ms) |  |
| resolve: a key with 10 000 blanks inside | time | 2.24 ms (2.21 ms–2.27 ms) |  |
| resolve: 1 000 placeholders that never close ×5 | time | 4.63 ms (4.59 ms–4.67 ms) |  |
| resolve: 5 000 options | time | 6.99 ms (6.94 ms–7.03 ms) |  |
| resolve: an option key of 50 000 characters | time | 11.5 ms (11.3 ms–11.6 ms) |  |
| resolve: wrapper props of 5 000 entries | time | 861 µs (842 µs–877 µs) |  |
| resolve: 1 000 selections over wrapper props of 1 000 entries | time | 7.79 ms (7.76 ms–7.83 ms) |  |
| resolve: 1 000 host modifiers over wrapper props of 1 000 entries | time | 11.5 ms (11.3 ms–11.7 ms) |  |
| resolve: 200 wrappers that configure a host modifier over props of 1 000 entries | time | 3.62 ms (3.57 ms–3.7 ms) |  |
| resolve: a host modifier ×200 | time | 1.6 ms (1.57 ms–1.7 ms) |  |
| resolve: kept options read one inside another, to the reentry bound ×10 | time | 1.86 ms (1.77 ms–1.87 ms) |  |
| resolve: a number ×50 | time | 958 µs (934 µs–1.01 ms) |  |
| resolve: a plural ×50 | time | 1.04 ms (1.01 ms–1.1 ms) |  |
| resolve: a number that is rounded ×50 | time | 1.34 ms (1.32 ms–1.39 ms) |  |
| resolve: a plural of a number that is rounded ×50 | time | 1.45 ms (1.43 ms–1.49 ms) |  |
| resolve: 100 numbers and 100 plurals over call props ×5 | time | 24.1 ms (24 ms–24.3 ms) |  |
| resolve: an ago at a tag with extensions ×50 | time | 2.3 ms (2.29 ms–2.31 ms) |  |
| resolve: a date ×50 | time | 1.61 ms (1.56 ms–1.64 ms) |  |
| resolve: a date named in its zone ×50 | time | 4.03 ms (4.01 ms–4.06 ms) |  |
| resolve: a number, a plural and a date over the parser's defaults ×50 | time | 6.59 ms (6.51 ms–6.65 ms) |  |
| create_parser: defaults for a number and a date ×200 | time | 861 µs (828 µs–874 µs) |  |
| create_parser: defaults for a number and a date, then a number ×50 | time | 2.45 ms (2.41 ms–2.49 ms) |  |
| resolve: the 10 000 typical messages of the set, once each, kept | time | 204 ms (203 ms–205 ms) |  |
| cst: five catalogue messages ×20 | time | 2.66 ms (2.62 ms–2.72 ms) |  |
| cst: 5 000 placeholders | time | 24 ms (23.7 ms–24.7 ms) |  |
| cst: nested 250 levels | time | 1.86 ms (1.82 ms–1.97 ms) |  |
| selectors: five catalogue messages ×20 | time | 2.67 ms (2.63 ms–2.7 ms) |  |
| selectors: a plural of 5 000 options, each holding a selection | time | 68.4 ms (68 ms–68.7 ms) |  |
| import curly_message_parser, in a fresh interpreter | time | 34.7 ms (33.9 ms–34.8 ms) |  |
| first Intl call, in a fresh interpreter | time | 85.9 ms (83.9 ms–88.4 ms) |  |

Passed; nothing was compared.
