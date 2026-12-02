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

// An integer a float64 holds exactly is written by its own digits, and that
// is byte for byte what the digits strconv finds spell: at both ends of the
// integers written so, at each power of two and of ten and beside it, and
// over integers drawn across the range. The near misses take the other
// path: an integer past 2^53, a fraction, and a float32, whose shortest
// digits are fewer than the digits of the integer it holds.
func TestAppendFloatIntegers(t *testing.T) {
	check := func(x float64) {
		t.Helper()

		// appendDigits is asked of nothing it is not defined for.
		if x == 0 || math.IsInf(x, 0) {
			return
		}

		for _, x := range [...]float64{x, -x} {
			got, want := string(appendFloat(nil, x, 64)), string(appendDigits(nil, x, 64))

			if got != want {
				t.Errorf("%b: got %q, want %q", x, got, want)
			}

			if math.Abs(x) <= 1<<53 && x == math.Trunc(x) && got != strconv.FormatInt(int64(x), 10) {
				t.Errorf("%b: got %q, not its digits", x, got)
			}
		}
	}

	for e := range 70 {
		p := math.Ldexp(1, e)

		for _, d := range [...]float64{-2, -1, -0.5, 0, 0.5, 1, 2} {
			check(p + d)
			check(math.Nextafter(p+d, 0))
			check(math.Nextafter(p+d, math.Inf(1)))
		}
	}

	for e := range 23 {
		p := math.Pow(10, float64(e))

		for _, d := range [...]float64{-1, 0, 1} {
			check(p + d)
			check(p*9 + d)
		}
	}

	// A multiplicative walk over the integers up to 2^53, by a fixed odd
	// step so every run reads the same ones.
	for i, x := 0, uint64(1); i < 20000; i++ {
		x = x*6364136223846793005 + 1442695040888963407

		check(float64(x >> 11))
		check(float64(x >> (11 + i%53)))
	}

	for _, c := range []struct {
		x    float64
		bits int
		want string
	}{
		{1 << 53, 64, "9007199254740992"},
		{-(1 << 53), 64, "-9007199254740992"},
		{1<<53 - 1, 64, "9007199254740991"},
		{1<<53 + 2, 64, "9007199254740994"},
		{1 << 54, 64, "18014398509481984"},
		{1e21, 64, "1e+21"},
		{123456789012345680000, 64, "123456789012345680000"},
		{1.5, 64, "1.5"},
		{float64(float32(1e11)), 32, "100000000000"},
		{float64(float32(1e11)), 64, "99999997952"},
		{float64(float32(16777216)), 32, "16777216"},
	} {
		if got := string(appendFloat(nil, c.x, c.bits)); got != c.want {
			t.Errorf("%v at %d bits: got %q, want %q", c.x, c.bits, got, c.want)
		}
	}
}

// TestSlotNumberIsItsText holds the number a slot keeps of a float64 to the
// number its text reads as, bit for bit, and keeps none of NaN.
func TestSlotNumberIsItsText(t *testing.T) {
	values := []float64{
		0, math.Copysign(0, -1), 1, -1, 0.1, 1234.5, -42, 1e21, 1e-7, 123e-20,
		math.MaxFloat64, math.SmallestNonzeroFloat64, -math.SmallestNonzeroFloat64,
		math.Inf(1), math.Inf(-1), math.NaN(), 9007199254740993, 0.30000000000000004,
	}

	for i := range uint64(1 << 12) {
		bits := (i*0x9e3779b97f4a7c15 ^ i<<52) | i>>3
		values = append(values, math.Float64frombits(bits))
	}

	p := New(Options{})

	for _, v := range values {
		w := &walk{p: p, payload: map[string]any{"x": v}, output: MaxOutputLength, read: MaxReadLength}
		w.src = "{{x}}"
		w.sc.s = w.src
		s := w.begin(0, len(w.src), 1)

		if math.IsNaN(v) {
			if s.numeric {
				t.Errorf("NaN: kept as a number")
			}

			continue
		}

		got, gotOK := s.toNumber()
		want, wantOK := toNumber(s.value)

		if !s.numeric || gotOK != wantOK || math.Float64bits(got) != math.Float64bits(want) {
			t.Errorf("%v (%q): kept %v %v, text reads %v %v", v, s.value, got, gotOK, want, wantOK)
		}
	}
}
