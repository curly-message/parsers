<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

use CurlyMessage\Parser;
use CurlyMessage\Props;
use CurlyMessage\Undefined;

/**
 * The props a parser's `modifierDefaults` compose to under each modifier's
 * name, composed once for the parser rather than once for each resolution,
 * and handed to every placeholder no other layer configures. A parser gains
 * no property for them, since one serialized by 1.0.0 must unserialize: they
 * are kept beside it, for as long as it lives.
 *
 * Only what cannot change once the parser is built is kept: an array that
 * holds no reference to a variable, under a name whose entry is an array
 * holding none either. A `stdClass` is the host's, and may be given a
 * property at any time, so a parser configured with one, or a name it
 * configures with one, composes them for each resolution as before. What is
 * kept is what the parser holds already, composed: one entry for each name
 * its defaults configure, and for `plural` one more with the digits it takes
 * from `number`.
 *
 * Properties no layer configures are one `Props`, the same for every name
 * and every parser.
 *
 * @internal
 */
final class Defaults
{
    /** @var \WeakMap<Parser, self|false>|null false for a parser whose defaults change after it is built */
    private static ?\WeakMap $parsers = null;

    private static ?self $none = null;

    private static ?Props $empty = null;

    /** @var \WeakMap<Props, true>|null the props kept for a name some defaults configure */
    private static ?\WeakMap $kept = null;

    /** @var array<string, array<string, Props|null>> null for a name configured with what may change */
    private array $composed = [];

    /** @param array<array-key, mixed> $defaults */
    private function __construct(private readonly array $defaults) {}

    /**
     * What is kept for `$parser`, whose `modifierDefaults` are `$defaults`,
     * or null where they may change after it was built.
     */
    public static function of(Parser $parser, mixed $defaults): ?self
    {
        if ($defaults === []) {
            return self::$none ??= new self([]);
        }

        $parsers = self::$parsers ??= new \WeakMap();
        $kept = $parsers[$parser] ?? null;

        if ($kept === null) {
            $kept = is_array($defaults) && !Layers::holdsReference($defaults) ? new self($defaults) : false;
            $parsers[$parser] = $kept;
        }

        return $kept === false ? null : $kept;
    }

    /** The properties no layer configures. */
    public static function empty(): Props
    {
        return self::$empty ??= Props::composed([]);
    }

    /**
     * Whether `$props` is what this table keeps, and so stands for the same
     * properties every time it is handed over.
     */
    public static function isKept(Props $props): bool
    {
        return $props === self::$empty || (self::$kept !== null && isset(self::$kept[$props]));
    }

    /**
     * The props the defaults compose to under `$name`, and beneath them
     * those they hold of `$beneath`, as `Layers` composes them; null where
     * either is configured with what may change.
     *
     * @param array{string, list<string>}|null $beneath
     */
    public function props(string $name, ?array $beneath, string $variant): ?Props
    {
        if (array_key_exists($name, $this->composed) && array_key_exists($variant, $this->composed[$name])) {
            return $this->composed[$name][$variant];
        }

        $props = $this->slice($name, null);
        $named = $beneath === null ? [] : $this->slice($beneath[0], $beneath[1]);

        if ($props === null || $named === null) {
            return $this->composed[$name][$variant] = null;
        }

        if ($props === [] && $named === []) {
            // Nothing kept: what a name the defaults do not configure costs
            // is a lookup, however many names messages write.
            return self::empty();
        }

        $kept = Props::composed(array_values(array_filter([$props, $named], static fn(array $layer): bool => $layer !== [])));
        $registry = self::$kept ??= new \WeakMap();
        $registry[$kept] = true;

        return $this->composed[$name][$variant] = $kept;
    }

    /**
     * What the defaults hold under `$name`, or of it those `$only` names,
     * as `Layers::compose` reads one layer; null where that may change.
     *
     * @param list<string>|null $only
     *
     * @return array<array-key, mixed>|null
     */
    private function slice(string $name, ?array $only): ?array
    {
        if (!array_key_exists($name, $this->defaults)) {
            return [];
        }

        $slice = $this->defaults[$name];

        if ($slice instanceof \stdClass) {
            return null;
        }

        if (!is_array($slice)) {
            return [];
        }

        if (Layers::holdsReference($slice)) {
            return null;
        }

        $composed = [];

        foreach ($only ?? array_keys($slice) as $property) {
            if (array_key_exists($property, $slice) && $slice[$property] !== Undefined::Value) {
                $composed[$property] = $slice[$property];
            }
        }

        return $composed;
    }
}
