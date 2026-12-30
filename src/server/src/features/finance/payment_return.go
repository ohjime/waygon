package finance

import (
	"crypto/rand"
	"embed"
	"html/template"
	"net/http"
)

//go:embed payment_return.html
var returnFiles embed.FS

var returnPage = template.Must(template.ParseFS(returnFiles, "payment_return.html"))

// Stripe uses this same public landing page after completion and cancellation.
// No customer identifiers, return destinations or payment results come from the URL.
func paymentReturn(w http.ResponseWriter, _ *http.Request) {
	nonce := rand.Text()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'")
	_ = returnPage.Execute(w, nonce)
}
