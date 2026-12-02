<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

use Random\Engine\Xoshiro256StarStar;
use Random\Randomizer;

/**
 * The records of the messages the process resolves often, shared by every
 * parser in it, since a record is a function of the message's text alone.
 *
 * Nothing is kept of the first `KEPT_EVERY` messages a process resolves, so
 * one that resolves a few pays for no record. After them one message in
 * `KEPT_EVERY` of those not kept, at gaps drawn at random, is read whole and
 * kept: a message is kept in proportion to how often it is resolved, whatever
 * the order messages arrive in. A process whose lookups find nothing, `MISSED`
 * of them in a row, resolves each message once: it makes one lookup in
 * `MISSED` from then on, until one finds a record. A record is paid for
 * out of `KEPT_BUDGET` by the bytes it is counted as holding, and the oldest
 * records are let go where a new one does not fit. Of a message whose record
 * would hold more than `KEPT_RECORD` the text alone is kept, and one longer
 * than `KEPT_LENGTH` is not looked up.
 *
 * A record is found by a hash of its text under a secret drawn once for the
 * process, so no author of messages chooses texts that land together. Where
 * the system has no random bytes to give, nothing is kept.
 *
 * @internal
 */
final class Records
{
    /** The bytes the records are counted as holding, at most. */
    public const KEPT_BUDGET = 1 << 20;

    /** The bytes one record is counted as holding, at most. */
    public const KEPT_RECORD = 1 << 14;

    /** The longest message looked up, in bytes. */
    public const KEPT_LENGTH = 1 << 13;

    /** One record is read for this many messages that are not kept. */
    public const KEPT_EVERY = 16;

    // After this many lookups in a row that found nothing, one in as many is
    // made until one finds a record.
    private const MISSED = 64;

    // What xxh3 takes for a secret, at least.
    private const SECRET = 136;

    // What the table holds for a record beside the record: its slot, the
    // slots unset before it that PHP has not yet let go of, and its key.
    private const ENTRY = 176;

    // What PHP holds for a text or an array beside its bytes or its slots,
    // and for an object of four properties, each rounded up as PHP rounds.
    private const HEADER = 72;

    private const OBJECT = 160;

    // A slot of an array keyed by offsets, which PHP may leave at twice the
    // table its entries need, and one of a list, each at what the rounding
    // makes of it at most.
    private const SPARSE = 128;

    private const SLOT = 32;

    private const SMALLEST = 8;

    // Where PHP's rounding turns from sizes a quarter apart to whole pages.
    private const BINNED = 3000;

    private const PAGE = 4096;

    /** @var array<string, Record> by the hash of each text, the oldest first */
    private static array $table = [];

    private static int $spent = 0;

    // The lookups passed over before the next one is made.
    private static int $passing = self::KEPT_EVERY;

    // The lookups in a row that found nothing kept.
    private static int $missed = 0;

    // The messages not kept that are passed before one is read.
    private static int $wait = 0;

    // One admission runs at a time: a resolution begun inside one, by what
    // the cycle collector or a signal runs there, keeps nothing.
    private static bool $admitting = false;

    private static bool $off = false;

    private static string $secret = '';

    private static ?Randomizer $draws = null;

    // The record the last lookup found, which the table holds: a message
    // resolved again before any other is found by its text, unhashed.
    private static ?Record $last = null;

    /**
     * The record kept for the text, or one read now, or null.
     */
    public static function of(string $text): ?Record
    {
        if (self::$last !== null && self::$last->text === $text) {
            self::$missed = 0;

            return self::$last;
        }

        if (self::$off || strlen($text) > self::KEPT_LENGTH) {
            return null;
        }

        if (self::$passing > 0) {
            self::$passing -= 1;

            return null;
        }

        $key = null;

        if (self::$table !== []) {
            $key = self::key($text);
            $record = self::$table[$key] ?? null;

            if ($record !== null) {
                self::$missed = 0;

                if ($record->text !== $text) {
                    return null;
                }

                self::$last = $record;

                return $record;
            }

            self::$missed += 1;
        }

        if (self::$admitting || (self::$draws === null && !self::ready())) {
            return null;
        }

        // A process that finds none of its messages kept resolves each once:
        // it is spared the lookups too, but for one now and then.
        if (self::$missed >= self::MISSED) {
            self::$passing = self::gap(self::MISSED);
        }

        if (self::$wait === 0) {
            self::$wait = self::gap(self::KEPT_EVERY);
        }

        self::$wait -= 1;

        return self::$wait > 0 ? null : self::keep($text, $key ?? self::key($text));
    }

    /**
     * Reads the text whole and keeps what it read, where no other text is
     * kept under its hash, and has the next message looked up. What it read
     * is returned either way.
     */
    public static function admit(string $text): ?Record
    {
        if (self::$off || self::$admitting || strlen($text) > self::KEPT_LENGTH || !self::ready()) {
            return null;
        }

        self::$passing = 0;
        self::$missed = 0;

        return self::keep($text, self::key($text));
    }

    private static function keep(string $text, string $key): Record
    {
        self::$admitting = true;

        try {
            $record = self::read($text);

            if (isset(self::$table[$key])) {
                return $record;
            }

            // Of a message whose record may not be kept, the text alone is,
            // so that it is found and not read for a record again.
            $kept = $record->charge > self::KEPT_RECORD + self::ENTRY
                ? new Record($text, [], [], self::ENTRY + self::OBJECT + self::text($text))
                : $record;

            while (self::$table !== [] && self::$spent + $kept->charge > self::KEPT_BUDGET) {
                $oldest = array_key_first(self::$table);
                $charge = self::$table[$oldest]->charge;

                if (self::$last === self::$table[$oldest]) {
                    self::$last = null;
                }

                // Counted until it is gone, whatever the collector runs
                // between the two.
                unset(self::$table[$oldest]);
                self::$spent -= $charge;
            }

            if (self::$table === []) {
                self::$spent = 0;
            }

            self::$spent += $kept->charge;
            self::$table[$key] = $kept;

            return $record;
        } finally {
            self::$admitting = false;
        }
    }

    /**
     * Lets go of every record, and counts the messages looked up from none
     * again.
     */
    public static function clear(): void
    {
        self::$table = [];
        self::$last = null;
        self::$spent = 0;
        self::$passing = self::KEPT_EVERY;
        self::$missed = 0;
        self::$wait = 0;
        self::$off = false;
    }

    /**
     * How many records are kept, and the bytes they are counted as holding.
     *
     * @return array{int, int}
     */
    public static function kept(): array
    {
        return [count(self::$table), self::$spent];
    }

    /**
     * Everything a walk of the text can ask of it: every verdict a scan of
     * the whole text settles, and what each placeholder that derives
     * declares, until the record is counted as holding more than one may.
     */
    private static function read(string $text): Record
    {
        $scanner = new Scanner($text);
        $length = strlen($text);

        for ($at = 0; ($match = $scanner->next($at, $length)) !== null;) {
            $at = $match[1];
        }

        $placeholders = [];
        $charge = self::ENTRY + self::OBJECT + self::text($text);

        foreach ($scanner->verdicts() as $open => $close) {
            if ($close < 0) {
                continue;
            }

            if ($charge > self::KEPT_RECORD + self::ENTRY) {
                break;
            }

            $placeholder = Placeholder::parse($text, $open, $close, $scanner);
            $placeholders[$open] = $placeholder;
            $charge += self::OBJECT + self::text($placeholder->key ?? '') + self::text($placeholder->modifier)
                + self::listed(count($placeholder->options))
                + ($placeholder->inlineDefault === null ? 0 : self::listed(2));

            foreach ($placeholder->options as [$name]) {
                $charge += 2 * self::listed(2) + self::text($name);
            }
        }

        // Read last: what a placeholder declares may settle a verdict more.
        $verdicts = $scanner->verdicts();
        $charge += self::sparse(count($verdicts)) + self::sparse(count($placeholders));

        return new Record($text, $verdicts, $placeholders, $charge);
    }

    private static function text(string $text): int
    {
        $length = strlen($text);

        return $length > self::BINNED
            ? ($length + self::HEADER + self::PAGE - 1) & ~(self::PAGE - 1)
            : self::HEADER + $length + ($length >> 2);
    }

    private static function listed(int $count): int
    {
        return $count === 0 ? 0 : self::HEADER + self::SLOT * self::slots($count);
    }

    private static function sparse(int $count): int
    {
        return self::HEADER + self::SPARSE * self::slots($count);
    }

    /** PHP sizes an array's table to a power of two, of eight slots at least. */
    private static function slots(int $count): int
    {
        $slots = self::SMALLEST;

        while ($slots < $count) {
            $slots <<= 1;
        }

        return $slots;
    }

    /**
     * Whether the process has its secret and its draws. A system with no
     * random bytes to give has neither, for good.
     */
    private static function ready(): bool
    {
        if (self::$draws !== null) {
            return true;
        }

        try {
            self::$secret = random_bytes(self::SECRET);
            self::$draws = new Randomizer(new Xoshiro256StarStar(random_bytes(32)));
        } catch (\Throwable) {
            self::$off = true;
            self::$draws = null;

            return false;
        }

        return true;
    }

    /** A number of messages, drawn so that the mean is its mean. */
    private static function gap(int $mean): int
    {
        return self::$draws?->getInt(1, 2 * $mean - 1) ?? $mean;
    }

    private static function key(string $text): string
    {
        return hash('xxh3', $text, true, ['secret' => self::$secret]);
    }
}
