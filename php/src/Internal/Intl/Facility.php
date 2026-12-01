<?php

declare(strict_types=1);

namespace CurlyMessage\Internal\Intl;

use CurlyMessage\Props;

/**
 * Performs a request of section 11.2 on ext-intl: the locale checked as a
 * tag before anything is built, the facility built once per request whose
 * locale and properties it reads are spelled the same way and kept, and the
 * number formatted or its category selected.
 * A request the host refuses throws, as ECMAScript's `Intl` throws.
 *
 * @internal
 */
final class Facility
{
    private const DIGITS = ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits', 'roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay'];

    // The properties each facility reads, as ECMA-402 reads them; it ignores
    // every other name, and so does the facility, which is handed none.
    private const READS = [
        'NumberFormat' => ['numberingSystem', 'style', 'currency', 'currencyDisplay', 'useGrouping', ...self::DIGITS],
        'DateTimeFormat' => ['calendar', 'numberingSystem', 'hour12', 'hourCycle', 'timeZone', 'weekday', 'era', 'year', 'month', 'day', 'dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZoneName', 'dateStyle', 'timeStyle'],
        'RelativeTimeFormat' => ['numberingSystem', 'style', 'numeric'],
        'PluralRules' => ['type', ...self::DIGITS],
    ];

    // The properties ECMA-402 reads as numbers alone, with `GetNumberOption`.
    private const NUMBERS = ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits', 'roundingIncrement', 'fractionalSecondDigits'];

    /**
     * The text the request formats to, or for `PluralRules` the category it
     * selects. A text a numeric property holds is converted through
     * `$numbers`, so a resolution converts it once.
     *
     * Where `$kept` are props kept beside their parser, which the options
     * were read from, the facility the modifier `$as` asked for with them in
     * this locale before is found again by them, unread.
     *
     * @param int|float|array{int|float, string} $input
     */
    public static function perform(Api $api, string $locale, Options $asked, int|float|array $input, Numbers $numbers = new Numbers(), ?Props $kept = null, string $as = ''): string
    {
        $built = $kept === null ? null : Cache::asked($kept, $as, $locale);

        if (!$built instanceof NumberFormat && !$built instanceof DateTimeFormat && !$built instanceof RelativeTimeFormat && !$built instanceof PluralRules) {
            $built = self::build($api, $locale, $asked, $numbers, $kept, $as);
        }

        if (is_array($input)) {
            if (!$built instanceof RelativeTimeFormat) {
                throw new \TypeError('Only a relative time takes a count and a unit');
            }

            return $built->format($input[0], $input[1]);
        }

        return match (true) {
            $built instanceof PluralRules => $built->select($input),
            $built instanceof RelativeTimeFormat => throw new \TypeError('A relative time takes a count and a unit'),
            default => $built->format($input),
        };
    }

    /** The facility the request asks for, built where none is kept. */
    private static function build(Api $api, string $locale, Options $asked, Numbers $numbers, ?Props $kept, string $as): NumberFormat|DateTimeFormat|RelativeTimeFormat|PluralRules
    {
        $tag = LocaleTag::of($locale) ?? throw new \ValueError('The locale is not a well-formed tag');
        // Kept by what it reads alone, so names a payload adds keep nothing
        // more and share the facility built without them. Each is asked for
        // by its name, so what a request costs is the names a facility
        // reads, however many properties the layers hold.
        $options = $asked->only(self::READS[$api->value]);

        $key = Cache::key($api->value, $locale, $options);

        $built = Cache::formatter($key, static function () use ($api, $tag, $options, $numbers): NumberFormat|DateTimeFormat|RelativeTimeFormat|PluralRules {
            foreach (array_intersect_key($options, array_flip(self::NUMBERS)) as $name => $value) {
                if (is_string($value) || (is_array($value) && array_is_list($value))) {
                    $options[$name] = $numbers->of($value);
                }
            }

            return match ($api) {
                Api::NumberFormat => NumberFormat::build($tag, $options),
                Api::DateTimeFormat => DateTimeFormat::build($tag, $options),
                Api::RelativeTimeFormat => RelativeTimeFormat::build($tag, $options),
                Api::PluralRules => PluralRules::build($tag, $options),
            };
        });

        if ($kept !== null && $key !== null) {
            Cache::ask($kept, $as, $locale, $key);
        }

        return $built;
    }
}
