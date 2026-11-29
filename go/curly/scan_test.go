package curly

import (
	"math/rand/v2"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

// linear holds a count to exact linearity over three sizes: what each
// further n adds is the same, so no part of the work grows with n squared,
// and the count is deterministic where a time would not be.
func linear(t *testing.T, what string, count func(n int) int) {
	t.Helper()

	const n = 2000

	one, two, three := count(n), count(2*n), count(3*n)

	if two-one != three-two || two-one <= 0 {
		t.Errorf("%s: %d, %d, %d at n, 2n, 3n", what, one, two, three)
	}
}

func TestScanStepsAreLinear(t *testing.T) {
	for _, c := range []struct {
		name    string
		message func(n int) string
	}{
		{"nested", func(n int) string { return strings.Repeat("{{a;x:", n) + "v" + strings.Repeat("}}", n) }},
		{"nested, never closed", func(n int) string { return strings.Repeat("{{a;x:", n) + "v" }},
		{"nested, then a line terminator", func(n int) string { return strings.Repeat("{{a;x:", n) + "\n" + strings.Repeat("}}", n) }},
		{"nested, one pair short", func(n int) string { return strings.Repeat("{{a;x:", n) + "v" + strings.Repeat("}}", n-1) }},
		{"opening braces", func(n int) string { return strings.Repeat("{", n) }},
		{"opening pairs in values", func(n int) string { return strings.Repeat("{{a;x:{{", n) }},
		{"siblings", func(n int) string { return strings.Repeat("{{a}}", n) }},
		{"siblings in one value", func(n int) string { return "{{a;x:" + strings.Repeat("{{b}}", n) + "}}" }},
		{"siblings in one unclosed value", func(n int) string { return "{{a;x:" + strings.Repeat("{{b}}", n) }},
		{"escapes", func(n int) string { return "{{" + strings.Repeat("\\}", n) + "}}" }},
		{"segments", func(n int) string { return "{{a" + strings.Repeat(";x:{{b}}", n) + "}}" }},
	} {
		linear(t, c.name, func(n int) int { return build(c.message(n)).sc.steps })
	}
}

func TestScanSettlesEachOpeningOnce(t *testing.T) {
	// Each opening pair of a message nested n deep and never closed is asked
	// about once from the outside and once from inside; the memo answers
	// every later question.
	message := strings.Repeat("{{a;x:", 100)
	sc := newScanner(message)

	if _, _, ok := sc.next(0, len(message)); ok {
		t.Fatalf("a placeholder derived")
	}

	for i := 0; i < len(message); i += 6 {
		if v, ok := sc.known(i); !ok || v != -1 {
			t.Errorf("opening at %d: %d, %v", i, v, ok)
		}
	}
}

func TestAppendJSONStepsAreLinear(t *testing.T) {
	linear(t, "appendJSON", func(n int) int {
		tree := CST(strings.Repeat("{{a;x:", n) + "v" + strings.Repeat("}}", n))
		steps := 0
		tree.appendJSON(nil, &steps)

		return steps
	})
}

func TestTrimmedKeepsAnEscapedBlank(t *testing.T) {
	for _, c := range []struct {
		s          string
		start, end int
	}{
		{"  v  ", 2, 3},
		{"v\\ ", 0, 3},
		{"v\\\\ ", 0, 3},
		{"v\\\\\\ ", 0, 5},
		{" \\  ", 1, 3},
		{"   ", 0, 0},
		{"", 0, 0},
		{"\u3000v\u3000", 3, 4},
		{"v\\\u3000", 0, 5},
		{"\xffv\xff", 0, 3},
	} {
		if start, end := trimmed(c.s, 0, len(c.s)); start != c.start || end != c.end {
			t.Errorf("trimmed(%q) = %d, %d, want %d, %d", c.s, start, end, c.start, c.end)
		}
	}
}

func TestUnesc(t *testing.T) {
	for _, c := range []struct{ in, out string }{
		{"plain", "plain"},
		{"a\\:b", "a:b"},
		{"a\\nb", "a\\nb"},
		{"a\\", "a\\"},
		{"\\\\", "\\"},
		{"\\\u3000", "\u3000"},
		{"\\\u00e9", "\\\u00e9"},
		{"\\\xff", "\\\xff"},
	} {
		if got := unesc(c.in); got != c.out {
			t.Errorf("unesc(%q) = %q, want %q", c.in, got, c.out)
		}
	}
}

// bytesAllocated is what f allocates on average over runs.
func bytesAllocated(runs int, f func()) uint64 {
	var before, after runtime.MemStats

	f()
	runtime.ReadMemStats(&before)

	for range runs {
		f()
	}

	runtime.ReadMemStats(&after)

	return (after.TotalAlloc - before.TotalAlloc) / uint64(runs)
}

// The scan records a verdict for each opening pair it settles, so what it
// allocates grows with the pairs a message opens, not with the text around
// them: ten times the text costs the record almost nothing more.
func TestScanRecordGrowsWithItsPairs(t *testing.T) {
	for _, tail := range []string{"{{a}}", "{{a"} {
		text := strings.Repeat("Lorem ipsum dolor sit amet. ", 700)
		short, long := text+tail, strings.Repeat(text, 10)+tail

		a := bytesAllocated(20, func() { CST(short) })
		b := bytesAllocated(20, func() { CST(long) })

		if b > a+uint64(len(long))/16 {
			t.Errorf("%q: %d bytes for %d bytes of message, %d bytes for %d", tail, a, len(short), b, len(long))
		}
	}
}

// spelled is a declaration with every name as the text it answers to.
type spelled struct {
	hasKey, hasDefault bool
	key, modifier      string
	inline             [2]int
	options            []spelledOption
}

type spelledOption struct {
	key   string
	value [2]int
}

// spell is the declaration d of the message src, its names spelled out.
func spell(src string, d declaration) spelled {
	out := spelled{
		hasKey: d.hasKey, hasDefault: d.hasDefault, inline: d.inline,
		key: d.text(src, d.key), modifier: d.text(src, d.modifier),
	}

	for _, o := range d.options {
		out.options = append(out.options, spelledOption{d.text(src, o.key), o.value})
	}

	return out
}

// dividedPlaceholder is what the placeholder between open and close
// declares, read by dividing it into its parts first.
func dividedPlaceholder(s string, open, close int, sc *scanner) spelled {
	segments := separated(s, open+2, close-2, ';', sc)
	selector := segments[0]
	key := separated(s, selector[0], selector[1], ':', nil)[0]
	unescaped := func(from, to int) (string, bool) {
		start, end := trimmed(s, from, to)

		return unesc(s[start:end]), start == end
	}

	var d spelled

	name, empty := unescaped(key[0], key[1])
	d.hasKey, d.key = !empty, name
	d.modifier, _ = unescaped(min(key[1]+1, selector[1]), selector[1])

	for _, seg := range segments[1:] {
		optionKey := separated(s, seg[0], seg[1], ':', sc)[0]
		k, _ := unescaped(optionKey[0], optionKey[1])

		if k == "" {
			continue
		}

		value := optionKey

		if optionKey[1] < seg[1] {
			value = [2]int{optionKey[1] + 1, seg[1]}
		}

		start, end := trimmed(s, value[0], value[1])

		if k == "default" {
			if !d.hasDefault {
				d.hasDefault, d.inline = true, [2]int{start, end}
			}

			continue
		}

		d.options = append(d.options, spelledOption{key: k, value: [2]int{start, end}})
	}

	return d
}

// randomMessage is a message of n pieces drawn from what a placeholder is
// written with: braces, separators, escapes, blanks and names.
func randomMessage(r *rand.Rand, n int) string {
	pieces := [...]string{
		"{{", "}}", "{", "}", ";", ":", "\\", "\\;", "\\:", "\\{", " ", "\t",
		"\u3000", "\n", "a", "K", "default", "1", "-0", "\u00e9", "\xff",
	}

	var b strings.Builder

	for range n {
		b.WriteString(pieces[r.IntN(len(pieces))])
	}

	return b.String()
}

// Reading a placeholder part by part declares what dividing it into a list
// of its parts first declared, at every placeholder of every message.
func TestParsePlaceholderReadsWhatDividingRead(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	compared := 0

	for range 50000 {
		s := randomMessage(r, 4+r.IntN(40))
		sc := newScanner(s)

		for open := range len(s) {
			if !strings.HasPrefix(s[open:], "{{") {
				continue
			}

			close, ok := sc.end(open)

			if !ok {
				continue
			}

			got, want := spell(s, parsePlaceholder(s, open, close, sc)), dividedPlaceholder(s, open, close, sc)

			if !reflect.DeepEqual(got, want) {
				t.Fatalf("%q at %d: read %+v, divided %+v", s, open, got, want)
			}

			compared++
		}
	}

	if compared < 10000 {
		t.Errorf("only %d placeholders compared", compared)
	}
}

// A verdict is the message's and the position's alone, whichever record
// holds it: one scanner asked about every opening, forwards or backwards,
// moving its verdicts from the few it holds inline to the paged record as it
// goes, answers what a scanner asked about that opening alone does.
func TestScanVerdictsDoNotDependOnTheRecord(t *testing.T) {
	r := rand.New(rand.NewPCG(3, 4))
	moved := 0

	for range 5000 {
		message := randomMessage(r, r.IntN(100))

		var opens []int

		for i := 0; i+1 < len(message); i++ {
			if message[i] == '{' && message[i+1] == '{' {
				opens = append(opens, i)
			}
		}

		for _, backwards := range []bool{false, true} {
			sc := newScanner(message)

			for j := range opens {
				open := opens[j]

				if backwards {
					open = opens[len(opens)-1-j]
				}

				got, gotOK := sc.end(open)
				want, wantOK := newScanner(message).end(open)

				if gotOK != wantOK || gotOK && got != want {
					t.Fatalf("%q at %d: %d, %v; alone %d, %v", message, open, got, gotOK, want, wantOK)
				}
			}

			if sc.verdict != nil {
				moved++
			}
		}
	}

	if moved < 1000 {
		t.Errorf("%d scans moved past the few verdicts held inline", moved)
	}
}
