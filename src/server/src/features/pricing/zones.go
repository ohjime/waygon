package pricing

import (
	"archive/zip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type Region struct {
	Points  []core.Point `json:"points,omitempty" nullable:"false" maxItems:"500"`
	Country string       `json:"country,omitempty" enum:"CA,US"`
	Code    string       `json:"code,omitempty" maxLength:"10"`
}

type PostalArea struct {
	Country string         `json:"country"`
	Code    string         `json:"code"`
	Rings   [][]core.Point `json:"rings" nullable:"false"`
}

var caPattern = regexp.MustCompile(`^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ]([0-9][ABCEGHJKLMNPRSTVWXYZ][0-9])?$`)
var zipPattern = regexp.MustCompile(`^[0-9]{5}$`)

func normalizePostal(country, code string) (string, error) {
	code = strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(code), " ", ""))
	if country == "CA" && caPattern.MatchString(code) {
		return code[:3], nil
	}
	if country == "US" && zipPattern.MatchString(code) {
		return code, nil
	}
	return "", core.Invalid("Use a Canadian postal area such as T5J or a five-digit U.S. ZIP code.")
}

// The ZIP central directory stays in memory. Only a requested public polygon
// is inflated. A previously saved zone remains usable without the index file.
type postalIndex struct {
	open  sync.Once
	files *zip.ReadCloser
}

func (idx *postalIndex) source(key string) ([]byte, error) {
	idx.open.Do(func() {
		if path := os.Getenv("WAYGON_MAP_FILE"); path != "" {
			idx.files, _ = zip.OpenReader(filepath.Join(filepath.Dir(path), "postal-v1.zip"))
		}
	})
	if idx.files == nil {
		return nil, huma.Error503ServiceUnavailable("The postal map is unavailable. Draw the boundary instead.")
	}
	f, err := idx.files.Open(key)
	if errors.Is(err, os.ErrNotExist) {
		return nil, huma.Error404NotFound("No census boundary for this postal area. Draw the boundary instead.")
	}
	if err != nil {
		return nil, core.Unavailable()
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 2_000_001))
	if err != nil || len(data) > 2_000_000 || !json.Valid(data) {
		return nil, core.Unavailable()
	}
	return data, nil
}

type postalDB interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func (idx *postalIndex) outline(ctx context.Context, db postalDB, key string) ([]byte, error) {
	var data []byte
	err := db.QueryRowContext(ctx, "SELECT ST_AsGeoJSON(area,12) FROM price_regions WHERE postal=$1 LIMIT 1", key).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return idx.source(key)
	}
	if err != nil {
		return nil, core.Unavailable()
	}
	return data, nil
}

func (s service) postal(ctx context.Context, in *struct {
	Country string `query:"country" enum:"CA,US" required:"true"`
	Code    string `query:"code" minLength:"1" maxLength:"10" required:"true"`
}) (*core.Response[PostalArea], error) {
	code, err := normalizePostal(in.Country, in.Code)
	if err != nil {
		return nil, err
	}
	raw, err := s.index.outline(ctx, s.DB, in.Country+"/"+code)
	if err != nil {
		return nil, err
	}
	var blob struct {
		Coordinates [][][][2]float64 `json:"coordinates"`
	}
	if json.Unmarshal(raw, &blob) != nil || len(blob.Coordinates) == 0 {
		return nil, core.Unavailable()
	}
	out := PostalArea{Country: in.Country, Code: code}
	for _, polygon := range blob.Coordinates {
		for _, ring := range polygon {
			points := make([]core.Point, len(ring))
			for i, p := range ring {
				points[i] = core.Point{Latitude: p[1], Longitude: p[0]}
			}
			out.Rings = append(out.Rings, points)
		}
	}
	return core.Result(out), nil
}

func (d Rule) validateZone() error {
	if (d.Center == nil) != (d.RadiusMeters == 0) || (len(d.Regions) == 0 && d.Center == nil) {
		return core.Invalid("Draw a shape or enter a postal code.")
	}
	seen := map[string]bool{}
	total := 0
	for i, r := range d.Regions {
		if len(r.Points) > 0 {
			if len(r.Points) < 3 || r.Country != "" || r.Code != "" {
				return core.Invalid("A shape needs at least three points and no postal code.")
			}
			total += len(r.Points)
			if total > 2500 {
				return core.Invalid("Use at most 2,500 points across all shapes in this zone.")
			}
			continue
		}
		code, err := normalizePostal(r.Country, r.Code)
		if err != nil {
			return err
		}
		if seen[code] {
			return core.Invalid("The postal area is already part of this zone.")
		}
		d.Regions[i].Code = code
		seen[code] = true
	}
	return nil
}

func (s service) saveRegions(ctx context.Context, tx *sql.Tx, id string, regions []Region) error {
	// Read existing postal outlines before replacing the rows. This also
	// keeps a name-only edit independent of the deployment's map cache.
	values := make([][]byte, len(regions))
	for i, r := range regions {
		if r.Code != "" {
			raw, err := s.index.outline(ctx, tx, r.Country+"/"+r.Code)
			if err != nil {
				return err
			}
			values[i] = raw
		} else {
			path := make([][2]float64, len(r.Points))
			for j, p := range r.Points {
				path[j] = [2]float64{p.Longitude, p.Latitude}
			}
			if path[0] != path[len(path)-1] {
				path = append(path, path[0])
			}
			if len(path) < 4 {
				return core.Invalid("A shape needs at least three different points.")
			}
			values[i], _ = json.Marshal(map[string]any{"type": "MultiPolygon", "coordinates": [][][][2]float64{{path}}})
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM price_regions WHERE zone_id=$1", id); err != nil {
		return core.Unavailable()
	}
	for i, r := range regions {
		postal := ""
		if r.Code != "" {
			postal = r.Country + "/" + r.Code
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO price_regions(zone_id,ordinal,postal,area)
          SELECT $1,$2,$3,area FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($4::text),4326) AS area) p
          WHERE ST_IsValid(area) AND NOT ST_IsEmpty(area) AND ST_Area(area)>0`, id, i, postal, string(values[i]))
		if err != nil {
			return core.Unavailable()
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return core.Invalid("The shape crosses itself or has no area. Check its points.")
		}
	}
	return nil
}

type zoneMatch struct{ pickup, destination bool }

func zoneMatches(ctx context.Context, tx *sql.Tx, q core.FareRequest) (map[string]zoneMatch, error) {
	var x1, y1, x2, y2 *float64
	if p := q.PickupPoint; p != nil {
		x1, y1 = &p.Longitude, &p.Latitude
	}
	if p := q.DestinationPoint; p != nil {
		x2, y2 = &p.Longitude, &p.Latitude
	}
	matches := map[string]zoneMatch{}
	rows, err := tx.QueryContext(ctx, `WITH a AS
    (SELECT ST_SetSRID(ST_MakePoint($1::float8,$2::float8),4326) AS origin, ST_SetSRID(ST_MakePoint($3::float8,$4::float8),4326) AS dest)
    SELECT zone_id,coalesce(bool_or(ST_Covers(area,origin)),false),coalesce(bool_or(ST_Covers(area,dest)),false)
    FROM price_regions CROSS JOIN a WHERE area && origin OR area && dest GROUP BY zone_id`, x1, y1, x2, y2)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var match zoneMatch
		if rows.Scan(&id, &match.pickup, &match.destination) != nil {
			return nil, core.Unavailable()
		}
		matches[id] = match
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return matches, nil
}
