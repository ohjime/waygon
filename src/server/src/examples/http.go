// Package examples contains signed-in lessons with synthetic data.
package examples

import (
	"context"
	"database/sql"
	"net/http"
	"sync"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
)

const path = "/api/examples/greeting"
const methods = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS"

type Greeting struct {
	Word string `json:"word" minLength:"1" maxLength:"40"`
	Name string `json:"name" minLength:"1" maxLength:"40"`
}

type Recipient struct {
	Name string `json:"name" minLength:"1" maxLength:"40"`
}

type reply struct {
	Body struct {
		Message string `json:"message"`
	}
}

func render(g Greeting) (*reply, error) {
	out := &reply{}
	out.Body.Message = g.Word + ", " + g.Name + "!"
	return out, nil
}

type lessons struct{ db *sql.DB }

// Register only captures db in handlers. Schema generation passes nil.
func Register(mux *http.ServeMux, db *sql.DB) *huma.OpenAPI {
	config := huma.DefaultConfig("Open Wagon examples", "1.0.0")
	config.DocsPath, config.SchemasPath, config.OpenAPIPath = "", "", "/api/examples/openapi"
	config.CreateHooks = nil
	config.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"session": {Type: "apiKey", In: "cookie", Name: "dispatcher_session"},
	}
	config.Security = []map[string][]string{{"session": {}}}
	api := humago.New(mux, config)
	demo := lessons{db}
	huma.Get(api, "/api/examples/nearby", demo.nearby)
	huma.Post(api, "/api/examples/claim", demo.claim)

	var mu sync.Mutex
	initial := Greeting{Word: "Hello", Name: "World"}
	current := initial
	huma.Get(api, path, func(context.Context, *struct{}) (*reply, error) {
		mu.Lock()
		defer mu.Unlock()
		return render(current)
	})
	// Preview one greeting without changing the shared value.
	huma.Post(api, path, func(_ context.Context, in *struct{ Body Recipient }) (*reply, error) {
		return render(Greeting{Word: "Hello", Name: in.Body.Name})
	})
	huma.Put(api, path, func(_ context.Context, in *struct{ Body Greeting }) (*reply, error) {
		mu.Lock()
		defer mu.Unlock()
		current = in.Body
		return render(current)
	})
	huma.Patch(api, path, func(_ context.Context, in *struct{ Body Recipient }) (*reply, error) {
		mu.Lock()
		defer mu.Unlock()
		current.Name = in.Body.Name
		return render(current)
	})
	huma.Delete(api, path, func(context.Context, *struct{}) (*struct{}, error) {
		mu.Lock()
		defer mu.Unlock()
		current = initial
		return nil, nil
	})
	// A HEAD response reports the representation type, with no body.
	type headers struct {
		ContentType string `header:"Content-Type"`
	}
	huma.Register(api, huma.Operation{Method: http.MethodHead, Path: path, OperationID: "greeting-head", DefaultStatus: 200},
		func(context.Context, *struct{}) (*headers, error) {
			return &headers{ContentType: "application/json"}, nil
		})
	type options struct {
		Allow string `header:"Allow"`
	}
	huma.Register(api, huma.Operation{Method: http.MethodOptions, Path: path, OperationID: "greeting-options", DefaultStatus: 204},
		func(context.Context, *struct{}) (*options, error) { return &options{Allow: methods}, nil })
	return api.OpenAPI()
}
