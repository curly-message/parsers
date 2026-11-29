<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal\Intl;

use CurlyMessage\Internal\Intl\Cache;
use PHPUnit\Framework\TestCase;

final class CacheTest extends TestCase
{
    public function testSpellsRequestsThatDifferUnderKeysThatDiffer(): void
    {
        // Each request is another: a value of another type, a text that
        // spells what a boundary of the key is spelled with, a part moved
        // from one place of the request to the next.
        $requests = [
            ['NumberFormat', 'en', []],
            ['PluralRules', 'en', []],
            ['NumberFormat', 'cs', []],
            ['NumberFormat', 'en', ['style' => 'percent']],
            ['NumberFormat', 'en', ['style' => null]],
            ['NumberFormat', 'en', ['style' => '']],
            ['NumberFormat', 'en', ['style' => 'N;']],
            ['NumberFormat', 'en', ['minimumFractionDigits' => 1]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => '1']],
            ['NumberFormat', 'en', ['minimumFractionDigits' => 1.0]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => true]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => 0.0]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => -0.0]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => 0]],
            ['NumberFormat', 'en', ['minimumFractionDigits' => false]],
            ['NumberFormat', 'en', ['style' => 'a', 'currency' => 'b']],
            ['NumberFormat', 'en', ['currency' => 'b', 'style' => 'a']],
            ['NumberFormat', 'en', ['style' => 'a";s:8:"currency";s:1:"b']],
            ['NumberFormat', 'en', ['style";s:1:"a";s:8:"currency' => 'b']],
            ['NumberFormat', 'en";a:1:{s:5:"style";s:1:"a";}', []],
            ['NumberFormat', 'en', ['style' => 'a;}']],
            ['NumberFormat', 'e', ['n' => 'x']],
            ['NumberFormat', 'en', [0 => 'x']],
            ['NumberFormat', 'en', ['0x' => 'x']],
        ];
        $keys = [];

        foreach ($requests as [$api, $locale, $options]) {
            $key = Cache::key($api, $locale, $options);

            self::assertNotNull($key);
            self::assertSame($key, Cache::key($api, $locale, $options));
            $keys[] = $key;
        }

        self::assertCount(count($requests), array_unique($keys));
    }

    public function testSpellsNoKeyForARequestTooLongOrOfNoScalar(): void
    {
        $longest = str_repeat('x', 64);

        self::assertNotNull(Cache::key('NumberFormat', $longest, [$longest => $longest]));
        self::assertNull(Cache::key('NumberFormat', $longest . 'x', []));
        self::assertNull(Cache::key('NumberFormat', 'en', [$longest . 'x' => 1]));
        self::assertNull(Cache::key('NumberFormat', 'en', ['style' => $longest . 'x']));
        self::assertNull(Cache::key('NumberFormat', 'en', ['style' => ['percent']]));
        self::assertNull(Cache::key('NumberFormat', 'en', ['style' => new \stdClass()]));
    }
}
