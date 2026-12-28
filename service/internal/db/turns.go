package db

import (
	"context"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"time"
)

// turnWait is how long a writer waits for its turn: long enough for a burst
// on a stalled machine, short enough that a transaction that never ends
// fails the writers behind it instead of collecting them.
const turnWait = 30 * time.Second

// ErrNoTurn is returned to a writer whose turn did not come within turnWait;
// IsBusy recognizes it.
var ErrNoTurn = errors.New("the writers before this one took too long")

// turns lets one connection of the pool write at a time, in the order they
// asked. SQLite has one writer too, but no line for it: a waiting connection
// sleeps and tries again, up to 100 ms apart, and whoever tries in the right
// moment wins. In a burst the unlucky ones lose until busy_timeout runs out
// and fail with "database is locked".
//
// It sits under database/sql because the app's writes pass there: a
// transaction, a statement on its own and a migration alike (a statement
// prepared by hand would not; there is none). Reads never
// wait. busy_timeout stays for what is outside the line, another process.
type turns struct {
	driver.Connector
	// line holds the writer's token. Go serves the senders blocked on a
	// channel first come, first served.
	line chan struct{}
}

func (t turns) Connect(ctx context.Context) (driver.Conn, error) {
	c, err := t.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	sc, ok := c.(sqliteConn)
	if !ok {
		_ = c.Close()
		return nil, fmt.Errorf("sqlite connection %T lacks an interface database/sql needs", c)
	}
	return &turnConn{sqliteConn: sc, line: t.line}, nil
}

// sqliteConn is what the driver's connections implement. database/sql finds
// the optional interfaces by type assertion, so turnConn has to carry each.
type sqliteConn interface {
	driver.Conn
	driver.ConnBeginTx
	driver.ConnPrepareContext
	driver.ExecerContext
	driver.QueryerContext
	driver.Pinger
	driver.SessionResetter
	driver.Validator
}

// turnConn waits for its turn before it writes. database/sql uses a
// connection from one goroutine at a time, so inTx needs no lock.
type turnConn struct {
	sqliteConn
	line chan struct{}
	inTx bool // the open transaction holds the turn
}

func (c *turnConn) wait(ctx context.Context) error {
	timeout := time.NewTimer(turnWait)
	defer timeout.Stop()
	select {
	case c.line <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-timeout.C:
		return ErrNoTurn
	}
}

func (c *turnConn) done() { <-c.line }

func (c *turnConn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	if opts.ReadOnly {
		return c.sqliteConn.BeginTx(ctx, opts)
	}
	if err := c.wait(ctx); err != nil {
		return nil, err
	}
	tx, err := c.sqliteConn.BeginTx(ctx, opts)
	if err != nil {
		c.done()
		return nil, err
	}
	c.inTx = true
	return turnTx{tx, c}, nil
}

func (c *turnConn) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	if !c.inTx {
		if err := c.wait(ctx); err != nil {
			return nil, err
		}
		defer c.done()
	}
	return c.sqliteConn.ExecContext(ctx, query, args)
}

// QueryContext waits only for a statement that writes and returns rows. The
// driver takes the write lock before it returns the rows and keeps it until
// they are closed, so the next writer may meet it for that moment;
// busy_timeout covers it.
func (c *turnConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	if !c.inTx && strings.Contains(query, "RETURNING") {
		if err := c.wait(ctx); err != nil {
			return nil, err
		}
		defer c.done()
	}
	return c.sqliteConn.QueryContext(ctx, query, args)
}

// turnTx gives the turn back when the transaction ends. database/sql ends
// each one exactly once, also when its context is canceled.
type turnTx struct {
	driver.Tx
	c *turnConn
}

func (t turnTx) Commit() error {
	defer t.end()
	return t.Tx.Commit()
}

func (t turnTx) Rollback() error {
	defer t.end()
	return t.Tx.Rollback()
}

func (t turnTx) end() {
	t.c.inTx = false
	t.c.done()
}
