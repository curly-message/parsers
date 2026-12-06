<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit\Internal;

use CurlyMessage\Internal\Placeholder;
use CurlyMessage\Internal\Record;
use CurlyMessage\Internal\Records;
use CurlyMessage\Internal\Scanner;
use CurlyMessage\Internal\Text;
use CurlyMessage\Parser;
use CurlyMessage\Report;
use CurlyMessage\Tests\Unit\Apart;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class RecordsTest extends TestCase
{
    use Apart;

    // What the 10 000 typical messages of the family's set are counted as
    // holding, on every PHP the suite runs on: a record's charge is
    // computed, not measured, so one PHP's is every PHP's.
    private const TYPICAL = 47_920_853;

    private const SET = '61a44c6587c7c484f1d332e609fb63d3cde97a56bb2989312b0f17c5d78ee15d';

    protected function setUp(): void
    {
        Records::clear();
    }

    protected function tearDown(): void
    {
        Records::clear();
    }

    /** @return iterable<string, array{string}> */
    public static function messages(): iterable
    {
        yield 'one placeholder' => ['a {{b}} c'];
        yield 'a selection' => ['{{v:eq; a:A; b:B; c:C; default:D}}'];
        yield 'a placeholder in a value' => ['{{v; a:{{n}}; default:{{m; default:{{o}}}}}}'];
        yield 'an unclosed construct around a placeholder' => ['{{v; a:{{n}}'];
        yield 'an unclosed construct before a placeholder' => ['{{a{{b}}'];
        yield 'a brace before a placeholder' => ['{{{{a}}'];
        yield 'a placeholder in a key' => ['{{a{{b}}}}'];
        yield 'a placeholder in an option key' => ['{{a; {{b}}:c}}'];
        yield 'escaped braces' => ['\\{\\{a}} {{b\\}}}'];
        yield 'opening pairs alone' => [str_repeat('{{', 20)];
        yield 'a line terminator' => ["{{a\u{2028}}} {{b}}"];
        yield 'a catalogue line' => ['{{name}} has {{count:plural; one:{{count}} item; other:{{count}} items; default:nothing}} in {{place; default:the cart}}'];

        mt_srand(191);

        for ($at = 0; $at < 200; $at += 1) {
            $text = '';

            for ($length = mt_rand(2, 60); $length > 0; $length -= 1) {
                $text .= ['{{', '}}', '{', '}', ';', ':', '\\', 'a', 'v', ' ', 'default', "\n"][mt_rand(0, 11)];
            }

            yield "written at random, {$at}" => [$text];
        }

        mt_srand();
    }

    #[DataProvider('messages')]
    public function testARecordHoldsWhatAFreshReadingSettlesAndNothingElse(string $text): void
    {
        $record = Records::admit($text);

        self::assertInstanceOf(Record::class, $record);

        // Everything a walk can ask, of the whole text and of each span a
        // placeholder declares, asked of a scanner that starts from nothing.
        $fresh = new Scanner($text);
        $recorded = new Scanner($text, $record->verdicts);
        $spans = [[0, strlen($text)]];
        $placeholders = [];
        $walked = [];

        while ($spans !== []) {
            [$from, $to] = array_pop($spans);
            $start = $from;
            $pieces = [$to];

            while (($match = $fresh->next($from, $to)) !== null) {
                self::assertSame($match, $recorded->next($from, $to));
                $pieces[] = Text::unesc(substr($text, $from, $match[0] - $from));
                array_push($pieces, ...$match);
                [$open, $from] = $match;
                $placeholder = Placeholder::parse($text, $open, $from, $fresh);
                $placeholders[$open] = $placeholder;

                foreach ($placeholder->options as [, $span]) {
                    $spans[] = $span;
                }

                if ($placeholder->inlineDefault !== null) {
                    $spans[] = $placeholder->inlineDefault;
                }
            }

            self::assertNull($recorded->next($from, $to));
            $pieces[] = Text::unesc(substr($text, $from, $to - $from));
            $walked[$start] = $pieces;
        }

        ksort($placeholders);
        $kept = $record->placeholders;
        ksort($kept);

        self::assertEquals($placeholders, $kept);

        // A span is planned as a walk of it renders it, and only one a walk
        // renders, the message's own first.
        $planned = [];

        foreach ([0 => 0] + $record->spans as $start => $begins) {
            $end = $record->plan[$begins + 1];

            self::assertIsInt($end);
            $planned[$start] = [$record->plan[$begins], ...array_slice($record->plan, $begins + 2, $end - $begins - 1)];
        }

        ksort($planned);
        ksort($walked);

        self::assertCount(array_sum(array_map(count(...), $planned)) + count($planned), $record->plan);

        // A record that plans the whole walk keeps no verdict, since the walk
        // asks the scanner nothing; one that plans part keeps each.
        if ($record->verdicts === []) {
            self::assertSame($walked, $planned);
        } else {
            self::assertSame(array_intersect_key($walked, $planned), $planned);
            self::assertSame($record->verdicts, $recorded->verdicts(), 'The walk settled a verdict the record lacks.');

            foreach ($fresh->verdicts() as $open => $close) {
                self::assertSame($close, $record->verdicts[$open]);
            }
        }
    }

    #[DataProvider('messages')]
    public function testAKeptMessageResolvesAsOneReadAfresh(string $text): void
    {
        $resolved = static function () use ($text): array {
            $reports = [];
            $parser = new Parser(onReport: static function (Report $report) use (&$reports): void {
                $reports[] = [$report->code, $report->origin, $report->text, $report->limit];
            });

            return [$parser->resolve($text, ['a' => 'A', 'v' => 'a', 'n' => 2, 'count' => 1, 'name' => 'N']), $reports];
        };

        $fresh = $resolved();
        self::assertSame([0, 0], Records::kept());

        $record = Records::admit($text);

        self::assertSame($fresh, $resolved());
        self::assertSame(str_contains($text, '{{') ? $record : null, str_contains($text, '{{') ? Records::of($text) : null);
    }

    public function testKeepsNothingOfTheFirstMessagesAProcessResolves(): void
    {
        $parser = new Parser();

        for ($at = 0; $at < Records::KEPT_EVERY; $at += 1) {
            self::assertSame("{$at} A", $parser->resolve("{$at} {{a}}", ['a' => 'A']));
        }

        self::assertSame([0, 0], Records::kept());
    }

    public function testKeepsAMessageResolvedOftenAndNoneWithoutAPlaceholder(): void
    {
        $parser = new Parser();

        for ($at = 0; $at < 2000; $at += 1) {
            $parser->resolve('{{a}} often', ['a' => 'A']);
            $parser->resolve('No placeholder, {a}.');
        }

        self::assertSame(1, Records::kept()[0]);
        self::assertNotNull(Records::of('{{a}} often'));
    }

    public function testLooksUpNoMessageLongerThanTheLongestKept(): void
    {
        $longest = str_pad('{{a}}', Records::KEPT_LENGTH, ' ');
        $longer = $longest . ' ';
        $parser = new Parser();

        self::assertNull(Records::admit($longer));
        self::assertNotNull(Records::admit($longest));

        for ($at = 0; $at < 2000; $at += 1) {
            $parser->resolve($longer, ['a' => 'A']);
        }

        self::assertSame(1, Records::kept()[0]);
        self::assertNull(Records::of($longer));
        self::assertSame('A' . str_repeat(' ', Records::KEPT_LENGTH - 4), $parser->resolve($longer, ['a' => 'A']));
    }

    public function testKeepsTheTextAloneOfAMessageWhoseRecordIsCountedPastWhatOneMayHold(): void
    {
        $kept = str_repeat('{{a}} ', 20);
        $large = str_repeat('{{a; b:c; d:e}} ', 100);

        self::assertLessThanOrEqual(Records::KEPT_LENGTH, strlen($large));

        $record = Records::admit($large);

        self::assertNotNull($record);
        self::assertGreaterThan(Records::KEPT_RECORD, $record->charge);
        // What it read serves the resolution that asked, as far as it read.
        self::assertNotSame([], $record->placeholders);
        self::assertLessThan(100, count($record->placeholders));
        // Its walk is planned in part, so the scanner keeps its verdicts.
        $fresh = new Scanner($large);

        for ($at = 0; ($match = $fresh->next($at, strlen($large))) !== null;) {
            $at = $match[1];
        }

        self::assertNotSame([], $fresh->verdicts());

        foreach ($fresh->verdicts() as $open => $close) {
            self::assertSame($close, $record->verdicts[$open]);
        }

        // The message is found from then on, so nothing reads it whole again.
        $found = Records::of($large);

        self::assertNotNull($found);
        self::assertSame([[], [], [], []], [$found->verdicts, $found->placeholders, $found->plan, $found->spans]);
        self::assertSame([1, $found->charge], Records::kept());
        self::assertLessThan(Records::KEPT_RECORD, $found->charge);
        self::assertSame(str_repeat('c ', 100), (new Parser())->resolve($large, ['a' => 'b']));

        self::assertSame(Records::admit($kept), Records::of($kept));
        self::assertCount(2, self::table());
    }

    public function testFindsNoRecordTheTableNoLongerHolds(): void
    {
        $record = Records::admit('{{a}} again');

        self::assertSame($record, Records::of('{{a}} again'));

        Records::clear();

        self::assertNotSame($record, Records::of('{{a}} again'));
        self::assertSame([0, 0], Records::kept());
    }

    public function testReadsFewRecordsForAProcessThatResolvesEachMessageOnce(): void
    {
        $parser = new Parser();

        for ($at = 0; $at < 4000; $at += 1) {
            self::assertSame("{$at} A", $parser->resolve("{$at} {{a}}", ['a' => 'A']));
        }

        // One message in 16 until 64 lookups in a row found nothing, and
        // one in 16 of the one lookup in 64 made after them.
        self::assertGreaterThan(0, Records::kept()[0]);
        self::assertLessThan(64, Records::kept()[0]);

        for ($at = 0; $at < 40000; $at += 1) {
            $parser->resolve('{{a}} often', ['a' => 'A']);
        }

        self::assertNotNull(Records::admit('{{b}}'));
        self::assertNotNull(Records::of('{{a}} often'));
    }

    public function testLetsGoOfTheOldestRecordsWhereANewOneDoesNotFit(): void
    {
        $text = static fn(int $at): string => str_pad(sprintf('%04d {{count:plural; one:{{count}} item; other:{{count}} items}}', $at), 80);
        $first = Records::admit($text(0));

        self::assertNotNull($first);

        $each = $first->charge;
        $fit = intdiv(Records::KEPT_BUDGET, $each);

        for ($at = 1; $at < $fit; $at += 1) {
            Records::admit($text($at));
        }

        self::assertSame([$fit, $fit * $each], Records::kept());
        self::assertSame($first, Records::of($text(0)));

        Records::admit($text($fit));

        self::assertSame([$fit, $fit * $each], Records::kept());
        self::assertSame($text(1), self::table()[0]->text);
        self::assertSame($text($fit), self::table()[$fit - 1]->text);
        // The record last found goes with the table's, and is not found again.
        self::assertNotSame($first, Records::of($text(0)));

        for ($at = 0; $at < 5 * $fit; $at += 1) {
            Records::admit("again {$at} {{a}} {{b; c:d}}");
            self::assertLessThanOrEqual(Records::KEPT_BUDGET, Records::kept()[1]);
        }

        self::assertSame(array_sum(array_map(static fn(Record $record): int => $record->charge, self::table())), Records::kept()[1]);
    }

    public function testKeepsTheOrderOfItsRecordsAsTheyAreLetGo(): void
    {
        for ($at = 0; $at < 8; $at += 1) {
            for ($each = 0; $each < 2_500; $each += 1) {
                Records::admit("{$at} {$each} " . str_repeat('{{a; b:{{c}}}} ', 6));
            }

            $order = (new \ReflectionClass(Records::class))->getStaticPropertyValue('order');
            $table = (new \ReflectionClass(Records::class))->getStaticPropertyValue('table');

            self::assertIsArray($order);
            self::assertIsArray($table);
            $last = array_key_last($order);

            self::assertIsInt($last);
            self::assertSame(array_keys($table), array_values($order));
            self::assertLessThanOrEqual(2 * count($table) + 1, $last + 1);
        }
    }

    /** @return array{count: int, index: string, typical: list<string>, heaviest: list<string>} */
    private static function set(): array
    {
        $file = __DIR__ . '/kept.json';

        self::assertSame(self::SET, hash_file('sha256', $file));

        /** @var array{count: int, index: string, typical: list<string>, heaviest: list<string>} */
        return json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
    }

    public function testHoldsTheTypicalMessagesWithAFifthMore(): void
    {
        $set = self::set();
        gc_collect_cycles();
        $before = memory_get_usage();

        for ($at = 0; $at < $set['count']; $at += 1) {
            self::assertNotNull(Records::admit(str_replace($set['index'], (string) $at, $set['typical'][$at % count($set['typical'])])));
        }

        $held = memory_get_usage() - $before;
        [$kept, $counted] = Records::kept();

        self::assertSame($set['count'], $kept);
        self::assertLessThanOrEqual(self::TYPICAL, $counted);
        self::assertGreaterThanOrEqual($held, $counted);
        self::assertGreaterThanOrEqual(1.1, Records::KEPT_BUDGET / self::TYPICAL);
        self::assertLessThanOrEqual(1.3, Records::KEPT_BUDGET / self::TYPICAL);
    }

    /** @return iterable<string, array{string}> */
    public static function heaviest(): iterable
    {
        foreach (self::set()['heaviest'] as $shape) {
            yield $shape => [$shape];
        }
    }

    #[DataProvider('heaviest')]
    public function testHoldsWithinTheBoundWhatTheHeaviestMessagesFillItWith(string $shape): void
    {
        $index = self::set()['index'];
        $count = 0;
        $message = static fn(int $at, int $repeated): string => str_replace($index, (string) $at, $index . str_repeat($shape, $repeated));

        // The most repetitions of the shape a message is kept with a record
        // of, whole or in part, and not its text alone, for the longest
        // index the fill writes.
        $low = 0;
        $high = intdiv(Records::KEPT_LENGTH, strlen($shape)) + 1;

        while ($high - $low > 1) {
            $middle = intdiv($low + $high, 2);
            $text = $message(99_999, $middle);
            Records::clear();
            Records::admit($text);
            $found = Records::of($text);

            if ($found !== null && strlen($text) <= Records::KEPT_LENGTH && ($found->plan !== [] || $found->placeholders !== [])) {
                $low = $middle;
            } else {
                $high = $middle;
            }
        }

        self::assertGreaterThan(0, $low);
        Records::clear();
        gc_collect_cycles();
        $before = memory_get_usage();
        $peak = 0;
        $over = \PHP_INT_MIN;

        // Past the bound, and on until more records are let go than are
        // kept twice over, so that the order and the table pass the most
        // places of records let go they hold, where the order is given back.
        do {
            Records::admit($message($count, $low));
            $count += 1;
            $held = memory_get_usage() - $before;
            [$kept, $counted] = Records::kept();
            $peak = max($peak, $held);
            $over = max($over, $held - $counted);
        } while ($count - $kept < 2 * $kept + 100);

        $record = Records::of($message($count - 1, $low));

        self::assertNotNull($record);
        self::assertNotSame([], [...$record->plan, ...$record->placeholders]);
        self::assertGreaterThan(Records::KEPT_BUDGET - Records::KEPT_RECORD - 1_024, $counted);
        self::assertLessThanOrEqual(Records::KEPT_BUDGET, $counted);
        self::assertLessThanOrEqual(0, $over);
        self::assertLessThanOrEqual(Records::KEPT_BUDGET, $peak);
        self::assertGreaterThan(0, $kept);
    }

    /** @return iterable<string, array{\Closure(int): string}> */
    public static function shapes(): iterable
    {
        yield 'one placeholder' => [static fn(int $at): string => "{$at} {{n}}"];
        yield 'a selection' => [static fn(int $at): string => "{$at} {{v:eq; a:A; b:B; c:C}}"];
        yield 'a plural' => [static fn(int $at): string => "{$at} {{count:plural; one:{{count}} item; other:{{count}} items; default:none}}"];
        yield 'placeholders in a row' => [static fn(int $at): string => "{$at} " . str_repeat('{{a}} ', 16)];
        yield 'options of escaped text' => [static fn(int $at): string => "{$at} {{v; a:\\{\\{x; b:y\\}\\}; c:{{w}} z}}"];
        yield 'many options' => [static fn(int $at): string => "{$at} {{v; " . implode('; ', array_map(static fn(int $key): string => "k{$key}:v", range(1, 12))) . '}}'];
        yield 'nested defaults' => [static fn(int $at): string => "{$at} " . str_repeat('{{a; b:', 6) . 'x' . str_repeat('}}', 6)];
        yield 'long names' => [static fn(int $at): string => "{$at} {{" . str_repeat('k', 200) . ':' . str_repeat('m', 100) . '; ' . str_repeat('o', 300) . ':x}}'];
        yield 'a long text' => [static fn(int $at): string => "{$at} {{a}} " . str_repeat('t', 3200)];
        yield 'a text of the longest kept' => [static fn(int $at): string => str_pad("{$at} {{a}}", Records::KEPT_LENGTH, ' ')];

        yield 'placeholders settled from the inside' => [static fn(int $at): string => "{$at} " . str_repeat('{{a; b:{{c; d:{{e}}}}}} ', 2)];

        // Offsets that leave PHP's table at twice what their count needs: a
        // dense run that grows it, one offset that doubles it, and one far
        // enough to turn it into a hash of the size it reached.
        foreach ([16, 32, 64] as $size) {
            yield "a table of offsets left at {$size} slots" => [static fn(int $at): string => str_pad(str_pad(str_repeat('{', intdiv($size, 2) + 2), $size) . '{{', 4 * $size + 1) . "{{ {$at}"];
        }

        // Arrays of offsets around the sizes at which PHP grows their table.
        foreach ([9, 17, 33, 40] as $pairs) {
            yield "{$pairs} opening pairs" => [static fn(int $at): string => "{$at} " . str_repeat('{{ ', $pairs)];
        }
    }

    /** @param \Closure(int): string $shape */
    #[DataProvider('shapes')]
    public function testCountsARecordAsHoldingNoLessThanItHolds(\Closure $shape): void
    {
        $count = 300;
        $texts = [];

        for ($at = 0; $at < $count; $at += 1) {
            $texts[] = $shape($at);
        }

        Records::admit($shape($count));
        Records::clear();
        gc_collect_cycles();

        $before = memory_get_usage();

        foreach ($texts as $text) {
            Records::admit($text);
        }

        // A record holds its text, which this test holds too: PHP counts it
        // once, and a record must count it as its own.
        $held = memory_get_usage() - $before + array_sum(array_map(static fn(Record $record): int => strlen($record->text), self::table()));
        [$kept, $counted] = Records::kept();

        self::assertGreaterThan(0, $kept, 'The shape is one a record may hold.');
        self::assertGreaterThanOrEqual($held, $counted);
        self::assertLessThanOrEqual(Records::KEPT_BUDGET, $counted);
    }

    public function testCountsWhatItKeepsWhateverTheCollectorRunsMeanwhile(): void
    {
        $parser = new Parser();
        $ran = 0;
        $cycle = static function () use ($parser, &$ran): void {
            $garbage = new class {
                public ?object $self = null;

                public ?\Closure $then = null;

                public function __destruct()
                {
                    ($this->then ?? static fn(): null => null)();
                }
            };
            $garbage->self = $garbage;
            $garbage->then = static function () use ($parser, &$ran): void {
                $ran += 1;

                for ($at = 0; $at < 40; $at += 1) {
                    $parser->resolve("{$ran} in a destructor {{a}}", ['a' => 'A']);
                }

                Records::admit("{$ran} admitted in a destructor {{a}}");
            };
        };

        for ($at = 0; $at < 600; $at += 1) {
            for ($cycles = 0; $cycles < 20; $cycles += 1) {
                $cycle();
            }

            Records::admit("{$at} " . str_repeat('{{a; b:{{c}}}} ', 6));
            self::assertSame("{$at} A", $parser->resolve("{$at} {{a}}", ['a' => 'A']));
        }

        gc_collect_cycles();

        self::assertGreaterThan(0, $ran);
        self::assertSame(array_sum(array_map(static fn(Record $record): int => $record->charge, self::table())), Records::kept()[1]);
        self::assertLessThanOrEqual(Records::KEPT_BUDGET, Records::kept()[1]);
    }

    public function testKeepsNothingWhereTheSystemGivesNoRandomBytes(): void
    {
        self::assertSame(
            ['outputs' => ['1 of A'], 'asked' => 1, 'kept' => [0, 0]],
            self::apart('unseeded', '400', '128M'),
        );
    }

    /** @return list<Record> the records kept, the oldest first */
    private static function table(): array
    {
        $table = (new \ReflectionClass(Records::class))->getStaticPropertyValue('table');

        self::assertIsArray($table);

        return array_values(array_filter($table, static fn(mixed $record): bool => $record instanceof Record));
    }
}
