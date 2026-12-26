package app

import (
	"container/list"
	"mime"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// In production the Go listener is private. Caddy overwrites the client
// header. Never trust a forwarded address on a public or local dev listener.
func visitorIP(r *http.Request, proxy bool) netip.Addr {
	peer, _ := netip.ParseAddrPort(r.RemoteAddr)
	ip := peer.Addr().Unmap()
	if proxy && (ip.IsPrivate() || ip.IsLoopback()) {
		if forwarded, err := netip.ParseAddr(r.Header.Get("X-Waygon-Client")); err == nil {
			ip = forwarded.Unmap()
		}
	}
	if ip.Is6() {
		ip = netip.PrefixFrom(ip.WithZone(""), 64).Masked().Addr()
	}
	return ip
}

type visitor struct {
	ip           netip.Addr
	forms, reads *rate.Limiter
}

type visits struct {
	mu           sync.Mutex
	recent       list.List
	clients      map[netip.Addr]*list.Element
	forms, reads *rate.Limiter
}

func newVisits() *visits {
	return &visits{clients: make(map[netip.Addr]*list.Element), forms: rate.NewLimiter(rate.Every(2*time.Second), 45), reads: rate.NewLimiter(12, 60)}
}
func (v *visits) allow(ip netip.Addr, form bool, now time.Time) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	item := v.clients[ip]
	var who visitor
	if item != nil {
		who = item.Value.(visitor)
	} else {
		who = visitor{ip, rate.NewLimiter(rate.Every(30*time.Second), 6), rate.NewLimiter(1, 12)}
	}
	personal, global := who.reads, v.reads
	if form {
		personal, global = who.forms, v.forms
	}
	// Both limits are checked under one lock. Rejected traffic cannot keep a
	// stale entry alive or consume a place in the other bucket.
	if personal.TokensAt(now) < 1 || global.TokensAt(now) < 1 {
		return false
	}
	if !personal.AllowN(now, 1) || !global.AllowN(now, 1) {
		return false
	}
	if item != nil {
		v.recent.MoveToFront(item)
		return true
	}
	if len(v.clients) >= 4096 {
		expired := v.recent.Remove(v.recent.Back()).(visitor)
		delete(v.clients, expired.ip)
	}
	v.clients[ip] = v.recent.PushFront(who)
	return true
}

// Anonymous submission cannot affect the quota for loading the form.
func intake(routes http.Handler) http.HandlerFunc {
	clients := newVisits()
	proxy := strings.HasPrefix(os.Getenv("DISPATCH_ORIGIN"), "https://")
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/schedule/customer" && r.URL.Path != "/api/schedule/concierge" || r.URL.Path != r.URL.EscapedPath() {
			http.NotFound(w, r)
			return
		}
		form := r.Method == http.MethodPost
		if !form && r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET, POST")
			http.Error(w, "Use GET or POST.", http.StatusMethodNotAllowed)
			return
		}
		if form {
			if !jsonBody(w, r, 12<<10) {
				return
			}
		}
		if !clients.allow(visitorIP(r, proxy), form, time.Now()) {
			if form {
				w.Header().Set("Retry-After", "30")
			} else {
				w.Header().Set("Retry-After", "1")
			}
			http.Error(w, "Try again later.", 429)
			return
		}
		routes.ServeHTTP(w, r)
	}
}

func jsonBody(w http.ResponseWriter, r *http.Request, limit int64) bool {
	if media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); media != "application/json" {
		http.Error(w, "JSON required", http.StatusUnsupportedMediaType)
		return false
	}
	if r.ContentLength > limit {
		http.Error(w, "Request too large", http.StatusRequestEntityTooLarge)
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	return true
}
