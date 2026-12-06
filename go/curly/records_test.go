package curly

import (
	"hash/maphash"
	"math/rand/v2"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"unsafe"
)

// Forgetful is a parser configured by options that keeps nothing of the
// messages it resolves, as the zero Parser keeps nothing.
func Forgetful(options Options) *Parser {
	p := New(options)
	p.records = nil

	return p
}

// RaceEnabled is whether the tests run under the race detector.
const RaceEnabled = raceEnabled

// holds reports whether p keeps a record of m.
func holds(p *Parser, m string) bool {
	r, _ := found(p, m)

	return r != nil
}

// found is the record p keeps of m, or nil and whether p marks m.
func found(p *Parser, m string) (*record, bool) {
	t := p.records.table.Load()

	if t == nil {
		return nil, false
	}

	return t.find(m)
}

// keep resolves m with p until p keeps its record, or marks it where the
// record is over the cap, and reports whether it does: it gives up only
// where p keeps no more.
func keep(p *Parser, m string) bool {
	for r, marked := found(p, m); r == nil && !marked; r, marked = found(p, m) {
		if p.records.full.Load() {
			return false
		}

		p.Resolve(m, Context{})
	}

	return true
}

// heldBytes is what the heap holds once collected.
func heldBytes() uint64 {
	var m runtime.MemStats

	runtime.GC()
	runtime.GC()
	runtime.ReadMemStats(&m)

	return m.HeapAlloc
}

func TestZeroParserKeepsNothing(t *testing.T) {
	var p Parser

	for range 4 * keptEvery {
		if got := p.Resolve("a {{b}} c", Context{Payload: map[string]any{"b": "x"}}); got != "a x c" {
			t.Fatalf("%q", got)
		}
	}

	if p.records.pending() != nil {
		t.Error("the zero Parser starts a scan on a record")
	}
}

// Messages written at random resolve to the same text and the same reports
// by a parser that keeps them as by one that keeps nothing, however often
// each is resolved.
func TestRecordsResolveAsTheScanDoes(t *testing.T) {
	alphabet := []string{
		"{{", "}}", "{", "}", ":", ";", `\`, " ", "a", "b", "n", "default", "eq", "gt", "1", "x:y",
		"{{a}}", "{{n:gt; 1:m; default:{{b}}}}", "\n", "\u3000", `\;`, `\:`, `a\}b`, `\{{`, `\ `,
	}
	r := rand.New(rand.NewPCG(5, 6))

	var got, want []string

	keeping := New(Options{OnReport: func(r Report, _ Resolver) { got = append(got, string(r.Code)+"|"+r.Text) }})
	forgetful := Forgetful(Options{OnReport: func(r Report, _ Resolver) { want = append(want, string(r.Code)+"|"+r.Text) }})
	context := Context{Payload: map[string]any{"a": "A", "b": 2, "n": 5}}
	hits := 0

	for range 60000 {
		var b strings.Builder

		for range 1 + r.IntN(14) {
			b.WriteString(alphabet[r.IntN(len(alphabet))])
		}

		m := b.String()
		want = want[:0]
		text := forgetful.Resolve(m, context)

		for range 12 {
			got = got[:0]

			if out := keeping.Resolve(m, context); out != text || strings.Join(got, "\n") != strings.Join(want, "\n") {
				t.Fatalf("%q: %q %q, want %q %q", m, out, got, text, want)
			}
		}

		if holds(keeping, m) {
			hits++
		}
	}

	if hits < 1000 {
		t.Errorf("only %d messages kept", hits)
	}
}

// What a parser holds for the messages it keeps is no more than it charged
// its budget for them, for each shape of message and at each length where
// the runtime's size classes step.
func TestRecordsHoldWhatTheyCharge(t *testing.T) {
	if raceEnabled {
		t.Skip("the race detector holds memory of its own")
	}

	shapes := map[string]func(i string) string{
		"bare":    func(i string) string { return "Hello {{name}} " + i },
		"options": func(i string) string { return "{{s; active:Active " + i + "; pending:Pending; default:Unknown}}" },
		"nested":  func(i string) string { return "Order " + i + ": {{c:eq; 1:{{c}} item; default:{{c}} items}}" },
		"many":    func(i string) string { return strings.Repeat("{{a}}", 30) + i },
		"over":    func(i string) string { return strings.Repeat("{{a}}", 100) + i },
		"braces":  func(i string) string { return strings.Repeat("{{", 100) + i },
		"deep":    func(i string) string { return strings.Repeat("{{a; b:", 8) + i + strings.Repeat("}}", 8) },
		"escaped": func(i string) string { return `{{a\;b; x\:y:v\}}; default:d` + i + "}}" },
	}

	for _, length := range []int{9, 33, 65, 129, 513, 1153, 2305, 2689} {
		shapes["length "+strconv.Itoa(length)] = func(i string) string {
			s := "{{a}}" + i

			return s + strings.Repeat("x", max(0, length-len(s)))
		}
	}

	for name, shape := range shapes {
		for _, n := range []int{65, 257} {
			p := New(Options{})
			before := heldBytes()
			count := 0

			for i := range n {
				if keep(p, shape(strconv.Itoa(100000+i))) {
					count++
				}
			}

			after := heldBytes()

			if count == 0 {
				t.Errorf("%s: nothing kept", name)
			} else if held := after - before; held > uint64(p.records.spent) {
				t.Errorf("%s, %d messages: %d kept, holding %d bytes, charged %d", name, n, count, held, p.records.spent)
			}

			runtime.KeepAlive(p)
		}
	}
}

// A parser that meets messages without end holds its budget and no more,
// whether each is resolved once or many times.
func TestRecordsStayWithinTheBudget(t *testing.T) {
	if raceEnabled {
		t.Skip("the race detector holds memory of its own")
	}

	for _, times := range []int{1, 16} {
		p := New(Options{})
		before := heldBytes()

		// As many messages again once the budget is spent as it took to
		// spend it.
		spentAt := 0

		for i := 0; i < keptBudget/times && (spentAt == 0 || i < 2*spentAt); i++ {
			m := "{{a; b:c}} " + strconv.Itoa(i)

			for range times {
				p.Resolve(m, Context{})
			}

			if spentAt == 0 && p.records.full.Load() {
				spentAt = i + 1
			}
		}

		after := heldBytes()

		if p.records.spent > keptBudget || after-before > keptBudget {
			t.Errorf("resolved %d times each: charged %d, holding %d", times, p.records.spent, after-before)
		}

		if !p.records.full.Load() {
			t.Errorf("resolved %d times each: the budget was not spent", times)
		}

		runtime.KeepAlive(p)
	}
}

// A message whose record is over the cap is not kept, and keeping does not
// stop for it; one that does not fit what is left of the budget stops it.
func TestRecordOverTheCapIsNotKept(t *testing.T) {
	p := New(Options{})
	large := strings.Repeat("{{a}}", 100)

	if r, size, _ := compile(large); r != nil || size <= keptRecord {
		t.Fatalf("a record of %d bytes", size)
	}

	for range 64 * keptEvery {
		if got := p.Resolve(large, Context{}); got != "" {
			t.Fatalf("%q", got)
		}
	}

	if holds(p, large) || p.records.full.Load() {
		t.Errorf("kept %v, full %v", holds(p, large), p.records.full.Load())
	}

	if !keep(p, "{{a}} small") {
		t.Error("a small message is not kept beside a large one")
	}

	p.records.spent = keptBudget

	for range 64 * keptEvery {
		p.Resolve("{{a}} another", Context{})
	}

	if holds(p, "{{a}} another") || !p.records.full.Load() {
		t.Errorf("past the budget: kept %v, full %v", holds(p, "{{a}} another"), p.records.full.Load())
	}
}

// A parser reads a message whose record is over the cap at most once,
// whether its scan or its placeholders take it over, and as its table of
// records grows: the lookup answers a record or a scan only where it read
// the text.
func TestRecordOverTheCapIsReadOnce(t *testing.T) {
	var options string

	for n := 1; options == "" && n < 200; n++ {
		m := strings.Repeat("{{a; x:y; default:z}}", n)

		if r, size, _ := compile(m); r != nil && size > keptRecord {
			options = m
		}
	}

	if options == "" {
		t.Fatal("no message whose placeholders take its record over the cap")
	}

	for _, m := range []string{strings.Repeat("{{a}}", 100), options} {
		p := New(Options{})
		read := 0

		for i := range 2 * keptSlots {
			for range 8 * keptEvery {
				if r, sc := p.records.of(m); r != nil || sc != nil {
					read++
				}
			}

			if !keep(p, "{{a}} "+strconv.Itoa(i)) {
				t.Fatal("full")
			}
		}

		if n := len(p.records.table.Load().slots); n <= keptSlots {
			t.Errorf("a table of %d slots", n)
		}

		if read != 1 {
			t.Errorf("%d bytes: read %d times", len(m), read)
		}
	}
}

// A parser that meets a text over the cap in each of many requests marks
// each for a few bytes, and still keeps a catalogue it meets afterwards:
// each of its messages is drawn in 1 000 lookups but for (15/16)^1000.
func TestTextsOverTheCapLeaveRoomForACatalogue(t *testing.T) {
	p := New(Options{})
	long := strings.Repeat("{{a:eq;5:x;6:y}} ", 300)

	for i := range 5000 {
		p.Resolve(long+strconv.Itoa(i), Context{})
	}

	if p.records.full.Load() {
		t.Fatalf("full after 5 000 texts over the cap, %d bytes charged", p.records.spent)
	}

	for range 1000 {
		for i := range 20 {
			p.Resolve("Catalogue "+strconv.Itoa(i)+" {{name}}", Context{})
		}
	}

	for i := range 20 {
		if m := "Catalogue " + strconv.Itoa(i) + " {{name}}"; !holds(p, m) {
			t.Errorf("%q not kept, %d bytes charged", m, p.records.spent)
		}
	}
}

// A text is marked where its hash is among the marks, and not where every
// slot it is looked for in holds another.
func TestTextIsMarkedOnlyByItsHash(t *testing.T) {
	m := "Catalogue {{name}}"
	tb := &table{seed: maphash.MakeSeed(), slots: make([]atomic.Pointer[record], keptSlots), marks: make([]atomic.Uint64, keptSlots)}
	at := maphash.String(tb.seed, m) | 1

	for i := range tb.marks {
		tb.marks[i].Store(at + 2*uint64(i+1))
	}

	if _, marked := tb.find(m); marked {
		t.Error("marked by the hashes of other texts")
	}

	tb.marks[(at+keptProbe-1)&(keptSlots-1)].Store(at)

	if _, marked := tb.find(m); !marked {
		t.Error("not marked by its own hash")
	}
}

// Marks that grow and still leave no slot for a hash are kept grown, so the
// growth is paid for once: here 16 marks fill the hash's slots both in 64
// slots and in 128.
func TestMarksGrowOnce(t *testing.T) {
	k := newRecords()
	k.table.Store(&table{seed: maphash.MakeSeed(), slots: make([]atomic.Pointer[record], keptSlots), marks: make([]atomic.Uint64, keptSlots)})

	const at = 0x1001

	for i := range uint64(keptProbe) {
		k.mark(k.table.Load(), at+128*(i+1))
	}

	spent := k.spent
	k.mark(k.table.Load(), at)

	grown := allocated(int(unsafe.Sizeof(table{}))) + allocated(2*keptSlots*8)

	if n := len(k.table.Load().marks); n != 2*keptSlots || k.spent != spent+int64(grown) {
		t.Fatalf("%d marks, %d bytes charged for them", n, k.spent-spent)
	}

	k.mark(k.table.Load(), at)

	if _, marked := probeMark(k.table.Load().marks, at); !marked {
		t.Error("not marked once grown again")
	}
}

// A parser keeps nothing of its first keptEvery messages it looks up, and
// does not look up text that holds no placeholder.
func TestFirstMessagesKeepNothing(t *testing.T) {
	p := New(Options{})

	for range 4 * keptEvery {
		p.Resolve("Hello, world.", Context{})
		p.Resolve("a } b { c", Context{})
	}

	if n := p.records.early.Load(); n != 0 {
		t.Errorf("plain text looked up %d times", n)
	}

	for i := range keptEvery {
		p.Resolve("a {{ b "+strconv.Itoa(i), Context{})
	}

	if n := p.records.early.Load(); n != keptEvery || p.records.table.Load() != nil {
		t.Errorf("%d looked up, table %v", n, p.records.table.Load() != nil)
	}
}

// When a request resolves the same few messages and one of its own, the
// few are kept, whatever their order.
func TestCatalogueIsKeptBesideOnceOnlyMessages(t *testing.T) {
	for _, per := range []int{4, 8, 16} {
		p := New(Options{})
		catalogue := make([]string, per-1)

		for i := range catalogue {
			catalogue[i] = "Catalogue " + strconv.Itoa(i) + " {{name}}"
		}

		for request := range 4000 {
			for _, m := range catalogue {
				p.Resolve(m, Context{})
			}

			p.Resolve("Hello user"+strconv.Itoa(request)+" {{n}}", Context{})
		}

		for _, m := range catalogue {
			if !holds(p, m) {
				t.Errorf("%d a request: %q not kept", per, m)
			}
		}
	}
}

// Goroutines resolving over one parser while it keeps records and grows
// its table resolve what a parser of their own does.
func TestRecordsAreShared(t *testing.T) {
	p := New(Options{})
	context := Context{Payload: map[string]any{"name": "Ana", "n": "1"}}
	messages := make([]string, 3000)
	want := make([]string, len(messages))

	for i := range messages {
		messages[i] = "M" + strconv.Itoa(i) + ": hello {{name}}, you have {{n; 0:none; 1:one; other:many}}."
		want[i] = Forgetful(Options{}).Resolve(messages[i], context)
	}

	done := make(chan string)

	for g := range 8 {
		go func() {
			for pass := range 6 {
				for i := range messages {
					j := (i*7 + g*131 + pass) % len(messages)

					if got := p.Resolve(messages[j], context); got != want[j] {
						done <- got

						return
					}
				}
			}

			done <- ""
		}()
	}

	for range 8 {
		if got := <-done; got != "" {
			t.Error(got)
		}
	}

	if table := p.records.table.Load(); table == nil || table.count < 100 {
		t.Error("few messages kept")
	}
}
