package proxy

import (
	"net/http"
	"net/url"
	"slices"
	"strings"

	"workbench/internal/config"
	"workbench/internal/telemetry"
)

// External agent teammates' runners work outside t10 and call in, so they reach
// t10 here, at the one address people use, rather than at services that are
// only inside the cluster. A runner has no session: its runner key, or a
// firing's token, passes through unchanged, and the service behind checks it.
// See t10-agent-control's docs/external-teammates.md.

// runnerRoutes are the first parts of t10-automations' runner routes.
var runnerRoutes = []string{"lease", "firings", "disconnect"}

// runnerForwarded is what a runner may pass on: an MCP client's headers too.
var runnerForwarded = []string{"Accept", "Content-Type", "Last-Event-ID", "Mcp-Session-Id", "Mcp-Protocol-Version"}

// Runner passes a runner's call to t10-automations, mapping /runner/v1/x to
// /v1/runner/x.
func (p *Proxy) Runner(w http.ResponseWriter, r *http.Request, path string) {
	first, _, _ := strings.Cut(path, "/")
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "automations" })
	if i < 0 || !slices.Contains(runnerRoutes, first) || slices.Contains(strings.Split(path, "/"), "..") {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	p.forwardRunner(w, r, modules[i].URL.JoinPath("v1", "runner", path))
}

// RunnerMCP passes a runner's MCP call, with its firing's token, to the tool
// gateway's collab tools.
func (p *Proxy) RunnerMCP(w http.ResponseWriter, r *http.Request) {
	if p.Tools == nil {
		WriteError(w, http.StatusNotFound, "not_found", "external teammates' tools aren't set up here")
		return
	}
	p.forwardRunner(w, r, p.Tools.JoinPath("mcp", "collab"))
}

// sessionsRoute is one t10-sessions route, by method and path parts, where
// "*" is one segment, a session ID.
type sessionsRoute struct {
	method string
	parts  []string
}

// runnerSessions are the t10-sessions routes a runner's sessions token may
// call, by method: shipping a session it runs, reading how far it's stored,
// and reading which of its account's sessions were deleted. No route that
// reads words is here.
var runnerSessions = []sessionsRoute{
	{http.MethodPost, []string{"sessions", "*", "records"}},
	{http.MethodGet, []string{"sessions", "*", "position"}},
	{http.MethodGet, []string{"runner", "deletions"}},
}

// RunnerSessions passes a runner's archive call, with its firing's sessions
// token, to t10-sessions, the sessions module, mapping /runner/sessions/v1/x
// to /v1/x.
func (p *Proxy) RunnerSessions(w http.ResponseWriter, r *http.Request, path string) {
	modules := p.moduleList()
	i := slices.IndexFunc(modules, func(m config.Agent) bool { return m.Name == "sessions" })
	if i < 0 {
		WriteError(w, http.StatusNotFound, "not_found", "the session archive isn't set up here")
		return
	}
	archive := modules[i].URL
	rest, ok := strings.CutPrefix(path, "v1/")
	parts := strings.Split(rest, "/")
	allowed := ok && slices.ContainsFunc(runnerSessions, func(route sessionsRoute) bool {
		if route.method != r.Method || len(route.parts) != len(parts) {
			return false
		}
		for i, part := range route.parts {
			if parts[i] == "" || parts[i] == "." || parts[i] == ".." || (part != "*" && part != parts[i]) {
				return false
			}
		}
		return true
	})
	if !allowed {
		WriteError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	p.forwardRunner(w, r, archive.JoinPath(append([]string{"v1"}, parts...)...))
}

func (p *Proxy) forwardRunner(w http.ResponseWriter, r *http.Request, target *url.URL) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || strings.TrimSpace(token) == "" {
		w.Header().Set("WWW-Authenticate", "Bearer")
		WriteError(w, http.StatusUnauthorized, "unauthorized", "a runner key or a firing's token is required")
		return
	}
	headers := http.Header{}
	for _, name := range runnerForwarded {
		if value := r.Header.Get(name); value != "" {
			headers.Set(name, value)
		}
	}
	headers.Set(clientHeader, "t10-runner")
	telemetry.Inject(r.Context(), headers)
	p.forward(w, r, target, headers, token)
}
