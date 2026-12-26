package examples

import (
	"context"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
)

// The browser sends the session cookie on the upgrade request. Check it again
// before every reply so an old connection cannot outlive a revoked session.
func Echo(active func(*http.Request) bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		scheme := "http://"
		if r.TLS != nil {
			scheme = "https://"
		}
		if r.Header.Get("Origin") != scheme+r.Host {
			http.Error(w, "same origin required", http.StatusForbidden)
			return
		}
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		conn.SetReadLimit(1024)
		for {
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
			kind, data, err := conn.Read(ctx)
			cancel()
			if err != nil {
				return
			}
			if !active(r) {
				conn.Close(websocket.StatusPolicyViolation, "session ended")
				return
			}
			if kind != websocket.MessageText || !utf8.Valid(data) {
				conn.Close(websocket.StatusUnsupportedData, "text only")
				return
			}
			ctx, cancel = context.WithTimeout(r.Context(), 5*time.Second)
			err = conn.Write(ctx, kind, data)
			cancel()
			if err != nil {
				return
			}
		}
	}
}
