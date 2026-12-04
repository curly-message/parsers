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

// nothing is what composes where no layer holds a property under a name and
// the modifier pins nothing: no properties, and no map to hold them.
var nothing composition

// formatted names a modifier of the Intl level, whose composition of the
// parser's defaults alone a Parser keeps; asked is any other, composed as a
// host's modifier is.
type formatted int

const (
	asked formatted = iota
	formattedNumber
	formattedCurrency
	formattedDate
	formattedAgo
	formattedPlural
	formattedOrdinal
	formattedCount
)

// keptDefaults is the composition a Parser keeps for each modifier of the Intl
// level from its defaults alone, set the first time a resolution with no
// other layer under the modifier's name asks for it and never written once
// set: what the parser's defaults compose and the modifier pins is the same
// in every such resolution, so each is handed the one map. It holds at most
// one composition for each of the format's modifiers, each composed from
// the defaults the parser was configured with, never from a payload. The
// slot of asked is never written, so a host's modifier is handed none.
type keptDefaults [formattedCount]atomic.Pointer[composition]

// composition is the properties composed under name for a value that came
// in wrapper, with number's digit properties beneath them where digits is
// set, and finish applied. It is composed once in a resolution for the
// layers every placeholder shares, and once more for each run of a
// modifier's placeholders whose wrappers hold one layer, and every
// placeholder it serves is handed the same one: what composing costs grows
// with the layers and with the wrappers that name properties, never with
// the placeholders times a layer's width. Nothing of it outlives the walk.
//
// For a modifier of the Intl level, where neither the caller's props nor
// the wrapper add to what the parser's defaults compose, it is the
// composition the parser keeps of those alone, composed once. Where there
// is neither a wrapper nor a prop of the caller's, nothing can add to them,
// so the kept one is handed out before any layer is read.
func (w *walk) composition(name string, of formatted, wrapper any, digits bool, finish func(*composition)) *composition {
	if wrapper == nil && len(w.props) == 0 && w.p.defaulted != nil {
		if c := w.p.defaulted[of].Load(); c != nil {
			return c
		}
	}

	own := w.entries(name, wrapper)

	var shown [3]any

	if digits {
		shown = w.entries("number", wrapper)
	}

	// Where the modifier pins nothing and no layer holds an entry, none
	// holds a property, and the modifier is handed no map: whatever is held
	// under the name that is no layer, a nil map or an empty layer composes
	// nothing.
	if finish == nil && unlessEmpty(own[0]) == 0 && unlessEmpty(own[1]) == 0 && unlessEmpty(own[2]) == 0 {
		return &nothing
	}

	// A wrapper's layer that holds no entry adds nothing to what the layers
	// beneath it compose, so the shared composition serves it.
	key := composed{layer: unlessEmpty(own[2]), digits: unlessEmpty(shown[2])}

	// Where neither the defaults nor finish hold anything, there is nothing
	// of the parser's to keep: a placeholder with no layer at all composes no
	// map, and the resolution's shared composition serves this one.
	if of != asked && key == (composed{}) && own[1] == nil && shown[1] == nil && (finish != nil || own[0] != nil) && w.p.defaulted != nil {
		return w.defaultsAlone(of, own, shown, digits, finish)
	}

	k := w.kept(name)
	c := &k.shared

	if key != (composed{}) {
		if k.last != nil && k.last.key == key {
			return held(k.last)
		}

		c = &composition{}
		k.last = c
	} else if c.props != nil {
		return held(c)
	}

	c.key = key
	compose(c, own, shown, digits, finish)

	return held(c)
}

// held is c where it holds a property, and nothing where it holds none:
// every layer's entries were Undefined. A modifier that pins a property
// always holds one, so only a composition of no finish can be nothing.
func held(c *composition) *composition {
	if len(c.props) == 0 {
		return &nothing
	}

	return c
}

// defaultsAlone is the composition the parser keeps for the modifier of, from
// the layers own and shown, of which only the defaults hold anything. Two
// resolutions that compose it at once each compose their own, and the one
// kept first is the one both hand out.
func (w *walk) defaultsAlone(of formatted, own, shown [3]any, digits bool, finish func(*composition)) *composition {
	kept := &w.p.defaulted[of]

	if c := kept.Load(); c != nil {
		return c
	}

	// finish reads the text of a property as a number through what the
	// resolution keeps.
	if w.composing == nil {
		w.composing = &composing{}
	}

	c := &composition{}
	compose(c, own, shown, digits, finish)
	c = held(c)

	if !kept.CompareAndSwap(nil, c) {
		return kept.Load()
	}

	return c
}

// compose writes into c the properties the layers own name, over number's
// digit properties shown where digits is set, then applies finish. The map
// is made for as many properties as the parser's defaults name.
func compose(c *composition, own, shown [3]any, digits bool, finish func(*composition)) {
	defaults, _ := own[0].(map[string]any)
	c.props = make(map[string]any, len(defaults))

	if digits {
		shownDigits(c.props, shown)
	}

	for _, entry := range own {
		mergeLayer(c.props, entry)
	}

	if finish != nil {
		finish(c)
	}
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

// unlessEmpty tells one layer holding at least one entry from another by
// the map it is: two wrappers holding the same map hold the same layer. A
// layer holding no entry, and what is no layer, compose nothing, and are
// told by the zero ID.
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
