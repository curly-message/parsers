<?php

declare(strict_types=1);

namespace CurlyMessage;

use CurlyMessage\Internal\Contained;
use CurlyMessage\Internal\Conversion;
use CurlyMessage\Internal\Guard;
use CurlyMessage\Internal\Intl\Available;
use CurlyMessage\Internal\Layers;
use CurlyMessage\Internal\Requests;
use CurlyMessage\Internal\Resolution;
use CurlyMessage\Internal\Scanner;
use CurlyMessage\Internal\Selections;
use CurlyMessage\Internal\Text;

/**
 * Resolves messages of the Curly Message Format (SPEC.md), built once with
 * its options and asked for any number of messages.
 */
final class Parser
{
    /** Bytes the placeholders of one resolution place in its output. */
    public const MAX_OUTPUT_LENGTH = 100_000;

    /** Bytes of value text one resolution reads from its payload. */
    public const MAX_READ_LENGTH = 100_000;

    /** Values one serialization visits. */
    public const MAX_CONVERSION_NODES = 100_000;

    /** Levels of placeholder one resolution resolves, the outermost first. */
    public const MAX_NESTING = 8;

    /**
     * Bytes of one text the parser writes: a value's JSON, and what a level
     * below the message holds of the results it places. It counts bytes of
     * UTF-8, where V8, whose longest string is this many UTF-16 code units,
     * counts units, so text outside ASCII meets it at fewer characters than
     * the JavaScript parser does; section 13 asks a host to hold at least
     * 100 000 units of its own.
     */
    public const MAX_TEXT_LENGTH = 536_870_888;

    /**
     * Resolutions in progress on one thread of execution, past which
     * `resolve` throws `ReentryLimit`. A fiber is a thread of execution of
     * its own. An option or a fallback chain read by the call of the host
     * modifier it was handed to renders where the message nests it, which
     * `MAX_NESTING` bounds, and takes no place. One host code reads from
     * anywhere else, a modifier that kept it from another placeholder say,
     * renders outside where the message nests the read: it takes a place
     * while it renders, as a resolution begun there does, and where there
     * is none to take the read answers the empty string and the modifier
     * that made it fails.
     */
    public const MAX_REENTRY = 32;

    /**
     * Whether the registry may hold an entry by reference, which each
     * resolution reads as its variable holds it as the call begins. Set by
     * the constructor alone; a parser `unserialize` makes of what 1.0.0
     * serialized is never constructed, and keeps the default.
     */
    private bool $referenced = true;

    /**
     * @param array<array-key, mixed>|\stdClass $customModifiers the modifiers the host defines, by name, each a `\Closure` or an object with `__invoke`; an entry of any other kind registers nothing and shadows nothing; read once for each `resolve`, before the walk, an entry held by reference as its variable then holds it
     * @param array<array-key, mixed>|\stdClass $modifierDefaults the props each modifier is configured with, by its name
     * @param (\Closure(Report): mixed)|null $onReport called with each report, in walk order
     * @param bool $recognizeWrappers whether an entry holding only `value`, `default` and `props` configures its value (section 4.1)
     */
    public function __construct(
        private readonly array|\stdClass $customModifiers = [],
        private readonly array|\stdClass $modifierDefaults = [],
        private readonly ?\Closure $onReport = null,
        private readonly bool $recognizeWrappers = true,
    ) {
        // An array registry is the parser's own, so the entries it holds by
        // reference are those it was built with: one that holds none is
        // read as it is by every resolution. A `stdClass` is the host's, and
        // may be given one at any time.
        $this->referenced = !is_array($customModifiers) || Layers::holdsReference($customModifiers);
    }

    /**
     * The levels this build satisfies on this host (SPEC.md section 2):
     * Intl where ext-intl and the ICU data it is performed on are there.
     *
     * @return list<'core'|'intl'|'extensions'>
     */
    public static function levels(): array
    {
        return Available::satisfied() ? ['core', 'intl', 'extensions'] : ['core', 'extensions'];
    }

    /**
     * What the Intl facilities here cannot express (SPEC.md section 11.2):
     * by facility, the properties no value of which is performed, and as
     * `['property' => $property, 'when' => [$name => $value]]` one not
     * performed in a request whose `$name` holds `$value`. None where the
     * host does not satisfy the Intl level.
     *
     * @return array<string, list<string|array{property: string, when: array<string, string>}>>
     */
    public static function unexpressible(): array
    {
        return Available::unexpressible();
    }

    /**
     * The text a message resolves to. It never throws, but for `ReentryLimit`
     * where a resolution begins while `MAX_REENTRY` are in progress on its
     * thread of execution; one begun on a thread where none is in progress
     * is never refused. A `__destruct` PHP's cycle collector runs while it
     * resolves is the host's garbage rather than code the parser called,
     * and what it throws leaves wherever the collector ran, here as in any
     * code: from `resolve`, or, where the collector ran inside what the
     * parser contains of a placeholder, as that placeholder's failure.
     *
     * @param mixed $message the message; `Undefined::Value` is none, and resolves to ''
     * @param mixed $payload an array or a `stdClass`; anything else is no payload
     * @param mixed $props an array or a `stdClass` of props by modifier name; anything else is none
     * @param mixed $locale a language tag; anything but a string is none
     * @param mixed $id what each report carries to name the message; `Undefined::Value` is none
     */
    public function resolve(
        mixed $message = Undefined::Value,
        mixed $payload = null,
        mixed $props = null,
        mixed $locale = null,
        mixed $id = null,
    ): string {
        $refused = Guard::enter();

        if ($refused !== null) {
            // A raise keeps the arguments of the frames it is made in where
            // the host has PHP keep them (`zend.exception_ignore_args` off),
            // and the caller would let go of them as it lets go of the
            // refusal: so they are let go first, inside the containment.
            Contained::release($message, $payload, $props, $locale, $id);

            throw new ReentryLimit($refused);
        }

        $conversion = null;
        $resolution = null;

        try {
            // One record for the resolution, which the message's own
            // conversion enters first: a value the payload holds as well
            // converts once.
            $conversion = new Conversion();
            // A message nothing describes is a message nobody wrote, and
            // nothing behind it is read on its account.
            $text = $conversion->text($message, 'message');

            if ($text === null) {
                return '';
            }

            // A message with no pair of opening braces holds no placeholder:
            // it renders as its own text, as the walk would render it.
            if (!str_contains($text, '{{')) {
                $conversion->release();

                return Text::unesc($text);
            }

            $resolution = new Resolution(
                $text,
                $payload,
                $props,
                is_string($locale) ? $locale : null,
                $id === Undefined::Value ? null : $id,
                $this->customModifiers,
                $this->referenced,
                $this->modifierDefaults,
                $this,
                $this->onReport,
                Requests::of($this),
                $this->recognizeWrappers,
                $conversion,
            );

            return $resolution->run();
        } finally {
            // An argument, or what the call made and recorded as it read, may
            // hold the last reference to what the caller handed over, which
            // is let go where nothing it runs leaves the call.
            Contained::release($message, $payload, $props, $locale, $id, $resolution, $conversion);

            Guard::leave();
        }
    }

    /**
     * The selections a message makes, in the order it writes them, an
     * enclosing one before those it holds: what a tool needs to know which
     * branches a message has, and of no use at render time.
     *
     * A selection is left out only where no payload and no locale can have
     * the parser perform it: one that names no key, one nested deeper than
     * `MAX_NESTING`, and one inside an option nothing reads. `ne` and the
     * inequalities are not reported, since their keys are exclusions and
     * thresholds, and neither is a selection whose name the host registered
     * its own modifier under. What it answers is the same whether or not the host satisfies
     * the Intl level. It reports nothing, runs no host code and never throws,
     * whatever bytes the message holds.
     *
     * @return list<Selector>
     */
    public function selectors(string $message): array
    {
        return Selections::of($message, Layers::entries($this->customModifiers), new Scanner($message));
    }
}
