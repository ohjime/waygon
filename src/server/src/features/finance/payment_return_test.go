package finance

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func TestPaymentReturn(t *testing.T) {
	nonce := regexp.MustCompile(`script-src 'nonce-([A-Za-z0-9]+)'`)
	var previous string
	for _, query := range []string{"", "?next=https://example.invalid&status=paid&session_id=sample_private_id"} {
		w := httptest.NewRecorder()
		paymentReturn(w, httptest.NewRequest("GET", "/payment/return"+query, nil))
		if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "text/html; charset=utf-8" {
			t.Fatal("expected the standalone HTML return page")
		}
		policy, body := w.Header().Get("Content-Security-Policy"), w.Body.String()
		m := nonce.FindStringSubmatch(policy)
		if len(m) != 2 || m[1] == previous || !strings.Contains(policy, "style-src 'nonce-"+m[1]+"'") ||
			!strings.Contains(policy, "default-src 'none'") || !strings.Contains(policy, "frame-ancestors 'none'") {
			t.Fatal("the return page needs a fresh nonce and a self-contained policy")
		}
		previous = m[1]
		for _, want := range []string{`<script nonce="` + previous + `">`, `<style nonce="` + previous + `">`, "window.close()", `href="/"`, "Back to Dispatch", "width=device-width"} {
			if !strings.Contains(body, want) {
				t.Fatalf("return page missing %s", want)
			}
		}
		for _, unsafe := range []string{"example.invalid", "sample_private_id", "paid", "window.opener", "location.search", "location.hash"} {
			if strings.Contains(body, unsafe) {
				t.Fatalf("return page must not depend on %q", unsafe)
			}
		}
	}
}
