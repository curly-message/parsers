package curly

import (
	"cmp"
	"math"
	"slices"
)

// part is which part of a placeholder the scan is inside. Only a value admits
// a nested placeholder (section 6, note 10), so the scan carries the part to
// know whether a "{{" it meets opens one or refuses the construct.
type part uint8

const (
	partKey part = iota
	partModifier
	partOptionKey
	partOptionValue
)

type frame struct {
	open, index int
	part        part
}

// scanner reads one message for the placeholders it derives. A verdict is
// final (section 6, note 11): whether a placeholder derives at a position is a
// function of the message and that position alone, so an answer is recorded
// and never recomputed. That record is what keeps the scan linear in the
// length of the message, since note 7 has the scan resume one byte past a
// brace that opened nothing and the attempts overlap.
type scanner struct {
	s string
	// verdict holds close+1 for a position whose placeholder derives, -1 for
	// one that derives nothing, 0 for one not asked about, a page of
	// pageSize positions at a time. A page is made on the first position
	// settled in it, so a long text with few placeholders pays for the pages
	// its pairs open in rather than for its length; a message of one page
	// keeps it in one. few holds the first verdicts as (open, verdict)
	// pairs, so a message that settles no more positions than it holds makes
	// no record of its length. wide is the same record for a message whose
	// offsets do not fit an int32.
	verdict [][]int32
	one     [1][]int32
	few     [4][2]int32
	nfew    int
	wide    map[int]int
	stack   []frame
	steps   int
	// rec is what the parser keeps of the message, consulted before the
	// record above: the parser's stand-in for "not looked up yet" until
	// the scan first asks, then the message's record or nil.
	rec *record
}

const (
	pageBits = 10
	pageSize = 1 << pageBits
)

func newScanner(s string) *scanner {
	return &scanner{s: s}
}

func (sc *scanner) known(open int) (int, bool) {
	if r := sc.rec; r != nil {
		if r.asks != nil {
			var read *scanner

			r, read = r.asks.of(sc.s)
			sc.rec = r

			// The scan is asked first before it settles anything, so a
			// whole scan of the message is all it would have recorded.
			if read != nil {
				sc.verdict, sc.few, sc.nfew, sc.wide = read.verdict, read.few, read.nfew, read.wide
			}
		}

		if r != nil {
			if v, ok := r.find(open); ok {
				return int(v.close), true
			}
		}
	}

	if sc.wide != nil {
		v, ok := sc.wide[open]

		return v, ok
	}

	if sc.verdict == nil {
		for _, f := range sc.few[:sc.nfew] {
			if int(f[0]) == open {
				return verdictOf(f[1])
			}
		}

		return 0, false
	}

	page := sc.verdict[open>>pageBits]

	if page == nil {
		return 0, false
	}

	return verdictOf(page[open&(pageSize-1)])
}

// verdictOf is the close a recorded verdict v stands for, and whether v
// records one.
func verdictOf(v int32) (int, bool) {
	switch {
	case v == 0:
		return 0, false
	case v < 0:
		return -1, true
	default:
		return int(v) - 1, true
	}
}

func (sc *scanner) settle(open, close int) {
	if sc.wide == nil && sc.verdict == nil {
		switch {
		case len(sc.s) >= math.MaxInt32:
			sc.wide = map[int]int{}
		case sc.nfew < len(sc.few):
			sc.few[sc.nfew] = [2]int32{int32(open), verdictFor(close)}
			sc.nfew++

			return
		case len(sc.s) <= pageSize:
			sc.one[0] = make([]int32, len(sc.s))
			sc.verdict = sc.one[:]
		default:
			sc.verdict = make([][]int32, (len(sc.s)+pageSize-1)>>pageBits)
		}

		for _, f := range sc.few[:sc.nfew] {
			sc.put(int(f[0]), f[1])
		}
	}

	if sc.wide != nil {
		sc.wide[open] = close

		return
	}

	sc.put(open, verdictFor(close))
}

// verdictFor is the verdict recorded for a placeholder closing at close, or
// for none where close is negative.
func verdictFor(close int) int32 {
	if close < 0 {
		return -1
	}

	return int32(close + 1)
}

// put records verdict v at open in the paged record.
func (sc *scanner) put(open int, v int32) {
	page := sc.verdict[open>>pageBits]

	if page == nil {
		page = make([]int32, pageSize)
		sc.verdict[open>>pageBits] = page
	}

	page[open&(pageSize-1)] = v
}

// end is where a complete placeholder opening at open ends. It walks an
// explicit stack rather than recursing: nesting is not otherwise limited
// (section 6, note 10), and a message nested a hundred thousand levels deep
// must not take the goroutine's stack down with it.
func (sc *scanner) end(open int) (int, bool) {
	if v, ok := sc.known(open); ok {
		return v, v >= 0
	}

	s := sc.s
	stack := append(sc.stack[:0], frame{open: open, index: open + 2, part: partKey})

	// Every construct still open when the scan dies is one whose closing pair
	// never arrived, so each of them derives nothing.
	refuse := func() (int, bool) {
		for _, f := range stack {
			sc.settle(f.open, -1)
		}

		sc.stack = stack

		return 0, false
	}

	for len(stack) > 0 {
		sc.steps++
		f := &stack[len(stack)-1]

		if f.index >= len(s) {
			return refuse()
		}

		c := s[f.index]

		switch {
		case c == '\\':
			if f.index+1 < len(s) && isLineTermAt(s, f.index+1) {
				return refuse()
			}

			f.index = escapeEnd(s, f.index, len(s))
		case isLineTermAt(s, f.index):
			return refuse()
		case c == ';':
			f.part = partOptionKey
			f.index++
		case c == ':':
			// The first colon of a part is its separator and a later one is
			// content (section 6, notes 3 and 4), so a part only moves on.
			switch f.part {
			case partKey:
				f.part = partModifier
			case partOptionKey:
				f.part = partOptionValue
			}

			f.index++
		case c == '{' && f.index+1 < len(s) && s[f.index+1] == '{':
			// A "{{" in a value must open a complete placeholder or the
			// construct around it does not derive at all; anywhere else it
			// opens none, so the construct around it does not derive either.
			if f.part != partOptionValue {
				return refuse()
			}

			if v, ok := sc.known(f.index); ok {
				if v < 0 {
					return refuse()
				}

				f.index = v

				continue
			}

			stack = append(stack, frame{open: f.index, index: f.index + 2, part: partKey})
		case c == '}' && f.index+1 < len(s) && s[f.index+1] == '}':
			close := f.index + 2

			sc.settle(f.open, close)
			stack = stack[:len(stack)-1]

			if len(stack) == 0 {
				sc.stack = stack

				return close, true
			}

			stack[len(stack)-1].index = close
		default:
			f.index++
		}
	}

	sc.stack = stack

	return 0, false
}

// next finds the next placeholder opening at or after from, closing by to.
// The braces a refused construct opened are text, and the search resumes at
// the very next byte rather than past the pair (section 6, note 7).
func (sc *scanner) next(from, to int) (int, int, bool) {
	s := sc.s

	for i := from; i < to; i++ {
		sc.steps++

		switch s[i] {
		case '\\':
			i = escapeEnd(s, i, to) - 1
		case '{':
			if i+1 >= to || s[i+1] != '{' {
				continue
			}

			if close, ok := sc.end(i); ok {
				return i, close, true
			}
		}
	}

	return 0, 0, false
}

// trimmed is the span between from and to with its blank padding dropped,
// empty at from where the span is padding throughout. Whitespace an escape
// sequence claims is text, not padding. Only the padding is read, from either
// end: an option value is a span that holds every placeholder nested in it,
// so reading the whole span at each level would read a deep message as many
// times over as it nests.
func trimmed(s string, from, to int) (int, int) {
	start := from

	for start < to {
		blank, width := isBlankAt(s[:to], start)

		if !blank {
			break
		}

		start += width
	}

	if start == to {
		return from, from
	}

	end := to

	for end > start {
		r, width := lastRune(s[start:end])

		if isInvalid(r, width) || !isBlankRune(r) {
			break
		}

		// A blank is text where a backslash consumes it, which is where an
		// odd run of backslashes inside the span precedes it.
		run := 0

		for end-width-1-run >= from && s[end-width-1-run] == '\\' {
			run++
		}

		if run%2 == 1 {
			break
		}

		end -= width
	}

	return start, end
}

// separated divides the span between from and to at every sep no escape
// sequence claims and, where the scanner is given, no nested placeholder
// writes (section 6, note 5). There is always at least one span.
func separated(s string, from, to int, sep byte, sc *scanner) [][2]int {
	var parts [][2]int

	for start := from; ; {
		end := partEnd(s, start, to, sep, sc)
		parts = append(parts, [2]int{start, end})

		if end >= to {
			return parts
		}

		start = end + 1
	}
}

// partEnd is where the part of the span between from and to that starts at
// from ends, as separated divides it: at the first sep no escape sequence
// claims and no nested placeholder writes, or at to.
func partEnd(s string, from, to int, sep byte, sc *scanner) int {
	for i := from; i < to; i++ {
		switch c := s[i]; {
		case c == '\\':
			i = escapeEnd(s, i, to) - 1
		case sc != nil && c == '{' && i+1 < to && s[i+1] == '{':
			if close, ok := sc.end(i); ok && close <= to {
				i = close - 1
			}
		case c == sep:
			return i
		}
	}

	return to
}

// name is where a placeholder writes a name: in the message, or, where the
// name is not its spelling, in the names its reading unescaped. It holds no
// pointer, so neither does what a parser keeps of a message.
type name struct {
	from, to int32
	own      bool
}

// segment is an option a placeholder declares, its value left as a span to
// read: a value is message text that may hold a placeholder, and reading it is
// work a modifier asks for rather than work collecting it does (section 9.4).
type segment struct {
	key   name
	value [2]int
}

// head is what a placeholder declares beside its options.
type head struct {
	key, modifier      name
	hasKey, hasDefault bool
	inline             [2]int
}

// declaration is what a placeholder declares: its head, its options, and
// the names it spells otherwise than the message does. Every name answers
// unescaped, because a name answers to itself rather than to the spelling a
// message needed to write it; every value arrives unread.
type declaration struct {
	head
	options []segment
	names   string
}

// text is the name n spells in a declaration of the message src.
func (d *declaration) text(src string, n name) string {
	if n.own {
		return d.names[n.from:n.to]
	}

	return src[n.from:n.to]
}

// named is the name between from and to, unescaped into own where it is not
// its spelling, and whether it is empty. Unescaping only ever drops bytes, so
// a name as long as its spelling is that spelling.
func named(s string, from, to int, own *[]byte) (name, bool) {
	start, end := trimmed(s, from, to)
	n := unesc(s[start:end])

	if len(n) == end-start {
		return name{from: int32(start), to: int32(end)}, start == end
	}

	at := len(*own)
	*own = append(*own, n...)

	return name{int32(at), int32(len(*own)), true}, false
}

// parsePlaceholder reads what the placeholder between open and close
// declares.
func parsePlaceholder(s string, open, close int, sc *scanner) declaration {
	h, options, names := readPlaceholder(s, open, close, sc)

	return declaration{h, options, names}
}

// readPlaceholder reads what the placeholder between open and close
// declares, finding each part where it ends rather than dividing the
// placeholder into a list of them first.
func readPlaceholder(s string, open, close int, sc *scanner) (h head, options []segment, names string) {
	body, end := open+2, close-2
	selector := partEnd(s, body, end, ';', sc)
	// The selector's colon is the first one no escape claims, and everything
	// after it is the modifier name (section 6, note 3).
	key := partEnd(s, body, selector, ':', nil)

	var own []byte

	var empty bool

	h.key, empty = named(s, body, key, &own)
	h.hasKey = !empty
	h.modifier, _ = named(s, min(key+1, selector), selector, &own)

	// The options are bounded first, so that they are held in one slice of
	// at most the length they need, made by the first option kept.
	var bounds [8]int

	ends := bounds[:0]

	for at := selector; at < end; {
		at = partEnd(s, at+1, end, ';', sc)
		ends = append(ends, at)
	}

	for i, at := range ends {
		from := selector + 1

		if i > 0 {
			from = ends[i-1] + 1
		}

		optionKey := partEnd(s, from, at, ':', sc)
		k, empty := named(s, from, optionKey, &own)

		if empty {
			continue
		}

		// The first colon is the separator and every later one is value. A
		// segment that names no value stands for itself; one that ends at its
		// colon declares the empty string.
		value := [2]int{from, optionKey}

		if optionKey < at {
			value = [2]int{optionKey + 1, at}
		}

		start, stop := trimmed(s, value[0], value[1])

		if !k.own && s[k.from:k.to] == "default" || k.own && string(own[k.from:k.to]) == "default" {
			if !h.hasDefault {
				h.hasDefault, h.inline = true, [2]int{start, stop}
			}

			continue
		}

		if options == nil {
			options = make([]segment, 0, len(ends)-i)
		}

		options = append(options, segment{key: k, value: [2]int{start, stop}})
	}

	return h, options, string(own)
}

// each calls f with every verdict the scan recorded, in the order of the
// positions they were settled at. It is for a message whose offsets fit an
// int32, the only kind a parser keeps.
func (sc *scanner) each(f func(open int, v int32)) {
	if sc.verdict == nil {
		few := sc.few[:sc.nfew]
		slices.SortFunc(few, func(a, b [2]int32) int { return cmp.Compare(a[0], b[0]) })

		for _, v := range few {
			f(int(v[0]), v[1])
		}

		return
	}

	for p, page := range sc.verdict {
		for i, v := range page {
			if v != 0 {
				f(p<<pageBits|i, v)
			}
		}
	}
}
