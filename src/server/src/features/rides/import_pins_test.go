package rides

import (
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
)

func TestMatchingPickup(t *testing.T) {
	west := core.Point{Latitude: 53.5, Longitude: -113.5}
	east := core.Point{Latitude: 53.5, Longitude: -113.4}
	otherDoor := core.Point{Latitude: 53.5002, Longitude: -113.5}
	if matchingPickup(nil) != nil || matchingPickup([]core.Point{west, east}) != nil {
		t.Fatal("absent or conflicting history cannot supply a destination")
	}
	if p := matchingPickup([]core.Point{west, otherDoor, west, east}); p == nil || *p != west {
		t.Fatal("did not keep the actual pickup agreed on by the other records")
	}
	if p := matchingPickup([]core.Point{east}); p == nil || *p != east {
		t.Fatal("an exact return journey should have a preview")
	}
	h := destinationHints{}
	h.add("already", 1, "58 Example Blvd, Town", "", nil, &[]LocalPin{{Index: 1, Point: west}})
	h.add("linked", 1, "58 Example Blvd, Town", "fictional", nil, &[]LocalPin{})
	h.add("short", 1, "Home", "", nil, &[]LocalPin{})
	h.add("real", 1, "58 Example Blvd, Town", "", &east, &[]LocalPin{})
	if len(h) > 0 {
		t.Fatal("unexpected address match")
	}
}
