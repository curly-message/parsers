<?php

declare(strict_types=1);

namespace CurlyMessage;

/** The branch of an enclosing selection another selection stands in. */
final readonly class SelectorBranch
{
    /**
     * @internal
     *
     * @param string $param the payload key the enclosing selection selects by, unescaped
     * @param string $branch the option it stands in, as that selection's `branches` lists it
     */
    public function __construct(
        public string $param,
        public string $branch,
    ) {}
}
