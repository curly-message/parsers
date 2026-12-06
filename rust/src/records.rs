//! What a parser keeps of the messages it resolves often: where each opening
//! pair of a message closes and what each placeholder declares, which the
//! message's text settles alone, so that a later resolution of the same text
//! reads them from the record instead of scanning and parsing it again.
//!
//! One lookup in [`KEPT_EVERY`] a thread makes, at gaps drawn at random, is
//! a sight of its message, and a parser keeps nothing of its first
//! [`KEPT_AFTER`] sights, so one made for a few resolutions pays for no
//! record. After them a message is read whole and kept at its second sight:
//! a message is kept in proportion to how often it is resolved, whatever the
//! order messages arrive in, and one resolved once is hashed at most and
//! never read for a record. A sight is a tag in the [`Marks`], and the sights
//! are forgotten whenever [`SEEN_MOST`] were made, so a stream of new messages
//! does not come to be taken for ones seen before.
//!
//! A message is looked for in the levels of the table its place among the
//! marks names, and in none where it names none. A thread counts the lookups
//! that find nothing kept, less [`FOUND`] for each that finds a record, and
//! at [`MISSED`] looks up only the messages it sights, as it does in a parser
//! that has no marks yet.
//!
//! A record is paid for out of [`KEPT_BUDGET`] by the bytes it is counted as
//! holding, as the marks and each level of the table are, and once the
//! budget is spent the parser keeps nothing more:
//! nothing is ever let go, so a resolution borrows a record for as long as
//! it borrows the parser and takes no lock and no count to do it. A message
//! whose record would hold more than [`KEPT_RECORD`] is marked instead, by
//! the hash of its text alone, so that it is not read for a record again,
//! and one longer than [`KEPT_LENGTH`] is not looked up.
//!
//! A lookup writes to nothing the parser's threads share: the marks and the
//! table are read without a lock, and what paces the lookups and the sights
//! is each thread's own. A sight takes the lock of the one admission in
//! progress, where it is free, and writes a mark or a record; the
//! admission that finds the budget spent writes one flag, and no sight takes
//! the lock after it.

use std::cell::Cell;
use std::hash::{BuildHasher, RandomState};
use std::ops::{Deref, DerefMut};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};

use crate::scan::{Scanner, Settled};
use crate::syntax::{self, Name};

/// The bytes a parser's records, the table that finds them and the marks
/// are counted as holding, at most: what the 10 000 typical messages a
/// parser has room for are counted as, with a fifth more.
pub(crate) const KEPT_BUDGET: usize = 4 << 20;

/// The bytes one record is counted as holding, at most.
pub(crate) const KEPT_RECORD: usize = 1 << 12;

/// The longest message looked up, in bytes.
pub(crate) const KEPT_LENGTH: usize = 1 << 13;

/// One lookup in this many is a sight of its message.
pub(crate) const KEPT_EVERY: u32 = 16;

/// The sights a parser keeps nothing of, before the first it marks.
pub(crate) const KEPT_AFTER: u32 = 16;

/// A thread whose lookups that found nothing kept outnumber, by this many,
/// [`FOUND`] times those that found a record looks up only the messages it
/// sights.
pub(crate) const MISSED: u32 = 64;

/// The lookups that find nothing kept which one that finds a record is
/// worth: what a record spares a resolution is several times what a lookup
/// costs one, so a thread goes on looking its messages up for as long as
/// one in this many is found.
pub(crate) const FOUND: u32 = 8;

// The places of the marks, 16 bits each, and the sights marked before all
// are forgotten: few enough that a sight seldom takes the place of another
// before its message is sighted again.
const PLACES: usize = 1 << 16;
const SEEN_MOST: usize = PLACES / 16;
// The bits of a place that name the levels holding a text of it, in every
// place of a word: the bits above them are the tag of the text last sighted
// there.
const HELD: u64 = 0x001f_001f_001f_001f;
const TAG: u32 = 5;

// A slot of a level holds a chain of this many texts and no more, so no set
// of texts makes a lookup long.
const CHAIN: usize = 16;

// The table is levels of slots, each four times the one before, and a record
// stays in the level it was added to: a level is added where the newest
// holds half as many texts as slots, the last holds every text after that,
// and none is ever replaced, so a reader holds no table another thread lets
// go of. What a level holds is a count, whatever the hashes are.
const LEVELS: usize = 5;
const FIRST: usize = 64;

/// What an allocation of `bytes` is counted as holding: no less than an
/// allocator sets aside for it, with its own bookkeeping, where its size
/// classes stand a quarter apart at most and it keeps 32 bytes or fewer
/// beside a small one, as the system allocators and the common replacements
/// do.
fn allocated(bytes: usize) -> usize {
    if bytes == 0 {
        return 0;
    }

    bytes.saturating_add((bytes / 4).max(32))
}

/// What a message's text settles for every resolution of it, read once,
/// whole, and never written again: the text, and in one run of cells its
/// openings, what each placeholder declares and the options of each, so that
/// a resolution reads a record from two allocations, each from its start.
pub(crate) struct Record {
    // The message's text, and after it each name an escape sequence makes
    // differ from the span that spells it.
    store: Box<str>,
    // An opening is a cell: where it stands, where the placeholder opening
    // there ends, the cell its declaration starts at, and whether it names a
    // key and states a default. A declaration is two: the spans of its key
    // and of its modifier, then where its options start, how many they are,
    // and the span of its default. An option is one: the spans of its key
    // and of its value. A name's span is the store's, every other the
    // message's.
    cells: Box<[Settled]>,
    text: u16,
    openings: u16,
}

const NAMES_KEY: u16 = 1;
const STATES_DEFAULT: u16 = 2;

/// What a placeholder declares, as a record holds it.
pub(crate) struct Declared<'r> {
    pub(crate) key: Option<&'r str>,
    pub(crate) modifier: &'r str,
    pub(crate) options: Options<'r>,
    pub(crate) inline_default: Option<(usize, usize)>,
}

/// The options of a placeholder, as a record holds them.
#[derive(Clone, Copy)]
pub(crate) struct Options<'r> {
    record: &'r Record,
    from: u16,
    count: u16,
}

impl<'r> Options<'r> {
    pub(crate) fn len(self) -> usize {
        usize::from(self.count)
    }

    fn cells(self) -> &'r [Settled] {
        let from = usize::from(self.from);

        self.record
            .cells
            .get(from..from.saturating_add(self.len()))
            .unwrap_or_default()
    }

    /// The keys of the options, escapes removed, in source order.
    pub(crate) fn keys(self) -> impl Iterator<Item = &'r str> {
        let record = self.record;

        self.cells()
            .iter()
            .map(|Settled([start, end, ..])| record.name(*start, *end))
    }

    /// The key of the option at `at`, escapes removed.
    pub(crate) fn key(self, at: usize) -> Option<&'r str> {
        let Settled([start, end, ..]) = self.cells().get(at)?;

        Some(self.record.name(*start, *end))
    }

    /// The span of the message that is the value of the option at `at`.
    pub(crate) fn value(self, at: usize) -> Option<(usize, usize)> {
        let Settled([.., start, end]) = self.cells().get(at)?;

        Some((usize::from(*start), usize::from(*end)))
    }
}

impl Record {
    fn is(&self, text: &str) -> bool {
        self.store.as_bytes().get(..usize::from(self.text)) == Some(text.as_bytes())
    }

    fn name(&self, start: u16, end: u16) -> &str {
        self.store
            .get(usize::from(start)..usize::from(end))
            .unwrap_or_default()
    }

    /// Every opening pair of the message, in the order they stand.
    pub(crate) fn openings(&self) -> &[Settled] {
        self.cells
            .get(..usize::from(self.openings))
            .unwrap_or_default()
    }

    /// What the placeholder at `opening`, one of the record's, declares.
    pub(crate) fn declared(&self, opening: Settled) -> Option<Declared<'_>> {
        let [_, close, head, flags] = opening.0;

        if close == 0 {
            return None;
        }

        let head = usize::from(head);
        let [key_start, key_end, modifier_start, modifier_end] = self.cells.get(head)?.0;
        let [from, count, default_start, default_end] = self.cells.get(head.checked_add(1)?)?.0;

        Some(Declared {
            key: (flags & NAMES_KEY != 0).then(|| self.name(key_start, key_end)),
            modifier: self.name(modifier_start, modifier_end),
            options: Options {
                record: self,
                from,
                count,
            },
            inline_default: (flags & STATES_DEFAULT != 0)
                .then_some((usize::from(default_start), usize::from(default_end))),
        })
    }
}

// Reads everything a walk of `text` can ask of it, and returns the record
// with the bytes it is counted as holding, or nothing where it would hold
// more than one record may. What the scan settled is weighed before any
// placeholder is read, so a text of many openings is not read for a record
// it cannot have.
fn read(text: &str) -> Option<(Record, usize)> {
    let scan = Scanner::new(text);
    let settled = scan.settled();
    let derived = settled.iter().filter(|(_, close)| close.is_some()).count();
    let size = |store: usize, cells: usize| {
        allocated(size_of::<Entry>())
            .saturating_add(allocated(store))
            .saturating_add(allocated(cells.saturating_mul(size_of::<Settled>())))
    };
    let heads = settled.len();
    let options = heads.saturating_add(derived.saturating_mul(2));

    if size(text.len(), options) > KEPT_RECORD {
        return None;
    }

    let mut store = String::from(text);
    // A name as the store spells it: its span of the message, or its text
    // written after the message.
    let name = |store: &mut String, name: &Name| -> Option<(u16, u16)> {
        let (start, end) = match name {
            Name::Span(start, end) => (*start, *end),
            Name::Unescaped(name) => {
                let start = store.len();

                store.push_str(name);

                (start, store.len())
            }
        };

        Some((u16::try_from(start).ok()?, u16::try_from(end).ok()?))
    };
    let span = |(start, end): (usize, usize)| -> Option<(u16, u16)> {
        Some((u16::try_from(start).ok()?, u16::try_from(end).ok()?))
    };
    let mut openings = Vec::with_capacity(heads);
    let mut declarations = Vec::with_capacity(derived.saturating_mul(2));
    let mut segments = Vec::new();

    for (at, close) in settled {
        let at = u16::try_from(at).ok()?;
        let Some(close) = close else {
            openings.push(Settled([at, 0, 0, 0]));

            continue;
        };
        let placeholder = syntax::placeholder(&scan, usize::from(at), close, Name::of);
        let head = u16::try_from(heads.checked_add(declarations.len())?).ok()?;
        let mut flags = 0;
        let (key_start, key_end) = match &placeholder.key {
            Some(key) => {
                flags |= NAMES_KEY;

                name(&mut store, key)?
            }
            None => (0, 0),
        };
        let (modifier_start, modifier_end) = name(&mut store, &placeholder.modifier)?;
        let (default_start, default_end) = match placeholder.inline_default {
            Some(default) => {
                flags |= STATES_DEFAULT;

                span(default)?
            }
            None => (0, 0),
        };
        let from = u16::try_from(options.checked_add(segments.len())?).ok()?;
        let count = u16::try_from(placeholder.options.len()).ok()?;

        for option in &placeholder.options {
            let (key_start, key_end) = name(&mut store, &option.key)?;
            let (value_start, value_end) = span(option.value)?;

            segments.push(Settled([key_start, key_end, value_start, value_end]));
        }

        if size(store.len(), options.saturating_add(segments.len())) > KEPT_RECORD {
            return None;
        }

        openings.push(Settled([at, u16::try_from(close).ok()?, head, flags]));
        declarations.push(Settled([key_start, key_end, modifier_start, modifier_end]));
        declarations.push(Settled([from, count, default_start, default_end]));
    }

    let mut cells = Vec::with_capacity(options.saturating_add(segments.len()));

    cells.extend(openings);
    cells.extend(declarations);
    cells.extend(segments);

    let record = Record {
        text: u16::try_from(text.len()).ok()?,
        openings: u16::try_from(heads).ok()?,
        store: store.into_boxed_str(),
        cells: cells.into_boxed_slice(),
    };
    let size = size(record.store.len(), record.cells.len());

    Some((record, size))
}

// An entry holds the hash of a text and its record, or the hash alone of a
// text that is marked: one whose hash is a mark's is looked up and read no
// more, which a collision does to a text that is not over the cap, and
// nothing else. After it stands the next text of its slot, each entry
// written once and never let go.
struct Entry {
    hash: u64,
    record: Option<Record>,
    next: Slot,
}

type Slot = OnceLock<Box<Entry>>;

enum Found<'r> {
    Kept(&'r Record),
    Marked,
    Nothing,
}

// 16 bits for each place a text's hash names: a bit for each level of the
// table that holds a text of that place, kept or marked, and a tag of the
// text last sighted there since the sights were forgotten, 10 bits of its
// hash, so that a message is not taken for another sighted at its place. A
// text is looked for in the levels its place names and no other, so a
// lookup of a message new to the parser reads its place and, most often,
// nothing else.
struct Marks {
    // A text is hashed under keys its author cannot predict, so none chooses
    // texts that land together; the table's chains bound a lookup whatever
    // they are, so the hash is a short one.
    keys: (u64, u64),
    words: Box<[AtomicU64]>,
}

fn fold(left: u64, right: u64) -> u64 {
    let product = u128::from(left).wrapping_mul(u128::from(right));

    (product as u64) ^ ((product >> 64) as u64)
}

impl Marks {
    fn new() -> Self {
        let state = RandomState::new();

        Self {
            keys: (state.hash_one(0_u8), state.hash_one(1_u8) | 1),
            words: (0..PLACES / 4).map(|_| AtomicU64::new(0)).collect(),
        }
    }

    fn hash(&self, text: &str) -> u64 {
        let bytes = text.as_bytes();
        let (words, rest) = bytes.as_chunks::<8>();
        // The length is folded before any byte is, so that no byte of a
        // text stands for a difference in length.
        let mut hash = fold(self.keys.0 ^ (bytes.len() as u64), self.keys.1);

        for word in words {
            hash = fold(hash ^ u64::from_le_bytes(*word), self.keys.1);
        }

        let last = match bytes.last_chunk::<8>() {
            Some(last) => u64::from_le_bytes(*last),
            None => rest
                .iter()
                .fold(0, |last, byte| (last << 8) | u64::from(*byte)),
        };

        fold(hash ^ last, self.keys.1)
    }

    // The bits above those that place a text in a level of the table.
    fn place(&self, hash: u64) -> (Option<&AtomicU64>, u32) {
        let at = (hash >> 32) as usize & (PLACES - 1);

        (self.words.get(at >> 2), ((at & 3) << 4) as u32)
    }

    // What says a text was sighted, of the bits of its hash that place it
    // nowhere: never zero, which says none was.
    fn tag(hash: u64) -> u64 {
        hash >> 53 | 1
    }

    fn read(&self, hash: u64) -> u64 {
        let (word, shift) = self.place(hash);

        word.map_or(0, |word| word.load(Ordering::Relaxed).wrapping_shr(shift))
    }

    // The levels that hold a text of the hash's place, a bit each.
    fn levels(&self, hash: u64) -> u64 {
        self.read(hash) & ((1 << LEVELS) - 1)
    }

    fn seen(&self, hash: u64) -> bool {
        self.read(hash) >> TAG & 0x7ff == Self::tag(hash)
    }

    // Marks the text as the one sighted at its place. The marks are written
    // by the one admission in progress.
    fn sight(&self, hash: u64) {
        let (word, shift) = self.place(hash);

        if let Some(word) = word {
            word.fetch_and(!(0xffe0_u64.wrapping_shl(shift)), Ordering::Relaxed);
            word.fetch_or(
                (Self::tag(hash) << TAG).wrapping_shl(shift),
                Ordering::Relaxed,
            );
        }
    }

    fn hold(&self, hash: u64, level: u32) {
        let (word, shift) = self.place(hash);

        if let Some(word) = word {
            word.fetch_or(
                1_u64.wrapping_shl(level).wrapping_shl(shift),
                Ordering::Relaxed,
            );
        }
    }

    fn forget(&self) {
        for word in &self.words {
            word.fetch_and(HELD, Ordering::Relaxed);
        }
    }
}

// What the one admission in progress holds.
#[derive(Clone, Copy, Default)]
struct Admitting {
    sighted: u32,
    // The sights marked since they were last forgotten.
    seen: usize,
    spent: usize,
    levels: usize,
    // The entries of the newest level.
    held: usize,
}

// Where an admission is taken up and left: a flag one admission holds at a
// time, and what the one before left. A lock of the standard library is
// allocated at its first use on some systems, which a parser's first sight
// would pay; this one is never waited for, so a flag is all it takes.
#[derive(Default)]
struct Admissions {
    busy: AtomicBool,
    sighted: AtomicU32,
    seen: AtomicUsize,
    spent: AtomicUsize,
    levels: AtomicUsize,
    held: AtomicUsize,
}

impl Admissions {
    fn try_lock(&self) -> Option<Admission<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()?;

        Some(Admission {
            left: self,
            state: Admitting {
                sighted: self.sighted.load(Ordering::Relaxed),
                seen: self.seen.load(Ordering::Relaxed),
                spent: self.spent.load(Ordering::Relaxed),
                levels: self.levels.load(Ordering::Relaxed),
                held: self.held.load(Ordering::Relaxed),
            },
        })
    }

    #[cfg(test)]
    fn lock(&self) -> Option<Admission<'_>> {
        loop {
            if let Some(admission) = self.try_lock() {
                return Some(admission);
            }

            std::thread::yield_now();
        }
    }
}

// The admission in progress, which leaves what it holds as it ends.
struct Admission<'a> {
    left: &'a Admissions,
    state: Admitting,
}

impl Deref for Admission<'_> {
    type Target = Admitting;

    fn deref(&self) -> &Admitting {
        &self.state
    }
}

impl DerefMut for Admission<'_> {
    fn deref_mut(&mut self) -> &mut Admitting {
        &mut self.state
    }
}

impl Drop for Admission<'_> {
    fn drop(&mut self) {
        let Admitting {
            sighted,
            seen,
            spent,
            levels,
            held,
        } = self.state;

        self.left.sighted.store(sighted, Ordering::Relaxed);
        self.left.seen.store(seen, Ordering::Relaxed);
        self.left.spent.store(spent, Ordering::Relaxed);
        self.left.levels.store(levels, Ordering::Relaxed);
        self.left.held.store(held, Ordering::Relaxed);
        self.left.busy.store(false, Ordering::Release);
    }
}

// What paces a thread's lookups and sights, across the parsers it resolves
// with: counters a resolution writes without sharing them. A thread that
// leaves a parser none of its messages were found in for one that keeps
// them passes over lookups there too, fewer than twice `KEPT_EVERY`, until
// the first message it sights is found.
struct Pace {
    // The lookups passed over before the next one is made.
    passing: Cell<u32>,
    // The lookups that found nothing kept, less `FOUND` for each that found
    // a record: `MISSED` at most.
    missed: Cell<u32>,
    // The lookups before the next sight, that one included.
    wait: Cell<u32>,
    draws: Cell<u64>,
}

thread_local! {
    static PACE: Pace = const {
        Pace {
            passing: Cell::new(0),
            missed: Cell::new(0),
            wait: Cell::new(0),
            draws: Cell::new(0),
        }
    };
}

impl Pace {
    // A gap of `mean` on average, from 1 to twice that less one: no message
    // is sighted for where it stands in a cycle. The draws are a
    // xorshift's, from a seed the standard library draws for the thread.
    fn gap(&self, mean: u32) -> u32 {
        let mut draw = self.draws.get();

        if draw == 0 {
            draw = RandomState::new().hash_one(0_u8) | 1;
        }

        draw ^= draw << 13;
        draw ^= draw >> 7;
        draw ^= draw << 17;
        self.draws.set(draw);

        let span = mean.saturating_mul(2).saturating_sub(1).max(1);
        let high = u32::try_from(draw >> 33).unwrap_or(0);

        high.checked_rem(span).unwrap_or(0).saturating_add(1)
    }
}

/// The records a parser keeps.
pub(crate) struct Records {
    marks: OnceLock<Marks>,
    levels: [OnceLock<Box<[Slot]>>; LEVELS],
    full: AtomicBool,
    admitting: Admissions,
    #[cfg(test)]
    probes: std::sync::atomic::AtomicUsize,
}

impl Records {
    pub(crate) fn new() -> Self {
        Self {
            marks: OnceLock::new(),
            levels: [const { OnceLock::new() }; LEVELS],
            full: AtomicBool::new(false),
            admitting: Admissions::default(),
            #[cfg(test)]
            probes: std::sync::atomic::AtomicUsize::new(0),
        }
    }

    /// The record kept for `text`, or one read now, or nothing.
    #[inline]
    pub(crate) fn of(&self, text: &str) -> Option<&Record> {
        PACE.try_with(|pace| {
            let passing = pace.passing.get();

            if passing > 0 {
                pace.passing.set(passing.saturating_sub(1));

                return None;
            }

            self.paced(pace, text)
        })
        .ok()
        .flatten()
    }

    // A lookup stands apart from the walk, whose frames a resolution that
    // host code starts holds on the stack, so that what it needs adds
    // nothing to them.
    #[inline(never)]
    fn paced(&self, pace: &Pace, text: &str) -> Option<&Record> {
        if text.len() > KEPT_LENGTH {
            return None;
        }

        let marks = self.marks.get();
        let hash = marks.map(|marks| marks.hash(text));

        if let (Some(marks), Some(hash)) = (marks, hash) {
            match self.find(marks.levels(hash), hash, text) {
                Found::Kept(record) => {
                    pace.missed.set(pace.missed.get().saturating_sub(FOUND));

                    return Some(record);
                }
                // What a mark spares is the reading of its message for a
                // record, at each of its sights.
                Found::Marked => return None,
                Found::Nothing => {}
            }

            pace.missed
                .set(pace.missed.get().saturating_add(1).min(MISSED));
        }

        let wait = match pace.wait.get() {
            0 => pace.gap(KEPT_EVERY),
            wait => wait,
        }
        .saturating_sub(1);

        // A thread that finds few of its messages kept resolves most of
        // them once: it is spared the lookups too, but for the one it
        // sights. So is one whose parser has kept nothing yet.
        let spared = marks.is_none() || pace.missed.get() >= MISSED;

        if wait > 0 {
            if spared {
                pace.passing.set(wait.saturating_sub(1));
                pace.wait.set(1);
            } else {
                pace.wait.set(wait);
            }

            return None;
        }

        if spared {
            // The gap is drawn at the sight, so that the next lookup made
            // is the next sight.
            pace.passing.set(pace.gap(KEPT_EVERY).saturating_sub(1));
            pace.wait.set(1);
        } else {
            pace.wait.set(0);
        }

        if self.full.load(Ordering::Relaxed) {
            return None;
        }

        self.sight(hash, text)
    }

    fn slot(slots: &[Slot], hash: u64) -> Option<&Slot> {
        // A level holds a power of two of slots, so the low bits of the hash
        // place a text in it, and those are within a `usize` wherever one is
        // narrower than the hash.
        slots.get(hash as usize & slots.len().wrapping_sub(1))
    }

    // The levels `named` has a bit for, the newest first: it holds more
    // records than all those before it. An entry is written once and never
    // let go, so the first free place of a text's chain ends its search of
    // a level.
    fn find(&self, named: u64, hash: u64, text: &str) -> Found<'_> {
        if named == 0 {
            return Found::Nothing;
        }

        for (level, slots) in self.levels.iter().enumerate().rev() {
            if named.wrapping_shr(level as u32) & 1 == 0 {
                continue;
            }

            let Some(slots) = slots.get() else {
                continue;
            };

            let mut slot = Self::slot(slots, hash);

            for _ in 0..CHAIN {
                #[cfg(test)]
                self.probes.fetch_add(1, Ordering::Relaxed);

                let Some(entry) = slot.and_then(OnceLock::get) else {
                    break;
                };

                if entry.hash == hash {
                    match &entry.record {
                        None => return Found::Marked,
                        Some(record) if record.is(text) => return Found::Kept(record),
                        Some(_) => {}
                    }
                }

                slot = Some(&entry.next);
            }
        }

        Found::Nothing
    }

    // The free place at the end of the chain of the text's slot, or nothing
    // where the chain holds all it may.
    fn vacant(slots: &[Slot], hash: u64) -> Option<&Slot> {
        let mut slot = Self::slot(slots, hash)?;

        for _ in 0..CHAIN {
            match slot.get() {
                Some(entry) => slot = &entry.next,
                None => return Some(slot),
            }
        }

        None
    }

    // Marks `text` as sighted, or, sighted before, reads it and keeps what it
    // read where the budget holds it. One admission runs at a time; a
    // resolution that finds one in progress marks and keeps nothing.
    #[inline(never)]
    fn sight(&self, hash: Option<u64>, text: &str) -> Option<&Record> {
        let mut admitting = self.admitting.try_lock()?;

        if admitting.sighted < KEPT_AFTER {
            admitting.sighted = admitting.sighted.saturating_add(1);

            return None;
        }

        let marks = match self.marks.get() {
            Some(marks) => marks,
            None => {
                let cost = allocated(PLACES.saturating_mul(2));

                admitting.spent = admitting.spent.saturating_add(cost);

                self.marks.get_or_init(Marks::new)
            }
        };
        let hash = hash.unwrap_or_else(|| marks.hash(text));

        // Another thread may have kept the text since it was looked up.
        match self.find(marks.levels(hash), hash, text) {
            Found::Kept(record) => return Some(record),
            Found::Marked => return None,
            Found::Nothing => {}
        }

        if !marks.seen(hash) {
            marks.sight(hash);
            admitting.seen = admitting.seen.saturating_add(1);

            if admitting.seen > SEEN_MOST {
                marks.forget();
                admitting.seen = 0;
            }

            return None;
        }

        let newest = admitting
            .levels
            .checked_sub(1)
            .and_then(|level| self.levels.get(level))
            .and_then(OnceLock::get);
        // The level the text adds, where the newest holds half as many
        // texts as slots and is not the last.
        let added = self.levels.get(admitting.levels).filter(|_| {
            newest.is_none_or(|slots| {
                admitting.held.saturating_add(1).saturating_mul(2) > slots.len()
            })
        });
        // A text whose chain holds all it may is neither read nor kept, and
        // costs the texts after it nothing.
        let free = match added {
            Some(_) => None,
            None => Some(Self::vacant(newest?, hash)?),
        };
        // A mark is paid for as the entry it is.
        let (record, size) = match read(text) {
            Some((record, size)) => (Some(record), size),
            None => (None, allocated(size_of::<Entry>())),
        };
        let length = FIRST.checked_shl(u32::try_from(admitting.levels).ok()?.saturating_mul(2))?;
        // The level a record adds is paid for with it.
        let cost = match added {
            Some(_) => allocated(length.saturating_mul(size_of::<Slot>())),
            None => 0,
        };

        if admitting.spent.saturating_add(cost).saturating_add(size) > KEPT_BUDGET {
            self.full.store(true, Ordering::Relaxed);

            return None;
        }

        let slot = match (added, free) {
            (Some(level), _) => {
                let slots = level.get_or_init(|| (0..length).map(|_| Slot::new()).collect());

                admitting.spent = admitting.spent.saturating_add(cost);
                admitting.levels = admitting.levels.saturating_add(1);
                admitting.held = 0;

                Self::slot(slots, hash)?
            }
            (None, free) => free?,
        };
        let level = u32::try_from(admitting.levels.saturating_sub(1)).ok()?;
        let entry = Box::new(Entry {
            hash,
            record,
            next: Slot::new(),
        });

        slot.set(entry).ok()?;
        marks.hold(hash, level);
        admitting.spent = admitting.spent.saturating_add(size);
        admitting.held = admitting.held.saturating_add(1);

        slot.get().and_then(|entry| entry.record.as_ref())
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        clippy::arithmetic_side_effects
    )]

    use std::collections::hash_map::Entry as Placed;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::Ordering;

    use super::Declared;
    use super::{
        CHAIN, Entry, FIRST, FOUND, KEPT_AFTER, KEPT_BUDGET, KEPT_EVERY, KEPT_LENGTH, LEVELS,
        MISSED, Marks, PACE, PLACES, Records, SEEN_MOST, Slot, allocated, read,
    };
    use crate::scan::Scanner;
    use crate::syntax::{self, Name, Placeholder};

    const HOT: &str = "{{gender; male:He; female:She; default:They}} replied.";

    // What paces the lookups is the thread's, so each test starts a thread
    // that has made none.
    fn alone<T: Send>(run: impl FnOnce() -> T + Send) -> T {
        std::thread::scope(|scope| scope.spawn(run).join().unwrap())
    }

    // The longest gap between two sights.
    const GAP: u32 = 2 * KEPT_EVERY - 1;

    // The most lookups of one text, by a thread that looks nothing else up,
    // before a parser new to it keeps the text: the sights it keeps nothing
    // of, the one that marks the text and the one that reads it.
    const SURE: u32 = (KEPT_AFTER + 2) * GAP;

    fn keep(records: &Records, text: &str) {
        for _ in 0..SURE {
            records.of(text);
        }
    }

    fn passing() -> u32 {
        PACE.with(|pace| pace.passing.get())
    }

    fn state(records: &Records) -> (usize, usize, usize) {
        let admitting = records.admitting.lock().unwrap();

        (admitting.spent, admitting.held, admitting.levels)
    }

    fn numbered(index: usize) -> String {
        format!("{{{{name}}}} is number {index} of a long line")
    }

    // A parser with its budget spent, and `HOT` kept.
    fn spent() -> Records {
        let records = Records::new();

        keep(&records, HOT);

        for index in 0..100_000 {
            let text = numbered(index);

            for _ in 0..3 * GAP {
                if records.of(&text).is_some() || records.full.load(Ordering::Relaxed) {
                    break;
                }
            }

            if records.full.load(Ordering::Relaxed) {
                break;
            }
        }

        assert!(records.full.load(Ordering::Relaxed));

        while records.of(HOT).is_none() {}

        records
    }

    #[test]
    fn nothing_is_kept_of_the_first_sights() {
        alone(|| {
            let records = Records::new();

            let sighted = || records.admitting.lock().unwrap().sighted;

            // The thread's first lookup draws its first gap.
            assert!(records.of(HOT).is_none());

            while sighted() < KEPT_AFTER {
                let (before, looked) = (sighted(), passing() == 0);

                assert!(records.of(HOT).is_none());
                // A parser that has kept nothing is looked up at a sight
                // and at no other resolution.
                assert_eq!(sighted() - before, u32::from(looked));
            }

            assert!(records.marks.get().is_none());
            assert!(records.levels[0].get().is_none());
            assert_eq!(state(&records), (0, 0, 0));
        });
    }

    #[test]
    fn a_message_sighted_twice_is_kept_and_found() {
        alone(|| {
            let records = Records::new();
            let first = (1..=SURE).find(|_| records.of(HOT).is_some()).unwrap();

            assert!(first >= KEPT_AFTER + 2, "{first}");

            let record = records.of(HOT).unwrap();

            for _ in 0..1_000 {
                assert!(std::ptr::eq(record, records.of(HOT).unwrap()));
            }

            assert!(record.is(HOT));
            assert_eq!(record.openings().len(), 1);
            assert_eq!(record.cells.len(), 5);
            assert_eq!(state(&records).1, 1);
        });
    }

    #[test]
    fn a_message_sighted_once_is_not_read() {
        alone(|| {
            let records = Records::new();

            keep(&records, HOT);

            let marks = records.marks.get().unwrap();
            // Two messages may stand at one place of the marks, and the
            // second sighted there is then read.
            let mut shared = 0;

            for index in 0..600 {
                let text = numbered(index);
                let sighted = marks.seen(marks.hash(&text));
                let record = records.of(&text);

                assert!(sighted || record.is_none());
                shared += usize::from(record.is_some());
            }

            assert_eq!(state(&records).1, 1 + shared);
        });
    }

    #[test]
    fn a_record_past_its_bound_is_marked_and_not_read_again() {
        alone(|| {
            let records = Records::new();
            let text = "{{a}}".repeat(1_500);

            assert!(text.len() <= KEPT_LENGTH);
            assert!(read(&text).is_none());

            for _ in 0..2 * SURE {
                assert!(records.of(&text).is_none());
            }

            // The mark is paid for as an entry of the level it added.
            assert_eq!(
                state(&records),
                (
                    allocated(2 * PLACES)
                        + allocated(FIRST * size_of::<Slot>())
                        + allocated(size_of::<Entry>()),
                    1,
                    1
                )
            );
        });
    }

    #[test]
    fn a_message_past_the_longest_looked_up_is_passed_by() {
        alone(|| {
            let records = Records::new();
            let text = "a".repeat(KEPT_LENGTH + 1);
            let paced = || {
                let sighted = records.admitting.lock().unwrap().sighted;

                PACE.with(|pace| pace.wait.get()) != 0 || sighted != 0
            };

            for _ in 0..1_000 {
                assert!(records.of(&text).is_none());
            }

            assert!(!paced());
            assert!(records.of(&"a".repeat(KEPT_LENGTH)).is_none());
            assert!(paced());
        });
    }

    #[test]
    fn the_budget_is_never_passed_and_nothing_is_kept_once_it_is_spent() {
        alone(|| {
            let records = spent();
            let before = state(&records);

            assert!(before.0 <= KEPT_BUDGET);
            assert!(before.0 > KEPT_BUDGET / 2);

            for index in 0..10_000 {
                assert!(records.of("{{new}} to the parser").is_none());
                assert!(
                    records
                        .of(&format!("{{{{new}}}} {}", index % 100))
                        .is_none()
                );
            }

            while passing() > 0 {
                records.of(HOT);
            }

            assert!(records.of(HOT).is_some());
            assert_eq!(state(&records), before);
        });
    }

    // Sights `text` until the parser keeps it, as a thread that drew every
    // gap at one would: the sight that marks it, the one that reads it, and
    // one more where the marks were forgotten between the two.
    fn admit(records: &Records, text: &str) -> bool {
        (0..3).any(|_| records.sight(None, text).is_some())
    }

    #[test]
    fn what_the_table_holds_is_a_count_whatever_the_hashes_are() {
        let records = Records::new();

        for _ in 0..KEPT_AFTER {
            assert!(records.sight(None, HOT).is_none());
        }

        let mut counted = allocated(2 * PLACES);
        let mut levels = 0;
        let mut held = 0;

        for index in 0..12_000 {
            let text = numbered(index);

            assert!(admit(&records, &text), "{index}");

            // A level is added where the newest holds half as many texts
            // as slots, and the last holds every text after that.
            if levels < LEVELS && (levels == 0 || 2 * (held + 1) > FIRST << (2 * (levels - 1))) {
                counted += allocated((FIRST << (2 * levels)) * size_of::<Slot>());
                levels += 1;
                held = 0;
            }

            held += 1;
            counted += read(&text).unwrap().1;

            assert_eq!(state(&records), (counted, held, levels), "{index}");
        }

        assert_eq!(levels, LEVELS);
        assert!(!records.full.load(Ordering::Relaxed));
        assert!((0..12_000).all(|index| records.sight(None, &numbered(index)).is_some()));
    }

    #[test]
    fn a_text_whose_chain_is_full_is_not_kept_and_costs_the_others_nothing() {
        let records = Records::new();

        for _ in 0..=KEPT_AFTER {
            records.sight(None, HOT);
        }

        // Hashes that share a slot of every level and no place of the marks.
        let hash = |index: usize| (index as u64 + 1) << 32 | 5;
        let sight = |index: usize| {
            let text = numbered(index);

            (0..2).any(|_| records.sight(Some(hash(index)), &text).is_some())
        };

        for index in 0..CHAIN {
            assert!(sight(index), "{index}");
        }

        let before = state(&records);

        assert_eq!((before.1, before.2), (CHAIN, 1));
        assert!(!sight(CHAIN));
        assert_eq!(state(&records), before);
        assert!(!records.full.load(Ordering::Relaxed));

        // A text of another slot is kept as before.
        let other = numbered(CHAIN + 1);
        let elsewhere = (CHAIN as u64 + 2) << 32 | 6;

        assert!((0..2).any(|_| records.sight(Some(elsewhere), &other).is_some()));
        assert!((0..CHAIN).all(sight));
    }

    #[test]
    fn a_new_message_among_kept_ones_is_looked_for_in_no_level_its_place_does_not_name() {
        alone(|| {
            let records = spent();
            let probes = || records.probes.load(Ordering::Relaxed);
            let start = probes();

            assert!(records.of(HOT).is_some());

            let found = probes() - start;
            let start = probes();

            for index in 0..10_000 {
                assert!(records.of(HOT).is_some());
                assert!(records.of(&format!("{{{{a}}}} {index}")).is_none());
                // One message in two is found, so every one is looked up.
                assert_eq!(passing(), 0);
            }

            // The parser holds levels of records, and a message new to it
            // is looked for in under one slot on average.
            assert!(state(&records).2 > 3);
            assert!(probes() - start < 10_000 * found + 10_000);
        });
    }

    #[test]
    fn a_thread_that_finds_few_messages_kept_looks_up_those_it_sights() {
        alone(|| {
            let records = spent();
            let mut lookups = 0;

            for index in 0..100 * MISSED {
                if passing() == 0 {
                    lookups += 1;
                }

                assert!(records.of(&format!("{{{{a}}}} {index}")).is_none());

                // Past the first misses, the one lookup of a gap is its
                // sight: the next one made is a sight too.
                if index > MISSED + GAP {
                    assert_eq!(PACE.with(|pace| pace.wait.get()), 1);
                }
            }

            // The first misses, then one lookup a gap.
            assert!(lookups >= 100 * MISSED / GAP, "{lookups}");
            assert!(lookups < MISSED + GAP + 100 * MISSED / 4, "{lookups}");

            // A record found is worth `FOUND` lookups that find nothing.
            while records.of(HOT).is_none() {}

            for index in 0..FOUND {
                assert_eq!(passing(), 0);
                records.of(&format!("{{{{b}}}} {index}"));
            }

            // One found in `FOUND` keeps every message looked up.
            while records.of(HOT).is_none() {}

            for index in 0..100 * FOUND {
                if index % FOUND == 0 {
                    assert!(records.of(HOT).is_some());
                } else {
                    records.of(&format!("{{{{c}}}} {index}"));
                }

                assert_eq!(passing(), 0);
            }
        });
    }

    #[test]
    fn threads_keeping_at_once_keep_each_message_once() {
        let records = Records::new();
        let texts: Vec<String> = (0..64).map(|index| format!("{{{{a}}}} {index}")).collect();

        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    for _ in 0..2_000 {
                        for text in &texts {
                            if let Some(record) = records.of(text) {
                                assert!(record.is(text.as_str()));
                            }
                        }
                    }
                });
            }
        });

        let kept: Vec<_> = alone(|| texts.iter().filter_map(|text| records.of(text)).collect());
        let held: usize = records
            .levels
            .iter()
            .filter_map(|level| level.get())
            .flat_map(|slots| slots.iter())
            .filter(|slot| slot.get().is_some())
            .count();

        assert!(kept.len() > texts.len() / 2, "{}", kept.len());
        assert!(held <= texts.len(), "{held}");
    }

    #[test]
    fn a_message_sighted_where_another_was_is_not_read() {
        let records = Records::new();

        for _ in 0..=KEPT_AFTER {
            assert!(records.sight(None, HOT).is_none());
        }

        let marks = records.marks.get().unwrap();
        let place = |text: &str| marks.hash(text) >> 32 & (PLACES as u64 - 1);
        // Two messages at one place of the marks.
        let mut placed: HashMap<u64, String> = HashMap::new();
        let (first, second) = (0..)
            .map(numbered)
            .find_map(|text| match placed.entry(place(&text)) {
                Placed::Occupied(other) => {
                    let tags = [other.get(), &text].map(|text| Marks::tag(marks.hash(text)));

                    (tags[0] != tags[1]).then(|| (other.get().clone(), text))
                }
                Placed::Vacant(vacant) => {
                    vacant.insert(text);
                    None
                }
            })
            .unwrap();
        let sight = |text: &str| records.sight(Some(marks.hash(text)), text).is_some();

        assert!(!sight(&first));
        assert!(!sight(&second));
        assert_eq!(state(&records).1, 0);

        // The place holds the sight of the second now.
        assert!(!sight(&first));
        assert!(sight(&first));
        assert!(!sight(&second));
        assert!(sight(&second));
        assert_eq!(state(&records).1, 2);
    }

    #[test]
    fn the_sights_are_forgotten_and_what_is_kept_is_not() {
        let marks = Marks::new();
        let hash = marks.hash(HOT);

        marks.sight(hash);
        marks.hold(hash, 3);
        assert!(marks.seen(hash));
        assert_eq!(marks.levels(hash), 1 << 3);

        marks.forget();
        assert!(!marks.seen(hash));
        assert_eq!(marks.levels(hash), 1 << 3);

        alone(|| {
            let records = Records::new();

            keep(&records, HOT);

            for index in 0..4 * SEEN_MOST * KEPT_EVERY as usize {
                records.of(&numbered(index));
            }

            assert!(records.admitting.lock().unwrap().seen <= SEEN_MOST);

            while passing() > 0 {
                records.of(HOT);
            }

            assert!(records.of(HOT).is_some());
        });
    }

    #[test]
    fn texts_that_differ_anywhere_are_hashed_apart() {
        let marks = Marks::new();
        let mut texts = vec![String::new()];

        for length in 1..40 {
            for at in 0..length {
                let mut text = "a".repeat(length);

                text.replace_range(at..=at, "b");
                texts.push(text);
            }

            texts.push("a".repeat(length));
        }

        let hashes: HashSet<u64> = texts.iter().map(|text| marks.hash(text)).collect();

        assert_eq!(hashes.len(), texts.len());
    }

    const ALPHABET: [&str; 21] = [
        "{",
        "}",
        ";",
        ":",
        "\\",
        " ",
        "x",
        "\u{e9}",
        "\u{2028}",
        "{{",
        "}}",
        "{{x",
        "{{xx",
        ":x",
        ":xx",
        ":xxx",
        ":\u{e9}",
        ":default",
        "; x:",
        "; default:",
        "default",
    ];

    fn describe(text: &str, placeholder: &Placeholder) -> String {
        let options: Vec<_> = placeholder
            .options
            .iter()
            .map(|option| (option.key.read(text), option.value))
            .collect();

        format!(
            "{:?} {:?} {options:?} {:?}",
            placeholder.key.as_ref().map(|key| key.read(text)),
            placeholder.modifier.read(text),
            placeholder.inline_default,
        )
    }

    fn held(declared: &Declared<'_>) -> String {
        let options = declared.options;
        let options: Vec<_> = (0..options.len())
            .map(|at| (options.key(at).unwrap(), options.value(at).unwrap()))
            .collect();

        assert!(declared.options.key(options.len()).is_none());
        assert!(declared.options.value(options.len()).is_none());

        format!(
            "{:?} {:?} {options:?} {:?}",
            declared.key, declared.modifier, declared.inline_default,
        )
    }

    // Every placeholder a walk can ask `scan` about: those of the message,
    // then those of each span one of them holds.
    fn placeholders(scan: &Scanner<'_>, from: usize, to: usize, found: &mut Vec<(usize, usize)>) {
        let mut at = from;

        while let Some((open, close)) = scan.next(at, to) {
            found.push((open, close));
            placeholders(scan, open + 2, close - 2, found);
            at = close;
        }
    }

    #[test]
    fn a_record_answers_as_the_scan_and_the_reading_it_was_made_from() {
        let mut draw = 0x9e37_79b9_7f4a_7c15_u64;
        let mut below = |bound: usize| {
            draw ^= draw << 13;
            draw ^= draw >> 7;
            draw ^= draw << 17;
            (draw % bound as u64) as usize
        };
        let mut derived = 0;

        for _ in 0..20_000 {
            let text: String = (0..below(24)).map(|_| ALPHABET[below(21)]).collect();
            let (record, _) = read(&text).unwrap();
            let fresh = Scanner::new(&text);
            let kept = Scanner::kept(&text, &record);
            let mut expected = Vec::new();
            let mut found = Vec::new();

            placeholders(&fresh, 0, text.len(), &mut expected);
            placeholders(&kept, 0, text.len(), &mut found);
            assert_eq!(found, expected, "{text:?}");

            for (open, close) in expected {
                assert_eq!(
                    held(&kept.declared(open).unwrap()),
                    describe(&text, &syntax::placeholder(&fresh, open, close, Name::of)),
                    "{text:?} at {open}"
                );
                assert!(fresh.declared(open).is_none());
                derived += 1;
            }
        }

        assert!(derived > 2_000, "{derived}");
    }
}
