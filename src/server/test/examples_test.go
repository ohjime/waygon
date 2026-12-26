package server_test

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"evertransit.local/server/src/app"
	"evertransit.local/server/src/features/auth"
	"github.com/coder/websocket"
)

func TestExamples(t *testing.T) {
	db := testDatabase(t)
	password := rand.Text()
	if err := auth.SeedAdmin(db, "dispatcher@example.test", password); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(app.New(db, ""))
	defer server.Close()
	client := server.Client()
	client.Jar, _ = cookiejar.New(nil)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	request := func(t *testing.T, method, path, body string, status int) (http.Header, []byte) {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, method, server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != status {
			t.Fatalf("%s %s got %d, want %d", method, path, res.StatusCode, status)
		}
		if (method == "HEAD" || status == 204) && len(data) != 0 {
			t.Fatal("unexpected body")
		}
		return res.Header, data
	}
	call := func(method, path, body string, status int, message string) http.Header {
		t.Helper()
		headers, data := request(t, method, path, body, status)
		var reply struct{ Message string }
		if message != "" && (json.Unmarshal(data, &reply) != nil || reply.Message != message) {
			t.Fatalf("%s got %q, want %q", method, reply.Message, message)
		}
		return headers
	}
	dial := func(origin string, status int) *websocket.Conn {
		t.Helper()
		conn, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/examples/socket",
			&websocket.DialOptions{HTTPClient: client, HTTPHeader: http.Header{"Origin": {origin}}})
		if res == nil || res.StatusCode != status || (err == nil) != (status == 101) {
			t.Fatalf("expected socket status %d, got %v", status, err)
		}
		return conn
	}
	const path = "/api/examples/greeting"
	const nearby = "/api/examples/nearby"
	const claim = "/api/examples/claim"
	call("GET", path, "", 401, "")
	call("GET", nearby, "", 401, "")
	call("POST", claim, "{}", 401, "")
	call("GET", "/api/examples/openapi.json", "", 401, "")
	dial(server.URL, 401)
	call("POST", "/api/auth/login", `{"email":"dispatcher@example.test","password":"`+password+`"}`, 200, "")
	t.Run("live schema matches the generated document", func(t *testing.T) {
		_, live := request(t, "GET", "/api/examples/openapi.json", "", 200)
		saved, err := os.ReadFile("../openapi.json")
		if err != nil {
			t.Fatal(err)
		}
		var got, want any
		if json.Unmarshal(live, &got) != nil || json.Unmarshal(saved, &want) != nil || !reflect.DeepEqual(got, want) {
			t.Fatal("runtime and generated OpenAPI differ")
		}
	})
	t.Run("nearby filters and sorts by meters", func(t *testing.T) {
		_, data := request(t, "GET", nearby, "", 200)
		type driver struct {
			ID     string
			Meters int
		}
		var body struct{ Drivers []driver }
		want := []driver{{"D1", 1113}, {"D2", 3340}}
		if json.Unmarshal(data, &body) != nil || !reflect.DeepEqual(body.Drivers, want) {
			t.Fatalf("unexpected nearby response %s", data)
		}
	})
	t.Run("independent races", func(t *testing.T) {
		for range 6 {
			t.Run("one winner", func(t *testing.T) {
				t.Parallel()
				_, data := request(t, "POST", claim, "{}", 200)
				var body struct {
					Winner   string
					Attempts []struct {
						Driver  string
						Claimed *bool
					}
				}
				if json.Unmarshal(data, &body) != nil || len(body.Attempts) != 2 || (body.Winner != "D1" && body.Winner != "D2") {
					t.Fatalf("unexpected claim response %s", data)
				}
				for i, name := range []string{"D1", "D2"} {
					a := body.Attempts[i]
					if a.Driver != name || a.Claimed == nil || *a.Claimed != (body.Winner == name) {
						t.Fatalf("attempts disagree with winner %s", data)
					}
				}
			})
		}
	})
	var remaining int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM example_claims").Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("claim rows after concurrent runs = %d, error = %v", remaining, err)
	}
	call("GET", path, "", 200, "Hello, World!")
	call("POST", path, `{"name":"Alex"}`, 200, "Hello, Alex!")
	call("GET", path, "", 200, "Hello, World!")
	call("PUT", path, `{"word":"Hi","name":"Alex"}`, 200, "Hi, Alex!")
	call("PUT", path, `{"name":"Alex"}`, 422, "")
	call("PATCH", path, `{"name":"Sam","word":"Oops"}`, 422, "")
	call("PATCH", path, `{"name":"Sam"}`, 200, "Hi, Sam!")
	call("GET", path, "", 200, "Hi, Sam!")
	if call("HEAD", path, "", 200, "").Get("Content-Type") != "application/json" {
		t.Fatal("missing content type")
	}
	if call("OPTIONS", path, "", 204, "").Get("Allow") != "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS" {
		t.Fatal("incorrect Allow")
	}
	call("DELETE", path, "", 204, "")
	call("GET", path, "", 200, "Hello, World!")

	dial("https://other.example.test", 403)
	ws := dial(server.URL, 101)
	defer ws.CloseNow()
	send := func(text string) {
		t.Helper()
		if err := ws.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
			t.Fatal(err)
		}
	}
	for _, text := range []string{"hello", "again"} {
		send(text)
		kind, msg, err := ws.Read(ctx)
		if err != nil || kind != websocket.MessageText || string(msg) != text {
			t.Fatalf("bad echo %q: %v", msg, err)
		}
	}
	call("POST", "/api/auth/logout", "{}", 204, "")
	send("after logout")
	if _, _, err := ws.Read(ctx); websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Fatalf("expected socket revocation, got %v", err)
	}
}
