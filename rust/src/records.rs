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
//! holding, and once the budget is spent the parser keeps nothing more:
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
use crate::syntax::{self, Name, Placeholder, Segment};

/// The bytes a parser's records are counted as holding, at most.
pub(crate) const KEPT_BUDGET: usize = 1 << 20;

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
const PLACES: usize = 1 << 15;
const SEEN_MOST: usize = PLACES / 16;
// The bits of a place that name the levels holding a text of it, in every
// place of a word: the bits above them are the tag of the text last sighted
// there.
const HELD: u64 = 0x001f_001f_001f_001f;
const TAG: u32 = 5;

// A text is looked for in this many slots of a level and no further, so no
// set of texts makes a lookup long.
const PROBE: usize = 16;

// The table is levels of slots, each four times the one before, and a record
// stays in the level it was added to: a level is added where the newest is
// half full or holds no free slot for a text, and none is ever replaced, so
// a reader holds no table another thread lets go of.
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
/// whole, and never written again.
pub(crate) struct Record {
    text: Box<str>,
    openings: Box<[Settled]>,
    declared: Box<[Placeholder]>,
}

impl Record {
    /// Every opening pair of the message, in the order they stand.
    pub(crate) fn openings(&self) -> &[Settled] {
        &self.openings
    }

    /// What each placeholder the message derives declares.
    pub(crate) fn declared(&self) -> &[Placeholder] {
        &self.declared
    }
}

// Reads everything a walk of `text` can ask of it, and returns the record
// with the bytes it is counted as holding, or nothing where it would hold
// more than one record may. What the scan settled is weighed before any
// placeholder is read, so a text of many openings is not read for a record
// it cannot have.
fn read(text: &str) -> Option<(Box<Record>, usize)> {
    let scan = Scanner::new(text);
    let settled = scan.settled();
    let derived = settled.iter().filter(|(_, close)| close.is_some()).count();
    let mut size = allocated(size_of::<Record>())
        .saturating_add(allocated(text.len()))
        .saturating_add(allocated(
            settled.len().saturating_mul(size_of::<Settled>()),
        ))
        .saturating_add(allocated(derived.saturating_mul(size_of::<Placeholder>())));

    if size > KEPT_RECORD {
        return None;
    }

    let mut openings = Vec::with_capacity(settled.len());
    let mut declared = Vec::with_capacity(derived);

    for (at, close) in settled {
        openings.push(Settled {
            at: u32::try_from(at).ok()?,
            close: u32::try_from(close.unwrap_or(0)).ok()?,
            declared: u32::try_from(declared.len()).ok()?,
        });

        let Some(close) = close else {
            continue;
        };
        let mut placeholder = syntax::placeholder(&scan, at, close, Name::of);

        placeholder.options.shrink_to_fit();

        let options = placeholder
            .options
            .capacity()
            .saturating_mul(size_of::<Segment>());
        let names = placeholder
            .options
            .iter()
            .map(|option| &option.key)
            .chain(&placeholder.key)
            .chain([&placeholder.modifier])
            .map(|name| allocated(name.capacity()))
            .fold(0, usize::saturating_add);

        size = size
            .saturating_add(allocated(options))
            .saturating_add(names);

        if size > KEPT_RECORD {
            return None;
        }

        declared.push(placeholder);
    }

    let record = Record {
        text: Box::from(text),
        openings: openings.into_boxed_slice(),
        declared: declared.into_boxed_slice(),
    };

    Some((Box::new(record), size))
}

// A slot holds the hash of a text and its record, or the hash alone of a
// text that is marked: one whose hash is a mark's is looked up and read no
// more, which a collision does to a text that is not over the cap, and
// nothing else.
struct Entry {
    hash: u64,
    record: Option<Box<Record>>,
}

type Slot = OnceLock<Entry>;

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
    // texts that land together; the table's probe bounds a lookup whatever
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

    fn slot(slots: &[Slot], hash: u64, probe: usize) -> Option<&Slot> {
        // A level holds a power of two of slots, so the low bits of the hash
        // place a text in it, and those are within a `usize` wherever one is
        // narrower than the hash.
        let at = (hash as usize).wrapping_add(probe) & slots.len().wrapping_sub(1);

        slots.get(at)
    }

    // The levels `named` has a bit for, the newest first: it holds more
    // records than all those before it. A slot is written once and never
    // emptied, so the first free one of a text's slots ends its search of a
    // level.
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

            for probe in 0..PROBE {
                #[cfg(test)]
                self.probes.fetch_add(1, Ordering::Relaxed);

                let Some(entry) = Self::slot(slots, hash, probe).and_then(OnceLock::get) else {
                    break;
                };

                if entry.hash != hash {
                    continue;
                }

                match &entry.record {
                    None => return Found::Marked,
                    Some(record) if *record.text == *text => return Found::Kept(record),
                    Some(_) => {}
                }
            }
        }

        Found::Nothing
    }

    fn vacant(slots: &[Slot], hash: u64) -> Option<&Slot> {
        (0..PROBE)
            .filter_map(|probe| Self::slot(slots, hash, probe))
            .find(|slot| slot.get().is_none())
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

        let (record, size) = match read(text) {
            Some((record, size)) => (Some(record), size),
            None => (None, 0),
        };
        let newest = admitting
            .levels
            .checked_sub(1)
            .and_then(|level| self.levels.get(level))
            .and_then(OnceLock::get);
        let free = newest
            .filter(|slots| admitting.held.saturating_add(1).saturating_mul(2) <= slots.len())
            .and_then(|slots| Self::vacant(slots, hash));
        let slot = match free {
            Some(slot) => {
                if admitting.spent.saturating_add(size) > KEPT_BUDGET {
                    self.full.store(true, Ordering::Relaxed);

                    return None;
                }

                slot
            }
            // The level a record adds is paid for with it.
            None => {
                let Some(level) = self.levels.get(admitting.levels) else {
                    self.full.store(true, Ordering::Relaxed);

                    return None;
                };
                let length =
                    FIRST.checked_shl(u32::try_from(admitting.levels).ok()?.saturating_mul(2))?;
                let cost = allocated(length.saturating_mul(size_of::<Slot>()));

                if admitting.spent.saturating_add(cost).saturating_add(size) > KEPT_BUDGET {
                    self.full.store(true, Ordering::Relaxed);

                    return None;
                }

                let slots = level.get_or_init(|| (0..length).map(|_| Slot::new()).collect());

                admitting.spent = admitting.spent.saturating_add(cost);
                admitting.levels = admitting.levels.saturating_add(1);
                admitting.held = 0;

                Self::vacant(slots, hash)?
            }
        };

        let level = u32::try_from(admitting.levels.saturating_sub(1)).ok()?;

        slot.set(Entry { hash, record }).ok()?;
        marks.hold(hash, level);
        admitting.spent = admitting.spent.saturating_add(size);
        admitting.held = admitting.held.saturating_add(1);

        slot.get().and_then(|entry| entry.record.as_deref())
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        clippy::arithmetic_side_effects
    )]

    use std::collections::hash_map::Entry;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::Ordering;

    use super::{
        FIRST, FOUND, KEPT_AFTER, KEPT_BUDGET, KEPT_EVERY, KEPT_LENGTH, MISSED, Marks, PACE,
        PLACES, Records, SEEN_MOST, Slot, allocated, read,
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

            assert_eq!(&*record.text, HOT);
            assert_eq!(record.openings().len(), 1);
            assert_eq!(record.declared().len(), 1);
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

            // The mark is paid for by its slot, which the level counted.
            assert_eq!(
                state(&records),
                (
                    allocated(2 * PLACES) + allocated(FIRST * size_of::<Slot>()),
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
                                assert_eq!(&*record.text, text.as_str());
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
                Entry::Occupied(other) => {
                    let tags = [other.get(), &text].map(|text| Marks::tag(marks.hash(text)));

                    (tags[0] != tags[1]).then(|| (other.get().clone(), text))
                }
                Entry::Vacant(vacant) => {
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
                    describe(&text, kept.declared(open).unwrap()),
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
