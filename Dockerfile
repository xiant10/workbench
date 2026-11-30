# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM node:24-alpine AS web

WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# The build stage runs on the builder's own platform and Go cross-compiles for the
# target, so an arm64 image doesn't compile under emulation.
FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine AS build

WORKDIR /src
COPY go.mod go.sum ./
COPY third_party/t10-modkit ./third_party/t10-modkit
RUN go mod download
COPY . .
COPY --from=web /src/web/dist ./web/dist
ARG TARGETOS TARGETARCH
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -ldflags="-s -w -X main.version=${VERSION}" -o /out/workbench ./cmd/workbench

FROM alpine:3.21

RUN apk add --no-cache ca-certificates

COPY --from=build /out/workbench /usr/local/bin/

USER 65534:65534

EXPOSE 18060

ENTRYPOINT ["/usr/local/bin/workbench"]
