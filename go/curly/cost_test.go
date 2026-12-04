package curly_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/curly-message/parsers/go/curly"
)

// The race detector allocates on its own account, so counts taken under it
// say nothing about the parser.
const raceEnabled = curly.RaceEnabled

// What a resolution allocates on the shapes a catalogue writes most, held
// to a ceiling so a change that adds to it is seen. A ceiling holds on every
// Go the module declares it builds with: the compiler decides some of what
// escapes.
func TestResolveAllocations(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	locale := "en"

	for _, c := range []struct {
		message string
		payload map[string]any
		intl    curly.Intl
		ceiling float64
		kept    float64
	}{
		{"Hello!", nil, nil, 1, 1},
		{"Hello, {{name}}!", map[string]any{"name": "Alice"}, nil, 3, 2},
		{"You have {{v}} points left.", map[string]any{"v": 1234.5}, nil, 4, 3},
		{"You have {{v}} points left.", map[string]any{"v": 42.0}, nil, 3, 2},
		{"You have {{v}} points left.", map[string]any{"v": 1234.0}, nil, 4, 3},
		{"{{n}} {{n; 1:file; default:files;}}", map[string]any{"n": 5.0}, nil, 4, 2},
		{"{{g; male:He; female:She; default:They}} replied.", map[string]any{"g": "female"}, nil, 4, 2},
		{"{{v:lt; 10:A; 5:B; default:D}}", map[string]any{"v": 3.0}, nil, 3, 1},
		{"{{v:plural; one:{{v}} file; few:{{v}} files; other:{{v}} files}}", map[string]any{"v": 3.0}, english{}, 6, 3},
		{"{{v:number}}", map[string]any{"v": 1234.5}, english{}, 5, 4},
		{"{{o}}", map[string]any{"o": map[string]any{"a": 1.0, "b": []any{"x"}}}, nil, 18, 17},
	} {
		context := curly.Context{Payload: c.payload, Locale: &locale}
		// A parser that keeps nothing of the message allocates what one
		// that has not kept it yet does; one that keeps it, less.
		options := curly.Options{Intl: c.intl}
		forgetful, keeping := curly.Forgetful(options), curly.New(options)

		for range 1 << 10 {
			keeping.Resolve(c.message, context)
		}

		if n := testing.AllocsPerRun(100, func() { forgetful.Resolve(c.message, context) }); n > c.ceiling {
			t.Errorf("%q: %v allocations, ceiling %v", c.message, n, c.ceiling)
		}

		if n := testing.AllocsPerRun(100, func() { keeping.Resolve(c.message, context) }); n > c.kept {
			t.Errorf("%q kept: %v allocations, ceiling %v", c.message, n, c.kept)
		}
	}
}

// A resolution that hands host code no means to reach it gives its walk to
// the next, which TestResolveAllocations counts. One whose modifier keeps
// its Input leaves its walk to that Input: the resolutions after it reuse
// none of it, and the Input still reads what its resolution rendered and
// still asks within that resolution's lineage.
func TestWalkReusedOnlyWhereNoHostCodeHoldsIt(t *testing.T) {
	var kept curly.Input

	p := curly.New(curly.Options{CustomModifiers: map[string]curly.Modifier{
		"keep": func(in curly.Input) (any, error) {
			kept = in

			return in.Options[0].Value(), nil
		},
	}})
	context := curly.Context{Payload: map[string]any{"a": "A", "b": "B"}}

	if got := p.Resolve("{{a:keep; x:<{{a}}>}}", context); got != "<A>" {
		t.Fatalf("got %q", got)
	}

	for range 100 {
		if got := p.Resolve("{{b}} {{b; B:y; default:n}}", context); got != "B y" {
			t.Fatalf("got %q", got)
		}
	}

	if got := kept.Options[0].Value(); got != "<A>" {
		t.Errorf("the kept option reads %q", got)
	}

	if got, err := kept.Resolver().Resolve("{{a}}{{b}}", context); got != "AB" || err != nil {
		t.Errorf("the kept Resolver resolves %q, %v", got, err)
	}
}

// widened holds its zero-size elements before the field that tells two of
// it apart, so that comparing two reads them all.
type widened[Z comparable] struct {
	Z Z
	A int
}

func widenedKeys[Z comparable](boxed bool, n int) any {
	if boxed {
		m := make(map[any]int, n)

		for i := range n {
			m[widened[Z]{A: i}] = i
		}

		return m
	}

	m := make(map[widened[Z]]int, n)

	for i := range n {
		m[widened[Z]{A: i}] = i
	}

	return m
}

// A map's keys are counted before they are sorted, and the count stops at
// the node past the budget: what refusing a map costs stops growing there,
// however many nodes each key holds. A key of zero-size elements holds them
// without memory, and the budget of a value fmt prints, twice
// MaxSerializedLength, is spent within the tenth of the narrower keys here
// and within the first of the wider. A map within the budget is sorted on
// one stack, not an allocation per comparison. The two counts compared are
// each taken over several runs: the count is the process's, so one run also
// holds whatever the runtime allocated beside it.
func TestMapSortCostStopsAtTheBudget(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	resolve := func(runs int, v any) (string, []curly.Code, float64) {
		var out string

		var codes []curly.Code

		p := curly.Forgetful(curly.Options{OnReport: func(r curly.Report, _ curly.Resolver) { codes = append(codes, r.Code) }})
		allocs := testing.AllocsPerRun(runs, func() {
			codes = nil
			out = p.Resolve("{{v; default:D}}", curly.Context{Payload: map[string]any{"v": v}})
		})

		return out, codes, allocs
	}

	for _, boxed := range []bool{false, true} {
		var allocs [2]float64

		for i, v := range []any{
			widenedKeys[[curly.MaxSerializedLength / 5]struct{}](boxed, 40),
			widenedKeys[[100 * curly.MaxSerializedLength]struct{}](boxed, 40),
		} {
			out, codes, a := resolve(3, v)

			if out != "D" || len(codes) != 1 || codes[0] != curly.UnserializableValue {
				t.Errorf("keys in interfaces %v, %d: %q %v", boxed, i, out, codes)
			}

			allocs[i] = a
		}

		if allocs[1] > allocs[0] {
			t.Errorf("keys in interfaces %v: %v allocations for the narrower keys, %v for the wider", boxed, allocs[0], allocs[1])
		}
	}

	type pair [2]int

	within := make(map[pair]int, 5000)

	for i := range 5000 {
		within[pair{i % 7, -i}] = i
	}

	out, codes, allocs := resolve(1, within)

	if out != fmt.Sprint(within) || codes != nil {
		t.Errorf("within the budget: %d bytes, %v", len(out), codes)
	}

	if allocs > 3*5000 {
		t.Errorf("within the budget: %v allocations", allocs)
	}
}

// selection is a placeholder selecting on v among n options keyed k0 to
// k(n-1).
func selection(n int) string {
	var b strings.Builder

	b.WriteString("{{v")

	for i := range n {
		fmt.Fprintf(&b, "; k%d:o%d", i, i)
	}

	b.WriteString("}}")

	return b.String()
}

// Reading a placeholder's options allocates nothing for each of them: the
// list of them is made once, at the length they need, so eight options cost
// a selection what one does.
func TestOptionsAllocateNothingEach(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	p := curly.Forgetful(curly.Options{})
	context := curly.Context{Payload: map[string]any{"v": "none of them"}}
	count := func(n int) float64 {
		message := selection(n)

		return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
	}

	if one, eight := count(1), count(8); eight > one {
		t.Errorf("one option: %v allocations, eight: %v", one, eight)
	}
}

// A text that opens no pair resolves without a walk: it allocates only the
// message's interface, and the text with its escape sequences removed where
// it holds one, and reports nothing. The
// near miss, a text that opens a pair no placeholder closes, takes the walk
// and writes itself all the same.
func TestPlainTextTakesNoWalk(t *testing.T) {
	reports := 0
	p := curly.New(curly.Options{OnReport: func(curly.Report, curly.Resolver) { reports++ }})

	for _, c := range []struct {
		message, want string
		ceiling       float64
	}{
		{"Hello, world.", "Hello, world.", 1},
		{"", "", 0},
		{"a {b} c}}", "a {b} c}}", 1},
		{"a \\; b \\{", "a ; b {", 2},
		{"a {{ b", "a {{ b", -1},
		{"a \\{{b}}", "a {{b}}", -1},
	} {
		if got := p.Resolve(c.message, curly.Context{}); got != c.want {
			t.Errorf("%q: got %q, want %q", c.message, got, c.want)
		}

		if c.ceiling < 0 || raceEnabled {
			continue
		}

		if n := testing.AllocsPerRun(100, func() { p.Resolve(c.message, curly.Context{}) }); n > c.ceiling {
			t.Errorf("%q: %v allocations, ceiling %v", c.message, n, c.ceiling)
		}
	}

	if reports != 0 {
		t.Errorf("%d reports", reports)
	}
}

// A placeholder whose modifier is never asked, one written bare, one whose
// value is missing and one naming a modifier nobody registered, keeps its
// slot off the heap, and so does one whose selection the format defines is
// asked where no host code holds a means to reach the resolution: eight of
// them allocate about what one does. The near miss, a placeholder whose
// modifier the host defines, and a selection asked after one, still holds a
// slot each, and every shape resolves and reports as it did.
func TestUnaskedPlaceholderAllocatesNoSlot(t *testing.T) {
	var reports []curly.Code

	host := map[string]curly.Modifier{"host": func(in curly.Input) (any, error) { return in.Value, nil }}
	p := curly.New(curly.Options{CustomModifiers: host, OnReport: func(r curly.Report, _ curly.Resolver) { reports = append(reports, r.Code) }})
	context := curly.Context{Payload: map[string]any{"a": "1"}}

	for _, c := range []struct {
		message, want string
		report        curly.Code
		asked         bool
	}{
		{"{{a}}", "1", "", false},
		{"{{z; default:x}}", "x", "", false},
		{"{{a:nope}}", "", curly.UnknownModifier, false},
		{"{{a; 1:x; default:y}}", "x", "", false},
		{"{{a:ne; 1:x; default:y}}", "y", "", false},
		{"{{a:host}}", "1", "", true},
		{"{{a:host}}{{a; 1:x; default:y}}", "1x", "", true},
	} {
		reports = nil
		eight := strings.Repeat(c.message, 8)

		if got, want := p.Resolve(eight, context), strings.Repeat(c.want, 8); got != want {
			t.Errorf("%q: got %q, want %q", eight, got, want)
		}

		if c.report != "" && (len(reports) != 8 || reports[0] != c.report) || c.report == "" && len(reports) != 0 {
			t.Errorf("%q: reports %v, want eight of %q", eight, reports, c.report)
		}

		if raceEnabled {
			continue
		}

		// A parser that keeps both messages reads what each placeholder
		// declares from its record, which a placeholder with options would
		// otherwise allocate for.
		p := curly.New(curly.Options{CustomModifiers: host})

		for range 1 << 10 {
			p.Resolve(c.message, context)
			p.Resolve(eight, context)
		}

		one := testing.AllocsPerRun(100, func() { p.Resolve(c.message, context) })
		many := testing.AllocsPerRun(100, func() { p.Resolve(eight, context) })

		if !c.asked && many > one+2 {
			t.Errorf("%q: %v allocations for eight, %v for one", c.message, many, one)
		}

		if c.asked && many < one+8 {
			t.Errorf("%q: %v allocations for eight, %v for one: a slot each was expected", c.message, many, one)
		}
	}

	if raceEnabled {
		return
	}

	// A parser that keeps nothing of a message parses what each placeholder
	// declares afresh, so eight selections allocate what eight placeholders
	// declaring the same options with no value to select by do, and no slot
	// more. The near miss, a host modifier declaring them, holds a slot each.
	cold := curly.Forgetful(curly.Options{CustomModifiers: host})
	eight := func(message string) float64 {
		message = strings.Repeat(message, 8)

		return testing.AllocsPerRun(100, func() { cold.Resolve(message, context) })
	}
	unasked := eight("{{z; 1:x; default:y}}")

	for _, message := range []string{"{{a; 1:x; default:y}}", "{{a:ne; 1:x; default:y}}"} {
		if n := eight(message); n > unasked {
			t.Errorf("%q cold: %v allocations for eight, %v unasked", message, n, unasked)
		}
	}

	if n := eight("{{a:host; 1:x; default:y}}"); n < unasked+8 {
		t.Errorf("host cold: %v allocations for eight, %v unasked: a slot each was expected", n, unasked)
	}
}

// The scan of a message that settles few openings, by a parser that keeps
// no record of it, records their verdicts inline: four placeholders allocate what two do. The near miss, a fifth,
// makes the record of the message's length, once.
func TestFewVerdictsMakeNoRecord(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	p := curly.Forgetful(curly.Options{})
	context := curly.Context{Payload: map[string]any{"a": "1"}}
	count := func(n int) float64 {
		message := strings.Repeat("{{a}}", n)

		if got := p.Resolve(message, context); got != strings.Repeat("1", n) {
			t.Errorf("%q: %q", message, got)
		}

		return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
	}

	if two, four, five := count(2), count(4), count(5); four != two || five != four+1 {
		t.Errorf("two placeholders: %v allocations, four: %v, five: %v", two, four, five)
	}
}

// constant is an Intl that answers every request with the same text and
// allocates nothing.
type constant struct{}

func (constant) NumberFormat(string, map[string]any, float64) (string, error) { return "x", nil }

func (constant) DateTimeFormat(string, map[string]any, float64) (string, error) { return "x", nil }

func (constant) RelativeTimeFormat(string, map[string]any, float64, string) (string, error) {
	return "x", nil
}

func (constant) PluralRules(string, map[string]any, float64) (curly.Category, error) {
	return curly.CategoryOther, nil
}

// What the parser's defaults compose for a modifier of the Intl level is
// composed once for the parser, so a resolution that adds no layer to them
// allocates what one with no defaults does. Near miss: the caller's props
// under the modifier's name are composed with them in each resolution.
func TestIntlDefaultsAllocateNothing(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	defaults := map[string]any{
		"number": map[string]any{"minimumFractionDigits": 1.0, "useGrouping": false},
		"date":   map[string]any{"timeZone": "UTC", "dateStyle": "short"},
		"plural": map[string]any{"minimumIntegerDigits": 1.0},
	}

	for _, message := range []string{"{{v:number}}", "{{v:date}}", "{{v:plural; one:a; other:b}}"} {
		count := func(defaults map[string]any, props map[string]any) float64 {
			p := curly.New(curly.Options{Intl: constant{}, ModifierDefaults: defaults})
			context := curly.Context{Payload: map[string]any{"v": 3.0}, Locale: ptr("en"), Props: props}

			for range 1 << 10 {
				p.Resolve(message, context)
			}

			return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
		}

		none, alone := count(nil, nil), count(defaults, nil)
		caller := count(defaults, map[string]any{"number": map[string]any{}, "date": map[string]any{}})

		if alone != none || caller <= alone {
			t.Errorf("%s: %v allocations with no defaults, %v with defaults alone, %v with the caller's props", message, none, alone, caller)
		}
	}

	// A date with no defaults, whose wrapper holds under date what is no
	// layer, composes once per resolution, not once per placeholder: what
	// 64 of them allocate beyond one is what 64 plain ones do beyond one.
	count := func(v any, n int) float64 {
		p := curly.New(curly.Options{Intl: constant{}})
		context := curly.Context{Payload: map[string]any{"v": v}, Locale: ptr("en")}
		message := strings.Repeat("{{v:date}}", n)

		for range 1 << 10 {
			p.Resolve(message, context)
		}

		return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
	}
	plain := count(0.0, 64) - count(0.0, 1)

	for _, layer := range []any{5.0, "x", map[string]any(nil)} {
		v := map[string]any{"value": 0.0, "props": map[string]any{"date": layer}}

		if one, many := count(v, 1), count(v, 64); many-one > plain {
			t.Errorf("date after a wrapper's %#v: %v allocations for one, %v for 64; plain ones grow by %v", layer, one, many, plain)
		}
	}
}
