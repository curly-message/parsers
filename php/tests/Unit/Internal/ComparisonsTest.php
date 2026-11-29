<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal;

use CurlyMessage\Internal\Comparisons;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class ComparisonsTest extends TestCase
{
    /** @return iterable<string, array{string, ?float}> */
    public static function numbers(): iterable
    {
        yield 'an integer' => ['12', 12.0];
        yield 'padded' => [' 12 ', 12.0];
        yield 'signed' => ['+12', 12.0];
        yield 'an exponent' => ['1e3', 1000.0];
        yield 'a leading point' => ['.5', 0.5];
        yield 'a trailing point' => ['5.', 5.0];
        yield 'a trailing line feed' => ["12\n", 12.0];
        yield 'an integer no double holds' => ['9007199254740993', 9007199254740992.0];
        yield 'an integer past PHP\'s own' => ['9223372036854775808', 9223372036854775808.0];
        yield 'past every float' => ['1e400', INF];
        yield 'a unit' => ['12px', null];
        yield 'hexadecimal' => ['0x1A', null];
        yield 'a separator' => ['1_000', null];
        yield 'the word Infinity' => ['Infinity', null];
        yield 'empty' => ['', null];
        yield 'blank' => [' ', null];
        yield 'a no-break space before' => ["\u{A0}12", 12.0];
        yield 'an ideographic space after' => ["12\u{3000}", 12.0];
        yield 'a tab, then an ideographic space, before' => ["\t\u{3000}12", 12.0];
        yield 'a vertical tab before, a form feed after' => ["\u{B}12\u{C}", 12.0];
        yield 'a next line before' => ["\u{85}12", null];
        yield 'whitespace inside' => ["1\u{3000}2", null];
    }

    #[DataProvider('numbers')]
    public function testReadsANumberByPhpsNumericStrings(string $text, ?float $number): void
    {
        self::assertSame($number, Comparisons::number($text));
    }

    public function testKeepsTheSignOfAnIntegerZero(): void
    {
        self::assertSame('-0', json_encode(Comparisons::number('-0')));
        self::assertSame('-0', json_encode(Comparisons::number("\u{3000}-0")));
        self::assertSame('0', json_encode(Comparisons::number('0')));
    }
}
