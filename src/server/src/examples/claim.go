package examples

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

// Prepare creates only the scratch table. Clear interrupted runs older than the
// request and cleanup deadlines without touching another active demonstration.
func Prepare(db *sql.DB) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS example_claims (
			id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			driver text,
			created_at timestamptz NOT NULL DEFAULT now()
		);
		DELETE FROM example_claims WHERE created_at < now() - interval '1 minute'`)
	return err
}

type ClaimAttempt struct {
	Driver  string `json:"driver"`
	Claimed bool   `json:"claimed"`
}

type claimReply struct {
	Body struct {
		Winner   string         `json:"winner"`
		Attempts []ClaimAttempt `json:"attempts" nullable:"false"`
	}
}

type claimInput struct {
	Body struct{}
}

func (l lessons) claim(ctx context.Context, _ *claimInput) (*claimReply, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var id int64
	err := l.db.QueryRowContext(ctx, "INSERT INTO example_claims DEFAULT VALUES RETURNING id").Scan(&id)
	if err != nil {
		return nil, huma.Error503ServiceUnavailable("could not create a sample job")
	}

	// Each goroutine writes its own result. The database decides the winner.
	attempts := []ClaimAttempt{{Driver: "D1"}, {Driver: "D2"}}
	var failures [2]error
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range attempts {
		wg.Go(func() {
			<-start
			var driver string
			err := l.db.QueryRowContext(ctx, `
				UPDATE example_claims SET driver = $1
				WHERE id = $2 AND driver IS NULL
				RETURNING driver`, attempts[i].Driver, id).Scan(&driver)
			switch {
			case err == nil:
				attempts[i].Claimed = driver == attempts[i].Driver
			case !errors.Is(err, sql.ErrNoRows):
				failures[i] = err
			}
		})
	}
	close(start)
	wg.Wait()

	// Read the persisted winner and remove this run's row in one statement.
	// Even when the client disconnects, give cleanup its own short deadline.
	cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer stop()
	out := &claimReply{}
	err = l.db.QueryRowContext(cleanup, "DELETE FROM example_claims WHERE id = $1 RETURNING driver", id).Scan(&out.Body.Winner)
	if err != nil || failures[0] != nil || failures[1] != nil {
		return nil, huma.Error503ServiceUnavailable("claim demonstration unavailable")
	}
	if attempts[0].Claimed == attempts[1].Claimed {
		return nil, huma.Error500InternalServerError("expected one successful claim")
	}
	for _, attempt := range attempts {
		if attempt.Claimed && attempt.Driver != out.Body.Winner {
			return nil, huma.Error500InternalServerError("claim did not match the saved driver")
		}
	}
	out.Body.Attempts = attempts
	return out, nil
}
