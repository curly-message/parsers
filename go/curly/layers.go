package curly

import (
	"reflect"
	"sync/atomic"
)

// composition is the properties the layers hold under a modifier's name
// (section 11.2), composed property by property: the parser's defaults,
// then the caller's props, then the props of the wrapper the value came in,
// each overriding only the properties it names. For the modifiers of the
// Intl level it is the request made of them, with what the format itself
// reads out of them set apart. Nothing writes to one once it is composed.
type composition struct {
	key   composed
	props map[string]any
	// ratio is what currency multiplies its value by, where scaled is set.
	ratio float64
	// unit is the unit ago counts in, and failed is set where its format
	// property names none.
	unit   string
	scaled bool
	failed bool
}

// composed names what a wrapper adds to a modifier's composition: its layer
// under the modifier's name, by the map it is, and, for plural, its layer
// under number, whose digit properties plural reads. The zero value is a
// wrapper adding nothing, or no wrapper.
type composed struct {
	layer, digits uintptr
}

// composing is the compositions a resolution keeps, by the modifier they
// are for, the first two in place, and numbers, the number each property
// text a composition read as one converted to.
type composing struct {
	first   [2]kept
	used    int
	more    map[string]*kept
	numbers map[string]float64
}

// kept is the compositions a resolution keeps for one modifier. shared is
// what the parser's defaults and the caller's props compose alone, which is
// the same for every placeholder, so a resolution holds one however many
// placeholders ask the modifier. What a wrapper's layer is composed into is
// a copy of the layers beneath it, so of those only last is kept, the one
// composed last: a payload of many wrappers over one wide layer has the
// resolution hold one copy of that layer at a time, never one for each
// wrapper.
type kept struct {
	name   string
	shared composition
	last   *composition
}

// nothing is what composes where no layer holds anything under a name and
// the modifier pins nothing: no properties, and no map to hold them.
var nothing composition

// sharedCompositions is what a parser whose supplier shares its options
// keeps of the Intl level: for each of its six modifiers, the composition
// of the parser's defaults alone, with what the modifier pins, composed in
// the first request that composes nothing else and handed to every later
// one. It holds six compositions at most, each as wide as the defaults the
// parser already holds, whatever messages the parser meets.
type sharedCompositions struct {
	number, currency, date, ago, plural, ordinal atomic.Pointer[composition]
}

// of is where the composition of the Intl modifier name is kept, nil for a
// parser that keeps none.
func (k *sharedCompositions) of(name string) *atomic.Pointer[composition] {
	if k == nil {
		return nil
	}

	switch name {
	case "number":
		return &k.number
	case "currency":
		return &k.currency
	case "date":
		return &k.date
	case "ago":
		return &k.ago
	case "plural":
		return &k.plural
	case "ordinal":
		return &k.ordinal
	}

	return nil
}

// request is the composition an Intl modifier asks with: the one the parser
// keeps, where its supplier shares its options and the props neither of
// the caller nor of the wrapper add to the parser's defaults, and the
// resolution's otherwise.
func (w *walk) request(name string, wrapper any, digits bool, finish func(*composition)) *composition {
	return w.compose(name, wrapper, w.p.shared.of(name), digits, finish)
}

// composition is the properties composed under name for a value that came
// in wrapper, with number's digit properties beneath them where digits is
// set, and finish applied. It is composed once in a resolution for the
// layers every placeholder shares, and once more for each run of a
// modifier's placeholders whose wrappers hold one layer, and every
// placeholder it serves is handed the same one: what composing costs grows
// with the layers and with the wrappers that name properties, never with
// the placeholders times a layer's width. Nothing of it outlives the walk.
func (w *walk) composition(name string, wrapper any, digits bool, finish func(*composition)) *composition {
	return w.compose(name, wrapper, nil, digits, finish)
}

// compose is composition, or where shared is not nil and only the parser's
// defaults compose, the composition kept there.
func (w *walk) compose(name string, wrapper any, shared *atomic.Pointer[composition], digits bool, finish func(*composition)) *composition {
	own := w.entries(name, wrapper)

	var shown [3]any

	if digits {
		shown = w.entries("number", wrapper)
	}

	if finish == nil && own[0] == nil && own[1] == nil && own[2] == nil {
		return &nothing
	}

	// A wrapper's layer that holds no entry adds nothing to what the layers
	// beneath it compose, which is a map whatever it holds once one of them
	// is a layer or finish pins something, so the shared composition serves
	// it. Where neither is, the wrapper's empty layer is what makes the
	// properties an empty map rather than none, and it keeps its own.
	key := composed{layer: layerID(own[2]), digits: layerID(shown[2])}

	if finish != nil || own[0] != nil || own[1] != nil {
		key = composed{layer: unlessEmpty(own[2]), digits: unlessEmpty(shown[2])}
	}

	// Where the caller's props hold nothing under the name, nor under number
	// for plural, and the wrapper's add nothing, what composes is the
	// parser's alone, the same in every resolution.
	if shared != nil && key == (composed{}) && own[1] == nil && shown[1] == nil {
		if c := shared.Load(); c != nil {
			return c
		}

		c := w.fill(&composition{}, name, own, shown, digits, finish)

		if !shared.CompareAndSwap(nil, c) {
			c = shared.Load()
		}

		return c
	}

	k := w.kept(name)
	c := &k.shared

	if key != (composed{}) {
		if k.last != nil && k.last.key == key {
			return k.last
		}

		c = &composition{}
		k.last = c
	} else if c.props != nil {
		return c
	}

	c.key = key

	return w.fill(c, name, own, shown, digits, finish)
}

// fill composes into c the layers own, over the digit properties of shown
// where digits is set, and applies finish.
func (w *walk) fill(c *composition, name string, own, shown [3]any, digits bool, finish func(*composition)) *composition {
	c.props = make(map[string]any, len(w.p.defaults[name]))

	if digits {
		shownDigits(c.props, shown)
	}

	for _, entry := range own {
		mergeLayer(c.props, entry)
	}

	if finish != nil {
		finish(c)
	}

	return c
}

// kept is what the resolution keeps for the modifier under name.
func (w *walk) kept(name string) *kept {
	all := w.composing

	if all == nil {
		all = &composing{}
		w.composing = all
	}

	for i := range all.used {
		if all.first[i].name == name {
			return &all.first[i]
		}
	}

	if k := all.more[name]; k != nil {
		return k
	}

	if all.used < len(all.first) {
		all.used++
		all.first[all.used-1].name = name

		return &all.first[all.used-1]
	}

	if all.more == nil {
		all.more = map[string]*kept{}
	}

	k := &kept{name: name}
	all.more[name] = k

	return k
}

// layerID tells one layer from another by the map it is: two wrappers
// holding the same map hold the same layer. What is no layer, and so
// composes nothing, is told from nothing.
func layerID(entry any) uintptr {
	rv, ok := layerOf(entry)

	if !ok {
		return 0
	}

	return rv.Pointer()
}

// unlessEmpty is layerID for a layer holding at least one entry, and the
// zero ID for one holding none.
func unlessEmpty(entry any) uintptr {
	rv, ok := layerOf(entry)

	if !ok || rv.Len() == 0 {
		return 0
	}

	return rv.Pointer()
}

// shownDigits writes over out the properties deciding which digits a number
// is shown with, from the layers under number and read name by name, so
// nothing else number is configured with is read on plural's account
// (section 11.5).
func shownDigits(out map[string]any, layers [3]any) {
	for _, entry := range layers {
		for _, name := range [...]string{
			"minimumIntegerDigits", "minimumFractionDigits", "maximumFractionDigits",
			"minimumSignificantDigits", "maximumSignificantDigits", "roundingIncrement",
			"roundingMode", "roundingPriority", "trailingZeroDisplay",
		} {
			if v, ok := layerEntry(entry, name); ok && !isUndefinedValue(v) {
				out[name] = v
			}
		}
	}
}

// entries is what each layer holds under name, the lowest first; a layer
// holding nothing there holds nil.
func (w *walk) entries(name string, wrapper any) [3]any {
	var layers [3]any

	if defaults, ok := w.p.defaults[name]; ok {
		layers[0] = defaults
	}

	layers[1], _ = layerEntry(w.props, name)

	if wrapper != nil {
		if props, _, ok := member(wrapper, "props"); ok {
			layers[2], _ = layerEntry(props, name)
		}
	}

	return layers
}

// layerOf is v as a layer: anything carrying entries by name, which in Go
// is a map keyed by a string type, named or not.
func layerOf(v any) (reflect.Value, bool) {
	if v == nil {
		return reflect.Value{}, false
	}

	rv := reflect.ValueOf(v)

	return rv, rv.Kind() == reflect.Map && rv.Type().Key().Kind() == reflect.String
}

// layerEntry is the entry a layer holds under name.
func layerEntry(layer any, name string) (any, bool) {
	if m, ok := layer.(map[string]any); ok {
		v, present := m[name]

		return v, present
	}

	rv, ok := layerOf(layer)

	if !ok {
		return nil, false
	}

	v := rv.MapIndex(reflect.ValueOf(name).Convert(rv.Type().Key()))

	if !v.IsValid() {
		return nil, false
	}

	return v.Interface(), true
}

// mergeLayer writes the properties a layer names over out, and reports
// whether it was a layer. A property holding Undefined names nothing; one
// holding nil names null.
func mergeLayer(out map[string]any, layer any) bool {
	if m, ok := layer.(map[string]any); ok {
		for k, v := range m {
			if !isUndefinedValue(v) {
				out[k] = v
			}
		}

		return true
	}

	rv, ok := layerOf(layer)

	if !ok {
		return false
	}

	for it := rv.MapRange(); it.Next(); {
		if v := it.Value().Interface(); !isUndefinedValue(v) {
			out[it.Key().String()] = v
		}
	}

	return true
}
