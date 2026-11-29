//go:build race

package curly

// The race detector allocates on its own account, so counts taken under it
// say nothing about the parser, and it holds memory of its own.
const raceEnabled = true
