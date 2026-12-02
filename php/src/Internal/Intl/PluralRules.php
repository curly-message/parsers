<?php

declare(strict_types=1);

namespace CurlyMessage\Internal\Intl;

/**
 * ECMAScript's `Intl.PluralRules`, performed from ICU's own rules, which
 * ext-intl has no binding for: the rule set ICU's `PluralRules::forLocale`
 * picks for the locale, asked of the number's digits as `Rounding` shows
 * them (SPEC.md section 11.5), so `1.0` is `many` in Czech where `1` is
 * `one`.
 *
 * @internal
 */
final readonly class PluralRules
{
    /**
     * @param array<string, PluralRule> $rules every category's rule but `other`, in the order ICU asks them
     * @param \NumberFormatter|null $shown what shows a number with the digits the rounding settles, where the number does not decide them
     * @param bool $whole whether the rounding shows a whole number with its integer digits alone
     */
    private function __construct(
        private Rounding $rounding,
        private array $rules,
        private ?\NumberFormatter $shown,
        private bool $whole,
    ) {}

    /**
     * @param array<array-key, mixed> $options
     */
    public static function build(LocaleTag $tag, array $options): self
    {
        $type = EcmaOptions::string($options, 'type', ['cardinal', 'ordinal'], 'cardinal');
        $rounding = Rounding::read($options, 0, 3);

        $whole = $rounding->isSettled() && $rounding->type === 'fraction' && $rounding->minimumFractionDigits === 0 && $rounding->increment === 1;

        return new self($rounding, self::rules($tag->base, $type), $rounding->isSettled() ? Digits::formatter($rounding) : null, $whole);
    }

    /** The category the number is in. */
    public function select(int|float $number): string
    {
        // A whole number a double holds exactly is shown as its integer
        // digits by a rounding to fraction digits of no minimum and no
        // increment, whatever its mode, and by every locale's rules alike.
        [$integer, $fraction] = $this->whole && floor($number) === (float) $number && abs($number) < 2 ** 53 ? [(string) abs((int) $number), ''] : Digits::parts($this->shown === null ? Digits::shown($number, $this->rounding->settled($number)) : Digits::written($this->shown, $number));

        foreach ($this->rules as $category => $rule) {
            if ($rule->holds($integer, $fraction)) {
                return $category;
            }
        }

        return 'other';
    }

    /**
     * The rules of the set ICU gives the locale, found as ICU finds it: the
     * locale, then each truncation of it; a locale none names has `other`
     * alone. `other` is what no other rule holds for, so it is never asked.
     *
     * @return array<string, PluralRule>
     */
    private static function rules(string $base, string $type): array
    {
        $plurals = IcuData::plurals();
        $sets = $plurals === [] ? [] : ($type === 'ordinal' ? $plurals['ordinal'] : $plurals['cardinal']);
        $set = null;

        for ($at = $base; $at !== ''; $at = rtrim(substr($at, 0, max(0, (int) strrpos($at, '_'))), '_')) {
            if (isset($sets[$at])) {
                $set = $sets[$at];

                break;
            }

            if (!str_contains($at, '_')) {
                break;
            }
        }

        if ($set === null || $plurals === []) {
            return [];
        }

        $texts = $plurals['rules'][$set] ?? [];

        /** @var array<string, PluralRule> */
        return Cache::locale('rules', $set, static function () use ($texts): array {
            $rules = [];

            foreach ($texts as $category => $text) {
                $rule = $category === 'other' ? null : PluralRule::parse($text);

                if ($rule !== null) {
                    $rules[$category] = $rule;
                }
            }

            return $rules;
        });
    }
}
