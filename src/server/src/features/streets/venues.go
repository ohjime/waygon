package streets

import (
	"bufio"
	"cmp"
	"compress/gzip"
	"errors"
	"io"
	"os"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The venue file is entirely City of Edmonton open data. Match the civic
// parcel or a public business licence point, never a nearby transit stop.
func (idx *Index) loadVenues(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	g, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer g.Close()
	return idx.readVenues(g)
}

var quadrants = map[string]string{"NW": "Northwest", "NE": "Northeast", "SW": "Southwest", "SE": "Southeast"}

func venueKey(label string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToUpper(r)
		}
		return -1
	}, label)
}

func (idx *Index) readVenues(r io.Reader) error {
	limited := &io.LimitedReader{R: r, N: 8 << 20}
	lines := bufio.NewScanner(limited)
	invalid := errors.New("invalid public place index")
	if !lines.Scan() || lines.Text() != "Waygon-Edmonton-Venues-1" {
		return invalid
	}
	var found []address
	unpinned := make(map[string][]VenueLabel)
	count := 0
	for lines.Scan() {
		name, street, ok := strings.Cut(lines.Text(), "\t")
		count++
		if !ok || !utf8.Valid(lines.Bytes()) || count > 75_000 || len(lines.Bytes()) > 1200 {
			return invalid
		}
		street, position, _ := strings.Cut(street, "\t")
		prefix := venueKey(name)
		fields := strings.Fields(street)
		if prefix == "" || len(fields) < 3 {
			continue
		}
		if d := quadrants[strings.ToUpper(fields[len(fields)-1])]; d != "" {
			fields[len(fields)-1] = d
		}
		full := name + ", " + strings.Join(fields, " ") + ", Edmonton, AB, Canada"
		if utf8.RuneCountInString(full) > 300 {
			continue
		}
		p := idx.parcel(street)
		if position != "" {
			licensed, ok := parsePoint(position)
			if !ok {
				return invalid
			}
			if p == nil {
				p = &licensed
			}
		}
		if p != nil {
			found = append(found, address{prefix, Place{Name: name, Address: full, Point: *p}})
		} else if len(unpinned[prefix]) < 16 {
			// A public landmark can have a valid civic address without a
			// matching parcel. It can supply a label, never a guessed pin.
			unpinned[prefix] = append(unpinned[prefix], VenueLabel{Name: name, Address: full})
		}
	}
	if lines.Err() != nil || limited.N <= 0 {
		return invalid
	}
	slices.SortFunc(found, func(a, b address) int { return cmp.Or(cmp.Compare(a.key, b.key), cmp.Compare(a.Address, b.Address)) })
	idx.venues = found
	idx.unpinned = unpinned
	return nil
}

func searchStart(points []address, prefix string) int {
	at, _ := slices.BinarySearchFunc(points, prefix, func(a address, q string) int { return cmp.Compare(a.key, q) })
	return at
}

// Several neighbouring parcels can share a single civic address at a large
// shopping centre. Show the centre of those parcels, explicitly approximate.
// Do not join geographically separated sites or match a partial street.
func (idx *Index) parcel(street string) *Point {
	q := key(street)
	if len(q) < 4 || q[0] < '0' || q[0] > '9' {
		return nil
	}
	start := searchStart(idx.addresses, q)
	var p Point
	n := 0
	for _, a := range idx.addresses[start:] {
		if a.key != q {
			break
		}
		if n >= 64 || distance(idx.addresses[start].Point, a.Point) > 900 {
			return nil
		}
		p.Latitude += a.Point.Latitude
		p.Longitude += a.Point.Longitude
		n++
	}
	if n == 0 {
		return nil
	}
	p.Latitude /= float64(n)
	p.Longitude /= float64(n)
	return &p
}

var civicNumber = regexp.MustCompile(`^[0-9]+[A-Z]?\s+`)
var citySuffix = regexp.MustCompile(`(?i),\s*Edmonton(?:\s*,?\s*(?:AB|Alberta))?(?:\s+T[0-9][A-Z] ?[0-9][A-Z][0-9])?(?:\s*,\s*Canada)?\s*$`)

// Use an exact address in the local coverage area. Never choose a prefix,
// resolve text from a different municipality or guess a branch by name.
func (idx *Index) LocalPoint(address string) *Point {
	if idx == nil {
		return nil
	}
	text := strings.TrimSpace(address)
	withoutCity := citySuffix.ReplaceAllString(text, "")
	if withoutCity == text {
		// Fleet-owned bare civic addresses need an explicit city quadrant.
		if strings.Contains(text, ",") {
			return nil
		}
		words := strings.Fields(key(text))
		if len(words) < 3 || quadrants[words[len(words)-1]] == "" {
			return nil
		}
	}
	parts := strings.Split(withoutCity, ",")
	if p := idx.parcel(strings.TrimSpace(parts[len(parts)-1])); p != nil {
		return p
	}
	if withoutCity == text {
		return nil
	}
	// Names may themselves contain commas. Try the full name, then the
	// name with its supplied street. A chain needs a unique local branch.
	if p := idx.venuePoint(withoutCity, ""); p != nil {
		return p
	}
	if len(parts) > 1 {
		return idx.venuePoint(strings.Join(parts[:len(parts)-1], ","), key(parts[len(parts)-1]))
	}
	return nil
}

func (idx *Index) venuePoint(name, street string) *Point {
	name = venueKey(name)
	var p *Point
	for _, v := range idx.venues[searchStart(idx.venues, name):] {
		if v.key != name {
			break
		}
		if street != "" {
			road, _, _ := strings.Cut(strings.TrimPrefix(v.Address, v.Name+", "), ",")
			civic := key(road)
			if civic != street && civicNumber.ReplaceAllString(civic, "") != street {
				continue
			}
		}
		if p != nil {
			return nil
		}
		p = &v.Point
	}
	return p
}
