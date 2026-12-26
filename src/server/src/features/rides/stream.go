package rides

import (
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

// A single process is the only writer. Coalesce invalidations for slow readers.
// On every reconnect the browser refetches PostgreSQL's current state.
type stream struct {
	mu      sync.Mutex
	clients map[chan struct{}]struct{}
}

func (s *stream) publish() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.clients {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
func (s *stream) subscribe() (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	s.mu.Lock()
	if s.clients == nil {
		s.clients = make(map[chan struct{}]struct{})
	}
	s.clients[ch] = struct{}{}
	s.mu.Unlock()
	return ch, func() { s.mu.Lock(); delete(s.clients, ch); s.mu.Unlock() }
}

func (s *stream) register(api huma.API, mux *http.ServeMux, active func(*http.Request) bool) {
	const path = "/api/dispatch/events"
	api.OpenAPI().AddOperation(&huma.Operation{Method: "GET", Path: path, OperationID: "dispatch-events",
		Summary: "Refetch Dispatch state on connect or change", Responses: map[string]*huma.Response{
			"200": {Description: "Invalidation stream without ride data", Content: map[string]*huma.MediaType{
				"text/event-stream": {Schema: &huma.Schema{Type: "string"}}}},
		}})
	mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(405)
			return
		}
		ch, unsubscribe := s.subscribe()
		defer unsubscribe()
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store, no-transform")
		control := http.NewResponseController(w)
		send := func(message string) bool {
			if control.SetWriteDeadline(time.Now().Add(5*time.Second)) != nil {
				return false
			}
			if _, err := io.WriteString(w, message); err != nil || control.Flush() != nil {
				return false
			}
			return control.SetWriteDeadline(time.Time{}) == nil
		}
		const update = "data: refresh\n\n"
		if !send(update) {
			return
		}
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-r.Context().Done():
				return
			case <-ticker.C:
				if !active(r) || !send(": keepalive\n\n") {
					return
				}
			case <-ch:
				if !send(update) {
					return
				}
			}
		}
	})
}
