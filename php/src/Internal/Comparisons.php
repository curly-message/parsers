<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

use CurlyMessage\Internal\Unicode\Lowercase;

/**
 * The comparison modifiers (SPEC.md section 11.1). A selection that matched
 * answers with its option's value, empty or not; one that matched nothing
 * answers with the fallback chain, which is read only then.
 *
 * @internal
 */
final class Comparisons
{
    public const NAMES = ['eq', 'ne', 'lt', 'gt', 'lte', 'gte'];

    /**
     * The selection `$name` makes over the keys a placeholder declares, in
     * source order: the text `$value` renders of the option it selects, and
     * of no other, or the fallback chain `$default` where it selects none.
     * Each option is rendered where it is selected, so nothing is built for
     * those passed over.
     *
     * @param list<string> $keys
     * @param \Closure(int): string $value the value of the option declared at an index
     * @param \Closure(): string $default
     */
    public static function select(string $name, string $text, array $keys, \Closure $value, \Closure $default): string
    {
        $selected = match ($name) {
            'eq' => self::equal($text, $keys),
            'ne' => self::differing($text, $keys),
            'lt' => self::below($text, $keys),
            'gt' => self::above($text, $keys),
            'lte' => self::equal($text, $keys) ?? self::below($text, $keys),
            'gte' => self::equal($text, $keys) ?? self::above($text, $keys),
            default => null,
        };

        return $selected === null ? $default() : $value($selected);
    }

    /**
     * The number a text is, by PHP's numeric strings: the whitespace class
     * of section 6 removed from both ends, since `is_numeric` skips only
     * ASCII whitespace, then `is_numeric` and the double it reads as. A text
     * that is none compares false, never as zero. The number is a double
     * whatever the text (section 4): PHP reads integer text as an integer,
     * which holds what no double does, drops the sign of `-0` and has no
     * order with a float past 2^53.
     */
    public static function number(string $text): ?float
    {
        // What `is_numeric` skips is the class's ASCII members, so only a
        // text it refuses can hold padding it does not skip.
        if (is_numeric($text)) {
            return (float) $text;
        }

        $body = Text::unpadded($text);

        return is_numeric($body) ? (float) $body : null;
    }

    /**
     * The value is lowered once, ahead of the keys, so what that costs adds
     * to the keys' cost rather than multiplying it.
     *
     * @param list<string> $keys
     */
    private static function equal(string $text, array $keys): ?int
    {
        if (!self::comparable($text, $keys)) {
            return null;
        }

        $needle = Lowercase::of($text);

        foreach ($keys as $at => $key) {
            if (Lowercase::of($key) === $needle) {
                return $at;
            }
        }

        return null;
    }

    /** @param list<string> $keys */
    private static function differing(string $text, array $keys): ?int
    {
        if (!self::comparable($text, $keys)) {
            return $keys === [] ? null : 0;
        }

        $needle = Lowercase::of($text);

        foreach ($keys as $at => $key) {
            if (Lowercase::of($key) !== $needle) {
                return $at;
            }
        }

        return null;
    }

    /**
     * Whether the value is short enough to lower to any key's lowering. No
     * character lowers to less than a third of its bytes nor to more than
     * half again as many, so a value more than four and a half times as long
     * as the longest key equals none, and is never lowered: its lowering,
     * which may be half again as long as the value, is the one text a
     * comparison would make that the message does not bound.
     *
     * @param list<string> $keys
     */
    private static function comparable(string $text, array $keys): bool
    {
        $longest = 0;

        foreach ($keys as $key) {
            $longest = max($longest, strlen($key));
        }

        return 2 * strlen($text) <= 9 * $longest;
    }

    /** @param list<string> $keys */
    private static function below(string $text, array $keys): ?int
    {
        $value = self::number($text);

        foreach (self::ordered($keys, 1) as [$key, $at]) {
            if ($value !== null && $value < $key) {
                return $at;
            }
        }

        return null;
    }

    /** @param list<string> $keys */
    private static function above(string $text, array $keys): ?int
    {
        $value = self::number($text);

        foreach (self::ordered($keys, -1) as [$key, $at]) {
            if ($value !== null && $value > $key) {
                return $at;
            }
        }

        return null;
    }

    /**
     * The keys a numeric comparison can order, each beside where it is
     * declared, by number: a key that is no number is never selected by
     * one. `usort` is stable, so keys of one number keep their source
     * order.
     *
     * @param list<string> $keys
     *
     * @return list<array{float, int}>
     */
    private static function ordered(array $keys, int $direction): array
    {
        $numbered = [];

        foreach ($keys as $at => $key) {
            $number = self::number($key);

            if ($number !== null) {
                $numbered[] = [$number, $at];
            }
        }

        usort($numbered, static fn(array $a, array $b): int => $direction * ($a[0] <=> $b[0]));

        return $numbered;
    }
}
