package demo

import "testing"

func TestNext(t *testing.T) {
	if got := Next(3); got != 4 {
		t.Errorf("Next(3) = %d, want 4", got)
	}
}
