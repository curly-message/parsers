// Command bench measures the rows of the benchmark that ../../bench/rows.mjs
// lists, so that the family's harness, which runs on Node, measures Go code:
//
//	bench list          one JSON object per row: {"name": ..., "kind": ...}
//	bench count <row>   the row's count
//	bench serve <row>   sets the row up and writes a byte; then, for each
//	                    byte read, runs one batch of the row and writes a
//	                    byte, until its input closes
//
// A time row runs a batch of a fixed number of iterations, the same on both
// sides of a comparison and named in the row, so the round trip over the
// pipe is a constant both sides pay.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/curly-message/parsers/go/curly"
)

type row struct {
	name  string
	count func() float64
	// setup returns one iteration of a time row.
	setup func() func()
	batch int
}

func (r row) kind() string {
	if r.count != nil {
		return "count"
	}

	return "time"
}

func (r row) title() string {
	if r.count != nil {
		return r.name
	}

	return r.name + ", " + times(r.batch)
}

func times(n int) string {
	if n == 1 {
		return "once"
	}

	digits := strconv.Itoa(n)

	var b strings.Builder

	for i, d := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte(' ')
		}

		b.WriteRune(d)
	}

	return b.String() + " times"
}

// Messages as a catalogue holds them: interpolation, a selection, a plural,
// a placeholder an option value writes, and a formatted number and date.
var messages = []string{
	"Hello, {{name}}!",
	"{{name}} has {{count:number}} new {{count:plural; one:message; other:messages}}.",
	"{{gender; male:He; female:She; default:They}} replied to {{thread}}.",
	"{{count:plural; one:{{count}} file; few:{{count}} files; other:{{count}} files}} in {{folder; :the root; default:{{folder}}}}.",
	"Total: {{amount:number}}, due {{due:date}}.",
}

// The payload as json.Unmarshal hands it to a host, numbers as float64, but
// for the date, which a host holds as a time.Time.
var payload = map[string]any{
	"name":   "Ada",
	"count":  3.0,
	"gender": "female",
	"thread": "Plans",
	"folder": "docs",
	"amount": 1234.5,
	"due":    time.Date(2026, 1, 31, 0, 0, 0, 0, time.UTC),
}

// standIn answers every request at once, so that a row measures what the
// parser does around a request rather than a host's locale data.
type standIn struct{}

func (standIn) NumberFormat(_ string, _ map[string]any, input float64) (string, error) {
	return strconv.FormatFloat(input, 'f', -1, 64), nil
}

func (standIn) DateTimeFormat(_ string, _ map[string]any, input float64) (string, error) {
	return time.UnixMilli(int64(input)).UTC().Format(time.DateOnly), nil
}

func (standIn) RelativeTimeFormat(_ string, _ map[string]any, value float64, unit string) (string, error) {
	return strconv.FormatFloat(value, 'f', -1, 64) + " " + unit, nil
}

func (standIn) PluralRules(_ string, _ map[string]any, input float64) (curly.Category, error) {
	if input == 1 {
		return curly.CategoryOne, nil
	}

	return curly.CategoryOther, nil
}

var english = "en"

func catalogue(p *curly.Parser) {
	for _, m := range messages {
		p.Resolve(m, curly.Context{Payload: payload, Locale: &english})
	}
}

func selectors(p *curly.Parser) {
	for _, m := range messages {
		p.Selectors(m)
	}
}

func nested(depth int) string {
	return strings.Repeat("{{v; a:", depth) + "x" + strings.Repeat("}}", depth)
}

func flat(count int) string {
	var b strings.Builder

	for i := range count {
		if i > 0 {
			b.WriteByte(' ')
		}

		fmt.Fprintf(&b, "{{p%d}}", i)
	}

	return b.String()
}

// shared is a slice fmt prints, since it is not plain.
type shared []any

// zeroWide holds zero-size elements before the field that tells two of it
// apart, so that comparing two reads every element, and its String method
// prints it in no bytes.
type zeroWide struct {
	A [400000]struct{}
	I int
}

func (zeroWide) String() string { return "" }

// record is a struct of the shape a host's own data takes, which
// encoding/json writes inside a plain array.
type record struct {
	Name  string
	Count int
	Tags  []string
	Inner struct{ A, B float64 }
}

// counted is a value whose String method counts its calls.
type counted struct{ calls *int }

func (c counted) String() string {
	*c.calls++

	return "v"
}

// lazy is a Texter that counts its calls and resolves a message of its own.
type lazy struct{ calls *int }

func (l lazy) CurlyText(r curly.Resolver) string {
	*l.calls++

	text, _ := r.Resolve("Dear {{name}}", curly.Context{Payload: map[string]any{"name": "Ada"}})

	return text
}

// reporting tells each report to a handler that drops it.
var reporting = curly.Options{OnReport: func(curly.Report, curly.Resolver) {}}

// reading is count placeholders of a host modifier, each reading one wrapper
// whose props for it hold width entries.
func reading(count, width int) (string, curly.Options, curly.Context) {
	props := make(map[string]any, width)

	for i := range width {
		props["p"+strconv.Itoa(i)] = float64(i)
	}

	return strings.Repeat("{{v:test}}", count), curly.Options{
			CustomModifiers: map[string]curly.Modifier{"test": func(in curly.Input) (any, error) { return in.Value, nil }},
		}, curly.Context{
			Payload: map[string]any{"v": map[string]any{"value": "a", "props": map[string]any{"test": props}}},
			Props:   map[string]any{"test": map[string]any{"q": 1.0}},
		}
}

// alternating is count number placeholders whose wrappers alternate between
// two props, so each composes the caller's props again, and the caller's
// minimumFractionDigits is text that is no number, whose conversion
// allocates.
func alternating(count int) (string, curly.Options, curly.Context) {
	wrapper := func(grouping bool) map[string]any {
		return map[string]any{"value": 1.5, "props": map[string]any{"number": map[string]any{"useGrouping": grouping}}}
	}

	return strings.Repeat("{{a:number}}{{b:number}}", count/2), curly.Options{Intl: standIn{}}, curly.Context{
		Payload: map[string]any{"a": wrapper(true), "b": wrapper(false)},
		Props:   map[string]any{"number": map[string]any{"minimumFractionDigits": "\u00a0x\u00a0"}},
		Locale:  &english,
	}
}

func resolving(message string, options curly.Options, context curly.Context) func() func() {
	return func() func() {
		p := curly.New(options)

		return func() { p.Resolve(message, context) }
	}
}

// selection is a placeholder selecting among count options, the value
// naming the last.
func selection(count int) string {
	var b strings.Builder

	b.WriteString("{{v")

	for i := range count {
		fmt.Fprintf(&b, "; k%d:case %d", i, i)
	}

	b.WriteString("}}")

	return b.String()
}

// ordered is an lt comparison among count keys, the nearest the last.
func ordered(count int) string {
	var b strings.Builder

	b.WriteString("{{v:lt")

	for i := range count {
		fmt.Fprintf(&b, "; %d:case %d", count+1-i, i)
	}

	b.WriteString("; default:none}}")

	return b.String()
}

// distinct is count catalogue messages, each its own text.
func distinct(count int) []string {
	out := make([]string, count)

	for i := range out {
		out[i] = "Message " + strconv.Itoa(i) + ": hello {{name}}, you have {{count; 0:none; 1:one; default:many}}."
	}

	return out
}

// typical is the 10 000 typical messages of tests/kept.json, the family's
// set that sizes what a parser keeps, read beside the dist/ this program is
// built into.
func typical() []string {
	exe, err := os.Executable()
	if err != nil {
		panic(err)
	}

	raw, err := os.ReadFile(filepath.Join(filepath.Dir(exe), "..", "tests", "kept.json"))
	if err != nil {
		panic(err)
	}

	var set struct {
		Count   int
		Index   string
		Typical []string
	}

	if err := json.Unmarshal(raw, &set); err != nil {
		panic(err)
	}

	out := make([]string, set.Count)

	for i := range out {
		out[i] = strings.ReplaceAll(set.Typical[i%len(set.Typical)], set.Index, strconv.Itoa(i))
	}

	return out
}

// typicalPayload holds every name the typical messages read.
var typicalPayload = map[string]any{
	"name": "Ada", "user": "Ada", "other": "Grace", "count": 3.0, "state": "live",
	"amount": 1234.5, "when": time.Date(2026, 1, 31, 0, 0, 0, 0, time.UTC), "city": "Paris", "n": 2.0, "place": "the shop",
}

// keeping is a parser with a stand-in Intl that has resolved each of
// messages often enough to keep it, but for one in about 40 000 runs.
func keeping(messages []string) (*curly.Parser, func(int)) {
	p, context := curly.New(curly.Options{Intl: standIn{}}), curly.Context{Payload: typicalPayload, Locale: &english}
	resolve := func(i int) { p.Resolve(messages[i%len(messages)], context) }

	for i := range 300 * len(messages) {
		resolve(i)
	}

	return p, resolve
}

// warm resolves message often enough that the parser keeps it.
func warm(p *curly.Parser, message string, context curly.Context) *curly.Parser {
	for range 1 << 10 {
		p.Resolve(message, context)
	}

	return p
}

// cycling resolves messages in turn, one an iteration.
func cycling(messages []string) func() func() {
	return func() func() {
		p, context, i := curly.New(curly.Options{}), curly.Context{Payload: payload}, 0

		return func() {
			p.Resolve(messages[i%len(messages)], context)
			i++
		}
	}
}

// emptyLayer is count number placeholders whose wrapper holds props that
// are empty for the modifier.
func emptyLayer(count int) (string, curly.Options, curly.Context) {
	return strings.Repeat("{{a:number}}", count), curly.Options{Intl: standIn{}}, curly.Context{
		Payload: map[string]any{"a": map[string]any{"value": 1.5, "props": map[string]any{"number": map[string]any{}}}},
		Props:   map[string]any{"number": map[string]any{"useGrouping": false}},
		Locale:  &english,
	}
}

// plural is a plural among category keys, none of them a number.
const plural = "{{v:plural; one:{{v}} file; few:{{v}} files; other:{{v}} files}}"

// formatted is a number the host's facility formats.
const formatted = "{{v:number}} points"

// between is a number interpolated between words.
const between = "You have {{v}} points left."

// dated is a date the host's facility formats, with the parser's defaults
// for it, as a host configures a date's style and zone once.
const dated = "Due {{v:date}}."

var dateDefaults = curly.Options{Intl: standIn{}, ModifierDefaults: map[string]any{
	"date": map[string]any{"dateStyle": "short", "timeZone": "UTC"},
}}

// pluralDefaults configures how a plural's number is read once, as a host
// does for every number it formats.
var pluralDefaults = curly.Options{Intl: standIn{}, ModifierDefaults: map[string]any{
	"number": map[string]any{"maximumFractionDigits": 1.0},
	"plural": map[string]any{"type": "cardinal"},
}}

func valued(v any) curly.Context {
	return curly.Context{Payload: map[string]any{"v": v}}
}

var rows = []row{
	{name: "allocations: resolving five catalogue messages with a stand-in Intl", count: func() float64 {
		p := curly.New(curly.Options{Intl: standIn{}})
		for range 1 << 10 {
			catalogue(p)
		}

		return testing.AllocsPerRun(100, func() { catalogue(p) })
	}},
	{name: "bytes allocated: resolving a short plain message", count: func() float64 {
		const runs = 1000

		context := curly.Context{Payload: payload}
		p := warm(curly.New(curly.Options{}), messages[0], context)

		var before, after runtime.MemStats

		runtime.ReadMemStats(&before)

		for range runs {
			p.Resolve(messages[0], context)
		}

		runtime.ReadMemStats(&after)

		return math.Round(float64(after.TotalAlloc-before.TotalAlloc) / runs)
	}},
	{name: "String calls: one value read by 100 placeholders", count: func() float64 {
		calls := 0

		curly.New(curly.Options{}).Resolve(strings.Repeat("{{v}}", 100), valued(counted{&calls}))

		return float64(calls)
	}},
	{name: "allocations: resolving a message that reports, told to OnReport", count: func() float64 {
		context := valued("a")
		p := warm(curly.New(reporting), "{{v:nope}}", context)

		return testing.AllocsPerRun(100, func() { p.Resolve("{{v:nope}}", context) })
	}},
	{name: "CurlyText calls: one Texter value read by 100 placeholders", count: func() float64 {
		calls := 0

		curly.New(curly.Options{}).Resolve(strings.Repeat("{{v}}", 100), valued(lazy{&calls}))

		return float64(calls)
	}},
	{name: "allocations: one placeholder more reading wrapper props of 5 000 entries", count: func() float64 {
		allocs := func(count int) float64 {
			message, options, context := reading(count, 5000)
			p := curly.New(options)

			return testing.AllocsPerRun(10, func() { p.Resolve(message, context) })
		}

		return math.Round((allocs(1100) - allocs(100)) / 1000)
	}},
	{name: "allocations: one placeholder more composing alternating wrapper props over a caller's text", count: func() float64 {
		allocs := func(count int) float64 {
			message, options, context := alternating(count)
			p := curly.New(options)

			return testing.AllocsPerRun(10, func() { p.Resolve(message, context) })
		}

		return math.Round((allocs(1100) - allocs(100)) / 1000)
	}},
	{name: "allocations: resolving each of the 10 000 typical messages of tests/kept.json once, each kept, with a stand-in Intl", count: func() float64 {
		messages := typical()
		_, resolve := keeping(messages)

		// A collection empties the parser's pool of walks, and filling it
		// again would count beside the one run measured.
		defer debug.SetGCPercent(debug.SetGCPercent(-1))

		return testing.AllocsPerRun(1, func() {
			for i := range messages {
				resolve(i)
			}
		})
	}},
	{name: "allocations: the selectors of five catalogue messages", count: func() float64 {
		p := curly.New(curly.Options{})

		return testing.AllocsPerRun(100, func() { selectors(p) })
	}},
	{name: "allocations: resolving a message with no placeholder", count: func() float64 {
		p, context := curly.New(curly.Options{}), curly.Context{Payload: payload}

		return testing.AllocsPerRun(100, func() { p.Resolve("Hello, world.", context) })
	}},
	{name: "allocations: resolving a selection among 20 options", count: func() float64 {
		message, context := selection(20), valued("k19")
		p := warm(curly.New(curly.Options{}), message, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
	}},
	{name: "allocations: resolving an lt comparison among 20 keys", count: func() float64 {
		message, context := ordered(20), valued(1.5)
		p := warm(curly.New(curly.Options{}), message, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(message, context) })
	}},
	{name: "allocations: one placeholder more whose wrapper holds empty props", count: func() float64 {
		allocs := func(count int) float64 {
			message, options, context := emptyLayer(count)
			p := curly.New(options)

			return testing.AllocsPerRun(10, func() { p.Resolve(message, context) })
		}

		return math.Round((allocs(1100) - allocs(100)) / 1000)
	}},
	{name: "allocations: resolving a plural among category keys with a stand-in Intl", count: func() float64 {
		context := curly.Context{Payload: map[string]any{"v": 3.0}, Locale: &english}
		p := warm(curly.New(curly.Options{Intl: standIn{}}), plural, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(plural, context) })
	}},
	{name: "allocations: resolving a number between words", count: func() float64 {
		context := valued(1234.5)
		p := warm(curly.New(curly.Options{}), between, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(between, context) })
	}},
	{name: "allocations: resolving a whole number between words", count: func() float64 {
		context := valued(1234.0)
		p := warm(curly.New(curly.Options{}), between, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(between, context) })
	}},
	{name: "allocations: resolving a formatted number with a stand-in Intl", count: func() float64 {
		context := curly.Context{Payload: map[string]any{"v": 1234.5}, Locale: &english}
		p := warm(curly.New(curly.Options{Intl: standIn{}}), formatted, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(formatted, context) })
	}},
	{name: "allocations: resolving a date with the parser's defaults with a stand-in Intl", count: func() float64 {
		context := curly.Context{Payload: map[string]any{"v": 1769817600000.0}, Locale: &english}
		p := warm(curly.New(dateDefaults), dated, context)

		return testing.AllocsPerRun(100, func() { p.Resolve(dated, context) })
	}},
	{name: "resolve: five catalogue messages with a stand-in Intl", batch: 1000, setup: func() func() {
		p := curly.New(curly.Options{Intl: standIn{}})

		return func() { catalogue(p) }
	}},
	{name: "resolve: a short plain message", batch: 10000, setup: resolving(messages[0], curly.Options{}, curly.Context{Payload: payload})},
	{name: "resolve: a plural among category keys with a stand-in Intl", batch: 10000, setup: resolving(plural, curly.Options{Intl: standIn{}}, curly.Context{Payload: map[string]any{"v": 3.0}, Locale: &english})},
	{name: "resolve: a formatted number with a stand-in Intl", batch: 10000, setup: resolving(formatted, curly.Options{Intl: standIn{}}, curly.Context{Payload: map[string]any{"v": 1234.5}, Locale: &english})},
	{name: "resolve: a plural with the parser's defaults with a stand-in Intl", batch: 10000, setup: resolving(plural, pluralDefaults, curly.Context{Payload: map[string]any{"v": 3.0}, Locale: &english})},
	{name: "resolve: a date with the parser's defaults with a stand-in Intl", batch: 10000, setup: resolving(dated, dateDefaults, curly.Context{Payload: map[string]any{"v": 1769817600000.0}, Locale: &english})},
	{name: "resolve: a number between words", batch: 10000, setup: resolving(between, curly.Options{}, valued(1234.5))},
	{name: "resolve: a whole number between words", batch: 10000, setup: resolving(between, curly.Options{}, valued(1234.0))},
	{name: "resolve: a message with no placeholder", batch: 10000, setup: resolving("Hello, world.", curly.Options{}, curly.Context{Payload: payload})},
	{name: "resolve: a selection among 20 options", batch: 10000, setup: resolving(selection(20), curly.Options{}, valued("k19"))},
	{name: "resolve: an lt comparison among 20 keys", batch: 10000, setup: resolving(ordered(20), curly.Options{}, valued(1.5))},
	{name: "resolve: 10 placeholders whose wrapper holds empty props", batch: 1000, setup: resolving(emptyLayer(10))},
	{name: "resolve: 100 catalogue messages in turn", batch: 10000, setup: cycling(distinct(100))},
	{name: "resolve: 100 000 catalogue messages in turn, each its own text", batch: 10000, setup: cycling(distinct(100000))},
	{name: "resolve: the 10 000 typical messages of tests/kept.json in turn, each kept, with a stand-in Intl", batch: 10000, setup: func() func() {
		_, resolve := keeping(typical())
		i := 0

		return func() {
			resolve(i)
			i++
		}
	}},
	{name: "resolve: a host modifier reading its option", batch: 10000, setup: resolving("{{name:test; a:Dear {{name}}}}", curly.Options{
		CustomModifiers: map[string]curly.Modifier{"test": func(in curly.Input) (any, error) { return in.Options[0].Value(), nil }},
	}, curly.Context{Payload: payload})},
	{name: "resolve: a message that reports, told to OnReport", batch: 10000, setup: resolving("{{v:nope}}", reporting, valued("a"))},
	{name: "resolve: a Texter value resolving a message", batch: 10000, setup: func() func() {
		calls := 0

		return resolving("{{v}}", curly.Options{}, valued(lazy{&calls}))()
	}},
	{name: "resolve: 5 000 placeholders", batch: 10, setup: resolving(flat(5000), curly.Options{}, curly.Context{Payload: map[string]any{}})},
	{name: "resolve: nested 10 000 levels", batch: 10, setup: resolving(nested(10000), curly.Options{}, valued("a"))},
	{name: "resolve: a placeholder of 10 000 blanks", batch: 100, setup: resolving("{{"+strings.Repeat(" ", 10000)+"}}", curly.Options{}, curly.Context{})},
	{name: "resolve: a key with 10 000 blanks inside", batch: 100, setup: resolving("{{a"+strings.Repeat(" ", 10000)+"b}}", curly.Options{}, curly.Context{})},
	{name: "resolve: 1 000 placeholders that never close", batch: 10, setup: resolving(strings.Repeat("{{a; c:", 1000), curly.Options{}, curly.Context{})},
	{name: "resolve: 5 000 options", batch: 10, setup: resolving("{{a"+strings.Repeat("; a", 5000)+"}}", curly.Options{}, curly.Context{Payload: map[string]any{"a": "a"}})},
	{name: "resolve: an option key of 50 000 characters", batch: 100, setup: resolving("{{a; "+strings.Repeat("x", 50000)+":v}}", curly.Options{}, curly.Context{Payload: map[string]any{"a": "a"}})},
	{name: "resolve: wrapper props of 5 000 entries", batch: 10, setup: resolving(reading(1, 5000))},
	{name: "resolve: 1 000 placeholders reading wrapper props of 5 000 entries", batch: 10, setup: resolving(reading(1000, 5000))},
	{name: "resolve: 100 000 nested inline defaults past the nesting limit", batch: 1, setup: resolving(strings.Repeat("{{a; default:", 100000)+"x"+strings.Repeat("}}", 100000), curly.Options{}, curly.Context{})},
	{name: "resolve: a plain object of 5 000 members", batch: 10, setup: func() func() {
		members := map[string]any{}

		for i := range 5000 {
			members["m"+strconv.Itoa(i)] = float64(i)
		}

		return resolving("{{v}}", curly.Options{}, valued(members))()
	}},
	{name: "resolve: a plain array of 5 000 structs, each written by encoding/json", batch: 10, setup: func() func() {
		records := make([]record, 5000)

		for i := range records {
			records[i] = record{Name: "r" + strconv.Itoa(i), Count: i, Tags: []string{"a", "b"}}
		}

		return resolving("{{v:eq; a:x; default:D}}", curly.Options{}, valued(records))()
	}},
	{name: "resolve: an array nested 99 999 levels", batch: 1, setup: func() func() {
		var v any = []any{}

		for range 99998 {
			v = []any{v}
		}

		return resolving("{{v}}", curly.Options{}, valued(v))()
	}},
	{name: "resolve: a struct of 1 000 fields, as fmt prints it", batch: 10, setup: func() func() {
		fields := make([]reflect.StructField, 1000)

		for i := range fields {
			fields[i] = reflect.StructField{Name: "F" + strconv.Itoa(i), Type: reflect.TypeFor[float64]()}
		}

		v := reflect.New(reflect.StructOf(fields)).Elem()

		for i := range fields {
			v.Field(i).SetFloat(float64(i))
		}

		return resolving("{{v}}", curly.Options{}, valued(v.Interface()))()
	}},
	{name: "resolve: a DAG of 25 levels, given up at the node limit", batch: 10, setup: func() func() {
		var v any = "leaf"

		for range 25 {
			v = map[string]any{"a": v, "b": v}
		}

		return resolving("{{v:eq; a:A; default:D}}", curly.Options{}, valued(v))()
	}},
	{name: "resolve: a map of 5 000 array keys, as fmt prints it", batch: 10, setup: func() func() {
		m := make(map[[2]int]int, 5000)

		for i := range 5000 {
			m[[2]int{i % 7, -i}] = i
		}

		return resolving("{{v}}", curly.Options{}, valued(m))()
	}},
	{name: "resolve: a map of 10 000 keys of 256 numbers, as fmt prints it", batch: 10, setup: func() func() {
		m := make(map[[256]int]int, 10000)

		for i := range 10000 {
			m[[256]int{i}] = i
		}

		return resolving("{{v; default:D}}", curly.Options{}, valued(m))()
	}},
	{name: "resolve: a map of 70 000 keys of 256 numbers, sorted, then refused past the text bound", batch: 1, setup: func() func() {
		m := make(map[[256]int8]int, 70000)

		for i := range 70000 {
			m[[256]int8{int8(i), int8(i >> 8), int8(i >> 16)}] = i
		}

		return resolving("{{v; default:D}}", curly.Options{}, valued(m))()
	}},
	{name: "resolve: a map of 49 keys of 400 000 zero-size elements a method prints, sorted", batch: 1, setup: func() func() {
		m := make(map[zeroWide]int, 49)

		for i := range 49 {
			m[zeroWide{I: i}] = i
		}

		return resolving("{{v; default:D}}", curly.Options{}, valued(m))()
	}},
	{name: "resolve: a map of 50 keys of 400 000 zero-size elements a method prints, refused at the count", batch: 1, setup: func() func() {
		m := make(map[zeroWide]int, 50)

		for i := range 50 {
			m[zeroWide{I: i}] = i
		}

		return resolving("{{v; default:D}}", curly.Options{}, valued(m))()
	}},
	{name: "resolve: a named slice shared over 21 levels, as fmt prints it", batch: 1, setup: func() func() {
		var v any = "x"

		for range 21 {
			v = shared{v, v}
		}

		return resolving("{{v; default:D}}", curly.Options{}, valued(v))()
	}},
	{name: "resolve: 20 000 bytes of text around one placeholder", batch: 100, setup: resolving(strings.Repeat("Lorem ipsum dolor sit amet. ", 714)+"{{v}}", curly.Options{}, valued("a"))},
	{name: "selectors: five catalogue messages", batch: 1000, setup: func() func() {
		p := curly.New(curly.Options{})

		return func() { selectors(p) }
	}},
	{name: "selectors: 5 000 options, a selection in each", batch: 10, setup: func() func() {
		var b strings.Builder

		b.WriteString("{{a")

		for i := range 5000 {
			b.WriteString("; k" + strconv.Itoa(i) + ":{{n:plural; one:x; other:y}}")
		}

		b.WriteString("}}")

		p, message := curly.New(curly.Options{}), b.String()

		return func() { p.Selectors(message) }
	}},
	{name: "cst: five catalogue messages", batch: 1000, setup: func() func() {
		return func() {
			for _, m := range messages {
				curly.CST(m)
			}
		}
	}},
	{name: "cst: 5 000 placeholders", batch: 10, setup: func() func() {
		message := flat(5000)

		return func() { curly.CST(message) }
	}},
	{name: "cst: nested 250 levels", batch: 100, setup: func() func() {
		message := nested(250)

		return func() { curly.CST(message) }
	}},
	{name: "cst: the encoding of a tree nested 100 000 levels", batch: 1, setup: func() func() {
		tree := curly.CST(nested(100000))

		var buf []byte

		return func() { buf = tree.AppendJSON(buf[:0]) }
	}},
}

func find(name string) (row, bool) {
	for _, r := range rows {
		if r.title() == name {
			return r, true
		}
	}

	return row{}, false
}

func serve(r row) error {
	op := r.setup()
	in := bufio.NewReader(os.Stdin)
	reply := []byte{'\n'}

	if _, err := os.Stdout.Write(reply); err != nil {
		return err
	}

	for {
		if _, err := in.ReadByte(); err != nil {
			return nil
		}

		for range r.batch {
			op()
		}

		if _, err := os.Stdout.Write(reply); err != nil {
			return err
		}
	}
}

func run(args []string) error {
	if len(args) == 1 && args[0] == "list" {
		out := json.NewEncoder(os.Stdout)

		for _, r := range rows {
			if err := out.Encode(map[string]string{"name": r.title(), "kind": r.kind()}); err != nil {
				return err
			}
		}

		return nil
	}

	if len(args) != 2 || (args[0] != "count" && args[0] != "serve") {
		return fmt.Errorf("usage: bench list | bench count <row> | bench serve <row>")
	}

	kind := "count"

	if args[0] == "serve" {
		kind = "time"
	}

	r, ok := find(args[1])

	if !ok || r.kind() != kind {
		return fmt.Errorf("no %s row is named %q", kind, args[1])
	}

	if args[0] == "count" {
		_, err := fmt.Println(r.count())

		return err
	}

	return serve(r)
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "bench:", err)
		os.Exit(1)
	}
}
