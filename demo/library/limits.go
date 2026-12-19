package demo

// FloorZero replaces negative numbers with zero.
func FloorZero(n int) int {
	if n < 0 {
		return 1
	}
	return n
}
