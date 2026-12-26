package streets

import (
	"cmp"
	"container/heap"
	"context"
	"math"
	"slices"
)

// Estimates use road class and direction. Traffic, temporary closures and
// turn restrictions are unknown. These times are unsuitable for navigation.
func (r road) minutes(meters float64) float64 {
	speeds := [...]float64{70, 60, 42, 32, 23}
	return meters * 0.06 / speeds[r.Level]
}

type snap struct {
	street, segment int
	position        Point
	along, gap      float64
}

// A divided road can have two nearby one-way carriageways. Keep a few
// alternatives near the closest projection, never all roads in the radius.
func (idx *Index) candidates(ctx context.Context, p Point) []snap {
	const limit = 4
	best := make([]snap, 0, limit+1)
	for n, r := range idx.roads {
		if n%512 == 0 && ctx.Err() != nil {
			return nil
		}
		if r.min.Latitude > p.Latitude+.004 || r.max.Latitude < p.Latitude-.004 || r.min.Longitude > p.Longitude+.006 || r.max.Longitude < p.Longitude-.006 {
			continue
		}
		hit := snap{gap: 350}
		along := 0.
		for i := 1; i < r.size(); i++ {
			a, b := r.at(i-1), r.at(i)
			dx, dy := (b.Longitude-a.Longitude)*66200, (b.Latitude-a.Latitude)*111300
			d2 := dx*dx + dy*dy
			if d2 == 0 {
				continue
			}
			t := min(1, max(0, ((p.Longitude-a.Longitude)*66200*dx+(p.Latitude-a.Latitude)*111300*dy)/d2))
			projected := Point{Latitude: a.Latitude + t*(b.Latitude-a.Latitude), Longitude: a.Longitude + t*(b.Longitude-a.Longitude)}
			size := math.Sqrt(d2)
			if d := distance(projected, p); d < hit.gap {
				hit = snap{street: n, segment: i, position: projected, along: along + t*size, gap: d}
			}
			along += size
		}
		if hit.gap >= 350 || (len(best) == limit && hit.gap >= best[limit-1].gap) {
			continue
		}
		j, _ := slices.BinarySearchFunc(best, hit.gap, func(s snap, gap float64) int { return cmp.Compare(s.gap, gap) })
		best = slices.Insert(best, j, hit)
		if len(best) > limit {
			best = best[:limit]
		}
	}
	for i, s := range best {
		if s.gap > best[0].gap+18 {
			return best[:i]
		}
	}
	return best
}

type step struct {
	node int
	time float64
}
type queue []step

func (q queue) Len() int           { return len(q) }
func (q queue) Less(i, j int) bool { return q[i].time < q[j].time }
func (q queue) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *queue) Push(x any)        { *q = append(*q, x.(step)) }
func (q *queue) Pop() any {
	a := *q
	*q = a[:len(a)-1]
	return a[len(a)-1]
}

const maxPathPoints = 32768

type path struct {
	points          []Point
	meters, minutes float64
}

func (p *path) add(at Point) {
	if len(p.points) <= maxPathPoints && (len(p.points) == 0 || p.points[len(p.points)-1] != at) {
		p.points = append(p.points, at)
	}
}
func (p *path) line(r road, from, to int, meters float64) {
	for i := from; i != to; {
		p.add(r.at(i))
		if i < to {
			i++
		} else {
			i--
		}
	}
	p.meters += meters
	p.minutes += r.minutes(meters)
}

// A waypoint retains a separate best approach for each viable projection.
// The next leg departs from exactly the endpoint of the previous one.
// Access distance breaks ties and penalizes remote projections. Only actual
// street segments contribute to the distance and time shown to Dispatch.
type approach struct {
	at       snap
	cost     float64
	leg      path
	previous *approach
}

func (a snap) penalty() float64 { return a.gap * .02 }

type link struct {
	cost  float64
	from  int
	start *approach
	edge  edge
}
type search struct {
	nodes   []link
	pending queue
}
type finish struct {
	start *approach
	via   int
	back  bool
	cost  float64
}

// One multi-source Dijkstra per leg, reusing the same scratch space across
// stops. A direct path on a single road competes with paths via its endpoints,
// so a short trip across a loop junction does not take the long way around.
func (idx *Index) connect(ctx context.Context, s *search, starts []*approach, ends []snap) []*approach {
	for i := range s.nodes {
		s.nodes[i] = link{cost: math.Inf(1)}
	}
	s.pending = s.pending[:0]
	relax := func(source *approach, from int, e edge, cost float64) {
		if cost >= s.nodes[e.to].cost {
			return
		}
		s.nodes[e.to] = link{cost, from, source, e}
		heap.Push(&s.pending, step{e.to, cost})
	}
	choices := make([]finish, len(ends))
	for i := range choices {
		choices[i].cost = math.Inf(1)
	}
	for _, origin := range starts {
		a := origin.at
		r := idx.roads[a.street]
		relax(origin, -1, edge{a.street, r.to, false}, origin.cost+r.minutes(r.length-a.along))
		if !r.oneWay || a.along == 0 {
			relax(origin, -1, edge{a.street, r.from, true}, origin.cost+r.minutes(a.along))
		}
		for j, b := range ends {
			if a.street == b.street && (!r.oneWay || b.along >= a.along) {
				cost := origin.cost + r.minutes(math.Abs(b.along-a.along))
				if cost < choices[j].cost {
					choices[j] = finish{origin, -1, b.along < a.along, cost}
				}
			}
		}
	}
	for s.pending.Len() > 0 {
		if ctx.Err() != nil {
			return nil
		}
		cur := heap.Pop(&s.pending).(step)
		entry := s.nodes[cur.node]
		if cur.time > entry.cost {
			continue
		}
		useful := false
		for j, b := range ends {
			if cur.time >= choices[j].cost {
				continue
			}
			useful = true
			r := idx.roads[b.street]
			if cur.node == r.from {
				if cost := cur.time + r.minutes(b.along); cost < choices[j].cost {
					choices[j] = finish{entry.start, cur.node, false, cost}
				}
			}
			if cur.node == r.to && (!r.oneWay || b.along == r.length) {
				if cost := cur.time + r.minutes(r.length-b.along); cost < choices[j].cost {
					choices[j] = finish{entry.start, cur.node, true, cost}
				}
			}
		}
		if !useful {
			break
		}
		for _, e := range idx.edges[cur.node] {
			r := idx.roads[e.road]
			relax(entry.start, cur.node, e, cur.time+r.minutes(r.length))
		}
	}
	out := make([]*approach, 0, len(ends))
	for i, f := range choices {
		if f.start == nil {
			continue
		}
		leg := idx.draw(s, f, ends[i])
		if len(leg.points) > maxPathPoints {
			continue
		}
		out = append(out, &approach{ends[i], f.cost + ends[i].penalty(), leg, f.start})
	}
	return out
}

func (idx *Index) draw(s *search, f finish, b snap) path {
	a := f.start.at
	start, end := idx.roads[a.street], idx.roads[b.street]
	out := path{points: []Point{a.position}}
	if f.via < 0 {
		size := math.Abs(b.along - a.along)
		if size > 0 {
			if f.back {
				out.line(start, a.segment-1, b.segment-1, size)
			} else {
				out.line(start, a.segment, b.segment, size)
			}
		}
	} else {
		var chain []edge
		for i := f.via; i >= 0; i = s.nodes[i].from {
			chain = append(chain, s.nodes[i].edge)
		}
		slices.Reverse(chain)
		for i, e := range chain {
			r := idx.roads[e.road]
			switch {
			case i == 0 && e.reverse:
				out.line(start, a.segment-1, -1, a.along)
			case i == 0:
				out.line(start, a.segment, start.size(), start.length-a.along)
			case e.reverse:
				out.line(r, r.size()-1, -1, r.length)
			default:
				out.line(r, 0, r.size(), r.length)
			}
		}
		if f.back {
			out.line(end, end.size()-1, b.segment-1, end.length-b.along)
		} else {
			out.line(end, 0, b.segment, b.along)
		}
	}
	out.add(b.position)
	return out
}
