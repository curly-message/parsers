<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal\Intl;

use CurlyMessage\Internal\Intl\Digits;
use CurlyMessage\Internal\Intl\Rounding;
use PHPUnit\Framework\Attributes\RequiresPhpExtension;
use PHPUnit\Framework\TestCase;

#[RequiresPhpExtension('intl')]
final class DigitsTest extends TestCase
{
    protected function tearDown(): void
    {
        Digits::clear();
    }

    // A formatter is kept by every property of the rounding: two roundings
    // share one where they are equal, and none where one property differs.
    public function testKeepsAFormatterByEveryPropertyOfTheRounding(): void
    {
        $base = new Rounding(1, 'fraction', 0, 3, 1, 21, 1, 'halfExpand', false);
        // One for each property, which differs from `$base` in it alone.
        $others = [
            'minimumIntegerDigits' => new Rounding(2, 'fraction', 0, 3, 1, 21, 1, 'halfExpand', false),
            'type' => new Rounding(1, 'significant', 0, 3, 1, 21, 1, 'halfExpand', false),
            'minimumFractionDigits' => new Rounding(1, 'fraction', 1, 3, 1, 21, 1, 'halfExpand', false),
            'maximumFractionDigits' => new Rounding(1, 'fraction', 0, 4, 1, 21, 1, 'halfExpand', false),
            'minimumSignificantDigits' => new Rounding(1, 'fraction', 0, 3, 2, 21, 1, 'halfExpand', false),
            'maximumSignificantDigits' => new Rounding(1, 'fraction', 0, 3, 1, 20, 1, 'halfExpand', false),
            'increment' => new Rounding(1, 'fraction', 0, 3, 1, 21, 5, 'halfExpand', false),
            'mode' => new Rounding(1, 'fraction', 0, 3, 1, 21, 1, 'halfEven', false),
            'stripIfInteger' => new Rounding(1, 'fraction', 0, 3, 1, 21, 1, 'halfExpand', true),
        ];
        $properties = array_map(static fn(\ReflectionProperty $property): string => $property->name, (new \ReflectionClass(Rounding::class))->getProperties());

        self::assertSame($properties, array_keys($others));
        Digits::clear();
        $kept = Digits::formatter($base);

        self::assertSame($kept, Digits::formatter(new Rounding(1, 'fraction', 0, 3, 1, 21, 1, 'halfExpand', false)));

        foreach ($others as $name => $other) {
            self::assertNotSame($kept, Digits::formatter($other), $name);
        }
    }
}
