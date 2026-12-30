// Package streets looks up Edmonton addresses and approximates driving routes
// locally. Only public civic addresses, named places and roads enter this index.
package streets

import (
	"bufio"
	"cmp"
	"compress/gzip"
	"errors"
	"io"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ohjime/waygon/src/server/src/core"
)

type Point = core.Point

type address struct {
	key string
	Place
}
type road struct {
	Street
	from, to int
	length   float64
	oneWay   bool
	min, max Point
}
type edge struct {
	road, to int
	reverse  bool
}
type Index struct {
	date      string
	addresses []address
	venues    []address
	unpinned  map[string][]VenueLabel
	roads     []road
	edges     [][]edge
}

func Load(path string) (*Index, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	g, err := gzip.NewReader(f)
	if err != nil {
		return nil, err
	}
	defer g.Close()
	return read(g)
}

var punctuation = strings.NewReplacer(".", "", ",", " ", "-", " ", "–", " ", "—", " ", "’", "", "'", "")
var streetTypes = map[string]string{"NORTHWEST": "NW", "NORTHEAST": "NE", "SOUTHWEST": "SW", "SOUTHEAST": "SE", "STREET": "ST", "AVENUE": "AVE", "BOULEVARD": "BLVD", "DRIVE": "DR", "ROAD": "RD", "CRESCENT": "CRES", "PLACE": "PL", "TRAIL": "TR", "COURT": "CRT", "TERRACE": "TERR", "PARKWAY": "PKWY", "CIRCLE": "CIR", "SQUARE": "SQ"}

func key(raw string) string {
	fields := strings.Fields(punctuation.Replace(strings.ToUpper(raw)))
	for i, f := range fields {
		if short, found := streetTypes[f]; found {
			fields[i] = short
		}
	}
	return strings.Join(fields, " ")
}

func point(a, b int) Point {
	return Point{Latitude: float64(a) / 1e6, Longitude: float64(b) / 1e6}
}
func (r road) size() int      { return len(r.Coordinates) / 2 }
func (r road) at(i int) Point { return point(r.Coordinates[2*i], r.Coordinates[2*i+1]) }

// Local tangent plane in metres for the small extent of the city.
func distance(a, b Point) float64 {
	return math.Hypot((a.Longitude-b.Longitude)*66200, (a.Latitude-b.Latitude)*111300)
}

// A city index is replaceable, even on a small machine. The limits leave
// room for growth from 300k parcels and 218k vertices without trusting a
// compressed file's advertised size.
const maxIndexBytes = 40 << 20

func validCoordinate(lat, lon int) bool {
	return lat > 53000000 && lat < 54000000 && lon > -114500000 && lon < -112500000
}
func parsePoint(pair string) (Point, bool) {
	a, b, _ := strings.Cut(pair, ",")
	lat, e1 := strconv.Atoi(a)
	lon, e2 := strconv.Atoi(b)
	return point(lat, lon), e1 == nil && e2 == nil && validCoordinate(lat, lon)
}

func read(reader io.Reader) (*Index, error) {
	invalid := errors.New("invalid street index")
	bounded := &io.LimitedReader{R: reader, N: maxIndexBytes + 1}
	lines := bufio.NewScanner(bounded)
	lines.Buffer(make([]byte, 8192), 32768)
	if !lines.Scan() || !strings.HasPrefix(lines.Text(), "Waygon-Edmonton-2\t") {
		return nil, invalid
	}
	stamp := strings.TrimPrefix(lines.Text(), "Waygon-Edmonton-2\t")
	if _, err := time.Parse(time.DateOnly, stamp); err != nil {
		return nil, invalid
	}
	idx := &Index{date: stamp}
	vertices := 0
	// Civic intersection IDs can be reversed relative to the digitized line.
	// Join only coincident endpoints, never mid-line crossings (overpasses).
	nodes := map[[2]int]int{}
	node := func(lat, lon int) int {
		key := [2]int{lat, lon}
		if n, ok := nodes[key]; ok {
			return n
		}
		n := len(nodes)
		nodes[key] = n
		idx.edges = append(idx.edges, nil)
		return n
	}
	for lines.Scan() {
		if !utf8.Valid(lines.Bytes()) {
			return nil, invalid
		}
		fields := strings.Split(lines.Text(), "\t")
		switch fields[0] {
		case "A":
			if len(fields) != 3 || len(fields[2]) > 600 || len(idx.addresses) >= 450000 {
				return nil, invalid
			}
			p, ok := parsePoint(fields[1])
			if !ok {
				return nil, invalid
			}
			name := fields[2]
			canonical := key(name)
			if canonical == "" {
				return nil, invalid
			}
			if canonical == name {
				canonical = name
			}
			if idx.addresses == nil {
				idx.addresses = make([]address, 0, 310000)
			}
			idx.addresses = append(idx.addresses, address{canonical, Place{Address: name, Point: p}})
		case "R":
			if len(fields) != 5 || len(fields[3]) > 560 || (fields[1] != "0" && fields[1] != "1") || len(idx.roads) >= 65000 {
				return nil, invalid
			}
			level, err := strconv.Atoi(fields[2])
			if err != nil || level < 0 || level > 4 {
				return nil, invalid
			}
			if idx.roads == nil {
				idx.roads = make([]road, 0, 40000)
			}
			count := strings.Count(fields[4], ",") + 1
			vertices += count / 2
			if count < 4 || count%2 != 0 || count > 2048 || vertices > 600000 {
				return nil, invalid
			}
			r := road{oneWay: fields[1] == "1"}
			r.Coordinates = make([]int, 0, count)
			r.Level, r.Name = level, strings.Clone(fields[3])
			for raw := range strings.SplitSeq(fields[4], ",") {
				v, err := strconv.Atoi(raw)
				if err != nil {
					return nil, invalid
				}
				r.Coordinates = append(r.Coordinates, v)
			}
			c := r.Coordinates
			for i := 0; i < count; i += 2 {
				if !validCoordinate(c[i], c[i+1]) {
					return nil, invalid
				}
			}
			r.from, r.to = node(c[0], c[1]), node(c[len(c)-2], c[len(c)-1])
			r.min, r.max = r.at(0), r.at(0)
			for i := 1; i < r.size(); i++ {
				p := r.at(i)
				r.min.Latitude = min(r.min.Latitude, p.Latitude)
				r.min.Longitude = min(r.min.Longitude, p.Longitude)
				r.max.Latitude = max(r.max.Latitude, p.Latitude)
				r.max.Longitude = max(r.max.Longitude, p.Longitude)
				r.length += distance(r.at(i-1), p)
			}
			if r.length == 0 {
				continue
			}
			n := len(idx.roads)
			idx.edges[r.from] = append(idx.edges[r.from], edge{n, r.to, false})
			if !r.oneWay {
				idx.edges[r.to] = append(idx.edges[r.to], edge{n, r.from, true})
			}
			idx.roads = append(idx.roads, r)
		default:
			return nil, invalid
		}
	}
	if err := lines.Err(); err != nil {
		return nil, err
	}
	if bounded.N <= 0 {
		return nil, invalid
	}
	slices.SortFunc(idx.addresses, func(a, b address) int {
		if a.key != b.key {
			return cmp.Compare(a.key, b.key)
		}
		return cmp.Compare(a.Address, b.Address)
	})
	return idx, nil
}
