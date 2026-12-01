<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal;

use CurlyMessage\Internal\Defaults;
use CurlyMessage\Internal\Intl\Cache;
use CurlyMessage\ModifierInput;
use CurlyMessage\Parser;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\RequiresPhpExtension;
use PHPUnit\Framework\TestCase;

final class DefaultsTest extends TestCase
{
    protected function setUp(): void
    {
        Cache::clear();
    }

    protected function tearDown(): void
    {
        Cache::clear();
    }

    public function testHandsEveryResolutionOfAParserTheSamePropsForAName(): void
    {
        $seen = [];
        $modifier = static function (ModifierInput $input) use (&$seen): string {
            $seen[] = $input->props;

            return json_encode($input->props->toArray(), JSON_THROW_ON_ERROR);
        };
        $parser = new Parser(['m' => $modifier], ['m' => ['a' => 1]]);

        self::assertSame('{"a":1}{"a":1}', $parser->resolve('{{v:m}}{{w:m}}', ['v' => 1, 'w' => 2]));
        self::assertSame('{"a":1}', $parser->resolve('{{v:m}}', ['v' => 1]));
        self::assertCount(3, $seen);
        self::assertSame($seen[0], $seen[1]);
        self::assertSame($seen[0], $seen[2]);
        self::assertTrue(Defaults::isKept($seen[0]));
    }

    // A wrapper's own props, or the call's, are laid over the defaults, and
    // are not kept.
    public function testKeepsNoPropsAnotherLayerConfigures(): void
    {
        $seen = [];
        $modifier = static function (ModifierInput $input) use (&$seen): string {
            $seen[] = $input->props;

            return json_encode($input->props->toArray(), JSON_THROW_ON_ERROR);
        };
        $parser = new Parser(['m' => $modifier], ['m' => ['a' => 1]]);

        self::assertSame('{"a":1,"b":2}', $parser->resolve('{{v:m}}', ['v' => ['value' => 1, 'props' => ['m' => ['b' => 2]]]]));
        self::assertSame('{"a":1,"c":3}', $parser->resolve('{{v:m}}', ['v' => 1], ['m' => ['c' => 3]]));
        self::assertCount(2, $seen);
        self::assertFalse(Defaults::isKept($seen[0]));
        self::assertFalse(Defaults::isKept($seen[1]));
    }

    public function testKeepsWhatEachParserComposesApart(): void
    {
        $modifier = static fn(ModifierInput $input): string => json_encode($input->props->toArray(), JSON_THROW_ON_ERROR);
        $one = new Parser(['m' => $modifier], ['m' => ['a' => 1]]);
        $two = new Parser(['m' => $modifier], ['m' => ['a' => 2]]);

        self::assertSame('{"a":1}', $one->resolve('{{v:m}}', ['v' => 1]));
        self::assertSame('{"a":2}', $two->resolve('{{v:m}}', ['v' => 1]));
        self::assertSame('{"a":1}', $one->resolve('{{v:m}}', ['v' => 1]));
    }

    /** @return iterable<string, array{\Closure(): array{array<array-key, mixed>|\stdClass, \Closure(): void}}> */
    public static function changing(): iterable
    {
        yield 'defaults of stdClass' => [static function (): array {
            $defaults = new \stdClass();
            $defaults->m = ['a' => 1];

            return [$defaults, static function () use ($defaults): void {
                $defaults->m = ['a' => 2];
            }];
        }];

        yield 'a name configured with stdClass' => [static function (): array {
            $props = new \stdClass();
            $props->a = 1;

            return [['m' => $props], static function () use ($props): void {
                $props->a = 2;
            }];
        }];

        yield 'a name held by reference' => [static function (): array {
            $props = ['a' => 1];
            $defaults = ['m' => &$props];

            return [$defaults, static function () use (&$props): void {
                $props['a'] = 2;
            }];
        }];

        yield 'a property held by reference' => [static function (): array {
            $value = 1;
            $defaults = ['m' => ['a' => &$value]];

            return [$defaults, static function () use (&$value): void {
                $value = 2;
            }];
        }];
    }

    /** @param \Closure(): array{array<array-key, mixed>|\stdClass, \Closure(): void} $make */
    #[DataProvider('changing')]
    public function testReadsDefaultsThatMayChangeAtEachResolution(\Closure $make): void
    {
        [$defaults, $change] = $make();
        $seen = [];
        $modifier = static function (ModifierInput $input) use (&$seen): string {
            $seen[] = $input->props;

            return json_encode($input->props->toArray(), JSON_THROW_ON_ERROR);
        };
        $parser = new Parser(['m' => $modifier], $defaults);

        self::assertSame('{"a":1}', $parser->resolve('{{v:m}}', ['v' => 1]));
        $change();
        self::assertSame('{"a":2}', $parser->resolve('{{v:m}}', ['v' => 1]));
        self::assertFalse(Defaults::isKept($seen[0]));
    }

    public function testKeepsOnePropsForEveryNameNothingConfigures(): void
    {
        $seen = [];
        $modifier = static function (ModifierInput $input) use (&$seen): string {
            $seen[] = $input->props;

            return '';
        };

        (new Parser(['m' => $modifier, 'n' => $modifier]))->resolve('{{v:m}}{{v:n}}', ['v' => 1]);
        (new Parser(['m' => $modifier], ['o' => ['a' => 1]]))->resolve('{{v:m}}', ['v' => 1]);

        self::assertCount(3, $seen);
        self::assertSame(Defaults::empty(), $seen[0]);
        self::assertSame(Defaults::empty(), $seen[1]);
        self::assertSame(Defaults::empty(), $seen[2]);
        self::assertSame([], Defaults::empty()->toArray());
    }

    #[RequiresPhpExtension('intl')]
    public function testFormatsWithTheDefaultsOfEachParser(): void
    {
        $two = new Parser([], ['number' => ['minimumFractionDigits' => 2]]);
        $none = new Parser([], ['number' => ['minimumFractionDigits' => 0]]);

        self::assertSame('1.00', $two->resolve('{{n:number}}', ['n' => 1], null, 'en'));
        self::assertSame('1', $none->resolve('{{n:number}}', ['n' => 1], null, 'en'));
        self::assertSame('1,00', $two->resolve('{{n:number}}', ['n' => 1], null, 'de'));
        self::assertSame('1.00', $two->resolve('{{n:number}}', ['n' => 1], null, 'en'));
    }

    #[RequiresPhpExtension('intl')]
    public function testFormatsWithDefaultsThatChangedSinceTheLastResolution(): void
    {
        $defaults = new \stdClass();
        $defaults->number = ['minimumFractionDigits' => 2];
        $parser = new Parser([], $defaults);

        self::assertSame('1.00', $parser->resolve('{{n:number}}', ['n' => 1], null, 'en'));
        $defaults->number = ['minimumFractionDigits' => 1];
        self::assertSame('1.0', $parser->resolve('{{n:number}}', ['n' => 1], null, 'en'));
        self::assertSame(0, Cache::asks());
    }

    // Locale data is kept for 64 locales, and so is what kept props asked
    // in each.
    #[RequiresPhpExtension('intl')]
    public function testRecordsTheRequestsOfKeptPropsInAsManyLocalesAsLocaleDataIsKept(): void
    {
        $parser = new Parser([], ['number' => ['minimumFractionDigits' => 2]]);
        $locales = [];

        $available = \ResourceBundle::getLocales('');

        foreach (is_array($available) ? $available : [] as $locale) {
            if (count($locales) < 72 && is_string($locale) && !str_contains($locale, '@')) {
                $locales[] = $locale;
            }
        }

        self::assertCount(72, $locales);

        foreach ($locales as $locale) {
            $parser->resolve('{{n:number}}{{n:plural; other:x}}', ['n' => 1], null, $locale);
        }

        self::assertSame(2 * 64, Cache::asks());
        self::assertSame('1.00', $parser->resolve('{{n:number}}', ['n' => 1], null, 'en'));
    }
}
