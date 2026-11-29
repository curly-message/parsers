package curly

import (
	"errors"
	"math"
	"strconv"
	"testing"
)

// parsed is the reading toNumber stands for, asked of strconv.ParseFloat
// itself: the whitespace class trimmed, a result out of range kept, NaN
// refused.
func parsed(s string) (float64, bool) {
	x, err := strconv.ParseFloat(trimBlank(s), 64)

	if err != nil && !errors.Is(err, strconv.ErrRange) {
		return 0, false
	}

	return x, !math.IsNaN(x)
}

// Text is refused before ParseFloat is asked only where ParseFloat refuses
// it too, or reads it as NaN. The near misses sit on both sides: what
// starts like a number in Go's grammar and what only looks like one.
func TestToNumberLead(t *testing.T) {
	for _, c := range []struct {
		text string
		want float64
		ok   bool
	}{
		{"inf", math.Inf(1), true},
		{"-Infinity", math.Inf(-1), true},
		{"+INF", math.Inf(1), true},
		{".5", 0.5, true},
		{"-.5", -0.5, true},
		{"0x1p-2", 0.25, true},
		{"1e400", math.Inf(1), true},
		{"\u00a01\u00a0", 1, true},
		{"nan", 0, false},
		{"+nan", 0, false},
		{"none", 0, false},
		{"one", 0, false},
		{"_1", 0, false},
		{"+", 0, false},
		{"-", 0, false},
		{"+-1", 0, false},
		{"x1", 0, false},
		{"\u0661", 0, false},
	} {
		if got, ok := toNumber(c.text); ok != c.ok || ok && got != c.want {
			t.Errorf("%q: %v %v, want %v %v", c.text, got, ok, c.want, c.ok)
		}
	}
}

// toNumber answers what ParseFloat does for any text, so a Go whose grammar
// admits a number that starts otherwise fails here.
func FuzzToNumber(f *testing.F) {
	for _, s := range []string{
		"", "1", "-0", "+inf", "Infinity", "-Infinity", "nan", "NaN", "+nan",
		".5", "0x1p-2", "1_000", "0x_1p0", "_1", "1e400", "-", "+", "+-1",
		"\u00a01\u00a0", "one", "none", "i", "n", "\u0661",
	} {
		f.Add(s)
	}

	f.Fuzz(func(t *testing.T, s string) {
		got, ok := toNumber(s)
		want, wantOK := parsed(s)

		if ok != wantOK || ok && math.Float64bits(got) != math.Float64bits(want) {
			t.Errorf("%q: %v %v, ParseFloat %v %v", s, got, ok, want, wantOK)
		}
	})
}
