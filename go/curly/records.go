package curly

import (
	"hash/maphash"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"unsafe"
)

// A record is what a message's text settles for every resolution of it: each
// verdict of the scan and each declaration, read once, whole, and never
// written again. After its first keptEvery messages a parser keeps the record
// of one message in keptEvery it does not hold, drawn at random, pays for it
// out of keptBudget by the bytes the record holds, and keeps nothing more
// once the budget is spent: nothing is ever let go. A message whose record
// would hold more than keptRecord is marked instead, by the hash of its text
// alone, so that it is never read whole again.
const (
	keptBudget = 27 << 18 // bytes a parser's records hold, at most: the typical messages' cost and a fifth more
	keptRecord = 1 << 12  // bytes one record holds, at most
	keptLength = 1 << 13  // the longest message looked up
	keptEvery  = 16       // a parser reads one record for this many messages it does not keep
)

// allocated bounds from above what the runtime sets aside for n bytes: no
// size class is a quarter above the one before it past 64 bytes, nor 16
// bytes above it below.
func allocated(n int) int {
	if n == 0 {
		return 0
	}

	return n + max(16, n/4)
}

type verdict struct {
	open, close int32 // close is -1 where nothing derives
	decl        int32
}

// record holds no pointer but to its five allocations, none of which holds
// one: the collector marks a record and reads nothing in it.
type record struct {
	// asks is set on the one record of a parser that stands for "not looked
	// up yet": a scanner that starts on it looks the text up where it first
	// meets an opening pair, so a text that has none is never looked up.
	asks     *records
	src      string
	verdicts []verdict
	heads    []placed
	options  []segment
	names    string
}

type placed struct {
	head
	options [2]int32 // in the record's options
	names   [2]int32 // in the record's names
}

// declaration is what the placeholder v derives declares.
func (r *record) declaration(v verdict) declaration {
	k := &r.heads[v.decl]

	return declaration{k.head, r.options[k.options[0]:k.options[1]:k.options[1]], r.names[k.names[0]:k.names[1]]}
}

// find is the verdict settled at open, if the record holds one.
func (r *record) find(open int) (verdict, bool) {
	lo, hi := 0, len(r.verdicts)

	for lo < hi {
		mid := int(uint(lo+hi) >> 1)

		if int(r.verdicts[mid].open) < open {
			lo = mid + 1
		} else {
			hi = mid
		}
	}

	if lo < len(r.verdicts) && int(r.verdicts[lo].open) == open {
		return r.verdicts[lo], true
	}

	return verdict{}, false
}

// compile reads everything a walk of src can ask of its text, and returns
// the record with the bytes it holds, or nil where what the scan settled
// already holds more than one record may: the placeholders of a message
// that is not kept are read by the walk that asks for them, not here. The
// scan is returned either way, for the walk to take its verdicts from.
func compile(src string) (*record, int, *scanner) {
	sc := newScanner(src)

	for at := 0; at < len(src); {
		_, close, ok := sc.next(at, len(src))

		if !ok {
			break
		}

		at = close
	}

	n, derived := 0, 0

	sc.each(func(_ int, v int32) {
		n++

		if v > 0 {
			derived++
		}
	})

	size := allocated(int(unsafe.Sizeof(record{}))) + allocated(len(src)) +
		allocated(n*int(unsafe.Sizeof(verdict{}))) + allocated(derived*int(unsafe.Sizeof(placed{})))

	if size > keptRecord {
		return nil, size, sc
	}

	r := &record{src: strings.Clone(src)}

	r.verdicts = make([]verdict, 0, n)
	r.heads = make([]placed, 0, derived)

	var names []byte

	sc.each(func(open int, v int32) {
		if v < 0 {
			r.verdicts = append(r.verdicts, verdict{int32(open), -1, -1})

			return
		}

		h, options, own := readPlaceholder(src, open, int(v)-1, sc)
		k := placed{head: h, options: [2]int32{int32(len(r.options))}, names: [2]int32{int32(len(names))}}
		r.options = append(r.options, options...)
		names = append(names, own...)
		k.options[1], k.names[1] = int32(len(r.options)), int32(len(names))
		r.verdicts = append(r.verdicts, verdict{int32(open), v - 1, int32(len(r.heads))})
		r.heads = append(r.heads, k)
	})

	r.options = slices.Clip(slices.Clone(r.options))
	r.names = string(names)
	size += allocated(len(r.names)) + allocated(len(r.options)*int(unsafe.Sizeof(segment{})))

	return r, size, sc
}

// table is the records a parser keeps, by a hash of their text a message's
// author cannot predict. It is only ever added to, by one writer at a time,
// and read without a lock: a slot is written once, and a table is replaced
// by one twice its size where it would fill past a quarter, or where a text to
// add finds none of its slots free. A text is looked for in keptProbe slots
// and no further, so no set of texts makes a lookup long, and what growing
// costs is charged to the budget like a record. marks is the same for the
// hashes of the texts whose record is over keptRecord, with a size of its
// own and none until the first: a text whose hash is a mark's is looked up
// and kept no more, which a collision does to a text that is not over the
// cap, and nothing else.
type table struct {
	seed   maphash.Seed
	slots  []atomic.Pointer[record]
	marks  []atomic.Uint64 // the hash with its low bit set, 0 for none
	count  int             // under admitting
	marked int             // under admitting
}

const (
	keptProbe = 32
	keptSlots = 64 // of a parser's first table
)

// find is the record kept for src, or nil and whether src is marked.
func (t *table) find(src string) (*record, bool) {
	at := maphash.String(t.seed, src)

	for i := range uint64(keptProbe) {
		r := t.slots[(at+i)&uint64(len(t.slots)-1)].Load()

		if r == nil {
			break
		}

		if r.src == src {
			return r, false
		}
	}

	if t.marks == nil {
		return nil, false
	}

	_, marked := probeMark(t.marks, at)

	return nil, marked
}

// probeMark is whether marks holds the hash at, and where it does not, the
// slot at would be added in, nil where none is free.
func probeMark(marks []atomic.Uint64, at uint64) (*atomic.Uint64, bool) {
	at |= 1

	for i := range uint64(keptProbe) {
		slot := &marks[(at+i)&uint64(len(marks)-1)]

		switch slot.Load() {
		case 0:
			return slot, false
		case at:
			return nil, true
		}
	}

	return nil, false
}

// vacant is the slot src would be added in, nil where none is free.
func (t *table) vacant(src string) *atomic.Pointer[record] {
	at := maphash.String(t.seed, src)

	for i := range uint64(keptProbe) {
		if slot := &t.slots[(at+i)&uint64(len(t.slots)-1)]; slot.Load() == nil {
			return slot
		}
	}

	return nil
}

func (t *table) add(r *record) bool {
	slot := t.vacant(r.src)

	if slot == nil {
		return false
	}

	slot.Store(r)
	t.count++

	return true
}

// records is what a parser keeps.
type records struct {
	table     atomic.Pointer[table]
	spent     int64 // under admitting
	admitting sync.Mutex
	early     atomic.Uint32
	full      atomic.Bool
	unasked   record
}

func newRecords() *records {
	k := &records{}
	k.unasked.asks = k

	return k
}

// pending is the record a scanner of this parser starts on, nil for a
// parser that keeps nothing, the zero Parser's.
func (k *records) pending() *record {
	if k == nil {
		return nil
	}

	return &k.unasked
}

// of is the record kept for src, or one read now, or nil; and where src was
// scanned whole but not recorded, that scan.
func (k *records) of(src string) (*record, *scanner) {
	if len(src) > keptLength {
		return nil, nil
	}

	if t := k.table.Load(); t != nil {
		if r, marked := t.find(src); r != nil || marked {
			return r, nil
		}
	}

	if k.full.Load() {
		return nil, nil
	}

	// A parser keeps nothing of its first keptEvery messages, so one made
	// for a few resolutions pays for no record.
	if k.early.Load() < keptEvery {
		k.early.Add(1)

		return nil, nil
	}

	// After them, one message in keptEvery of those not kept, drawn at
	// random, is read whole and kept: a message is kept in proportion to
	// how often it is resolved, whatever the order messages arrive in, and
	// one resolved once costs that share of a reading. One admission runs
	// at a time; a resolution that finds one in progress keeps nothing.
	if rand.Uint32()%keptEvery != 0 || !k.admitting.TryLock() {
		return nil, nil
	}

	r, sc := k.admit(src)
	k.admitting.Unlock()

	return r, sc
}

// admit reads src and keeps what it read where the budget holds it.
func (k *records) admit(src string) (*record, *scanner) {
	t := k.table.Load()

	if t == nil {
		t = &table{seed: maphash.MakeSeed(), slots: make([]atomic.Pointer[record], keptSlots)}
		k.spent += int64(allocated(int(unsafe.Sizeof(*t))) + allocated(keptSlots*8))
		k.table.Store(t)
	} else if r, marked := t.find(src); r != nil || marked {
		return r, nil
	}

	r, size, sc := compile(src)

	if r == nil || size > keptRecord {
		k.mark(t, maphash.String(t.seed, src))

		if r == nil {
			return nil, sc
		}

		return r, nil
	}

	k.keep(t, r, size)

	return r, nil
}

// keep adds r, which holds size bytes, to t where the budget holds it.
func (k *records) keep(t *table, r *record, size int) {
	// A table a quarter full, or with no slot free where the record would go, is
	// replaced by one twice its size, which the record pays for.
	grow := 4*(t.count+1) > len(t.slots) || t.vacant(r.src) == nil

	if grow {
		size += allocated(int(unsafe.Sizeof(*t))) + allocated(2*len(t.slots)*8)
	}

	if k.spent+int64(size) > keptBudget {
		k.full.Store(true)

		return
	}

	if grow {
		grown := &table{seed: t.seed, slots: make([]atomic.Pointer[record], 2*len(t.slots)), marks: t.marks, marked: t.marked}

		for i := range t.slots {
			if old := t.slots[i].Load(); old != nil && !grown.add(old) {
				return
			}
		}

		t = grown
	}

	if t.add(r) {
		k.spent += int64(size)
		k.table.Store(t)
	}
}

// mark adds the hash at to t, the table in place, where the budget holds
// it. The marks are replaced as the slots are, by a table that shares t's
// slots, kept even where at finds no slot free in it.
func (k *records) mark(t *table, at uint64) {
	marks := t.marks

	var slot *atomic.Uint64

	if marks != nil {
		var marked bool

		if slot, marked = probeMark(marks, at); marked {
			return
		}
	}

	if slot == nil || 2*(t.marked+1) > len(marks) {
		n := max(keptSlots, 2*len(marks))
		size := allocated(int(unsafe.Sizeof(*t))) + allocated(n*8)

		if k.spent+int64(size) > keptBudget {
			k.full.Store(true)

			return
		}

		marks = make([]atomic.Uint64, n)

		for i := range t.marks {
			if old := t.marks[i].Load(); old != 0 {
				if free, _ := probeMark(marks, old); free != nil {
					free.Store(old)
				} else {
					return
				}
			}
		}

		k.spent += int64(size)
		t = &table{seed: t.seed, slots: t.slots, marks: marks, count: t.count, marked: t.marked}
		k.table.Store(t)
		slot, _ = probeMark(marks, at)
	}

	if slot != nil {
		slot.Store(at | 1)
		t.marked++
	}
}

// lookup is find on a record that may be nil, for a position that derives.
func (r *record) lookup(open int) (verdict, bool) {
	if r == nil {
		return verdict{}, false
	}

	v, ok := r.find(open)

	return v, ok && v.decl >= 0
}
