package core

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgconn"
)

type Actor struct {
	Subject, Name string
	SessionDigest []byte `json:"-"`
	Driver        bool
}
type actorKey struct{}

func WithActor(ctx context.Context, actor Actor) context.Context {
	return context.WithValue(ctx, actorKey{}, actor)
}

func Current(ctx context.Context) Actor { return ctx.Value(actorKey{}).(Actor) }

type Response[T any] struct{ Body T }

func Result[T any](v T) *Response[T] { return &Response[T]{Body: v} }

type Request struct {
	RequestID string `json:"requestId" pattern:"^[A-Za-z0-9_-]{16,80}$"`
}
type Change struct {
	Request
	ID      string `json:"id,omitempty" maxLength:"64"`
	Version int    `json:"version" minimum:"0" maximum:"2147483646"`
}
type Saved struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
}

func Unavailable() error {
	return huma.Error503ServiceUnavailable("Data is temporarily unavailable. Please retry.")
}
func Invalid(s string) error { return huma.Error422UnprocessableEntity(s) }
func Conflict() error {
	return huma.Error409Conflict("This record changed. Refresh and review it before saving again.")
}
func WriteError(err error) error {
	var db *pgconn.PgError
	if errors.Is(err, sql.ErrNoRows) {
		return Conflict()
	}
	if errors.As(err, &db) && db.Code == "23505" {
		return huma.Error409Conflict("This value is already in use. Check the existing records.")
	}
	return Unavailable()
}

type Store struct {
	DB      *sql.DB
	Publish func()
}

func (s Store) Snapshot(ctx context.Context) (*sql.Tx, error) {
	return s.DB.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

// The write, audit entry and replay result commit together. Store only a
// receipt and a digest, never a second copy of the passenger or message body.
func Write[T any](ctx context.Context, s Store, op, key string, input any, apply func(*sql.Tx) (T, error)) (*Response[T], error) {
	return WriteIf(ctx, s, op, key, input, nil, apply)
}

// WriteIf checks a current policy before either applying or replaying a write.
func WriteIf[T any](ctx context.Context, s Store, op, key string, input any, check func(*sql.Tx) error, apply func(*sql.Tx) (T, error)) (*Response[T], error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	actor := Current(ctx)
	data, err := json.Marshal(input)
	if err != nil {
		return nil, Invalid("Check the submitted fields.")
	}
	signature := sha256.Sum256(append([]byte(op+"\n"), data...))
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, Unavailable()
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, actor.Subject+":"+key); err != nil {
		return nil, Unavailable()
	}
	if check != nil {
		if err := check(tx); err != nil {
			return nil, err
		}
	}
	var previous []byte
	var receipt []byte
	var result T
	err = tx.QueryRowContext(ctx, `SELECT signature,receipt FROM operation_log WHERE subject=$1 AND request_id=$2`, actor.Subject, key).Scan(&previous, &receipt)
	if err == nil {
		if !bytes.Equal(previous, signature[:]) {
			return nil, Conflict()
		}
		if json.Unmarshal(receipt, &result) != nil {
			return nil, Unavailable()
		}
		return Result(result), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, Unavailable()
	}
	result, err = apply(tx)
	if err != nil {
		return nil, err
	}
	receipt, err = json.Marshal(result)
	if err != nil {
		return nil, Unavailable()
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO operation_log(subject,author,operation,request_id,signature,receipt) VALUES ($1,$2,$3,$4,$5,$6)`, actor.Subject, actor.Name, op, key, signature[:], receipt)
	if err != nil {
		return nil, Unavailable()
	}
	err = tx.Commit()
	s.Publish()
	if err != nil {
		return nil, Unavailable()
	}
	return Result(result), nil
}

func Prepare(db *sql.DB) error {
	if _, err := db.Exec(`SELECT PostGIS_Version()`); err != nil {
		return errors.New("database requires PostGIS before migration")
	}
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS operation_log (
  subject text NOT NULL, author text NOT NULL, operation text NOT NULL,
  request_id text NOT NULL,signature bytea NOT NULL,receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(subject,request_id)
 );
 CREATE INDEX IF NOT EXISTS operation_date ON operation_log(created_at DESC);`)
	return err
}
