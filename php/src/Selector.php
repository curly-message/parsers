<?php

declare(strict_types=1);

namespace CurlyMessage;

/** One selection a message makes, where it makes it. */
final readonly class Selector
{
    /**
     * @internal
     *
     * @param string $param the payload key the placeholder selects by, unescaped
     * @param list<string> $branches every option key the placeholder writes, unescaped, in the order it writes them and each once; one that can never select is listed too, such as `One` in a plural selection, and `default` is no branch
     * @param list<SelectorBranch> $when the selections this one stands under, the outermost first, each with the branch it stands in; what an inline `default`, an option of `ne` or of an inequality, or one of a host's modifier holds carries no entry for it
     */
    public function __construct(
        public string $param,
        public SelectorKind $kind,
        public array $branches,
        public array $when,
    ) {}
}
