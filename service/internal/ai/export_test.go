package ai

import (
	"context"
	"errors"
	"net/netip"
	"time"
)

// No test asks real DNS: every name fails to resolve, and isLocal reads its
// shape, unless a test resolves names with SetLookup. A provider that says
// "not now" is asked again at once, and every piece of an answer is
// previewed unless a test paces them with SetPreviewEvery.
func init() {
	previewEvery = 0
	lookupIP = func(context.Context, string) ([]netip.Addr, error) { return nil, errors.New("no DNS in tests") }
	retryWaits = []time.Duration{time.Millisecond, time.Millisecond}
}

// SetLookup resolves names from hosts for a test and forgets every
// earlier answer.
func SetLookup(hosts map[string][]netip.Addr) (restore func()) {
	old := lookupIP
	lookupIP = func(_ context.Context, h string) ([]netip.Addr, error) {
		if ips, ok := hosts[h]; ok {
			return ips, nil
		}
		return nil, errors.New("no such host")
	}
	localNames.Clear()
	return func() { lookupIP = old; localNames.Clear() }
}

// SetPingEvery shortens the watch stream's ping for a test.
func SetPingEvery(d time.Duration) (restore func()) {
	old := pingEvery
	pingEvery = d
	return func() { pingEvery = old }
}

// Wait returns once every run has ended and been recorded.
func (js *Jobs) Wait() { js.wg.Wait() }

// SetPushAfter replaces the push grace timer: after gets each pending push.
func (js *Jobs) SetPushAfter(after func(push func())) { js.after = after }

// PingEvery is the watch stream's ping interval.
func PingEvery() time.Duration { return pingEvery }

// SetFirstByteTimeout shortens the wait for a model's first byte for a test.
func SetFirstByteTimeout(d time.Duration) (restore func()) {
	old := firstByteTimeout
	firstByteTimeout = d
	return func() { firstByteTimeout = old }
}

// ModelKey is the key job id still holds for its model.
func (js *Jobs) ModelKey(id string) string {
	js.mu.Lock()
	defer js.mu.Unlock()
	return js.jobs[id].in.Model.Key
}

// ReadPage is readPage, for its refusals' locations.
var ReadPage = readPage

// Omit leaves field out of m's requests, as a provider's refusal does.
func (c *Client) Omit(m Model, field string) { c.omit(m, field) }

// NoteFailure records a failed task on m, as a task's end does.
func (c *Client) NoteFailure(m Model, reason string, err error) { c.noteFailure(m, reason, err) }

// ListTimeout is a list request's own deadline.
func ListTimeout() time.Duration { return listTimeout }

// SetListTimeout shortens a list request's own deadline for a test.
func SetListTimeout(d time.Duration) (restore func()) {
	old := listTimeout
	listTimeout = d
	return func() { listTimeout = old }
}

// SetPreviewEvery paces a run's previews for a test.
func SetPreviewEvery(d time.Duration) (restore func()) {
	old := previewEvery
	previewEvery = d
	return func() { previewEvery = old }
}
