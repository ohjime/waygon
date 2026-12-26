package auth

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

// A short-lived, authenticated cookie binds the one-time code to its initiating
// browser. The verifier and nonce never enter a redirect URL together.
type loginFlow struct {
	State, Nonce, Verifier string
	Expires                int64
	Vite                   bool
}

func (s *Service) writeFlow(w http.ResponseWriter, name string, value any, age int) {
	data, _ := json.Marshal(value)
	sealed := s.seal.Seal(nil, nil, data, []byte(name))
	s.cookie(w, name, base64.RawURLEncoding.EncodeToString(sealed), age)
}

func (s *Service) readFlow(r *http.Request, name string, dst any) bool {
	cookie, err := r.Cookie(s.cookieName(name))
	if err != nil {
		return false
	}
	data, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil {
		return false
	}
	clear, err := s.seal.Open(nil, nil, data, []byte(name))
	return err == nil && json.Unmarshal(clear, dst) == nil
}

func (s *Service) login(w http.ResponseWriter, r *http.Request) {
	flow := loginFlow{State: rand.Text(), Nonce: rand.Text(), Verifier: oauth2.GenerateVerifier(),
		Expires: time.Now().Add(5 * time.Minute).Unix(), Vite: !s.secure && r.Host == "127.0.0.1:5173"}
	s.writeFlow(w, "login", flow, 300)
	target := s.dispatch.AuthCodeURL(flow.State, oidc.Nonce(flow.Nonce), oauth2.S256ChallengeOption(flow.Verifier))
	http.Redirect(w, r, target, http.StatusSeeOther)
}

func (s *Service) callback(w http.ResponseWriter, r *http.Request) {
	var flow loginFlow
	q := r.URL.Query()
	if !s.readFlow(r, "login", &flow) || flow.Expires <= time.Now().Unix() || flow.State != q.Get("state") ||
		(q.Has("iss") && q.Get("iss") != s.config.AuthOrigin+realm) {
		http.Error(w, "Sign-in expired. Return to Dispatch and sign in again.", http.StatusBadRequest)
		return
	}
	s.cookie(w, "login", "", -1)
	home := s.config.DispatchOrigin + "/"
	if flow.Vite && !s.secure {
		home = "http://127.0.0.1:5173/"
	}
	if q.Get("code") == "" || q.Has("error") {
		http.Redirect(w, r, home+"?login=cancelled", http.StatusSeeOther)
		return
	}
	tokens, err := s.dispatch.Exchange(s.oauthContext(r.Context()), q.Get("code"), oauth2.VerifierOption(flow.Verifier))
	if err != nil {
		http.Redirect(w, r, home+"?login=failed", http.StatusSeeOther)
		return
	}
	g, err := s.dispatch.verify(r.Context(), tokens, flow.Nonce)
	if errors.Is(err, verificationUnavailable) {
		unavailable(w)
		return
	}
	if err != nil {
		// A non-dispatch identity must be able to try again with the correct user.
		s.endSSO(r.Context(), g.IDToken)
		http.Redirect(w, r, home+"?login=denied", http.StatusSeeOther)
		return
	}
	if err := s.issue(w, r, g); err != nil {
		if errors.Is(err, ErrDisabled) {
			s.endSSO(r.Context(), g.IDToken)
			http.Redirect(w, r, home+"?login=denied", http.StatusSeeOther)
			return
		}
		unavailable(w)
		return
	}
	http.Redirect(w, r, home, http.StatusSeeOther)
}
