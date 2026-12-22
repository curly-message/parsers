package curly

import "slices"

// SelectorKind is what a selection compares its value with its options as.
type SelectorKind string

// The three kinds of selection Parser.Selectors reports.
const (
	SelectorPlural  SelectorKind = "plural"
	SelectorOrdinal SelectorKind = "ordinal"
	// SelectorSelect is eq, named, or implied by options with no modifier.
	SelectorSelect SelectorKind = "select"
)

// Selector is a selection a message makes.
type Selector struct {
	// Param is the key the placeholder selects by, unescaped.
	Param string

	Kind SelectorKind

	// Branches is every option key the placeholder writes, unescaped, in the
	// order written and each text once, nil where it writes none. A key that
	// can never select is among them, as One under plural, or the second of
	// 1 and 1.0; a default is not, being a link of the fallback chain.
	Branches []string

	// When is the selections this one stands under, outermost first, nil
	// where it stands under none.
	When []SelectorBranch
}

// SelectorBranch is a branch of a selection, as its Selector names both.
type SelectorBranch struct {
	Param, Branch string
}

// enclosing is a branch the walk stands in, linked to those around it, so
// that a branch costs its text once however many selections it holds.
type enclosing struct {
	SelectorBranch
	outer *enclosing
	depth int
}

// when is the branches from the outermost to e, in a slice of its own.
func (e *enclosing) when() []SelectorBranch {
	if e == nil {
		return nil
	}

	branches := make([]SelectorBranch, e.depth)

	for ; e != nil; e = e.outer {
		branches[e.depth-1] = e.SelectorBranch
	}

	return branches
}

// Selectors is the selections message makes, in the order it writes them, an
// enclosing one before those it holds, and nil where it makes none. Each
// entry's slices are its own, so a caller may change them.
//
// It reports plural, ordinal and eq, and leaves out ne, lt, lte, gt and gte,
// whose keys are exclusions and thresholds, though not the selections their
// options hold, whether or not a value can reach them. A selection is left
// out only where no payload and no locale can make the parser perform it: one
// that names no key, one whose name a modifier of Options.CustomModifiers
// answers to, one nested deeper than MaxNesting, and one inside an option
// nothing reads. A selection inside an option of a modifier it does not
// report, or inside an inline default, carries in When only what encloses
// that placeholder.
//
// The answer turns on the message and on the names of Options.CustomModifiers
// alone: plural and ordinal are reported with no Options.Intl too, no host
// code is called, and nothing is reported to Options.OnReport.
func (p *Parser) Selectors(message string) []Selector {
	return p.selectors(message, newScanner(message))
}

func (p *Parser) selectors(message string, sc *scanner) []Selector {
	type span struct {
		from, to, depth int
		in              *enclosing
	}

	var selectors []Selector

	stack := []span{{0, len(message), 1, nil}}

	for len(stack) > 0 {
		at := stack[len(stack)-1]
		stack = stack[:len(stack)-1]

		open, close, ok := sc.next(at.from, at.to)

		if !ok {
			continue
		}

		stack = append(stack, span{close, at.to, at.depth, at.in})
		d := parsePlaceholder(message, open, close, sc)
		kind, reads := p.selects(message, &d)

		if kind != "" {
			selectors = append(selectors, Selector{d.text(message, d.key), kind, d.branches(message), at.in.when()})
		}

		if at.depth == MaxNesting {
			continue
		}

		options := d.options

		switch {
		case !reads:
			options = nil
		case kind != "":
			options = reachable(message, &d, kind)
		}

		var in []enclosing

		if kind != "" {
			in = make([]enclosing, len(options))
		}

		// The last written goes in first, so that they are read as written.
		inline := d.hasDefault

		for i, o := range slices.Backward(options) {
			if inline && d.inline[0] > o.value[0] {
				stack = append(stack, span{d.inline[0], d.inline[1], at.depth + 1, at.in})
				inline = false
			}

			outer := at.in

			if kind != "" {
				in[i] = enclosing{SelectorBranch{d.text(message, d.key), d.text(message, o.key)}, at.in, 1}

				if at.in != nil {
					in[i].depth += at.in.depth
				}

				outer = &in[i]
			}

			stack = append(stack, span{o.value[0], o.value[1], at.depth + 1, outer})
		}

		if inline {
			stack = append(stack, span{d.inline[0], d.inline[1], at.depth + 1, at.in})
		}
	}

	return selectors
}

// selects is the kind of selection d makes, empty where it makes none that
// is reported, and whether anything reads its options.
func (p *Parser) selects(message string, d *declaration) (kind SelectorKind, reads bool) {
	if !d.hasKey {
		return "", false
	}

	name := d.text(message, d.modifier)

	if name == "" && len(d.options) > 0 {
		name = "eq"
	}

	if _, hosted := p.custom[name]; hosted {
		return "", true
	}

	id, selection, known := builtin(name)

	if !known {
		id, selection, _ = intlBuiltin(name)
	}

	if !selection {
		return "", false
	}

	switch id {
	case definedEq:
		kind = SelectorSelect
	case definedPlural:
		kind = SelectorPlural
	case definedOrdinal:
		kind = SelectorOrdinal
	}

	return kind, true
}

// branches is the text of every option key, each once.
func (d *declaration) branches(message string) []string {
	if len(d.options) == 0 {
		return nil
	}

	branches := make([]string, 0, len(d.options))
	met := make(map[string]struct{}, len(d.options))

	for _, o := range d.options {
		key := d.text(message, o.key)

		if _, again := met[key]; !again {
			met[key] = struct{}{}
			branches = append(branches, key)
		}
	}

	return branches
}

// selecting is what an option key selects for, by the comparison its
// selection makes: a number, or a text.
type selecting struct {
	number float64
	text   string
}

// selectingFor is what key selects for under kind, and whether it selects for
// anything.
func selectingFor(key string, kind SelectorKind) (selecting, bool) {
	if kind == SelectorSelect {
		return selecting{text: lower(key)}, true
	}

	if n, ok := formattable(key); ok {
		return selecting{number: n}, kind == SelectorPlural || positional(n)
	}

	return selecting{text: key}, Category(key).known()
}

// reachable is the options of d a value can reach: of those that select for
// one thing the first answers.
func reachable(message string, d *declaration, kind SelectorKind) []segment {
	met := make(map[selecting]struct{}, len(d.options))
	options := make([]segment, 0, len(d.options))

	for _, o := range d.options {
		what, ok := selectingFor(d.text(message, o.key), kind)

		if _, again := met[what]; ok && !again {
			met[what] = struct{}{}
			options = append(options, o)
		}
	}

	return options
}
