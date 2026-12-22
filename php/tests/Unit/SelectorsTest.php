<?php

declare(strict_types=1);

namespace CurlyMessage\Tests\Unit;

use CurlyMessage\Cst;
use CurlyMessage\Cst\Node;
use CurlyMessage\Cst\NodeType;
use CurlyMessage\Internal\Scanner;
use CurlyMessage\Internal\Selections;
use CurlyMessage\ModifierInput;
use CurlyMessage\Parser;
use CurlyMessage\Selector;
use CurlyMessage\SelectorBranch;
use CurlyMessage\SelectorKind;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\RequiresPhpExtension;
use PHPUnit\Framework\TestCase;
use Random\Engine\Mt19937;
use Random\Randomizer;

/**
 * The selections a message makes: the cases every implementation shares,
 * then what holds the reader to the resolution it describes, both ways.
 *
 * @phpstan-type Reported array{param: string, kind: string, branches: list<string>, when: list<array{param: string, branch: string}>}
 */
final class SelectorsTest extends TestCase
{
    // Between them they put a number no option names in every category.
    private const LOCALES = ['cy', 'en', 'fr', 'ar', 'sl'];

    private const NUMBERS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '18', '20', '21', '100', '101', '1000000', '0.5', '1.5'];

    /** @return iterable<string, array{string, list<string>, list<Reported>}> */
    public static function cases(): iterable
    {
        /** @var list<array{name: string, message: string, registered: list<string>, selectors: list<Reported>}> $cases */
        $cases = json_decode((string) file_get_contents(dirname(__DIR__) . '/selectors.json'), true, flags: JSON_THROW_ON_ERROR);

        foreach ($cases as $case) {
            yield $case['name'] => [$case['message'], $case['registered'], $case['selectors']];
        }
    }

    /**
     * The cases but those that write an inequality, whose option no value is
     * looked for to select.
     *
     * @return iterable<string, array{string, list<string>}>
     */
    public static function selectingCases(): iterable
    {
        foreach (self::cases() as $name => [$message, $registered]) {
            if (!self::compares($message)) {
                yield $name => [$message, $registered];
            }
        }
    }

    /**
     * @param list<string> $registered
     * @param list<Reported> $expected
     */
    #[DataProvider('cases')]
    public function testAnswersAsTheSharedCaseSays(string $message, array $registered, array $expected): void
    {
        self::assertSame($expected, self::reported(new Parser(self::reading($registered)), $message));
    }

    /**
     * What is reported can be performed: where each enclosing selection is
     * given a value that selects its branch, resolution reads the value of
     * the one reported. Every key is renamed first, so that a value read is
     * the value of one placeholder.
     *
     * @param list<string> $registered
     */
    #[DataProvider('selectingCases')]
    #[RequiresPhpExtension('intl')]
    public function testReportsWhatSomePayloadHasResolutionRead(string $message, array $registered): void
    {
        $message = self::renamed($message);
        $parser = new Parser(self::reading($registered));
        $selectors = $parser->selectors($message);

        $this->addToAssertionCount(1);

        foreach ($selectors as $selector) {
            self::assertTrue(self::reachable($parser, $message, $selector, $selectors), "Nothing reads {$selector->param} of {$message}.");
        }
    }

    /**
     * What resolution performs is reported: over messages written at random,
     * each placeholder with a key of its own, a selection whose value was
     * read is one the reader answers.
     */
    public function testReportsEverySelectionResolutionReads(): void
    {
        $random = new Randomizer(new Mt19937(20_261_222));
        $parser = new Parser(self::reading(['pick']));
        $read = 0;

        for ($round = 0; $round < 3_000; $round += 1) {
            /** @var array<string, string> $selections kind by key */
            $selections = [];
            $met = 0;
            $message = self::written($random, 1, $met, $selections);
            $reported = [];

            foreach ($parser->selectors($message) as $selector) {
                $reported[$selector->param] = $selector->kind->value;
            }

            self::assertSame([], array_diff_assoc($reported, $selections), $message);

            foreach (['cy', 'en', null] as $locale) {
                $payload = [];

                for ($at = 0; $at < $met; $at += 1) {
                    $payload["p{$at}"] = new Watched(self::one($random, ['0', '1', '2', '3', '6', '10', '1.5', 'a', 'A', 'one', 'zz', '']));
                }

                $parser->resolve($message, $payload, locale: $locale);

                foreach ($payload as $key => $value) {
                    if ($value->read && isset($selections[$key])) {
                        $read += 1;
                        self::assertArrayHasKey($key, $reported, $message);
                    }
                }
            }
        }

        self::assertGreaterThan(3_000, $read);
    }

    /** @return iterable<string, array{string}> */
    public static function magic(): iterable
    {
        foreach (['__get', '__construct', '__invoke', '__proto__', 'constructor', 'toString', 'this', "\0*\0x"] as $name) {
            yield addcslashes($name, "\0") => [$name];
        }
    }

    #[DataProvider('magic')]
    public function testReadsAMagicNameAsAnyOther(string $name): void
    {
        $message = "{{{$name}; {$name}:{{{$name}:plural; {$name}:x; one:y}}}}{{a:{$name}; x:{{b; y}}}}";
        $selections = [
            ['param' => $name, 'kind' => 'select', 'branches' => [$name], 'when' => []],
            ['param' => $name, 'kind' => 'plural', 'branches' => [$name, 'one'], 'when' => [['param' => $name, 'branch' => $name]]],
        ];
        $held = ['param' => 'b', 'kind' => 'select', 'branches' => ['y'], 'when' => []];

        self::assertSame($selections, self::reported(new Parser(), $message));
        // Registered, it is a modifier that may read every option.
        self::assertSame([...$selections, $held], self::reported(new Parser(self::reading([$name])), $message));
        self::assertSame([...$selections, $held], self::reported(new Parser((object) self::reading([$name])), $message));
    }

    public function testKeepsANumericNameText(): void
    {
        self::assertSame(
            [
                ['param' => '0', 'kind' => 'plural', 'branches' => ['1', '01', '1.0', '-0', '0', '9223372036854775808'], 'when' => []],
                ['param' => '7', 'kind' => 'select', 'branches' => ['5'], 'when' => [['param' => '0', 'branch' => '1']]],
                ['param' => '8', 'kind' => 'select', 'branches' => ['5'], 'when' => [['param' => '0', 'branch' => '-0']]],
            ],
            self::reported(new Parser(), '{{0:plural; 1:{{7; 5:x}}; 01:{{7; 5:x}}; 1.0:y; 1:{{7; 5:x}}; -0:{{8; 5:x}}; 0:{{7; 5:x}}; 9223372036854775808:z}}'),
        );
        self::assertCount(1, (new Parser([5 => new Shouting()]))->selectors('{{a:5; x:{{b; y}}}}'));
    }

    public function testNeverSelectsByANumberPastTheFinite(): void
    {
        self::assertCount(1, (new Parser())->selectors('{{n:plural; 1e999:{{a; x}}; one:y}}'));
        self::assertCount(2, (new Parser())->selectors('{{n:plural; 1e30:{{a; x}}; one:y}}'));
    }

    public function testReadsTheRegistryAsAResolutionDoes(): void
    {
        $message = '{{a:eq; x:y}}';
        $entry = 'strtoupper';
        $registry = ['eq' => &$entry];
        $parser = new Parser($registry);

        // An entry that is no closure and no invokable object registers nothing.
        self::assertCount(1, $parser->selectors($message));

        foreach ([null, [new Shouting(), '__invoke'], new \stdClass()] as $none) {
            self::assertCount(1, (new Parser(['eq' => $none]))->selectors($message));
        }

        $entry = new Shouting();

        self::assertSame([], $parser->selectors($message));

        $late = new \stdClass();
        $parser = new Parser($late);

        self::assertCount(1, $parser->selectors($message));

        $late->eq = new Shouting();

        self::assertSame([], $parser->selectors($message));
    }

    public function testRunsNoHostCodeAndReportsNothing(): void
    {
        $ran = 0;
        $parser = new Parser(
            ['pick' => static function () use (&$ran): string {
                $ran += 1;

                return '';
            }],
            onReport: static function () use (&$ran): void {
                $ran += 1;
            },
        );

        self::assertCount(2, $parser->selectors('{{a:pick; x:{{b:plural}}}}{{c:nobody; x:{{d; y}}}}{{e:ordinal; one:x}}'));
        self::assertSame(0, $ran);
    }

    /** A parser 1.0.0 serialized holds what this one reads, so the reader asks it for nothing more. */
    public function testAnswersOnAParserSerializedBy100(): void
    {
        $parser = unserialize('O:19:"CurlyMessage\Parser":4:{'
            . "s:36:\"\0CurlyMessage\\Parser\0customModifiers\";a:1:{s:2:\"eq\";O:32:\"CurlyMessage\\Tests\\Unit\\Shouting\":0:{}}"
            . "s:37:\"\0CurlyMessage\\Parser\0modifierDefaults\";a:0:{}"
            . "s:29:\"\0CurlyMessage\\Parser\0onReport\";N;"
            . "s:38:\"\0CurlyMessage\\Parser\0recognizeWrappers\";b:1;}");

        self::assertInstanceOf(Parser::class, $parser);
        self::assertSame(['b'], array_column($parser->selectors('{{a; x:y}}{{b:plural; one:z}}'), 'param'));
    }

    public function testReadsBytesThatAreNoUtf8(): void
    {
        self::assertSame(
            [
                ['param' => "a\xC3", 'kind' => 'select', 'branches' => ["\x80", "\xFF"], 'when' => []],
                ['param' => "\xE2\x80", 'kind' => 'plural', 'branches' => ["\xF0"], 'when' => [['param' => "a\xC3", 'branch' => "\x80"]]],
            ],
            self::reported(new Parser(), "\xFF{{a\xC3; \x80:{{\xE2\x80:plural; \xF0:x}}; \xFF:\xC3}}\xE2"),
        );
    }

    /** @return iterable<string, array{callable(int): string}> */
    public static function shapes(): iterable
    {
        yield 'nested' => [static fn(int $n): string => str_repeat('{{a:plural; one:', $n) . 'x' . str_repeat('}}', $n)];
        yield 'nested in the inline default' => [static fn(int $n): string => str_repeat('{{a; default:', $n) . 'x' . str_repeat('}}', $n)];
        yield 'nested and never closed' => [static fn(int $n): string => str_repeat('{{a; x:', $n)];
        yield 'one after another' => [static fn(int $n): string => str_repeat('{{a; x:y}}', $n)];
        yield 'wide' => [static fn(int $n): string => '{{a:plural; ' . implode(';', array_map(static fn(int $at): string => "{$at}:{{b;x}}", range(1, 5 * $n))) . '}}'];
        yield 'wide with one key' => [static fn(int $n): string => '{{a; ' . str_repeat('x:{{b;x}};', 5 * $n) . '}}'];
    }

    /** @param callable(int): string $shape */
    #[DataProvider('shapes')]
    public function testCostsWhatTheMessageIsLong(callable $shape): void
    {
        $memory = [];

        foreach ([10_000, 20_000] as $size) {
            $message = $shape($size);
            $scanner = new Scanner($message);
            memory_reset_peak_usage();
            $before = memory_get_usage();
            Selections::of($message, [], $scanner);
            $memory[] = memory_get_peak_usage() - $before;

            self::assertLessThanOrEqual(2 * strlen($message) + 2, $scanner->steps);
        }

        // Twice the message holds twice as much, and a table grown to the
        // next power of two at most as much again.
        self::assertLessThan(4 * $memory[0] + 65_536, $memory[1]);
    }

    /**
     * @param list<string> $names
     *
     * @return array<array-key, \Closure(ModifierInput): string> each a modifier that reads every option and the default
     */
    private static function reading(array $names): array
    {
        return array_fill_keys($names, static function (ModifierInput $in): string {
            $text = $in->default();

            foreach ($in->options as $option) {
                $text .= $option->value();
            }

            return $text;
        });
    }

    /** @return list<Reported> */
    private static function reported(Parser $parser, string $message): array
    {
        return array_map(static fn(Selector $selector): array => [
            'param' => $selector->param,
            'kind' => $selector->kind->value,
            'branches' => $selector->branches,
            'when' => array_map(static fn(SelectorBranch $branch): array => ['param' => $branch->param, 'branch' => $branch->branch], $selector->when),
        ], $parser->selectors($message));
    }

    /** The message with a key of its own in each placeholder that names one. */
    private static function renamed(string $message): string
    {
        $keys = array_filter(self::nodes($message), static fn(Node $node): bool => $node->type === NodeType::Key && $node->name !== '');
        usort($keys, static fn(Node $a, Node $b): int => $b->start <=> $a->start);

        foreach ($keys as $at => $key) {
            $message = substr_replace($message, "p{$at}", $key->start, $key->end - $key->start);
        }

        return $message;
    }

    private static function compares(string $message): bool
    {
        foreach (self::nodes($message) as $node) {
            if ($node->type === NodeType::Modifier && in_array($node->name, ['ne', 'lt', 'lte', 'gt', 'gte'], true)) {
                return true;
            }
        }

        return false;
    }

    /** @return list<Node> */
    private static function nodes(string $message): array
    {
        $nodes = [Cst::parse($message)];

        for ($at = 0; $at < count($nodes); $at += 1) {
            array_push($nodes, ...$nodes[$at]->nodes ?? []);
        }

        return $nodes;
    }

    /** @param list<Selector> $selectors */
    private static function reachable(Parser $parser, string $message, Selector $selector, array $selectors): bool
    {
        $enclosing = array_column($selectors, null, 'param');
        $others = [];

        foreach (self::nodes($message) as $node) {
            if ($node->type === NodeType::Key) {
                $others[(string) $node->name] = 'there';
            }
        }

        foreach (self::LOCALES as $locale) {
            $payload = [];

            foreach ($selector->when as $when) {
                $value = self::selecting($enclosing[$when->param], $when->branch, $locale);

                if ($value === null) {
                    continue 2;
                }

                $payload[$when->param] = $value;
            }

            // A parameter that is absent has its inline default read, and one
            // that is there its host modifier called.
            foreach ([[], $others] as $rest) {
                $watched = new Watched('');
                $parser->resolve($message, [...$rest, ...$payload, $selector->param => $watched], locale: $locale);

                if ($watched->read) {
                    return true;
                }
            }
        }

        return false;
    }

    /** A value that has the selection, written apart, select the branch. */
    private static function selecting(Selector $selector, string $branch, string $locale): ?string
    {
        $options = '';

        foreach ($selector->branches as $at => $key) {
            $options .= '; ' . addcslashes($key, '\\{}:;') . ':#' . $at;
        }

        $expected = '#' . array_search($branch, $selector->branches, true);
        $modifier = $selector->kind === SelectorKind::Select ? 'eq' : $selector->kind->value;

        foreach ([$branch, ...self::NUMBERS] as $value) {
            if ((new Parser())->resolve("{{v:{$modifier}{$options}}}", ['v' => $value], locale: $locale) === $expected) {
                return $value;
            }
        }

        return null;
    }

    /** @param array<string, string> $selections */
    private static function written(Randomizer $random, int $depth, int &$met, array &$selections): string
    {
        $text = '';

        for ($count = $random->getInt($depth === 1 ? 1 : 0, 2); $count > 0 && $met < 60; $count -= 1) {
            $key = "p{$met}";
            $met += 1;
            $modifier = self::one($random, ['', '', 'eq', 'plural', 'plural', 'ordinal', 'ne', 'lt', 'gte', 'number', 'pick', 'nobody']);
            $options = '';
            $declared = false;

            for ($left = $random->getInt(0, 4); $left > 0; $left -= 1) {
                $name = self::one($random, ['a', 'A', 'one', 'two', 'few', 'many', 'other', 'One', '0', '-0', '1', '1.0', '1.5', '2', '10', 'default', '']);
                $declared = $declared || !in_array($name, ['default', ''], true);
                $options .= "; {$name}:x" . ($depth < 10 ? self::written($random, $depth + 1, $met, $selections) : '');
            }

            $kind = ['' => $declared ? 'select' : null, 'eq' => 'select', 'plural' => 'plural', 'ordinal' => 'ordinal'][$modifier] ?? null;

            if ($kind !== null) {
                $selections[$key] = $kind;
            }

            $text .= "{{{$key}" . ($modifier === '' ? '' : ":{$modifier}") . "{$options}}}";
        }

        return $text;
    }

    /** @param non-empty-list<string> $texts */
    private static function one(Randomizer $random, array $texts): string
    {
        return $texts[$random->getInt(0, count($texts) - 1)];
    }
}
