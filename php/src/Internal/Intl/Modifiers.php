<?php

declare(strict_types=1);

namespace CurlyMessage\Internal\Intl;

use CurlyMessage\Internal\Comparisons;
use CurlyMessage\Internal\Defaults;
use CurlyMessage\ModifierInput;
use CurlyMessage\Props;
use CurlyMessage\ReportCode;

/**
 * The modifiers of the Intl level (SPEC.md sections 11.2 and 11.5). Each
 * reads the locale first, then the value, and then makes one request of its
 * facility in ECMAScript's vocabulary, composed as the format's reference
 * implementation composes it. A modifier that cannot answer says why with the
 * code the resolution reports.
 *
 * @internal
 */
final class Modifiers
{
    public const NAMES = ['number', 'date', 'ago', 'currency', 'plural', 'ordinal'];

    /** The categories a locale's plural rules put a number in. */
    public const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

    private const FRACTION_DIGITS = ['maximumFractionDigits', 'minimumFractionDigits'];

    /**
     * The properties that decide which digits a number is shown with, which
     * `plural` takes from what the layers hold under `number`, so a category
     * is asked of the number as `number` shows it.
     */
    public const SHOWN_DIGITS = [
        'minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits',
        'maximumSignificantDigits', 'roundingIncrement', 'roundingMode', 'roundingPriority', 'trailingZeroDisplay',
    ];

    // The rungs `ago` climbs, each with how many of the rung below it make one.
    private const LADDER = ['second' => 1000, 'minute' => 60, 'hour' => 60, 'day' => 24, 'week' => 7, 'month' => 13 / 3, 'year' => 12];

    /**
     * The modifier's text, or the code of the condition that kept it from
     * answering.
     *
     * @param (\Closure(Request): void)|null $observe told of every request made, once its facility answered or refused, where anything observes
     */
    public static function call(string $name, ModifierInput $input, ?\Closure $observe, Numbers $numbers): string|ReportCode
    {
        $locale = $input->locale;

        if ($locale === null || $locale === '') {
            return ReportCode::MissingLocale;
        }

        try {
            return match ($name) {
                'number' => self::number($input, $locale, $observe, $numbers),
                'date' => self::date($input, $locale, $observe, $numbers),
                'ago' => self::ago($input, $locale, $observe, $numbers),
                'currency' => self::currency($input, $locale, $observe, $numbers),
                'plural' => self::byCategory($input, $locale, $observe, $numbers, 'cardinal'),
                default => self::byCategory($input, $locale, $observe, $numbers, 'ordinal'),
            };
        } catch (\Throwable) {
            return ReportCode::FailedModifier;
        }
    }

    /**
     * A value as a number to format: its text read as 3.4 reads it, with
     * blank text, which is no number, and a number past the finite refused,
     * as section 11.2 refuses them.
     */
    private static function formattable(string $text): float
    {
        $number = Comparisons::number($text);

        if ($number === null || !is_finite($number)) {
            throw new \ValueError('The value is not a number to format');
        }

        return $number;
    }

    /** @param (\Closure(Request): void)|null $observe */
    private static function number(ModifierInput $input, string $locale, ?\Closure $observe, Numbers $numbers): string
    {
        $number = self::formattable($input->value);

        return self::ask(Api::NumberFormat, $locale, new Options($input->props, self::shownDigits($input->props, $numbers)), $number, $observe, $numbers, $input->props, 'number');
    }

    /** @param (\Closure(Request): void)|null $observe */
    private static function date(ModifierInput $input, string $locale, ?\Closure $observe, Numbers $numbers): string
    {
        $text = $input->value;
        $number = Comparisons::number($text);
        $instant = $number !== null && is_finite($number) ? $number : DateText::parse($text);

        if ($instant === null) {
            throw new \ValueError('The value is not a date');
        }

        return self::ask(Api::DateTimeFormat, $locale, new Options($input->props), $instant, $observe, $numbers, $input->props, 'date');
    }

    /** @param (\Closure(Request): void)|null $observe */
    private static function currency(ModifierInput $input, string $locale, ?\Closure $observe, Numbers $numbers): string
    {
        $amount = self::formattable($input->value);
        $props = $input->props;
        $ratio = $props->has('ratio') ? self::ratio($props->get('ratio')) : 1;
        $product = $amount * $ratio;

        if (!is_finite($product)) {
            throw new \ValueError('The amount at its ratio is not a number to format');
        }

        // The style is what the modifier is rather than a property it
        // layers, so it is pinned over every layer.
        return self::ask(Api::NumberFormat, $locale, new Options($props, ['style' => 'currency'], ['ratio' => true]), $product, $observe, $numbers, $props, 'currency');
    }

    /**
     * A ratio as PHP's arithmetic reads an operand: a number as it is, a
     * boolean and null as numbers, numeric text as its number, and nothing
     * else. It is a property, which section 6's whitespace class does not
     * reach, so its text is `is_numeric`'s, ASCII whitespace around it and
     * all.
     */
    private static function ratio(mixed $ratio): int|float
    {
        return match (true) {
            is_int($ratio), is_float($ratio) => $ratio,
            is_bool($ratio) => (int) $ratio,
            $ratio === null => 0,
            is_string($ratio) && is_numeric($ratio) => +$ratio,
            default => throw new \TypeError('The ratio is not a number'),
        };
    }

    /** @param (\Closure(Request): void)|null $observe */
    private static function ago(ModifierInput $input, string $locale, ?\Closure $observe, Numbers $numbers): string
    {
        $milliseconds = self::formattable($input->value);
        $props = $input->props;
        $numeric = $props->get('numeric', 'auto');
        $format = $props->has('format') ? EcmaOptions::toString($props->get('format')) : 'auto';

        // The ladder is the whole of what `ago` counts in, so a format naming
        // anything else is one the modifier cannot process.
        if ($format !== 'auto' && self::rung($format) === null) {
            throw new \ValueError('The format names no rung of the ladder');
        }

        return self::ask(Api::RelativeTimeFormat, $locale, new Options($props, ['numeric' => $numeric], ['format' => true]), self::climbed($milliseconds, $format), $observe, $numbers, $props, 'ago');
    }

    /**
     * The count and unit a span of milliseconds is stated in: each rung
     * divides what the one below it counted, rounded, and the climb stops at
     * the format's rung, or under `auto` at the last rung that still counts
     * one or more.
     *
     * @return array{int|float, string}
     */
    private static function climbed(float $value, string $format): array
    {
        $unit = '';
        $previous = -1;
        $index = 0;

        foreach (self::LADDER as $key => $multiplier) {
            if ($unit !== '' && self::rung($format) === $unit) {
                break;
            }

            if ($unit === '' || $index === $previous + 1) {
                $step = self::step($value / $multiplier);

                if ($unit === '' || abs($step) >= 1 || $format !== 'auto') {
                    $value = $step;
                    $unit = $key;
                    $previous = $index;
                }
            }

            $index += 1;
        }

        return [self::count($value), $unit];
    }

    /** The rung a format names, singular or plural, or null where it names none. */
    private static function rung(string $format): ?string
    {
        foreach (self::LADDER as $key => $_) {
            if ($format === $key || $format === $key . 's') {
                return $key;
            }
        }

        return null;
    }

    /**
     * A step rounded on its magnitude, half away from zero, and given its
     * sign back, so a span and its negation climb alike. The rounding is
     * ECMAScript's `Math.round` written exactly: adding a half first would
     * carry 0.49999999999999994 to 1.
     */
    private static function step(float $value): float
    {
        $magnitude = abs($value);
        $floor = floor($magnitude);
        $rounded = $magnitude - $floor >= 0.5 ? $floor + 1 : $floor;

        return $value < 0 || ($value === 0.0 && fdiv(1.0, $value) < 0) ? -$rounded : $rounded;
    }

    /**
     * A count as an integer where it is one PHP can hold. The upper bound is
     * exclusive: 2^63 is a float PHP's integers stop short of, and casting it
     * would turn the future into the past. Negative zero stays a float, since
     * it is a past an integer cannot write.
     */
    private static function count(float $value): int|float
    {
        $integral = floor($value) === $value && !($value === 0.0 && fdiv(1.0, $value) < 0);

        return $integral && $value >= (float) PHP_INT_MIN && $value < (float) PHP_INT_MAX ? (int) $value : $value;
    }

    /**
     * A text as a number `plural` or `ordinal` selects by, or null where it
     * is none. An ordinal of a fraction names no position.
     *
     * @param 'cardinal'|'ordinal' $type
     */
    public static function categorized(string $text, string $type): ?float
    {
        $number = Comparisons::number($text);

        return $number === null || !is_finite($number) || ($type === 'ordinal' && floor($number) !== $number) ? null : $number;
    }

    /**
     * A selection by the category the locale's rules put the number in. A
     * key that is a number selects the value it equals before any category
     * is asked for, so the facility is asked only where none does.
     *
     * @param (\Closure(Request): void)|null $observe
     * @param 'cardinal'|'ordinal' $type
     */
    private static function byCategory(ModifierInput $input, string $locale, ?\Closure $observe, Numbers $numbers, string $type): string
    {
        $number = self::categorized($input->value, $type) ?? throw new \ValueError('The value is not a number to categorize');

        foreach ($input->options as $option) {
            $key = Comparisons::number($option->key);

            if ($key === $number) {
                return $option->value();
            }
        }

        $shown = $type === 'cardinal' ? self::shownDigits($input->props, $numbers) : [];
        $category = self::ask(Api::PluralRules, $locale, new Options($input->props, ['type' => $type] + $shown), $number, $observe, $numbers, $input->props, $type === 'cardinal' ? 'plural' : 'ordinal');

        foreach ($input->options as $option) {
            if ($option->key === $category) {
                return $option->value();
            }
        }

        return $input->default();
    }

    /**
     * The digits `number` shows where no layer names a maximum: two fraction
     * digits, widened to a larger minimum a layer names, as ECMAScript
     * widens its own default. It is what the modifier pins over its props.
     *
     * @return array{}|array{maximumFractionDigits: int|float}
     */
    private static function shownDigits(Props $props, Numbers $numbers): array
    {
        $digits = $props->only(self::FRACTION_DIGITS);

        if (array_key_exists('maximumFractionDigits', $digits)) {
            return [];
        }

        $minimum = 0.0;

        // A minimum that is no number widens nothing; the facility is handed
        // it all the same, and refuses it there.
        try {
            $minimum = array_key_exists('minimumFractionDigits', $digits) ? $numbers->of($digits['minimumFractionDigits']) : 0.0;
        } catch (\TypeError) {
        }

        $maximum = is_nan($minimum) || $minimum < 2 ? 2 : $minimum;
        return ['maximumFractionDigits' => is_finite($maximum) && floor($maximum) === $maximum && abs($maximum) < 2 ** 53 ? (int) $maximum : $maximum];
    }

    /**
     * The facility's answer to one request, observed once it answered or
     * refused, where anything observes; the refusal goes on to the modifier.
     * The options are read from `$props` alone, by what the modifier `$as`
     * pins over them, so props kept beside their parser find the facility
     * they asked for before.
     *
     * @param int|float|array{int|float, string} $request
     * @param (\Closure(Request): void)|null $observe
     */
    private static function ask(Api $api, string $locale, Options $options, int|float|array $request, ?\Closure $observe, Numbers $numbers, Props $props, string $as): string
    {
        try {
            $answer = Facility::perform($api, $locale, $options, $request, $numbers, Defaults::isKept($props) ? $props : null, $as);
        } catch (\Throwable $refusal) {
            if ($observe !== null) {
                $observe(new Request($api, $options, $request));
            }

            throw $refusal;
        }

        if ($observe !== null) {
            $observe(new Request($api, $options, $request, $api === Api::PluralRules ? $answer : null));
        }

        return $answer;
    }
}
