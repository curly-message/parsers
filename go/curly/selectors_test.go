package curly_test

import (
	"encoding/json"
	"math/rand/v2"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/curly-message/parsers/go/curly"
)

type selectorCase struct {
	Name       string
	Message    string
	Registered []string
	Selectors  []curly.Selector
}

func selectorCases(t *testing.T) []selectorCase {
	t.Helper()

	raw, err := os.ReadFile("../tests/selectors.json")
	if err != nil {
		t.Fatal(err)
	}

	var cases []selectorCase

	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}

	if len(cases) == 0 {
		t.Fatal("no case")
	}

	return cases
}

// readsAll is a host modifier that reads everything it is handed.
func readsAll(in curly.Input) (any, error) {
	text := in.Default()

	for _, o := range in.Options {
		text += o.Value()
	}

	return text, nil
}

func registering(names []string, intl curly.Intl) curly.Options {
	custom := map[string]curly.Modifier{}

	for _, name := range names {
		custom[name] = readsAll
	}

	return curly.Options{CustomModifiers: custom, Intl: intl}
}

var categories = []curly.Category{
	curly.CategoryZero, curly.CategoryOne, curly.CategoryTwo, curly.CategoryFew, curly.CategoryMany, curly.CategoryOther,
}

// firstOfCategory is the number everyCategory puts in the first category, the
// next one in the next: numbers no message here writes as a key.
const firstOfCategory = 101

// everyCategory puts a number no key names in each category, for cardinals
// and ordinals.
type everyCategory struct{ constant }

func (everyCategory) PluralRules(_ string, _ map[string]any, n float64) (curly.Category, error) {
	if i := int(n) - firstOfCategory; i >= 0 && i < len(categories) {
		return categories[i], nil
	}

	return curly.CategoryOther, nil
}

// watched is a payload value that records that resolution read it.
type watched struct {
	text, param string
	read        map[string]bool
}

func (w watched) String() string {
	w.read[w.param] = true

	return w.text
}

// choosing is a value that selects the branch entry i of selectors stands
// under at place at.
func choosing(selectors []curly.Selector, i, at int) string {
	when := selectors[i].When

	for _, s := range slices.Backward(selectors[:i]) {
		if s.Param != when[at].Param || !slices.Contains(s.Branches, when[at].Branch) || !slices.Equal(s.When, when[:at]) {
			continue
		}

		if c := slices.Index(categories, curly.Category(when[at].Branch)); c >= 0 && s.Kind != curly.SelectorSelect {
			return strconv.Itoa(firstOfCategory + c)
		}
	}

	return when[at].Branch
}

// reads is whether resolution reads the param of entry i of selectors where
// every selection it stands under takes its branch, the params present are
// given and every other one is absent.
func reads(p *curly.Parser, message string, selectors []curly.Selector, i int, present []string) bool {
	param := selectors[i].Param
	read := map[string]bool{}
	payload := map[string]any{}

	for _, param := range append(slices.Clone(present), param) {
		payload[param] = watched{"z", param, read}
	}

	for at, w := range selectors[i].When {
		payload[w.Param] = watched{choosing(selectors, i, at), w.Param, read}
	}

	locale := "cy"
	p.Resolve(message, curly.Context{Payload: payload, Locale: &locale})

	return read[param]
}

func TestSelectorsOfTheSharedCases(t *testing.T) {
	for _, c := range selectorCases(t) {
		t.Run(c.Name, func(t *testing.T) {
			want := slices.Clone(c.Selectors)

			for i := range want {
				if len(want[i].Branches) == 0 {
					want[i].Branches = nil
				}

				if len(want[i].When) == 0 {
					want[i].When = nil
				}
			}

			if len(want) == 0 {
				want = nil
			}

			for name, intl := range map[string]curly.Intl{"without Intl": nil, "with Intl": everyCategory{}} {
				if got := curly.New(registering(c.Registered, intl)).Selectors(c.Message); !reflect.DeepEqual(got, want) {
					t.Errorf("%s: %q\n got %+v\nwant %+v", name, c.Message, got, want)
				}
			}
		})
	}
}

var comparison = regexp.MustCompile(`:\s*(ne|lte?|gte?)\s*[;}]`)

func TestSelectorsAreReachedByResolution(t *testing.T) {
	reached := 0

	for _, c := range selectorCases(t) {
		if comparison.MatchString(c.Message) {
			continue
		}

		p := curly.New(registering(c.Registered, everyCategory{}))
		selectors := p.Selectors(c.Message)

		// An inline default is read where a value is absent, and a host's
		// options where one is present, so each is tried.
		var every []string

		for _, m := range opened.FindAllStringSubmatch(c.Message, -1) {
			every = append(every, m[1])
		}

		for i, s := range selectors {
			if !reads(p, c.Message, selectors, i, nil) && !reads(p, c.Message, selectors, i, every) {
				t.Errorf("%s: %q: no payload tried reads %+v", c.Name, c.Message, s)
			}

			reached++
		}
	}

	if reached == 0 {
		t.Fatal("no selection tried")
	}
}

var opened = regexp.MustCompile(`\{\{\s*(\w+)`)

// writer writes messages at random, every placeholder with a param of its
// own, and keeps what it wrote.
type writer struct {
	*rand.Rand
	most       int
	registered []string
	params     []string
	hosted     []string
	selections map[string]curly.SelectorKind
	compares   bool
}

func (w *writer) pick(from ...string) string { return from[w.IntN(len(from))] }

func (w *writer) text(depth int) string {
	var b strings.Builder

	for range w.IntN(3) {
		b.WriteString(w.pick("", "a ", "\\;", "\\}", "} ", " { ", "\u00e9"))

		if depth < curly.MaxNesting && len(w.params) < w.most {
			b.WriteString(w.placeholder(depth))
		}
	}

	return b.String()
}

func (w *writer) placeholder(depth int) string {
	modifier := w.pick("", "", "eq", "plural", "plural", "ordinal", "ordinal", "gt", "ne", "number", "pick", "nope")
	count := w.IntN(5)
	param := "p" + strconv.Itoa(len(w.params))

	name := modifier

	if name == "" && count > 0 {
		name = "eq"
	}

	if w.IntN(12) == 0 {
		param = " "
	} else {
		w.params = append(w.params, param)

		switch {
		case slices.Contains(w.registered, name):
			w.hosted = append(w.hosted, param)
		case name == "eq":
			w.selections[param] = curly.SelectorSelect
		case name == "plural" || name == "ordinal":
			w.selections[param] = curly.SelectorKind(name)
		case name == "gt" || name == "ne":
			w.compares = true
		}
	}

	var b strings.Builder

	b.WriteString("{{" + param)

	if modifier != "" {
		b.WriteString(w.pick(":", " : ") + modifier)
	}

	// The writer names a default like any option, so the count of options
	// may fall to none: such a placeholder makes no selection of its own.
	options := 0

	for range count {
		key := w.pick("one", "One", "few", "other", "1", "1.0", "+1", "0", "-0", "1.5", "2", "a", "A", " ", "default", "default", "x\\;y")

		if key != " " && key != "default" {
			options++
		}

		b.WriteString("; " + key + ":" + w.text(depth+1))
	}

	if modifier == "" && options == 0 {
		delete(w.selections, param)
		w.hosted = slices.DeleteFunc(w.hosted, func(p string) bool { return p == param })
	}

	b.WriteString(w.pick("}}", ";}}"))

	return b.String()
}

// TestSelectorsAgreeWithResolution holds the reader to what resolution reads
// of messages written at random, both ways: every param of a selection some
// payload makes it read is reported, and every selection reported is read
// with the payload its entry describes.
func TestSelectorsAgreeWithResolution(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	locale := "cy"
	reported, reached := 0, 0

	for range 2000 {
		w := &writer{Rand: r, most: 1 + r.IntN(24), selections: map[string]curly.SelectorKind{}}

		for _, name := range []string{"pick", "plural", "eq", "number", "gt"} {
			if r.IntN(4) == 0 {
				w.registered = append(w.registered, name)
			}
		}

		message := w.text(1)
		p := curly.New(registering(w.registered, everyCategory{}))
		selectors := p.Selectors(message)
		kinds := map[string]curly.SelectorKind{}

		for i, s := range selectors {
			if kinds[s.Param] != "" || w.selections[s.Param] != s.Kind {
				t.Fatalf("%q, %q registered: reported %+v", message, w.registered, s)
			}

			kinds[s.Param] = s.Kind
			reported++

			if !w.compares && !reads(p, message, selectors, i, w.hosted) {
				t.Fatalf("%q, %q registered: no payload tried reads %+v", message, w.registered, s)
			}
		}

		for range 12 {
			read := map[string]bool{}
			payload := map[string]any{}

			for _, param := range w.params {
				if r.IntN(3) > 0 {
					payload[param] = watched{w.pick("1", "0", "1.5", "2", "101", "102", "104", "106", "a", "x;y"), param, read}
				}
			}

			p.Resolve(message, curly.Context{Payload: payload, Locale: &locale})

			for param := range read {
				if w.selections[param] != "" {
					reached++

					if kinds[param] == "" {
						t.Fatalf("%q, %q registered: resolution reads %q, which is not reported", message, w.registered, param)
					}
				}
			}
		}
	}

	if reported < 1000 || reached < 1000 {
		t.Errorf("%d selections reported and %d reads: too few to hold anything", reported, reached)
	}
}

func TestSelectorsReadKeysAsTheParserReadsNumbers(t *testing.T) {
	p := curly.New(curly.Options{Intl: everyCategory{}})

	for _, key := range []string{"1_000", "0x10", "0b11", "1e3", "1e999", "Inf", "nan", "0x1p4", ".5", "5.", "+5", "- 5", "\u0661"} {
		message := "{{n:plural; " + key + ":{{s; a:x;}};}}"
		reported := len(p.Selectors(message)) == 2
		read := map[string]bool{}
		locale := "cy"

		p.Resolve(message, curly.Context{Payload: map[string]any{"n": watched{key, "n", read}, "s": watched{"a", "s", read}}, Locale: &locale})

		if reported != read["s"] {
			t.Errorf("%q: reported %t, read %t", key, reported, read["s"])
		}
	}
}

func TestSelectorsNamedAsHostMembers(t *testing.T) {
	names := []string{"__proto__", "constructor", "toString", "hasOwnProperty", "String", "nil"}
	p := curly.New(curly.Options{CustomModifiers: map[string]curly.Modifier{"plural": nil}})

	for _, name := range names {
		message := "{{" + name + "; " + name + ":{{n:plural; " + name + ":a; one:b;}};}} {{v:" + name + "; a:{{x; b:c;}};}}"
		want := []curly.Selector{
			{Param: name, Kind: curly.SelectorSelect, Branches: []string{name}},
			{Param: "n", Kind: curly.SelectorPlural, Branches: []string{name, "one"}, When: []curly.SelectorBranch{{Param: name, Branch: name}}},
		}

		if got := p.Selectors(message); !reflect.DeepEqual(got, want) {
			t.Errorf("%q\n got %+v\nwant %+v", message, got, want)
		}
	}
}

func TestSelectorsRunNoHostCode(t *testing.T) {
	p := curly.New(curly.Options{
		CustomModifiers: map[string]curly.Modifier{"pick": func(curly.Input) (any, error) { panic("called") }},
		OnReport:        func(r curly.Report, _ curly.Resolver) { t.Errorf("reported %+v", r) },
	})

	if got := p.Selectors("{{v:pick; a:{{n:plural}};}} {{v:nope}} {{n:ordinal; one:a;}}"); len(got) != 2 {
		t.Errorf("got %+v", got)
	}
}

func TestSelectorsOfAZeroParser(t *testing.T) {
	var p curly.Parser

	if got := p.Selectors("{{n:plural; one:a;}}"); len(got) != 1 {
		t.Errorf("got %+v", got)
	}

	if got := p.Selectors("no {{selection}}"); got != nil {
		t.Errorf("got %+v, not nil", got)
	}
}

func TestSelectorsShareNoSlice(t *testing.T) {
	const message = "{{a; x:{{b:plural; one:{{c; y:1; z:2;}} {{d; y:1;}}; two:{{e; y:1;}};}};}} {{f; y:1;}}"

	p := curly.New(curly.Options{})

	for i := range p.Selectors(message) {
		got, want := p.Selectors(message), p.Selectors(message)

		for at := range got[i].Branches {
			got[i].Branches[at] = "changed"
		}

		for at := range got[i].When {
			got[i].When[at] = curly.SelectorBranch{Param: "changed", Branch: "changed"}
		}

		_ = append(got[i].Branches, "added")
		_ = append(got[i].When, curly.SelectorBranch{Param: "added"})
		got[i], want[i] = curly.Selector{}, curly.Selector{}

		if !reflect.DeepEqual(got, want) {
			t.Errorf("changing entry %d changed another: %+v", i, got)
		}
	}
}

func TestSelectorsConcurrently(t *testing.T) {
	const message = "{{n:plural; one:{{g; f:her; m:his;}} file; other:{{v:pick; a:{{h; c:1;}};}};}}"

	p := curly.New(registering([]string{"pick"}, everyCategory{}))
	want := p.Selectors(message)
	locale := "cy"

	var wg sync.WaitGroup

	for range 8 {
		wg.Go(func() {
			for range 200 {
				if got := p.Selectors(message); !reflect.DeepEqual(got, want) {
					t.Errorf("got %+v", got)

					return
				}

				p.Resolve(message, curly.Context{Payload: map[string]any{"n": 102, "g": "f"}, Locale: &locale})
			}
		})
	}

	wg.Wait()
}
