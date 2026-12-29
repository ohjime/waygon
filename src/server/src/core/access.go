package core

import (
	"context"
	"database/sql"
	"errors"

	"github.com/danielgtaylor/huma/v2"
)

// Keycloak controls web sign-in. Waygon owns the narrower staff permissions.
// Concurrent demotion and privileged writes serialize on the operator row.
func Administrator(ctx context.Context, tx *sql.Tx, writing bool) (bool, error) {
	query := "SELECT NOT dispatch_only FROM fleet_members WHERE role='admin' AND subject=$1 AND NOT disabled"
	if writing {
		query += " FOR SHARE"
	}
	var allowed bool
	err := tx.QueryRowContext(ctx, query, Current(ctx).Subject).Scan(&allowed)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, Unavailable()
	}
	return allowed, nil
}

func AdminRequired() error {
	return &huma.ErrorModel{Status: 403, Type: "urn:waygon:admin-required", Title: "Administrator access required", Detail: "Only an administrator can do that. Refresh to check your access."}
}

func AdminWrite(ctx context.Context) func(*sql.Tx) error {
	return func(tx *sql.Tx) error {
		allowed, err := Administrator(ctx, tx, true)
		if err != nil {
			return err
		}
		if !allowed {
			return AdminRequired()
		}
		return nil
	}
}

// DispatchWrite verifies the active web membership inside the transaction,
// including retries. Only staff administration requires the broader grant.
func DispatchWrite(ctx context.Context, tx *sql.Tx) error {
	var ok bool
	err := tx.QueryRowContext(ctx, "SELECT true FROM fleet_members WHERE role='admin' AND subject=$1 AND NOT disabled FOR SHARE", Current(ctx).Subject).Scan(&ok)
	if errors.Is(err, sql.ErrNoRows) {
		return huma.Error403Forbidden("Active dispatch access is required.")
	}
	if err != nil {
		return Unavailable()
	}
	return nil
}
