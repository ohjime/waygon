package streets

import (
	"cmp"
	"context"
	"log"
	"math"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

func Register(api huma.API, runtime bool) {
	var index *Index
	if path := os.Getenv("WAYGON_MAP_FILE"); runtime && path != "" {
		var err error
		index, err = Load(path)
		if err != nil {
			log.Print("Edmonton map is unavailable. Manual addresses remain enabled.")
		}
	}
	huma.Post(api, "/api/dispatch/places", index.places)
	huma.Post(api, "/api/dispatch/streets", index.view)
	huma.Post(api, "/api/dispatch/route", index.route)
}

type Place struct {
	Address string `json:"address"`
	Point   Point  `json:"point"`
}
type Lookup struct {
	Query string `json:"query" minLength:"3" maxLength:"300"`
}
type Suggestions struct {
	Indexed bool    `json:"indexed"`
	Places  []Place `json:"places" nullable:"false"`
}

func (idx *Index) places(ctx context.Context, in *struct{ Body Lookup }) (*core.Response[Suggestions], error) {
	out := Suggestions{Indexed: idx != nil, Places: []Place{}}
	q := key(in.Body.Query)
	if idx == nil || len(q) < 3 {
		return core.Result(out), nil
	}
	seen := make(map[string]bool)
	lookup := func(prefix string) {
		at, _ := slices.BinarySearchFunc(idx.addresses, prefix, func(a address, q string) int { return cmp.Compare(a.key, q) })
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
	Points []Point `json:"points" minItems:"2" maxItems:"14"`
}
type RouteEstimate struct {
	Points  []Point `json:"points" nullable:"false"`
	Meters  int     `json:"meters"`
	Minutes int     `json:"minutes"`
}

func (idx *Index) route(ctx context.Context, in *struct{ Body Directions }) (*core.Response[RouteEstimate], error) {
	if idx == nil {
		return nil, core.Invalid("Street estimates are unavailable. Enter a manual distance and duration.")
	}
	if len(in.Body.Points) < 2 || len(in.Body.Points) > 14 {
		return nil, core.Invalid("Choose two to fourteen points.")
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
	var result path
	for _, leg := range slices.Backward(legs) {
		result.meters += leg.meters
		result.minutes += leg.minutes
		for _, p := range leg.points {
			result.add(p)
		}
	}
	if len(result.points) > maxPathPoints || result.meters < .5 || result.minutes <= 0 {
		return nil, core.Invalid("These points need a manual distance and duration. Check the pins.")
	}
	return core.Result(RouteEstimate{Points: result.points, Meters: int(math.Round(result.meters)), Minutes: int(math.Ceil(result.minutes))}), nil
}
