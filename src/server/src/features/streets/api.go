package streets

import (
	"cmp"
	"context"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

func Register(api huma.API, runtime bool) *Index {
	var index *Index
	if path := os.Getenv("WAYGON_MAP_FILE"); runtime && path != "" {
		var err error
		index, err = Load(path)
		if err != nil {
			log.Print("Edmonton map is unavailable. Manual addresses remain enabled.")
		} else if err := index.loadVenues(filepath.Join(filepath.Dir(path), "edmonton-venues-v1.gz")); err != nil {
			log.Print("Public venue names unavailable. Civic addresses remain enabled.")
		}
	}
	huma.Post(api, "/api/dispatch/places", index.places)
	huma.Post(api, "/api/dispatch/streets", index.view)
	huma.Post(api, "/api/dispatch/route", index.route)
	return index
}

type Place struct {
	Name    string `json:"name,omitempty"`
	Address string `json:"address"`
	Point   Point  `json:"point"`
}
type VenueLabel struct {
	Name    string `json:"name"`
	Address string `json:"address"`
}
type Lookup struct {
	Query string `json:"query" minLength:"3" maxLength:"300"`
}
type Suggestions struct {
	Indexed bool         `json:"indexed"`
	Places  []Place      `json:"places" nullable:"false"`
	Labels  []VenueLabel `json:"labels,omitempty" doc:"Exact public venue names without a local pin. Verify the street before saving."`
}

func (idx *Index) places(ctx context.Context, in *struct{ Body Lookup }) (*core.Response[Suggestions], error) {
	out := Suggestions{Indexed: idx != nil, Places: []Place{}}
	q := key(in.Body.Query)
	if idx == nil || len(q) < 3 {
		return core.Result(out), nil
	}
	seen := make(map[string]bool)
	lookup := func(prefix string) {
		at := searchStart(idx.addresses, prefix)
		for i := at; i < len(idx.addresses) && len(out.Places) < 8 && strings.HasPrefix(idx.addresses[i].key, prefix); i++ {
			if i%256 == 0 && ctx.Err() != nil {
				return
			}
			place := idx.addresses[i].Place
			if !seen[place.Address] {
				seen[place.Address] = true
				out.Places = append(out.Places, place)
			}
		}
	}
	lookup(q)
	if prefix := venueKey(in.Body.Query); len(prefix) >= 3 {
		out.Labels = idx.unpinned[prefix]
		for _, v := range idx.venues[searchStart(idx.venues, prefix):] {
			if len(out.Places) >= 16 || !strings.HasPrefix(v.key, prefix) {
				break
			}
			if !seen[v.Address] {
				out.Places = append(out.Places, v.Place)
				seen[v.Address] = true
			}
		}
	}
	// While a dispatcher is typing "Aven", do not lose the AVE results.
	if n := strings.LastIndexByte(q, ' '); n > 0 && len(q[n+1:]) >= 3 && len(out.Places) < 8 {
		for full, short := range streetTypes {
			if strings.HasPrefix(full, q[n+1:]) && short != q[n+1:] {
				lookup(q[:n+1] + short)
			}
		}
	}
	if ctx.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type Street struct {
	Name        string `json:"name"`
	Level       int    `json:"level"`
	Coordinates []int  `json:"coordinates" nullable:"false" doc:"Alternating latitude and longitude in millionths of a degree."`
}
type Viewport struct {
	Center Point `json:"center"`
	Width  int   `json:"width" minimum:"50" maximum:"300000" doc:"Metres across."`
	Height int   `json:"height" minimum:"50" maximum:"300000"`
}
type StreetMap struct {
	Date    string   `json:"date"`
	Streets []Street `json:"streets" nullable:"false"`
}

func (idx *Index) view(ctx context.Context, in *struct{ Body Viewport }) (*core.Response[StreetMap], error) {
	out := StreetMap{Streets: []Street{}}
	if idx == nil {
		return core.Result(out), nil
	}
	out.Date = idx.date
	b := in.Body
	w, h := float64(b.Width)/132400, float64(b.Height)/222600
	threshold := 4
	if b.Width > 12500 || b.Height > 12500 {
		threshold = 3
	}
	if b.Width > 28500 || b.Height > 28500 {
		threshold = 2
	}
	// Retain the main road network first and bound the cost of serialising
	// even a full-city viewport. Keep individual polylines intact.
	const maxStreets = 12000
	const maxCoordinates = 180000
	remaining := maxCoordinates
	for level := 0; level <= threshold; level++ {
		for i, r := range idx.roads {
			if i%1024 == 0 && ctx.Err() != nil {
				return nil, core.Unavailable()
			}
			if r.Level != level || r.min.Latitude > b.Center.Latitude+h || r.max.Latitude < b.Center.Latitude-h || r.min.Longitude > b.Center.Longitude+w || r.max.Longitude < b.Center.Longitude-w {
				continue
			}
			if len(out.Streets) == maxStreets || len(r.Coordinates) > remaining {
				return core.Result(out), nil
			}
			remaining -= len(r.Coordinates)
			out.Streets = append(out.Streets, r.Street)
		}
	}
	return core.Result(out), nil
}

type Directions struct {
	Points []Point `json:"points" minItems:"2" maxItems:"10"`
}
type RouteEstimate struct {
	AccessSegments []int   `json:"accessSegments,omitempty" doc:"Indices of line segments from a selected coordinate to the road. Excluded from driving distance and time."`
	Points         []Point `json:"points" nullable:"false"`
	Meters         int     `json:"meters"`
	Minutes        int     `json:"minutes"`
}

// MeasureDrive uses only the municipal street graph. No network request or
// route geometry is needed by the reservation and driver work records.
func (idx *Index) MeasureDrive(ctx context.Context, points []Point) (int, int) {
	if idx == nil {
		return 0, 0
	}
	route, err := idx.route(ctx, &struct{ Body Directions }{Directions{Points: points}})
	if err != nil {
		return 0, 0
	}
	return route.Body.Meters, route.Body.Minutes
}

func (idx *Index) route(ctx context.Context, in *struct{ Body Directions }) (*core.Response[RouteEstimate], error) {
	if idx == nil {
		return nil, core.Invalid("Street estimates are unavailable. Enter a manual distance and duration.")
	}
	if len(in.Body.Points) < 2 || len(in.Body.Points) > 10 {
		return nil, core.Invalid("Choose pickup, destination and up to eight intermediate stops.")
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var starts []*approach
	work := &search{nodes: make([]link, len(idx.edges))}
	for i, p := range in.Body.Points {
		hits := idx.candidates(ctx, p)
		if ctx.Err() != nil {
			return nil, core.Unavailable()
		}
		if len(hits) == 0 {
			return nil, core.Invalid("A pin is outside the road network. Enter the distance and duration manually.")
		}
		if i == 0 {
			for _, hit := range hits {
				starts = append(starts, &approach{at: hit, cost: hit.penalty()})
			}
			continue
		}
		starts = idx.connect(ctx, work, starts, hits)
		if ctx.Err() != nil {
			return nil, core.Unavailable()
		}
		if len(starts) == 0 {
			return nil, core.Invalid("No connected road estimate for these pins. Check them or enter your own estimate.")
		}
	}
	last := slices.MinFunc(starts, func(a, b *approach) int { return cmp.Compare(a.cost, b.cost) })
	var legs []path
	for hit := last; hit.previous != nil; hit = hit.previous {
		legs = append(legs, hit.leg)
	}
	// Include the exact pins in the display path. Access segments join a
	// driveway or building to the snapped road and never change the fare.
	var result path
	var access []int
	result.add(in.Body.Points[0])
	join := func(p Point) {
		last := len(result.points) - 1
		if distance(result.points[last], p) < .01 {
			result.points[last] = p
			return
		}
		access = append(access, last)
		result.add(p)
	}
	for i, leg := range slices.Backward(legs) {
		result.meters += leg.meters
		result.minutes += leg.minutes
		if len(leg.points) > 0 {
			start := leg.points[0]
			if distance(result.points[len(result.points)-1], start) >= .01 {
				join(start)
			}
			for _, p := range leg.points[1:] {
				result.add(p)
			}
		}
		join(in.Body.Points[len(legs)-i])
	}
	if len(result.points) > maxPathPoints || result.meters < .5 || result.minutes <= 0 {
		return nil, core.Invalid("These points need a manual distance and duration. Check the pins.")
	}
	return core.Result(RouteEstimate{Points: result.points, AccessSegments: access, Meters: int(math.Round(result.meters)), Minutes: int(math.Ceil(result.minutes))}), nil
}
