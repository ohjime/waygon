package fleet

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Keep the image bodies out of settings reads on driver heartbeats and quotes.
type Branding struct {
	Logo   string `json:"logo,omitempty" maxLength:"96000"`
	Banner string `json:"banner,omitempty" maxLength:"240000"`
}

func (s service) branding(ctx context.Context, _ *struct{}) (*core.Response[Branding], error) {
	var raw []byte
	var brand Branding
	if err := s.DB.QueryRowContext(ctx, "SELECT branding FROM fleet_settings WHERE singleton").Scan(&raw); err != nil || json.Unmarshal(raw, &brand) != nil {
		return nil, core.Unavailable()
	}
	return core.Result(brand), nil
}

// Decode and re-encode the raster to discard embedded metadata and reject
// mismatched content, oversized images, animated formats and active documents.
func safeImage(src string, width, height, maxBytes int) (string, error) {
	if src == "" {
		return "", nil
	}
	invalid := core.Invalid("Choose a smaller, valid PNG or JPEG image.")
	mime, body, ok := strings.Cut(src, ",")
	if !ok || (mime != "data:image/png;base64" && mime != "data:image/jpeg;base64") {
		return "", invalid
	}
	raw, err := base64.StdEncoding.DecodeString(body)
	if err != nil {
		return "", invalid
	}
	size, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || mime != "data:image/"+format+";base64" || size.Width > width || size.Height > height || size.Width <= 0 || size.Height <= 0 {
		return "", invalid
	}
	raster, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return "", invalid
	}
	var b bytes.Buffer
	if format == "jpeg" {
		err = jpeg.Encode(&b, raster, &jpeg.Options{Quality: 90})
	} else {
		err = png.Encode(&b, raster)
	}
	if err != nil || b.Len() > maxBytes {
		return "", invalid
	}
	return mime + "," + base64.StdEncoding.EncodeToString(b.Bytes()), nil
}

func (b Branding) normalized() ([]byte, error) {
	var err error
	if b.Logo, err = safeImage(b.Logo, 320, 320, 71000); err != nil {
		return nil, err
	}
	if b.Banner, err = safeImage(b.Banner, 960, 320, 179000); err != nil {
		return nil, err
	}
	return json.Marshal(b)
}
