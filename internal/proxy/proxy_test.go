package proxy

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"workbench/internal/config"
)

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func TestAgentAddsTokenAndDropsBrowserHeaders(t *testing.T) {
	var got *http.Request
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		w.WriteHeader(http.StatusAccepted)
	}))
	defer upstream.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, upstream.URL)}}, nil, nil)

	r := httptest.NewRequest("POST", "/api/agents/assistant/agent", strings.NewReader("{}"))
	r.Header.Set("Cookie", "wb_session=secret")
	r.Header.Set("Origin", "http://127.0.0.1:8083")
	r.Header.Set("Authorization", "Bearer forged")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Turn-ID", "4bf92f3577b34da6a3ce929d0e0e4736")
	r.Header.Set("Agent-Method", "session.prompt")
	r.Header.Set("X-Unknown", "value")
	w := httptest.NewRecorder()
	p.Agent(w, r, "assistant", "user-token", func() bool { return true })

	if w.Code != http.StatusAccepted {
		t.Fatalf("status = %d", w.Code)
	}
	if got.URL.Path != "/agent" {
		t.Errorf("path = %q", got.URL.Path)
	}
	if got.Header.Get("Authorization") != "Bearer user-token" {
		t.Errorf("Authorization = %q", got.Header.Get("Authorization"))
	}
	if got.Header.Get("Agent-Method") != "session.prompt" {
		t.Errorf("Agent-Method = %q", got.Header.Get("Agent-Method"))
	}
	for _, name := range []string{"Cookie", "Origin", "X-Unknown"} {
		if got.Header.Get(name) != "" {
			t.Errorf("%s passed through", name)
		}
	}
	if !strings.HasPrefix(got.Header.Get("traceparent"), "00-4bf92f3577b34da6a3ce929d0e0e4736-") {
		t.Errorf("traceparent = %q, want the turn's trace", got.Header.Get("traceparent"))
	}
}

func TestAgentRoutesOnSessionReplica(t *testing.T) {
	hit := ""
	server := func(name string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { hit = name }))
	}
	first, second := server("first"), server("second")
	defer first.Close()
	defer second.Close()
	p := New([]config.Agent{
		{Name: "assistant", URL: mustURL(t, first.URL)},
		{Name: "assistant.r2", URL: mustURL(t, second.URL)},
	}, nil, nil)

	for session, want := range map[string]string{"assistant.r2.7": "second", "assistant.r1.7": "first", "": "first"} {
		r := httptest.NewRequest("GET", "/api/agents/assistant/agent", nil)
		r.Header.Set(sessionHeader, session)
		p.Agent(httptest.NewRecorder(), r, "assistant", "token", func() bool { return true })
		if hit != want {
			t.Errorf("session %q went to %q, want %q", session, hit, want)
		}
	}
}

func TestUnknownAgent(t *testing.T) {
	p := New(nil, nil, nil)
	w := httptest.NewRecorder()
	p.Agent(w, httptest.NewRequest("GET", "/x", nil), "ghost", "token", func() bool { return true })
	if w.Code != http.StatusNotFound {
		t.Errorf("status = %d", w.Code)
	}
}

func module(t *testing.T, id, address string) []config.Agent {
	t.Helper()
	return []config.Agent{{Name: id, URL: mustURL(t, address)}}
}

func TestModuleMapsPathAndKeepsQuery(t *testing.T) {
	var got string
	upstream := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = r.URL.RequestURI() }))
	defer upstream.Close()
	p := New(nil, module(t, "collab", upstream.URL), nil)
	p.Module(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/modules/collab/offers?box=inbox", nil), "collab", "offers", "token")
	if got != "/v1/offers?box=inbox" {
		t.Errorf("upstream got %q", got)
	}
	// The web kit's ontology client names the version itself.
	p.Module(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/modules/collab/v1/ontology", nil), "collab", "v1/ontology", "token")
	if got != "/v1/ontology" {
		t.Errorf("upstream got %q", got)
	}
}

func TestUnknownModule(t *testing.T) {
	w := httptest.NewRecorder()
	New(nil, nil, nil).Module(w, httptest.NewRequest("GET", "/api/modules/collab/offers", nil), "collab", "offers", "token")
	if w.Code != http.StatusNotFound || !strings.Contains(w.Body.String(), "unknown_module") {
		t.Errorf("got %d %s", w.Code, w.Body)
	}
}

func TestSetModulesAddsAndRemovesWhileServing(t *testing.T) {
	var got string
	upstream := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = r.URL.Path }))
	defer upstream.Close()
	p := New(nil, module(t, "collab", upstream.URL), nil)
	added, removed := p.SetModules(append(module(t, "collab", upstream.URL), module(t, "facilities", upstream.URL)...))
	if !slices.Equal(added, []string{"facilities"}) || len(removed) != 0 {
		t.Errorf("added %v removed %v", added, removed)
	}
	p.Module(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/modules/facilities/attention", nil), "facilities", "attention", "token")
	if got != "/v1/attention" {
		t.Errorf("upstream got %q", got)
	}
	if added, removed = p.SetModules(module(t, "facilities", upstream.URL)); len(added) != 0 || !slices.Equal(removed, []string{"collab"}) {
		t.Errorf("added %v removed %v", added, removed)
	}
	w := httptest.NewRecorder()
	p.Module(w, httptest.NewRequest("GET", "/api/modules/collab/offers", nil), "collab", "offers", "token")
	if w.Code != http.StatusNotFound {
		t.Errorf("removed module answered %d", w.Code)
	}
}

func TestManifestsSeparateOffFromDown(t *testing.T) {
	serve := func(id, body string, status int) *httptest.Server {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/module" || r.Header.Get("Authorization") != "Bearer token" {
				t.Errorf("%s got %s %q", id, r.URL.Path, r.Header.Get("Authorization"))
			}
			w.WriteHeader(status)
			_, _ = io.WriteString(w, body)
		}))
		t.Cleanup(s.Close)
		return s
	}
	modules := []config.Agent{
		{Name: "collab", URL: mustURL(t, serve("collab", `{"id":"collab","api_version":1,"enabled":true,"features":["attention","auto_apply"],"action_prefix":"work"}`, 200).URL)},
		{Name: "off", URL: mustURL(t, serve("off", `{"id":"off","api_version":1,"enabled":false}`, 200).URL)},
		{Name: "down", URL: mustURL(t, serve("down", ``, 503).URL)},
		{Name: "wrong", URL: mustURL(t, serve("wrong", `{"id":"other","api_version":1,"enabled":true}`, 200).URL)},
	}
	got, unavailable := New(nil, modules, nil).Manifests(context.Background(), "token")
	if len(got) != 1 || got[0].ID != "collab" || got[0].APIVersion != 1 || got[0].ActionPrefix != "work" {
		t.Errorf("manifests = %+v", got)
	}
	if !slices.Equal(unavailable, []string{"down", "wrong"}) {
		t.Errorf("unavailable = %v", unavailable)
	}
}

func TestUpstreamDownAnswersJSON(t *testing.T) {
	upstream := httptest.NewServer(http.NotFoundHandler())
	address := upstream.URL
	upstream.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, address)}}, nil, nil)
	w := httptest.NewRecorder()
	p.Agent(w, httptest.NewRequest("GET", "/x", nil), "assistant", "token", func() bool { return true })
	if w.Code != http.StatusBadGateway || !strings.Contains(w.Body.String(), "upstream_unavailable") {
		t.Errorf("got %d %s", w.Code, w.Body)
	}
}

// An event must reach the browser as it happens, not when the stream closes.
func TestEventStreamFlushesEachEvent(t *testing.T) {
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Last-Event-ID") != "abc-1" {
			t.Errorf("Last-Event-ID = %q", r.Header.Get("Last-Event-ID"))
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: one\n\n")
		w.(http.Flusher).Flush()
		<-release
	}))
	defer upstream.Close()
	defer close(release)
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, upstream.URL)}}, nil, nil)
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.Agent(w, r, "assistant", "token", func() bool { return true })
	}))
	defer front.Close()

	req, _ := http.NewRequest("GET", front.URL, nil)
	req.Header.Set("Last-Event-ID", "abc-1")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	line := make(chan string, 1)
	go func() {
		text, _ := bufio.NewReader(resp.Body).ReadString('\n')
		line <- text
	}()
	select {
	case text := <-line:
		if text != "data: one\n" {
			t.Errorf("read %q", text)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the event stayed buffered")
	}
}

func TestLoneEntryIsAGatewayThatServesEveryAgent(t *testing.T) {
	var gotAgent atomic.Value
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAgent.Store(r.Header.Get("Agent-Name"))
	}))
	defer gateway.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, gateway.URL)}}, nil, nil)
	p.Agent(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", strings.NewReader("{}")), "sales", "tok", func() bool { return true })
	if gotAgent.Load() != "sales" {
		t.Fatalf("the gateway was told agent %v", gotAgent.Load())
	}
}

func TestSessionRoutesByPoolAndSendsNoAgentName(t *testing.T) {
	var gotAgent atomic.Value
	sales := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAgent.Store(r.Header.Get("Agent-Name"))
	}))
	defer sales.Close()
	assistant := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("the session's own harness wasn't used")
	}))
	defer assistant.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, assistant.URL)}, {Name: "sales", URL: mustURL(t, sales.URL)}}, nil, nil)
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader("{}"))
	r.Header.Set("Agent-Session-Id", "sales.agent-1.7")
	p.Agent(httptest.NewRecorder(), r, "assistant", "tok", func() bool { return true })
	if gotAgent.Load() != "" {
		t.Fatalf("a call with a session named agent %v", gotAgent.Load())
	}
}

func TestOrgReachesOnlyTheTenantRoutes(t *testing.T) {
	var got []string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Method+" "+r.URL.Path+" "+r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	p := New(nil, nil, mustURL(t, upstream.URL))
	for path, want := range map[string]int{
		"": http.StatusOK, "members": http.StatusOK, "members/usr_1/placement": http.StatusOK, "units/u1": http.StatusOK,
		"grants/grt_1/revoke": http.StatusOK, "audit": http.StatusOK, "invitations": http.StatusOK,
		"roles/rol_1": http.StatusOK, "permission-catalog": http.StatusOK, "members/usr_1/role-assignments/rla_1": http.StatusOK,
		"partners/prt_1/links/k-1001": http.StatusOK, "partner-adapters": http.StatusOK, "partner-adapters/x": http.StatusNotFound,
		"suspend": http.StatusNotFound, "members/../suspend": http.StatusNotFound, "../../v1/users": http.StatusNotFound,
	} {
		w := httptest.NewRecorder()
		p.Org(w, httptest.NewRequest("GET", "/api/org/ten_1/"+path, nil), "ten_1", path, "user-token")
		if w.Code != want {
			t.Errorf("%q: %d, want %d", path, w.Code, want)
		}
	}
	all := strings.Join(got, "\n")
	if len(got) != 12 || !strings.Contains(all, "GET /v1/tenants/ten_1/members/usr_1/placement Bearer user-token") || !strings.Contains(all, "GET /v1/partner-adapters Bearer user-token") {
		t.Errorf("reached: %v", got)
	}
	w := httptest.NewRecorder()
	New(nil, nil, nil).Org(w, httptest.NewRequest("GET", "/api/org/ten_1/members", nil), "ten_1", "members", "user-token")
	if w.Code != http.StatusNotFound {
		t.Errorf("no auth service: %d", w.Code)
	}
}

// Retried multipart uploads must arrive at the module with the same idempotency
// key, while browser cookies remain confined to Workbench.
func TestUploadHeaders(t *testing.T) {
	in := http.Header{}
	in.Set("Content-Type", "multipart/form-data; boundary=test")
	in.Set("Idempotency-Key", "upload-attempt-1")
	in.Set("Cookie", "wb_session=private")
	out := pick(in)
	if out.Get("Idempotency-Key") != "upload-attempt-1" || out.Get("Content-Type") != in.Get("Content-Type") || out.Get("Cookie") != "" {
		t.Fatal(out)
	}
}

func TestSessionGetHidesUsageUnlessAllowed(t *testing.T) {
	var accept string
	const answer = `{"jsonrpc":"2.0","id":1,"result":{"sessionId":"s","usage":{"models":{"m":{"totalTokens":9}}},"taskUsage":{"totalTokens":3},"tasks":[{"id":"t","usage":{"totalTokens":3}}]}}`
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		accept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(answer))
	}))
	defer upstream.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, upstream.URL)}}, nil, nil)

	call := func(body string, allowed bool) (string, int) {
		asked := 0
		r := httptest.NewRequest(http.MethodPost, "/api/agents/assistant/agent", strings.NewReader(body))
		r.Header.Set("Accept", "application/json, text/event-stream")
		w := httptest.NewRecorder()
		p.Agent(w, r, "assistant", "tok", func() bool { asked++; return allowed })
		return w.Body.String(), asked
	}

	got, asked := call(`{"method":"session.get"}`, false)
	if asked != 1 || strings.Contains(got, "totalTokens") || strings.Contains(got, "taskUsage") || !strings.Contains(got, `"usage":{}`) || !strings.Contains(got, `"sessionId":"s"`) {
		t.Fatalf("member got %s (asked %d)", got, asked)
	}
	if accept != "application/json" {
		t.Fatalf("Accept = %q: a stream couldn't be filtered", accept)
	}
	if got, _ := call(`{"method":"session.get"}`, true); got != answer {
		t.Fatalf("admin got %s", got)
	}
	// Go matches struct keys loosely, and a harness doesn't: this is still session.get.
	if got, _ := call(`{"method":"session.get","METHOD":"session.list"}`, false); strings.Contains(got, "totalTokens") {
		t.Fatalf("mixed-case key got %s", got)
	}
	if got, asked := call(`{"method":"session.prompt"}`, false); asked != 0 || got != answer {
		t.Fatalf("another method got %s (asked %d)", got, asked)
	}
}

func TestSessionGetFailsRatherThanPassUnreadableAnswer(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Write([]byte("data: {\"result\":{\"usage\":{\"totalTokens\":9}}}\n\n"))
	}))
	defer upstream.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, upstream.URL)}}, nil, nil)

	r := httptest.NewRequest(http.MethodPost, "/api/agents/assistant/agent", strings.NewReader(`{"method":"session.get"}`))
	w := httptest.NewRecorder()
	p.Agent(w, r, "assistant", "tok", func() bool { return false })
	if w.Code != http.StatusBadGateway || strings.Contains(w.Body.String(), "totalTokens") {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
}

// A voice message's socket reaches the gateway's /agent/voice with the person's
// token and the session as a header, and bytes flow both ways once it's open.
func TestVoiceRelaysTheSocketWithTheToken(t *testing.T) {
	var got atomic.Pointer[http.Request]
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.Store(r)
		conn, rw, err := http.NewResponseController(w).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
		_ = rw.Flush()
		line, _ := rw.ReadString('\n')
		_, _ = rw.WriteString("echo " + line)
		_ = rw.Flush()
	}))
	defer upstream.Close()
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, upstream.URL)}}, nil, nil)
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.Voice(w, r, "assistant", "user-token")
	}))
	defer front.Close()

	conn, err := (&net.Dialer{Timeout: time.Second}).Dial("tcp", strings.TrimPrefix(front.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	_, _ = io.WriteString(conn, "GET /api/agents/assistant/voice?session=assistant.a.7&lang=zh&other=x HTTP/1.1\r\nHost: wb\r\n"+
		"Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n"+
		"Cookie: wb_session=secret\r\n\r\n")
	reader := bufio.NewReader(conn)
	resp, err := http.ReadResponse(reader, nil)
	if err != nil || resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("handshake: %v %v", resp, err)
	}
	_, _ = io.WriteString(conn, "hello\n")
	if line, _ := reader.ReadString('\n'); line != "echo hello\n" {
		t.Fatalf("relay: %q", line)
	}

	r := got.Load()
	if r.URL.Path != "/agent/voice" || r.URL.RawQuery != "lang=zh" {
		t.Errorf("target %s?%s", r.URL.Path, r.URL.RawQuery)
	}
	if r.Header.Get("Authorization") != "Bearer user-token" || r.Header.Get("Agent-Session-Id") != "assistant.a.7" || r.Header.Get("Cookie") != "" {
		t.Errorf("headers %v", r.Header)
	}
	if r.Header.Get("Sec-WebSocket-Key") == "" || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		t.Errorf("handshake headers %v", r.Header)
	}
}

func TestVoiceNeedsASession(t *testing.T) {
	p := New([]config.Agent{{Name: "assistant", URL: mustURL(t, "http://gateway")}}, nil, nil)
	w := httptest.NewRecorder()
	p.Voice(w, httptest.NewRequest("GET", "/api/agents/assistant/voice", nil), "assistant", "user-token")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", w.Code)
	}
}

// A workspace file comes through as t10-sandbox sends it: a download, never a
// page on Workbench's origin, with the person's own token and the query kept.
func TestModuleKeepsADownloadsHeaders(t *testing.T) {
	var got, auth string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, auth = r.URL.RequestURI(), r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", `attachment; filename="page.html"`)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write([]byte("<script>alert(1)</script>"))
	}))
	defer upstream.Close()
	p := New(nil, module(t, "sandbox", upstream.URL), nil)
	w := httptest.NewRecorder()
	p.Module(w, httptest.NewRequest("GET", "/api/modules/sandbox/me/workspaces/ti.r0.1/file?path=page.html", nil), "sandbox", "me/workspaces/ti.r0.1/file", "person-token")
	if got != "/v1/me/workspaces/ti.r0.1/file?path=page.html" || auth != "Bearer person-token" {
		t.Fatalf("upstream got %q with %q", got, auth)
	}
	if w.Header().Get("Content-Disposition") != `attachment; filename="page.html"` || w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Header().Get("Content-Type") != "application/octet-stream" {
		t.Errorf("headers: %v", w.Header())
	}
}

// A chat upload goes to t10-sandbox whole, up to its 5 MB limit, with the
// person's own token, and t10-sandbox's refusal reaches the browser as it was.
func TestModulePassesAnUploadAndItsRefusal(t *testing.T) {
	var got struct {
		method, uri, auth, kind string
		size                    int
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got.method, got.uri, got.auth, got.kind, got.size = r.Method, r.URL.RequestURI(), r.Header.Get("Authorization"), r.Header.Get("Content-Type"), len(body)
		if r.URL.Query().Get("name") == "full.bin" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusRequestEntityTooLarge)
			_, _ = io.WriteString(w, `{"error":"too_large","message":"your uploads have reached 50 MB; deleting old conversations frees space"}`)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer upstream.Close()
	p := New(nil, module(t, "sandbox", upstream.URL), nil)
	body := strings.Repeat("x", 5<<20)
	req := httptest.NewRequest(http.MethodPut, "/api/modules/sandbox/me/workspaces/ti.r0.1/uploads?name=sales.xlsx", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	req.Header.Set("Cookie", "wb_session=private")
	rec := httptest.NewRecorder()
	p.Module(rec, req, "sandbox", "me/workspaces/ti.r0.1/uploads", "alice-token")
	if rec.Code != http.StatusCreated || got.method != http.MethodPut || got.uri != "/v1/me/workspaces/ti.r0.1/uploads?name=sales.xlsx" ||
		got.auth != "Bearer alice-token" || got.size != len(body) || !strings.HasPrefix(got.kind, "application/vnd.openxml") {
		t.Fatalf("%d %+v", rec.Code, got)
	}
	rec = httptest.NewRecorder()
	p.Module(rec, httptest.NewRequest(http.MethodPut, "/api/modules/sandbox/me/workspaces/ti.r0.1/uploads?name=full.bin", strings.NewReader("x")), "sandbox", "me/workspaces/ti.r0.1/uploads", "alice-token")
	if rec.Code != http.StatusRequestEntityTooLarge || !strings.Contains(rec.Body.String(), "50 MB") {
		t.Fatalf("refusal: %d %s", rec.Code, rec.Body.String())
	}
}
