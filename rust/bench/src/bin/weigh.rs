//! Writes the bytes a parser holds having kept the family's 10 000 typical
//! messages: what it asked of the allocator while it kept them and did not
//! give back. It stands apart from `curly-message-bench`, so that the
//! allocator that weighs is none the time rows run on.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects
)]
// Weighing what a parser holds takes a global allocator, and installing one
// takes an unsafe impl.
#![allow(unsafe_code)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::hint::black_box;
use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use curly_message_parser::{Context, Parser};

#[path = "../typical.rs"]
mod typical;

use typical::{keep, typical, typical_payload};

struct Weighing {
    on: AtomicBool,
    held: AtomicUsize,
}

// SAFETY: every call is forwarded to the system allocator unchanged; the
// counts are atomics, which allocate nothing.
unsafe impl GlobalAlloc for Weighing {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if self.on.load(Ordering::Relaxed) {
            self.held.fetch_add(layout.size(), Ordering::Relaxed);
        }
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if self.on.load(Ordering::Relaxed) {
            self.held.fetch_sub(layout.size(), Ordering::Relaxed);
        }
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if self.on.load(Ordering::Relaxed) {
            self.held.fetch_add(new_size, Ordering::Relaxed);
            self.held.fetch_sub(layout.size(), Ordering::Relaxed);
        }
        // SAFETY: the caller's contract is passed on as it is.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: Weighing = Weighing {
    on: AtomicBool::new(false),
    held: AtomicUsize::new(0),
};

fn main() -> io::Result<()> {
    let messages = typical();
    let payload = typical_payload();

    // The first walk on the thread allocates what the thread keeps.
    black_box(Parser::new().resolve(messages[0].as_str(), &Context::new()));

    let parser = Parser::new();

    GLOBAL.on.store(true, Ordering::Relaxed);
    keep(&parser, &messages, &payload);
    GLOBAL.on.store(false, Ordering::Relaxed);

    let held = GLOBAL.held.load(Ordering::Relaxed);

    writeln!(io::stdout().lock(), "{held}")
}
