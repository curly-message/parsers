package curly

// defined is a modifier the format defines, the zero value none.
type defined uint8

const (
	_ defined = iota
	definedEq
	definedNe
	definedLt
	definedGt
	definedLte
	definedGte
	definedNumber
	definedCurrency
	definedDate
	definedAgo
	definedPlural
	definedOrdinal
)

// builtin is the modifier the format defines under name, and whether it is
// one of the format's selections, which select among options and are asked
// for none in vain.
func builtin(name string) (id defined, selection, known bool) {
	switch name {
	case "eq":
		return definedEq, true, true
	case "ne":
		return definedNe, true, true
	case "lt":
		return definedLt, true, true
	case "gt":
		return definedGt, true, true
	case "lte":
		return definedLte, true, true
	case "gte":
		return definedGte, true, true
	}

	return 0, false, false
}

// run asks the modifier id is about s. It calls each by name, never through
// a function value, so the compiler sees every use of s and a slot nobody
// else holds stays on the walk's stack.
func (id defined) run(s *slot) (string, Code) {
	switch id {
	case definedEq:
		return eq(s)
	case definedNe:
		return ne(s)
	case definedLt:
		return lt(s)
	case definedGt:
		return gt(s)
	case definedLte:
		return lte(s)
	case definedGte:
		return gte(s)
	case definedNumber:
		return number(s)
	case definedCurrency:
		return currency(s)
	case definedDate:
		return date(s)
	case definedAgo:
		return ago(s)
	case definedPlural:
		return plural(s)
	case definedOrdinal:
		return ordinal(s)
	}

	return "", ""
}

// A selection that matched answers with that option's value, empty or not;
// only one that matched nothing reads the fallback chain.
func selected(s *slot, i int, ok bool) (string, Code) {
	if ok {
		return s.option(i), ""
	}

	return s.chain(), ""
}

// equal is the first option whose key equals the value as text,
// case-insensitively, or, with differ set, the first whose key does not.
// The value is lowered once, ahead of the options.
func equal(s *slot, differ bool) (int, bool) {
	needle := lower(s.value)

	for i, o := range s.d.options {
		if (lower(s.name(o.key)) == needle) != differ {
			return i, true
		}
	}

	return 0, false
}

// numeric is the first option, in the order of its numeric key, whose key
// the value is strictly below (descending false) or strictly above
// (descending true). An option whose key is not a number takes no part:
// left in, it would compare as neither less nor greater and freeze the
// options around it. Options of one value keep their source order.
//
// No key is NaN, so the keys are totally preordered by < and every key the
// value is below (above) follows, in that order, every key it is not: the
// first of them in the order is the least (greatest) key the value is below
// (above), the first in source order among equal ones, and one pass finds
// it without sorting.
func numeric(s *slot, descending bool) (int, bool) {
	input, ok := toNumber(s.value)

	if !ok {
		return 0, false
	}

	best, found := 0, false

	var nearest float64

	for i, o := range s.d.options {
		n, ok := toNumber(s.name(o.key))

		if !ok || descending && !(input > n) || !descending && !(input < n) {
			continue
		}

		if !found || descending && n > nearest || !descending && n < nearest {
			best, nearest, found = i, n, true
		}
	}

	return best, found
}

func eq(s *slot) (string, Code) {
	i, ok := equal(s, false)

	return selected(s, i, ok)
}

func ne(s *slot) (string, Code) {
	i, ok := equal(s, true)

	return selected(s, i, ok)
}

func lt(s *slot) (string, Code) {
	i, ok := numeric(s, false)

	return selected(s, i, ok)
}

func gt(s *slot) (string, Code) {
	i, ok := numeric(s, true)

	return selected(s, i, ok)
}

// lte and gte compare for equality over every option first, and reach the
// numeric order only where that selects nothing.
func lte(s *slot) (string, Code) {
	if i, ok := equal(s, false); ok {
		return s.option(i), ""
	}

	return lt(s)
}

func gte(s *slot) (string, Code) {
	if i, ok := equal(s, false); ok {
		return s.option(i), ""
	}

	return gt(s)
}
