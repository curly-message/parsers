package curly

import (
	"cmp"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
)

// sortedNumeric is numeric as a stable sort of the numeric keys reads it:
// the first key, in their order, the value is strictly below (above).
func sortedNumeric(s *slot, descending bool) (int, bool) {
	input, ok := toNumber(s.value)

	if !ok {
		return 0, false
	}

	type keyed struct {
		n float64
		i int
	}

	var keys []keyed

	for i, o := range s.d.options {
		if n, ok := toNumber(s.name(o.key)); ok {
			keys = append(keys, keyed{n, i})
		}
	}

	slices.SortStableFunc(keys, func(a, b keyed) int {
		if descending {
			return cmp.Compare(b.n, a.n)
		}

		return cmp.Compare(a.n, b.n)
	})

	for _, k := range keys {
		if descending && input > k.n || !descending && input < k.n {
			return k.i, true
		}
	}

	return 0, false
}

// The nearest key found in one pass is the one a stable sort of the keys
// puts first, ties going to the first declared: over keys that repeat, that
// are -0 and 0, that are integers and fractions past 2^53 which read as one
// number, that overflow to an infinity, and that are no number at all.
func TestNumericIsTheSortedOrder(t *testing.T) {
	keys := [...]string{
		"0", "-0", "1", "-1", "1.5", "2", "10", "1e1", "0.1e2",
		"9007199254740992", "9007199254740993", "9007199254740992.5",
		"9007199254740993.0", "9007199254740994", "-9007199254740993",
		"1e400", "-1e400", "Infinity", "-Inf", "NaN", "0x10", "1_0",
		"", "a", " 3 ", "\t-0\t",
	}
	r := rand.New(rand.NewPCG(5, 6))
	compared := map[bool]int{}

	for range 20000 {
		var b strings.Builder

		b.WriteString("{{v")

		for range r.IntN(8) {
			b.WriteString("; ")
			b.WriteString(keys[r.IntN(len(keys))])
			b.WriteString(":x")
		}

		b.WriteString("}}")

		message := b.String()
		s := &slot{w: &walk{src: message}, d: parsePlaceholder(message, 0, len(message), newScanner(message))}
		s.value = keys[r.IntN(len(keys))]

		for _, descending := range []bool{false, true} {
			got, gotOK := numeric(s, descending)
			want, wantOK := sortedNumeric(s, descending)

			if got != want || gotOK != wantOK {
				t.Fatalf("%q, value %q, descending %v: %d, %v; sorted %d, %v", message, s.value, descending, got, gotOK, want, wantOK)
			}

			compared[gotOK]++
		}
	}

	if compared[true] < 5000 || compared[false] < 5000 {
		t.Errorf("selected %d times, nothing %d times", compared[true], compared[false])
	}
}
