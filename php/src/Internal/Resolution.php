<?php

declare(strict_types=1);

namespace CurlyMessage\Internal;

use CurlyMessage\Internal\Intl\Available;
use CurlyMessage\Internal\Intl\Modifiers;
use CurlyMessage\Internal\Intl\Numbers;
use CurlyMessage\Internal\Intl\Request;
use CurlyMessage\ModifierInput;
use CurlyMessage\Option;
use CurlyMessage\Origin;
use CurlyMessage\Parser;
use CurlyMessage\Report;
use CurlyMessage\ReportCode;
use CurlyMessage\Undefined;

/**
 * One resolution of one message (SPEC.md section 5): the walk, the two
 * budgets it spends, and what it has recorded. The message's own text is
 * syntax and is scanned for placeholders; what a placeholder resolves to is
 * data and is never scanned again.
 *
 * @internal
 */
final class Resolution
{
    // The entries a payload reserves for a value's own configuration.
    private const WRAPPED = ['value', 'default', 'props'];

    // The selections the format defines: a placeholder naming one with no
    // options was asked to select from nothing.
    private const SELECTIONS = ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'plural', 'ordinal'];

    // What each condition is a defect of. It is the code's to declare, so no
    // site that reports one chooses it: a modifier that could not answer was
    // handed the caller's value, props and locale, or is the caller's own, so
    // what it reports is the payload's.
    private const ORIGINS = [
        'unknown-modifier' => Origin::Message,
        'missing-options' => Origin::Message,
        'nesting-limit' => Origin::Message,
        'failed-modifier' => Origin::Payload,
        'unserializable-value' => Origin::Payload,
        'missing-locale' => Origin::Payload,
        'output-limit' => Origin::Limit,
        'read-limit' => Origin::Limit,
    ];

    // The limit each of the three conditions that reach one names.
    private const LIMITS = [
        'nesting-limit' => Parser::MAX_NESTING,
        'output-limit' => Parser::MAX_OUTPUT_LENGTH,
        'read-limit' => Parser::MAX_READ_LENGTH,
    ];

    // An English sentence saying what happened.
    private const MESSAGES = [
        'unknown-modifier' => 'A placeholder named a modifier this parser does not know.',
        'failed-modifier' => 'A modifier could not produce a result, so the placeholder took its fallback chain.',
        'missing-options' => 'A selection was given no options to select from, so the placeholder took its fallback chain.',
        'unserializable-value' => 'A value could not become text, so resolution read it as missing.',
        'missing-locale' => 'A modifier that depends on a locale was given none, so the placeholder resolved to the empty string.',
        'nesting-limit' => 'A placeholder was nested deeper than ' . Parser::MAX_NESTING . ' levels, so it took its fallback chain.',
        'output-limit' => 'A placeholder resolved to text this resolution has no room for: in the message, past ' . Parser::MAX_OUTPUT_LENGTH . ' bytes of output, and below it, past ' . Parser::MAX_TEXT_LENGTH . ' bytes of the text of its level, so it resolved to the empty string.',
        'read-limit' => 'Resolution read more than ' . Parser::MAX_READ_LENGTH . ' bytes of value text, so this placeholder resolved to the empty string.',
    ];

    // What an earlier resolution of this message read of its text, where
    // that was kept.
    private readonly ?Record $record;

    private readonly Scanner $scanner;

    private readonly Layers $layers;

    private readonly Numbers $numbers;

    // What the output carries and what the payload is read for are budgets of
    // the resolution rather than of a placeholder: what one placeholder spends
    // is gone for every placeholder after it (section 13).
    private int $output = Parser::MAX_OUTPUT_LENGTH;

    private int $read = Parser::MAX_READ_LENGTH;

    // Once the `resolve` that made it returned, nothing resolves, reports or
    // runs host code on the resolution's account (SPEC.md section 11.3): not
    // a text host code kept and reads later, and not a rendering a fiber left
    // suspended in it and resumes.
    private bool $closed = false;

    /**
     * The host's registry as it held its entries as the call began: it is
     * read once for the call, before the walk (SPEC.md section 14.3), so
     * what host code writes to it while the walk is in progress reaches the
     * next call and no placeholder of this one. An entry held by reference
     * is read as its variable held it then.
     *
     * @var array<array-key, mixed>
     */
    private array $registry = [];

    /**
     * @param mixed $id the id reports carry, null where none
     */
    public function __construct(
        private readonly string $message,
        private readonly mixed $payload,
        private readonly mixed $props,
        private readonly ?string $locale,
        private readonly mixed $id,
        mixed $customModifiers,
        bool $referenced,
        mixed $modifierDefaults,
        Parser $parser,
        private readonly ?\Closure $onReport,
        private readonly ?\Closure $onRequest,
        private readonly bool $recognizeWrappers,
        private readonly Conversion $conversion,
    ) {
        $this->record = Records::of($message);
        $this->scanner = new Scanner($message, $this->record === null ? [] : $this->record->verdicts);
        $this->layers = new Layers([$modifierDefaults, $props], $parser);
        $this->numbers = new Numbers();

        // Only a placeholder that names a modifier or declares an option
        // asks the registry, and either writes a colon or a semicolon. Each
        // is looked for alone: `strpbrk` compares every byte with each.
        if (str_contains($message, ':') || str_contains($message, ';')) {
            $this->registry = $referenced ? Layers::values($customModifiers) : Layers::entries($customModifiers);
        }
    }

    public function run(): string
    {
        try {
            return $this->render(0, strlen($this->message), 1);
        } finally {
            $this->closed = true;
            $this->release();
        }
    }

    /**
     * A span of the message: the text it writes itself, its escape sequences
     * resolved, and the placeholders it writes resolved. The message is one
     * such span, and so is each option value a modifier asks for.
     */
    public function render(int $from, int $to, int $depth): string
    {
        // A span the record holds the walk of is rendered as that walk.
        if ($this->record !== null && $this->record->plan !== []) {
            $piece = $from === 0 ? 0 : $this->record->spans[$from] ?? null;

            if ($piece !== null && ($this->record->plan[$piece] ?? null) === $to) {
                return $this->follow($this->record->plan, $piece + 2, (int) $this->record->plan[$piece + 1], $depth);
            }
        }

        $out = '';
        $at = $from;

        while (($match = $this->scanner->next($at, $to)) !== null) {
            [$open, $close] = $match;
            $out .= Text::unesc(substr($this->message, $at, $open - $at));
            $resolved = $this->placeholder($open, $close, $depth);

            // What `place` does, written out: a call for each placeholder is
            // what a message with no record would pay for it.
            if ($depth > 1) {
                if ($resolved === '' || strlen($resolved) <= Parser::MAX_TEXT_LENGTH - strlen($out)) {
                    $out .= $resolved;
                } else {
                    $this->report(ReportCode::OutputLimit, $open, $close, Parser::MAX_TEXT_LENGTH);
                }
            } elseif (strlen($resolved) <= $this->output) {
                $this->output -= strlen($resolved);
                $out .= $resolved;
            } else {
                $this->report(ReportCode::OutputLimit, $open, $close);
            }

            $at = $close;
        }

        return $out . Text::unesc(substr($this->message, $at, $to - $at));
    }

    /**
     * A span rendered as the walk a record holds of it, from its first
     * piece to its last.
     *
     * @param list<int|string> $plan
     */
    private function follow(array $plan, int $piece, int $last, int $depth): string
    {
        $out = '';

        while ($piece !== $last) {
            $out .= $plan[$piece];
            $open = (int) $plan[$piece + 1];
            $close = (int) $plan[$piece + 2];
            $piece += 3;
            $this->place($out, $this->placeholder($open, $close, $depth), $open, $close, $depth);
        }

        return $out . $plan[$last];
    }

    /**
     * Adds a placeholder's result to the span it is placed in, where the
     * limit the span's level meets lets it.
     */
    private function place(string &$out, string $resolved, int $open, int $close, int $depth): void
    {
        // Only what the output carries is counted, and a nested result
        // reaches it through the one around it, so a result is charged
        // where the walk meets the message itself, once. The message's own
        // text is the caller's and always renders. A level below the
        // message holds what it places up to the longest text the parser
        // writes; an empty result carries it past nothing.
        if ($depth > 1) {
            if ($resolved === '' || strlen($resolved) <= Parser::MAX_TEXT_LENGTH - strlen($out)) {
                $out .= $resolved;
            } else {
                $this->report(ReportCode::OutputLimit, $open, $close, Parser::MAX_TEXT_LENGTH);
            }
        } elseif (strlen($resolved) <= $this->output) {
            $this->output -= strlen($resolved);
            $out .= $resolved;
        } else {
            $this->report(ReportCode::OutputLimit, $open, $close);
        }
    }

    /**
     * Reports a condition met at the placeholder spelled from `$open` to
     * `$close`, whose spelling the report carries as an excerpt.
     *
     * @param int|null $limit the limit reached, where it is not the one the code names
     */
    public function report(ReportCode $code, int $open, int $close, ?int $limit = null): void
    {
        $onReport = $this->onReport;

        if ($onReport === null || $this->closed) {
            return;
        }

        $report = new Report($code, self::ORIGINS[$code->value], self::MESSAGES[$code->value], $this->id, $limit ?? self::LIMITS[$code->value] ?? null, Excerpt::of($this->message, $open, $close));

        // Reporting is an observation, not a step of the resolution: a host
        // whose handler fails, or answers what fails as it is let go, still
        // gets its message back.
        Contained::run(static function () use ($onReport, $report): null {
            $onReport($report);

            return null;
        }, null);
    }

    /**
     * The first steps every placeholder takes, a refused one included: the
     * read budget tested before it reads, its declaration, and its value
     * read. Null where the budget is spent, and the placeholder resolves to
     * the empty string.
     */
    public function declared(int $open, int $close): ?Declared
    {
        if ($this->closed) {
            return null;
        }

        // The budget is tested before this placeholder reads, so the one that
        // spent it past the limit resolved all the same, and this one pays.
        if ($this->read < 0) {
            $this->report(ReportCode::ReadLimit, $open, $close);

            return null;
        }

        $placeholder = $this->record?->placeholders[$open] ?? Placeholder::parse($this->message, $open, $close, $this->scanner);
        $raised = fn() => $this->report(ReportCode::UnserializableValue, $open, $close);
        $key = $placeholder->key;
        $entry = $this->layers->own($this->payload, $key);
        // The payload's own `default` is the fallback itself, never
        // configuration, and a caller that turned recognition off hands over
        // entries it did not write, so an entry shaped like a wrapper is a
        // value there.
        $wrapper = $this->recognizeWrappers && $key !== 'default' && $this->isWrapper($entry) ? $entry : null;
        $value = $wrapper === null ? $entry : $this->layers->own($wrapper, 'value');
        // The payload's `default` is read at one place, whether a placeholder
        // names it or falls back to it.
        $place = match (true) {
            $wrapper !== null => 'wv:' . $key,
            $key === 'default' => 'pd',
            default => 'v:' . $key,
        };
        $valueText = $this->payloadText($value, $place, $raised);

        return new Declared($open, $close, $placeholder, $wrapper, $valueText, $raised);
    }

    /**
     * The fallback chain's links the payload holds (section 10): the
     * wrapper's own default, then the payload's. A placeholder naming
     * `default` itself has read the payload's as its value, and one entry is
     * read once.
     */
    public function payloadDefault(Declared $declared): ?string
    {
        if ($this->closed) {
            return null;
        }

        $key = $declared->placeholder->key;
        $own = $declared->wrapper === null ? null : $this->payloadText($this->layers->own($declared->wrapper, 'default'), 'wd:' . $key, $declared->raised);

        if ($own !== null || $this->closed) {
            return $own;
        }

        return $key === 'default' ? $declared->valueText : $this->payloadText($this->layers->own($this->payload, 'default'), 'pd', $declared->raised);
    }

    private function placeholder(int $open, int $close, int $depth): string
    {
        // Past the limit a placeholder resolves only its fallback chain, and
        // the walk down that chain is a loop rather than a call per level.
        if ($depth > Parser::MAX_NESTING) {
            return (new Refusal($this, $this->scanner, $this->message))->run($open, $close, $depth);
        }

        $declared = $this->declared($open, $close);

        // Reading the value may suspend the fiber it runs in, which may be
        // resumed once the resolution returned.
        if ($declared === null || $this->closed) {
            return '';
        }

        return $this->resolved($declared, $open, $close, $depth);
    }

    /** A placeholder within the nesting limit, once it has read its value. */
    private function resolved(Declared $declared, int $open, int $close, int $depth): string
    {
        $placeholder = $declared->placeholder;
        $modifier = $placeholder->modifier;
        $name = $modifier === '' ? 'eq' : $modifier;
        $hosted = $this->hosted($name);

        // A placeholder naming no modifier and declaring no option places
        // the value it has, whoever registered `eq`.
        if ($modifier === '' && $placeholder->options === [] && $declared->valueText !== null) {
            return $declared->valueText;
        }

        // The wrapper speaks for its own value, the payload for every key it
        // does not carry, and the message only for what neither says. A link
        // waits for the one before it to come back empty, and the chain waits
        // for a reader: the parser, or host code.
        $chain = null;
        // The call of a host modifier this placeholder makes, which the
        // texts that call is handed carry: none until the modifier proves
        // to be the host's.
        $call = null;
        $default = function (bool $hosted = false) use (&$chain, $declared, $placeholder, $depth, &$call): string {
            return $this->once($chain, fn(): string => $this->payloadDefault($declared)
                ?? ($placeholder->inlineDefault === null ? '' : $this->render($placeholder->inlineDefault[0], $placeholder->inlineDefault[1], $depth + 1)), $hosted ? $call : null);
        };

        // One with none takes its fallback chain, which no report precedes.
        if ($modifier === '' && $placeholder->options === []) {
            return $default();
        }

        // The Intl level's modifiers are the format's only where the host
        // satisfies it; elsewhere nobody registered them.
        $intl = $hosted === null && in_array($name, Modifiers::NAMES, true) && Available::satisfied();

        // A modifier nobody registered is a defect in the message, not a
        // selection: running `eq` in its place would answer a question the
        // message never asked.
        if ($modifier !== '' && $hosted === null && !$intl && !in_array($modifier, Comparisons::NAMES, true)) {
            $this->report(ReportCode::UnknownModifier, $open, $close);

            return $default();
        }

        // A selection declaring no options was asked to select from nothing,
        // which is how the placeholder is written, so it is reported before
        // the value is asked anything. One naming no key compares nothing and
        // is no selection, and neither is a host's own modifier under a
        // selection's name, which may answer from nothing.
        if ($placeholder->key !== null && $placeholder->options === [] && $hosted === null && in_array($modifier, self::SELECTIONS, true)) {
            $this->report(ReportCode::MissingOptions, $open, $close);

            return $default();
        }

        // An absent value is nothing to compare against, whatever the
        // modifier asks.
        if ($declared->valueText === null) {
            return $default();
        }

        // The format's own `plural` takes its category from the number
        // `number` shows, so the digits composed under `number` lie beneath
        // its own.
        $props = $this->layers->props(
            $declared->wrapper === null ? null : $this->layers->own($declared->wrapper, 'props'),
            $name,
            $intl && $name === 'plural' ? ['number', Modifiers::SHOWN_DIGITS] : null,
        );

        // A comparison reads the keys alone, and renders the one option it
        // selects. A modifier the format defines is the one being asked
        // while it runs, as a host modifier is (SPEC.md section 13).
        if ($hosted === null && !$intl) {
            $declaredOptions = $placeholder->options;
            $outer = Guard::asks(null);

            try {
                return Comparisons::select($name, $declared->valueText, array_column($declaredOptions, 0), function (int $at) use ($declaredOptions, $depth): string {
                    [, [$from, $to]] = $declaredOptions[$at];
                    $rendered = null;

                    return $this->once($rendered, fn(): string => $this->render($from, $to, $depth + 1), null);
                }, $default);
            } finally {
                Guard::asks($outer);
            }
        }

        $options = [];
        $call = $hosted === null ? null : new Asked();

        foreach ($placeholder->options as [$optionKey, [$from, $to]]) {
            $options[] = $this->option($optionKey, $from, $to, $depth + 1, $call);
        }

        if ($hosted === null || $call === null) {
            $input = new ModifierInput($declared->valueText, $options, $props, $this->locale, $default);
            $outer = Guard::asks(null);

            try {
                return $this->intl($name, $input, $declared, $default);
            } finally {
                Guard::asks($outer);
            }
        }

        return $this->call($hosted, fn(): ModifierInput => new ModifierInput($declared->valueText, $options, $props, $this->locale, fn(): string => $default(true)), $declared, $default, $call);
    }

    /**
     * An Intl modifier's answer. One that could not answer reports why, and
     * takes the fallback chain, but for a missing locale: a declared default
     * stands in for a value the modifier cannot read, never for the locale
     * it would have formatted in.
     *
     * @param \Closure(): string $default
     */
    private function intl(string $name, ModifierInput $input, Declared $declared, \Closure $default): string
    {
        $answer = Modifiers::call($name, $input, $this->onRequest === null ? null : $this->observe(...), $this->numbers);

        if (!$answer instanceof ReportCode) {
            return $answer;
        }

        $this->report($answer, $declared->open, $declared->close);

        return $answer === ReportCode::MissingLocale ? '' : $default();
    }

    /**
     * Hands a request to the caller's observer. Observing is not a step of
     * the resolution: a handler that fails, or answers what fails as it is
     * let go, changes nothing it resolves to.
     */
    private function observe(Request $request): void
    {
        $onRequest = $this->onRequest;

        if ($onRequest === null || $this->closed) {
            return;
        }

        Contained::run(static function () use ($onRequest, $request): null {
            $onRequest($request);

            return null;
        }, null);
    }

    /**
     * The modifier the host registered under `$name`, or null where its entry
     * is none: a modifier is a `\Closure` or an object with `__invoke`, and
     * telling either runs no host code. A string or an array is not asked,
     * since asking whether one names a method can load a class.
     *
     * @return ((callable(ModifierInput): mixed)&object)|null
     */
    private function hosted(string $name): ?object
    {
        $entry = $this->layers->own($this->registry, $name);

        return is_object($entry) && is_callable($entry) ? $entry : null;
    }

    /**
     * A host modifier's answer, which converts as a payload entry does: what
     * it builds stays structured rather than becoming PHP's word for it. A
     * modifier that answers nothing, as a PHP function does by answering
     * `null`, or answers what nothing describes, or raises, has not answered,
     * and the placeholder takes the fallback chain; containing the raise is
     * what keeps it out of the caller's render path, and the report is what
     * keeps the caller hearing of it. The answer is this placeholder's
     * result rather than text it read, so it is bounded by the output limit
     * and spends nothing of the read budget.
     *
     * The modifier is being asked from where it is called to where it
     * returns, while no other host code the parser calls stands inside
     * that call (SPEC.md section 13): its answer is converted, and let go,
     * once it is asked no longer. A read the parser refused it while it
     * was asked fails nothing: what it answers is taken as any answer is
     * (SPEC.md section 13).
     *
     * @param (callable(ModifierInput): mixed)&object $modifier
     * @param \Closure(): ModifierInput $input
     * @param \Closure(): string $default
     * @param Asked $call this call, the innermost on its thread of execution while it runs
     */
    private function call(object $modifier, \Closure $input, Declared $declared, \Closure $default, Asked $call): string
    {
        $outer = Guard::asks($call);

        // The input is built and the answer converted inside the containment,
        // and both are let go as it ends, with whatever the modifier hung on
        // either: what they run as they go is the modifier's, contained as
        // its raise is.
        $text = Contained::run(function () use ($modifier, $input, $outer): string|false|null {
            try {
                $answer = $modifier($input());
            } finally {
                Guard::asks($outer);
            }

            // The modifier may have suspended the fiber it runs in, and been
            // resumed once the resolution returned.
            return $answer === null || $answer === Undefined::Value || $this->closed ? false : $this->conversion->text($answer);
        }, true);

        if ($text === true) {
            $this->report(ReportCode::FailedModifier, $declared->open, $declared->close);

            return $default();
        }

        if ($text === false) {
            return $default();
        }

        if ($text === null) {
            ($declared->raised)();

            return $default();
        }

        return $text;
    }

    /**
     * An option whose value is rendered where it is first asked for and not
     * again; one the modifier passes over is never rendered at all. Host
     * code asks for what a host modifier is handed, in the call `$call`
     * names, and the parser for what its own modifiers are, where it is
     * null.
     */
    private function option(string $key, int $from, int $to, int $depth, ?Asked $call): Option
    {
        $rendered = null;

        return new Option($key, function () use (&$rendered, $from, $to, $depth, $call): string {
            return $this->once($rendered, fn(): string => $this->render($from, $to, $depth), $call);
        });
    }

    /**
     * Text rendered on the first read, at most once, and the text that one
     * rendering made on every read after it finished. `$state` is that text
     * once there is one; before that, true once the rendering began, and
     * null where it did not; a refused read leaves it as it was, so a
     * later read that is not refused renders the text. A rendering a fiber left suspended, or let go
     * of while it was suspended, leaves it true, and no read renders the
     * text again: one that did would, where a modifier reads its text in
     * such a fiber at each level of a message, double what each level
     * walks, however the host schedules its fibers.
     *
     * What the parser reads is bounded by the nesting limit: its read of a
     * text whose rendering began and has not finished is the empty string.
     * What host code asks for, `$call` being the call of a host modifier
     * the text was handed to, it may ask for from inside the text's own
     * rendering, or from anywhere else it kept the text for. A text asked
     * for once a rendering of it began and before one finished is refused
     * at once: one asked for beneath its own rendering would render inside
     * itself, and one whose rendering a fiber left suspended may never
     * finish, so it is neither rendered again nor waited on.
     *
     * A text read by the call it was handed to, while that call is being
     * asked, the innermost call into host code the parser made on its
     * thread of execution and has not returned from, renders inside the
     * walk that made the call, one level beneath its placeholder, so the
     * nesting limit bounds what such reads nest and they take no place
     * among the resolutions in progress (SPEC.md section 13). A text read
     * from anywhere else, by another call, or by host code the parser
     * calls beneath a text the call is rendering or once it returned,
     * lies outside that walk: its rendering starts at the level the text
     * was declared at, however deep the read is, so a message of
     * placeholders that each read a text kept from the one before would
     * nest a rendering for each of them, at no level the nesting limit
     * counts. Such a read counts as a resolution in progress, and takes a
     * resolution's place on its thread of execution while it renders. A
     * read that finds none to take is refused.
     *
     * A refused read renders nothing and answers the empty string, since
     * a read is an accessor, and fails nothing: the code that made it goes
     * on with the empty string (SPEC.md section 13).
     *
     * Once the resolution returned, a read answers the text a rendering
     * finished during it, and the empty string where none did, rendering,
     * reporting and running nothing (section 11.3). A rendering a fiber left
     * suspended and resumes then resolves nothing more, and answers the
     * empty string too.
     *
     * @param string|true|null $state
     * @param \Closure(): string $render
     * @param Asked|null $call the call of a host modifier the text was handed to, null where the parser reads
     *
     * @param-out string|true|null $state
     */
    private function once(string|true|null &$state, \Closure $render, ?Asked $call): string
    {
        if (is_string($state)) {
            return $state;
        }

        if ($this->closed) {
            return '';
        }

        if ($state !== null) {
            return '';
        }

        if ($call === null) {
            $state = true;
            $text = $render();

            return $this->closed ? '' : $state = $text;
        }

        // Host code the parser calls beneath this rendering, a report
        // handler say, stands inside the call that asked for it, which is
        // then asked no longer: what it reads of the call's other texts it
        // reads from outside.
        $outer = Guard::asks(null);
        $counted = $outer !== $call;

        if ($counted && Guard::enter() !== null) {
            Guard::asks($outer);

            return '';
        }

        try {
            $state = true;
            $text = $render();
        } finally {
            Guard::asks($outer);

            if ($counted) {
                Guard::leave();
            }
        }

        return $this->closed ? '' : $state = $text;
    }

    /**
     * Lets go of what the resolution read and recorded, where nothing a
     * `__destruct` runs leaves it.
     */
    private function release(): void
    {
        if ($this->registry !== []) {
            $registry = $this->registry;
            $this->registry = [];
            Contained::release($registry);
        }

        $this->layers->release();
        $this->conversion->release();
    }

    /**
     * Value text is what a placeholder takes from the payload, and every byte
     * of it is spent whether or not any of it reaches the output. Converting
     * it may run host code that suspends the fiber it runs in.
     *
     * @phpstan-impure
     */
    private function payloadText(mixed $declared, string $place, \Closure $raised): ?string
    {
        if ($declared === Undefined::Value) {
            return null;
        }

        $text = $this->conversion->text($declared, $place);

        if ($text === null) {
            $raised();

            return null;
        }

        $this->read -= strlen($text);

        return $text;
    }

    /**
     * Whether an entry configures its value (section 4.1): it owns at least
     * one of the reserved keys and nothing else. An array has its count at
     * hand; a `stdClass` is enumerated no further than one key past the
     * three reserved, so a large one costs no more to ask than a small one,
     * and asking it again costs no more than recording the answer would.
     *
     * @phpstan-assert-if-true array<array-key, mixed>|\stdClass $entry
     */
    private function isWrapper(mixed $entry): bool
    {
        if (is_array($entry)) {
            $count = count($entry);

            if ($count < 1 || $count > count(self::WRAPPED)) {
                return false;
            }
        } elseif (!$entry instanceof \stdClass || get_class($entry) !== \stdClass::class) {
            return false;
        }

        $count = 0;

        foreach ($entry as $key => $_) {
            $count += 1;

            if ($count > count(self::WRAPPED) || !in_array($key, self::WRAPPED, true)) {
                return false;
            }
        }

        return $count > 0;
    }
}
