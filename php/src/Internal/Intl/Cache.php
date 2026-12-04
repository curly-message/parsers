<?php

declare(strict_types=1);

namespace CurlyMessage\Internal\Intl;

use CurlyMessage\Props;

/**
 * What the facilities build once and use again: formatters by the request
 * that built them, and what ICU's data says of a locale. Each table is
 * bounded and drops its oldest entry first, and a key longer than a locale
 * or an option is ever written builds its value without keeping it, so what
 * a process holds is bounded by these numbers rather than by its payloads.
 * Beside them, the key each request was kept under is recorded by the props
 * it was made with, for as long as those props live; props kept beside a
 * parser live as long as it does, so that record is bounded by the parsers
 * the host keeps alive: about 1 KB for the first locale a modifier asks
 * in, and about 200 bytes for each of up to 63 more.
 *
 * @internal
 */
final class Cache
{
    private const FORMATTERS = 256;

    private const LOCALES = 64;

    private const KEY = 64;

    /** @var array<string, mixed> */
    private static array $formatters = [];

    /** @var array<string, array<string, mixed>> */
    private static array $locales = [];

    /**
     * The key each request of a modifier was kept under, by the props it
     * was made with, the modifier's name and the locale: props kept beside
     * their parser stand for the same properties every time, so what they
     * ask of a facility in a locale is spelled once.
     *
     * @var \WeakMap<Props, array<string, array<string, string>>>|null
     */
    private static ?\WeakMap $asked = null;

    /**
     * The value built for `$key`, built now where none is kept. A null key
     * names a request that cannot be spelled, which is built every time.
     *
     * @template T
     *
     * @param \Closure(): T $build
     *
     * @return T
     */
    public static function formatter(?string $key, \Closure $build): mixed
    {
        if ($key === null) {
            return $build();
        }

        if (array_key_exists($key, self::$formatters)) {
            /** @var T */
            return self::$formatters[$key];
        }

        $built = $build();

        if (count(self::$formatters) >= self::FORMATTERS) {
            // Unset rather than sliced, which would copy the table for each
            // formatter built: the slots it doubles to are small beside the
            // formatters it holds.
            unset(self::$formatters[array_key_first(self::$formatters)]);
        }

        self::$formatters[$key] = $built;

        return $built;
    }

    /**
     * The formatter the request `$as` made in `$locale` with `$props` was
     * kept under, where it is still kept.
     */
    public static function asked(Props $props, string $as, string $locale): mixed
    {
        $key = self::$asked === null ? null : self::$asked[$props][$as][$locale] ?? null;

        return $key === null ? null : self::$formatters[$key] ?? null;
    }

    /**
     * Records that the request `$as` made in `$locale` with `$props` is kept
     * under `$key`. Each modifier keeps as many locales for the props as
     * locale data is kept for, and the first recorded makes room for a
     * locale not yet recorded; one recorded again keeps its place.
     */
    public static function ask(Props $props, string $as, string $locale, string $key): void
    {
        $asked = self::$asked ??= new \WeakMap();
        $kept = $asked[$props] ?? [];
        $locales = $kept[$as] ?? [];

        if (!isset($locales[$locale]) && count($locales) >= self::LOCALES) {
            $locales = self::withoutOldest($locales);
        }

        $locales[$locale] = $key;
        $kept[$as] = $locales;
        $asked[$props] = $kept;
    }

    /**
     * What one kind of locale data holds for `$key`, built now where none is
     * kept.
     *
     * @template T
     *
     * @param \Closure(): T $build
     *
     * @return T
     */
    public static function locale(string $kind, string $key, \Closure $build): mixed
    {
        if (strlen($key) > self::KEY) {
            return $build();
        }

        $table = self::$locales[$kind] ?? [];

        if (array_key_exists($key, $table)) {
            /** @var T */
            return $table[$key];
        }

        $built = $build();
        // Building may have read this kind for another key (a chain reads its
        // parents), so the table is read again rather than written over.
        $table = self::$locales[$kind] ?? [];

        if (count($table) >= self::LOCALES) {
            $table = self::withoutOldest($table);
        }

        $table[$key] = $built;
        self::$locales[$kind] = $table;

        return $built;
    }

    /**
     * The table but for its oldest entry, its keys kept: sliced rather than
     * unset, so the table stays as large as it holds, since an append after
     * an unset doubles a table of 32 entries or more.
     *
     * @template T
     *
     * @param array<string, T> $table
     *
     * @return array<string, T>
     */
    private static function withoutOldest(array $table): array
    {
        return array_slice($table, 1, null, true);
    }

    /**
     * Drops everything kept, so what follows pays what a fresh process pays.
     *
     * @internal for the benchmark and the tests
     */
    public static function clear(): void
    {
        self::$formatters = [];
        self::$locales = [];
        self::$asked = null;
    }

    /** How many requests are recorded by the props they were made with, for the tests. @internal */
    public static function asks(): int
    {
        $asks = 0;

        foreach (self::$asked ?? [] as $kept) {
            $asks += array_sum(array_map(count(...), $kept));
        }

        return $asks;
    }

    /** How many values are kept, for the tests. @internal */
    public static function size(): int
    {
        return count(self::$formatters) + array_sum(array_map(count(...), self::$locales));
    }

    /**
     * The key a formatter is kept under, or null where its locale, a
     * property's name or a property's text is longer than a locale or an
     * option is ever written, or a property is anything but a scalar or
     * null. It is spelled by `serialize`, which writes each part with its
     * type and each text with its length, so two requests share a key only
     * where they are the same facility, the same locale and the same
     * properties holding the same values in the same order.
     *
     * @param array<array-key, mixed> $options
     */
    public static function key(string $api, string $locale, array $options): ?string
    {
        if (strlen($locale) > self::KEY) {
            return null;
        }

        foreach ($options as $name => $option) {
            if ((!is_scalar($option) && $option !== null) || strlen((string) $name) > self::KEY || (is_string($option) && strlen($option) > self::KEY)) {
                return null;
            }
        }

        return serialize([$api, $locale, $options]);
    }
}
