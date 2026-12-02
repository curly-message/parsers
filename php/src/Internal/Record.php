<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

/**
 * What a message's text settles for every resolution of it: the verdicts of
 * its scan and what its placeholders declare. Both are functions of the text
 * alone (SPEC.md section 6, note 11), and nothing writes to a record once it
 * is made, so every resolution of the text reads the one record, whichever
 * parser asked. A record need not be whole: a resolution reads for itself
 * what one does not hold.
 *
 * @internal
 */
final class Record
{
    /**
     * @param array<int, int> $verdicts a position's close, or -1 where it derives nothing
     * @param array<int, Placeholder> $placeholders by where each opens
     * @param list<int|string> $plan the walk of each span a resolution renders, one after another: where the span ends, where its walk ends in the plan, then its text before each placeholder, unescaped, where the placeholder opens and closes, and its text after the last; the message's own first
     * @param array<int, int> $spans by where each span but the message begins: where its walk begins in the plan
     * @param int $charge the bytes the record is counted as holding, at least those it holds
     */
    public function __construct(
        public readonly string $text,
        public readonly array $verdicts,
        public readonly array $placeholders,
        public readonly array $plan,
        public readonly array $spans,
        public readonly int $charge,
    ) {}
}
