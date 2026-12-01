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
		{"Hello, {{name}}!", map[string]any{"name": "Alice"}, nil, 6, 5},
		{"You have {{v}} points left.", map[string]any{"v": 1234.5}, nil, 7, 6},
		{"{{n}} {{n; 1:file; default:files;}}", map[string]any{"n": 5.0}, nil, 7, 5},
		{"{{v:lt; 10:A; 5:B; default:D}}", map[string]any{"v": 3.0}, nil, 8, 6},
		{"{{v:plural; one:{{v}} file; few:{{v}} files; other:{{v}} files}}", map[string]any{"v": 3.0}, english{}, 16, 13},
		{"{{v:plural; one:{{v}} file; few:{{v}} files; other:{{v}} files}}", map[string]any{"v": 3.0}, sharedEnglish{}, 12, 9},
		{"{{v:number}} points", map[string]any{"v": 1234.5}, english{}, 13, 12},
		{"{{v:number}} points", map[string]any{"v": 1234.5}, sharedEnglish{}, 9, 8},
		{"{{o}}", map[string]any{"o": map[string]any{"a": 1.0, "b": []any{"x"}}}, nil, 21, 19},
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

// sharedEnglish is english, sharing its options.
type sharedEnglish struct{ english }

func (sharedEnglish) SharesOptions() bool { return true }

// A supplier that shares its options is asked with the map the parser
// composed in an earlier resolution, so a resolution allocates neither the
// map nor the record of what it composed: three allocations fewer for each
// modifier of the Intl level. Near miss: a date no layer configures asks
// with no map either way, and allocates as much.
func TestIntlSharedAllocatesLess(t *testing.T) {
	if raceEnabled {
		t.Skip("allocations are not the parser's under the race detector")
	}

	context := curly.Context{Payload: map[string]any{"n": 86400000.0}, Locale: ptr("en")}

	for _, c := range []struct {
		message  string
		defaults map[string]any
		saved    float64
	}{
		{"{{n:number}}", sharedDefaults, 3},
		{"{{n:currency}}", sharedDefaults, 3},
		{"{{n:date}}", sharedDefaults, 3},
		{"{{n:ago}}", sharedDefaults, 3},
		{"{{n:plural; other:o}}", sharedDefaults, 3},
		{"{{n:ordinal; other:o}}", sharedDefaults, 3},
		{"{{n:date}}", nil, 0},
	} {
		allocs := func(intl curly.Intl) float64 {
			p := curly.New(curly.Options{Intl: intl, ModifierDefaults: c.defaults})

			for range 1 << 10 {
				p.Resolve(c.message, context)
			}

			return testing.AllocsPerRun(100, func() { p.Resolve(c.message, context) })
		}

		if plain, shared := allocs(english{}), allocs(sharedEnglish{}); plain-shared < c.saved || c.saved == 0 && shared != plain {
			t.Errorf("%s: %v allocations shared, %v not", c.message, shared, plain)
		}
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
// slot off the heap: eight of them allocate about what one does. The near
// miss, a placeholder whose selection is asked, still holds a slot each, and
// every shape resolves and reports as it did.
func TestUnaskedPlaceholderAllocatesNoSlot(t *testing.T) {
	var reports []curly.Code

	p := curly.New(curly.Options{OnReport: func(r curly.Report, _ curly.Resolver) { reports = append(reports, r.Code) }})
	context := curly.Context{Payload: map[string]any{"a": "1"}}

	for _, c := range []struct {
		message, want string
		report        curly.Code
		asked         bool
	}{
		{"{{a}}", "1", "", false},
		{"{{z; default:x}}", "x", "", false},
		{"{{a:nope}}", "", curly.UnknownModifier, false},
		{"{{a; 1:x; default:y}}", "x", "", true},
		{"{{a:ne; 1:x; default:y}}", "y", "", true},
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

		p := curly.Forgetful(curly.Options{})
		one := testing.AllocsPerRun(100, func() { p.Resolve(c.message, context) })
		many := testing.AllocsPerRun(100, func() { p.Resolve(eight, context) })

		if !c.asked && many > one+2 {
			t.Errorf("%q: %v allocations for eight, %v for one", c.message, many, one)
		}

		if c.asked && many < one+8 {
			t.Errorf("%q: %v allocations for eight, %v for one: a slot each was expected", c.message, many, one)
		}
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
