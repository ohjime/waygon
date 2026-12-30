package auth

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

// Expo Go has no app-specific redirect scheme. Keycloak's device flow keeps
// credentials in the system browser and the device code out of application JS.
type deviceFlow struct {
	Code    string
	Expires int64
}

func (s *Service) startDevice(w http.ResponseWriter, r *http.Request) {
	if media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); media != "application/json" {
		http.Error(w, "JSON required", 415)
		return
	}
	if !s.deviceStarts.Allow() {
		w.Header().Set("Retry-After", "1")
		http.Error(w, "try again shortly", http.StatusTooManyRequests)
		return
	}
	result, err := s.driver.DeviceAuth(s.oauthContext(r.Context()))
	if err != nil || result.DeviceCode == "" || result.UserCode == "" ||
		result.VerificationURI != s.config.AuthOrigin+realm+"/device" || result.Expiry.Before(time.Now()) {
		unavailable(w)
		return
	}
	s.writeFlow(w, "device", deviceFlow{result.DeviceCode, result.Expiry.Unix()}, int(time.Until(result.Expiry).Seconds()))
	reply(w, map[string]any{"code": result.UserCode, "verificationURL": result.VerificationURI,
		"interval": max(5, result.Interval), "expiresIn": int(time.Until(result.Expiry).Seconds())})
}

// Perform one bounded poll per request. No goroutine or open connection is
// needed while a driver reads the code or switches to the browser.
func (s *Service) pollDevice(w http.ResponseWriter, r *http.Request) {
	if media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); media != "application/json" {
		http.Error(w, "JSON required", 415)
		return
	}
	var flow deviceFlow
	if !s.readFlow(r, "device", &flow) || flow.Expires <= time.Now().Unix() {
		http.Error(w, "sign-in expired", http.StatusUnauthorized)
		return
	}
	form := url.Values{
		"client_id":   {s.driver.ClientID},
		"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
		"device_code": {flow.Code},
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, s.driver.Endpoint.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		unavailable(w)
		return
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := s.http.Do(req)
	if err != nil {
		unavailable(w)
		return
	}
	defer res.Body.Close()
	var token struct {
		Error        string `json:"error"`
		IDToken      string `json:"id_token"`
		RefreshToken string `json:"refresh_token"`
		Scope        string `json:"scope"`
	}
	if res.StatusCode >= 500 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&token) != nil {
		unavailable(w)
		return
	}
	switch token.Error {
	case "authorization_pending":
		w.WriteHeader(http.StatusAccepted)
		return
	case "slow_down":
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	s.cookie(w, "device", "", -1)
	if res.StatusCode != http.StatusOK || token.Error != "" {
		http.Error(w, "sign-in expired or denied", http.StatusUnauthorized)
		return
	}
	t := (&oauth2.Token{RefreshToken: token.RefreshToken}).WithExtra(map[string]any{"id_token": token.IDToken})
	g, err := s.driver.verify(r.Context(), t, "")
	g.Offline = slices.Contains(strings.Fields(token.Scope), "offline_access")
	if g.Offline && err != nil {
		s.revokeDriver(r.Context(), token.RefreshToken)
	}
	if errors.Is(err, verificationUnavailable) {
		unavailable(w)
		return
	}
	if err != nil {
		s.endSSO(r.Context(), g.IDToken)
		http.Error(w, "driver access required", http.StatusForbidden)
		return
	}
	if err := s.issue(w, r, g); err != nil {
		if g.Offline {
			s.revokeDriver(r.Context(), g.Refresh)
		}
		if errors.Is(err, ErrDisabled) {
			s.endSSO(r.Context(), g.IDToken)
			http.Error(w, "account unavailable", http.StatusForbidden)
			return
		}
		unavailable(w)
		return
	}
	reply(w, map[string]User{"user": g.User})
}
