<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

use CurlyMessage\Internal\Intl\Modifiers;
use CurlyMessage\Internal\Unicode\Lowercase;
use CurlyMessage\Parser;
use CurlyMessage\Selector;
use CurlyMessage\SelectorBranch;
use CurlyMessage\SelectorKind;

/**
 * Reads a message for the selections it makes. The walk is a resolution's
 * with every branch taken: it enters what some payload in some locale could
 * have a resolution read, and nothing else.
 *
 * @internal
 */
final class Selections
{
    private const KINDS = ['eq' => SelectorKind::Select, 'plural' => SelectorKind::Plural, 'ordinal' => SelectorKind::Ordinal];

    /**
     * @param array<array-key, mixed> $registry
     * @param Scanner $scanner one of the same message
     *
     * @return list<Selector>
     */
    public static function of(string $message, array $registry, Scanner $scanner): array
    {
        $selectors = [];
        $layers = new Layers();
        /** @var list<array{int, int, int, list<SelectorBranch>}> $spans from, to, depth, when */
        $spans = [[0, strlen($message), 1, []]];

        while (($span = array_pop($spans)) !== null) {
            [$from, $to, $depth, $when] = $span;
            $match = $scanner->next($from, $to);

            if ($match === null) {
                continue;
            }

            [$open, $close] = $match;
            $spans[] = [$close, $to, $depth, $when];
            $placeholder = Placeholder::parse($message, $open, $close, $scanner);
            $key = $placeholder->key;
            $options = $placeholder->options;
            $name = $placeholder->modifier === '' && $options !== [] ? 'eq' : $placeholder->modifier;
            $hosted = $layers->modifier($registry, $name) !== null;
            $kind = $key === null || $hosted ? null : self::KINDS[$name] ?? null;

            if ($key !== null && $kind !== null) {
                $selectors[] = new Selector($key, $kind, array_values(self::firsts(array_column($options, 0))), $when);
            }

            // A placeholder past the limit takes its fallback chain unread,
            // and so would every one it holds.
            if ($depth === Parser::MAX_NESTING) {
                continue;
            }

            $read = match (true) {
                $kind !== null => self::selectable($kind, $options),
                $key !== null && ($hosted || in_array($name, Comparisons::NAMES, true)) => $options,
                default => [],
            };
            $inline = $placeholder->inlineDefault;

            // The last written goes in first, so that they are read as
            // written.
            for ($at = count($read) - 1; $at >= 0; $at -= 1) {
                [$branch, [$start, $end]] = $read[$at];

                if ($inline !== null && $inline[0] > $start) {
                    $spans[] = [$inline[0], $inline[1], $depth + 1, $when];
                    $inline = null;
                }

                $spans[] = [$start, $end, $depth + 1, $key !== null && $kind !== null ? [...$when, new SelectorBranch($key, $branch)] : $when];
            }

            if ($inline !== null) {
                $spans[] = [$inline[0], $inline[1], $depth + 1, $when];
            }
        }

        return $selectors;
    }

    /**
     * The options some value selects: of those whose keys are one to the
     * comparison, the first.
     *
     * @param list<array{string, array{int, int}}> $options
     *
     * @return list<array{string, array{int, int}}>
     */
    private static function selectable(SelectorKind $kind, array $options): array
    {
        $identities = [];

        foreach ($options as $at => [$key]) {
            $identity = self::identity($kind, $key);

            if ($identity !== null) {
                $identities[$at] = $identity;
            }
        }

        return array_values(array_intersect_key($options, self::firsts($identities)));
    }

    /**
     * The first of each text, where it was. They are told by sorting them,
     * since PHP hashes an array's keys under no secret, and the author of a
     * message can choose texts whose hashes collide.
     *
     * @param array<int, string> $texts
     *
     * @return array<int, string>
     */
    private static function firsts(array $texts): array
    {
        $sorted = $texts;
        asort($sorted, SORT_STRING);
        $previous = null;

        foreach ($sorted as $at => $text) {
            if ($text === $previous) {
                unset($texts[$at]);
            }

            $previous = $text;
        }

        return $texts;
    }

    /**
     * What a key selects for, one text for all the keys a comparison takes
     * for one, or null for a key that selects for nothing.
     */
    private static function identity(SelectorKind $kind, string $key): ?string
    {
        if ($kind === SelectorKind::Select) {
            return Lowercase::of($key);
        }

        $number = Modifiers::categorized($key, $kind === SelectorKind::Plural ? 'cardinal' : 'ordinal');

        if ($number !== null) {
            // Adding zero makes one of the two zeros, which are equal.
            return pack('E', $number + 0.0);
        }

        return in_array($key, Modifiers::CATEGORIES, true) ? $key : null;
    }
}
