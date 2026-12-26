package app

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestIntakeQuota(t *testing.T) {
	now := time.Now()
	visits := newVisits()
	ip := netip.MustParseAddr("192.0.2.20")
	for i := 0; i < 6; i++ {
		if !visits.allow(ip, true, now) {
			t.Fatal("lost personal capacity")
		}
	}
	if visits.allow(ip, true, now) || !visits.allow(ip, false, now) || !visits.allow(ip, true, now.Add(30*time.Second)) {
		t.Fatal("separate read and submit budgets")
	}
	visits = newVisits()
	for i := 0; i < 45; i++ {
		if !visits.allow(netip.MustParseAddr(fmt.Sprintf("192.0.2.%d", i+1)), true, now) {
			t.Fatal("lost fleet capacity")
		}
	}
	guest := netip.MustParseAddr("198.51.100.3")
	if visits.allow(guest, true, now) || visits.clients[guest] != nil {
		t.Fatal("rejected new visitor was retained")
	}
	for i := 0; i < 6; i++ {
		if !visits.allow(guest, true, now.Add(12*time.Second)) {
			t.Fatal("rejected request consumed a token")
		}
	}
	visits = newVisits()
	for i := 0; i < 4100; i++ {
		addr := netip.AddrFrom4([4]byte{10, 0, byte(i >> 8), byte(i)})
		if !visits.allow(addr, false, now.Add(time.Duration(i)*time.Second)) {
			t.Fatal("visitor lockout")
		}
	}
	if len(visits.clients) != 4096 || visits.recent.Len() != 4096 || visits.clients[netip.MustParseAddr("10.0.0.1")] != nil {
		t.Fatal("wrong eviction")
	}
}
func TestOnlyTrustGateway(t *testing.T) {
	r := httptest.NewRequest("GET", "/api/schedule/customer", nil)
	r.RemoteAddr = "192.0.2.5:2000"
	r.Header.Set("X-Waygon-Client", "203.0.113.5")
	if visitorIP(r, true).String() != "192.0.2.5" {
		t.Fatal("public peer supplied address")
	}
	r.RemoteAddr = "172.19.0.2:60000"
	if visitorIP(r, true).String() != "203.0.113.5" || visitorIP(r, false).String() != "172.19.0.2" {
		t.Fatal("wrong forwarded address")
	}
	r.Header.Set("X-Waygon-Client", "2001:db8::bb")
	if visitorIP(r, true).String() != "2001:db8::" {
		t.Fatal("IPv6 household grouping")
	}
}
func TestBodyAndMethodLimits(t *testing.T) {
	endpoint := "/api/schedule/concierge"
	accepted := 0
	serve := intake(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			w.WriteHeader(413)
			return
		}
		accepted++
		w.WriteHeader(200)
	}))
	check := func(method, path, media string, n, want int, chunked bool) {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(strings.Repeat(" ", n)))
		if chunked {
			r.ContentLength = -1
		}
		if media != "" {
			r.Header.Set("Content-Type", media)
		}
		w := httptest.NewRecorder()
		serve(w, r)
		if w.Code != want {
			t.Fatalf("wanted %d got %d", want, w.Code)
		}
	}
	check("PUT", endpoint, "", 0, 405, false)
	check("GET", endpoint+"/x", "", 0, 404, false)
	check("GET", "/api/schedule/other", "", 0, 404, false)
	check("POST", endpoint, "text/plain", 12, 415, false)
	check("POST", endpoint, "application/json", (12<<10)+1, 413, false)
	check("POST", endpoint, "application/json", (12<<10)+1, 413, true)
	for i := 0; i < 5; i++ {
		check("POST", endpoint, "application/json; charset=UTF-8", 12<<10, 200, false)
	}
	check("POST", endpoint, "application/json", 5, 429, false)
	check("GET", endpoint, "", 0, 200, false)
	if accepted != 6 {
		t.Fatalf("unexpected accepted requests %d", accepted)
	}
}
