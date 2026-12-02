<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal\Intl;

use CurlyMessage\Internal\Intl\LocaleTag;
use CurlyMessage\Internal\Intl\PluralRules;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\RequiresPhpExtension;
use PHPUnit\Framework\TestCase;

#[RequiresPhpExtension('intl')]
final class PluralRulesTest extends TestCase
{
    /** @return iterable<string, array{array<string, mixed>}> */
    public static function roundings(): iterable
    {
        yield 'the default' => [[]];
        yield 'no fraction digit' => [['maximumFractionDigits' => 0]];
        yield 'integer digits padded' => [['minimumIntegerDigits' => 4]];
        yield 'a mode' => [['roundingMode' => 'ceil', 'maximumFractionDigits' => 1]];
        yield 'ordinal' => [['type' => 'ordinal']];
    }

    /**
     * A whole number is in the category of the digits its rounding shows,
     * as the rounding of 21 significant digits, which shows every digit of
     * a whole number a double holds exactly, places it.
     *
     * @param array<string, mixed> $options
     */
    #[DataProvider('roundings')]
    public function testPlacesAWholeNumberByTheDigitsItsRoundingShows(array $options): void
    {
        $numbers = [0, -0.0, 1, -1, 2, 3, 5, 11, 21, 101, 1000000, 1.0, -21.0, 2 ** 52, 2 ** 53 - 1, 2.0 ** 53, 1e21];

        foreach (['en', 'cs', 'fr', 'ru', 'ar', 'lv', 'pl', 'cy'] as $locale) {
            $tag = LocaleTag::of($locale);

            self::assertNotNull($tag);

            $rules = PluralRules::build($tag, $options);
            $every = PluralRules::build($tag, ['type' => $options['type'] ?? 'cardinal', 'maximumSignificantDigits' => 21]);

            foreach ($numbers as $number) {
                self::assertSame($every->select($number), $rules->select($number), "{$locale}, {$number}");
            }
        }
    }

    /** @return iterable<string, array{array<string, mixed>, int|float, string}> */
    public static function shownOtherwise(): iterable
    {
        yield 'a fraction digit shown' => [['minimumFractionDigits' => 1], 1, 'other'];
        yield 'rounded to an increment' => [['roundingIncrement' => 5, 'maximumFractionDigits' => 0], 1, 'other'];
    }

    /**
     * @param array<string, mixed> $options
     */
    #[DataProvider('shownOtherwise')]
    public function testPlacesANumberShownOtherwiseByWhatIsShown(array $options, int|float $number, string $category): void
    {
        $tag = LocaleTag::of('en');

        self::assertNotNull($tag);
        self::assertSame($category, PluralRules::build($tag, $options)->select($number));
    }
}
