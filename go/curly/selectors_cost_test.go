package curly

import (
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// spent is the bytes the answer for message takes, all told.
func spent(p *Parser, message string) uint64 {
	var before, after runtime.MemStats

	runtime.ReadMemStats(&before)
	runtime.KeepAlive(p.Selectors(message))
	runtime.ReadMemStats(&after)

	return after.TotalAlloc - before.TotalAlloc
}

func numbered(n int, option func(i string) string) string {
	var b strings.Builder

	for i := range n {
		b.WriteString(option(strconv.Itoa(1000000 + i)))
	}

	return b.String()
}

func TestSelectorsCostIsLinear(t *testing.T) {
	p := New(Options{})

	for _, c := range []struct {
		name    string
		n       int
		message func(n int) string
	}{
		{"nested in options", 20000, func(n int) string {
			return strings.Repeat("{{a:plural; one:", n) + "x" + strings.Repeat(";}}", n)
		}},
		{"nested in inline defaults", 20000, func(n int) string {
			return strings.Repeat("{{a; default:", n) + "x" + strings.Repeat("}}", n)
		}},
		{"nested and never closed", 20000, func(n int) string { return strings.Repeat("{{a:plural; one:", n) }},
		{"options of a select", 100000, func(n int) string {
			return "{{a" + numbered(n, func(i string) string { return ";k" + i + ":{{b; c:1;}}" }) + "}}"
		}},
		{"options of a plural", 100000, func(n int) string {
			return "{{a:plural" + numbered(n, func(i string) string { return ";" + i + ":{{b; c:1;}}" }) + "}}"
		}},
		{"options of one key", 100000, func(n int) string { return "{{a" + strings.Repeat(";k:{{b; c:1;}}", n) + "}}" }},
		{"selections in one branch", 20000, func(n int) string {
			return "{{a; k:" + strings.Repeat("{{b; c:1;}}", n) + "}}"
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			linear(t, c.name, func(n int) int {
				message := c.message(n)
				sc := newScanner(message)
				p.selectors(message, sc)

				return sc.steps
			})

			if raceEnabled {
				t.Skip("the race detector allocates on its own account")
			}

			// A slice and a map grow in steps, so twice the message may take
			// somewhat more than twice the bytes, never the four times of a
			// quadratic answer.
			if one, two := spent(p, c.message(c.n)), spent(p, c.message(2*c.n)); two > 3*one {
				t.Errorf("%d bytes at %d, %d at twice that", one, c.n, two)
			}
		})
	}
}

func TestSelectorsShareTheTextOfEnclosingKeys(t *testing.T) {
	if raceEnabled {
		t.Skip("the race detector allocates on its own account")
	}

	const selections = 1000

	p := New(Options{})

	// The escape makes the key a text of its own rather than a part of the
	// message.
	message := func(key int) string {
		return `{{a; \;` + strings.Repeat("k", key) + ":" + strings.Repeat("{{b; c:1;}}", selections) + "}}"
	}

	const long = 100000

	if short, extended := spent(p, message(1)), spent(p, message(long)); extended > short+20*long {
		t.Errorf("%d bytes with a short key, %d with one of %d", short, extended, long)
	}
}
