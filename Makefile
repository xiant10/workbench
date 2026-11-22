# The targets every t10 sub project has (the workspace's proposals/dev-loop.md).
# CI runs make ci (ci-go and ci-web, one per job).
# make test needs nothing running.

GO_FILES = $(shell git ls-files '*.go' | grep -v '^third_party/')

.PHONY: build lint test ci lint-go test-go lint-web test-web deps ci-go ci-web

build:
	go build ./...

# gofmt comes from the toolchain go.mod pins, which go switches to; the gofmt on
# PATH may be another release, and they don't always agree.
lint-go:
	go vet ./...
	@out=$$("$$(go env GOROOT)/bin/gofmt" -l $(GO_FILES)); [ -z "$$out" ] || { echo "gofmt -w these:"; echo "$$out"; exit 1; }

# Database tests skip.
test-go:
	TEST_DATABASE_URL= go test ./...

deps:
	cd web && npm ci

lint-web:
	cd web && npm run check

test-web:
	cd web && npm test

lint: lint-go lint-web

test: test-go test-web

ci-go: lint-go build test-go

ci-web: lint-web test-web

ci: ci-go ci-web
