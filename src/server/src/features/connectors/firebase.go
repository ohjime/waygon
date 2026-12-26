package connectors

import (
	"bytes"
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"regexp"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/jwt"
)

type serviceAccount struct {
	Type     string `json:"type"`
	Project  string `json:"project_id"`
	Email    string `json:"client_email"`
	Key      string `json:"private_key"`
	KeyID    string `json:"private_key_id"`
	Endpoint string `json:"token_uri"`
}

var projectID = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)

type fcm struct {
	project string
	tokens  oauth2.TokenSource
}

func (a serviceAccount) sender() *fcm {
	const endpoint = "https://oauth2.googleapis.com/token"
	if a.Type != "service_account" || !projectID.MatchString(a.Project) || !strings.HasSuffix(a.Email, "@"+a.Project+".iam.gserviceaccount.com") || a.Endpoint != endpoint {
		return nil
	}
	block, _ := pem.Decode([]byte(a.Key))
	if block == nil {
		return nil
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil
	}
	if _, ok := parsed.(*rsa.PrivateKey); !ok {
		return nil
	}
	cfg := jwt.Config{Email: a.Email, PrivateKey: []byte(a.Key), PrivateKeyID: a.KeyID, TokenURL: endpoint, Scopes: []string{"https://www.googleapis.com/auth/firebase.messaging"}}
	return &fcm{project: a.Project, tokens: cfg.TokenSource(context.WithValue(context.Background(), oauth2.HTTPClient, httpClient))}
}

func (f *fcm) Wake(ctx context.Context, device string) core.Acceptance {
	t, err := f.tokens.Token()
	if err != nil {
		return result(429, nil)
	}
	// The OS may display this on a locked phone. Fetch all details through an
	// authenticated read. No names, booking IDs, destinations or control actions.
	body, _ := json.Marshal(map[string]any{"message": map[string]any{
		"token": device, "data": map[string]string{"waygon": "refresh"},
		"notification": map[string]string{"title": "Waygon Driver", "body": "Open Waygon to check your latest updates."},
		"android":      map[string]any{"priority": "HIGH", "ttl": "120s", "collapse_key": "waygon-updates", "notification": map[string]string{"tag": "waygon-updates"}},
		"apns":         map[string]any{"headers": map[string]string{"apns-collapse-id": "waygon-updates", "apns-expiration": "0"}, "payload": map[string]any{"aps": map[string]string{"sound": "default"}}},
	}})
	code, h, data := post(ctx, "https://fcm.googleapis.com/v1/projects/"+f.project+"/messages:send", "application/json", bytes.NewReader(body), map[string]string{"Authorization": "Bearer " + t.AccessToken})
	if code == 404 {
		var r struct {
			Error struct {
				Details []struct {
					ErrorCode string `json:"errorCode"`
				} `json:"details"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &r) == nil {
			for _, d := range r.Error.Details {
				if d.ErrorCode == "UNREGISTERED" {
					return core.Acceptance{State: core.Gone}
				}
			}
		}
	}
	if code == 0 || code == 503 || code == 500 || code == 502 || code == 504 {
		code = 429
	}
	return result(code, h)
}
