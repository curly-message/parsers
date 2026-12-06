package curly

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// keptSet is the family's set of messages that size what a parser keeps,
// ../tests/kept.json, a copy of spec's conformance/bench/kept.json.
const keptSet = "61a44c6587c7c484f1d332e609fb63d3cde97a56bb2989312b0f17c5d78ee15d"

// typicalCost is what keeping the set's typical messages charges a
// parser's budget, on every 64-bit Go this module supports: their records
// and every table that found them.
const typicalCost = 5863571

type keptMessages struct {
	Count    int
	Index    string
	Typical  []string
	Heaviest []string
}

func readKept(t *testing.T) keptMessages {
	t.Helper()

	raw, err := os.ReadFile("../tests/kept.json")
	if err != nil {
		t.Fatal(err)
	}

	if sum := sha256.Sum256(raw); hex.EncodeToString(sum[:]) != keptSet {
		t.Fatalf("tests/kept.json is not the set pinned: sha256 %x", sum)
	}

	var set keptMessages

	if err := json.Unmarshal(raw, &set); err != nil {
		t.Fatal(err)
	}

	return set
}

func (set keptMessages) typical() []string {
	out := make([]string, set.Count)

	for i := range out {
		out[i] = strings.ReplaceAll(set.Typical[i%len(set.Typical)], set.Index, strconv.Itoa(i))
	}

	return out
}

func TestBudgetIsTheTypicalCostAndAFifth(t *testing.T) {
	if ratio := float64(keptBudget) / typicalCost; ratio < 1.1 || ratio > 1.3 {
		t.Errorf("the budget is %.3f times the typical cost", ratio)
	}
}

// A parser keeps every typical message, past the draw, for no more than
// the pin.
func TestTypicalMessagesAreKept(t *testing.T) {
	if raceEnabled {
		t.Skip("the race detector holds memory of its own")
	}

	messages := readKept(t).typical()
	before := heldBytes()
	k := newRecords()

	for _, m := range messages {
		k.admit(m)
	}

	after := heldBytes()
	table := k.table.Load()

	for _, m := range messages {
		if r, _ := table.find(m); r == nil {
			t.Fatalf("%q not kept, %d bytes charged", m, k.spent)
		}
	}

	if k.spent > typicalCost || k.full.Load() {
		t.Errorf("charged %d, the pin %d, full %v", k.spent, typicalCost, k.full.Load())
	}

	if held := after - before; held > uint64(k.spent) {
		t.Errorf("holding %d bytes, charged %d", held, k.spent)
	}

	runtime.KeepAlive(k)
}

// A parser filled with messages of each heaviest shape, each as long as a
// record of it is kept, holds its budget and no more.
func TestHeaviestShapesStayWithinTheBudget(t *testing.T) {
	if raceEnabled {
		t.Skip("the race detector holds memory of its own")
	}

	set := readKept(t)

	for _, shape := range set.Heaviest {
		// heaviest is message i: the index, then shape as many times as
		// leaves its record within keptRecord.
		heaviest := func(i int) string {
			at := strconv.Itoa(i)
			lo, hi := 0, keptRecord

			for lo < hi {
				mid := (lo + hi + 1) / 2

				if r, size, _ := compile(at + strings.Repeat(shape, mid)); r != nil && size <= keptRecord {
					lo = mid
				} else {
					hi = mid - 1
				}
			}

			return at + strings.Repeat(shape, lo)
		}

		before := heldBytes()
		k := newRecords()
		count := 0

		for i := 0; !k.full.Load(); i++ {
			if r, _ := k.admit(heaviest(i)); r != nil {
				count++
			}
		}

		after := heldBytes()

		if count < keptBudget/(2*keptRecord) {
			t.Errorf("%q: only %d kept", shape, count)
		}

		if held := after - before; k.spent > keptBudget || held > uint64(k.spent) {
			t.Errorf("%q: %d kept, charged %d, holding %d", shape, count, k.spent, held)
		}

		runtime.KeepAlive(k)
	}
}
