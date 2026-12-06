import { describe, expect, it } from "vitest";
import type { Doc, DocIndex, IndexStatus } from "./api.ts";
import { indexPill, indexWorking } from "./indexStatus.ts";

const part = (state: DocIndex["words"]["state"]) => ({ state });
const doc = (index?: Partial<DocIndex>, state = "active"): Doc => ({
  id: "d",
  base_id: "kb",
  title: "T",
  state,
  revision: 1,
  published_version: 1,
  latest_version: 1,
  processing: "ready",
  updated_at: "",
  ...(index
    ? {
        index: {
          version: 1,
          words: part("ready"),
          enrichment: part("off"),
          vectors: part("off"),
          ...index,
        },
      }
    : {}),
});
const status = (over: Partial<IndexStatus> = {}): IndexStatus => ({
  versions: 1,
  words: { ready: 1, waiting: 0 },
  enrichment: {
    available: true,
    enabled: true,
    passages: { ready: 3, waiting: 0, failed: 0 },
    partial_versions: 0,
    failures: [],
  },
  ...over,
});

describe("index marks", () => {
  it("shows nothing when every part is ready or off", () => {
    expect(indexPill(doc())).toBeNull();
    expect(
      indexPill(doc({ enrichment: part("ready"), vectors: part("ready") })),
    ).toBeNull();
    expect(indexPill(doc({ enrichment: part("partial") }))).toBeNull();
  });
  it("marks waiting and failed parts, failures first", () => {
    expect(indexPill(doc({ enrichment: part("waiting") }))).toEqual({
      label: "AI search terms waiting",
      kind: "kn-busy",
    });
    expect(
      indexPill(doc({ enrichment: part("waiting"), vectors: part("failed") })),
    ).toEqual({ label: "Semantic index failed", kind: "kn-failed" });
    expect(indexPill(doc({ enrichment: part("failed") }))?.kind).toBe(
      "kn-failed",
    );
    expect(
      indexPill(doc({ enrichment: part("failed") }, "deleted")),
    ).toBeNull();
  });
  it("refreshes only while something waits", () => {
    expect(indexWorking(undefined)).toBe(false);
    expect(indexWorking(status())).toBe(false);
    expect(indexWorking(status({ words: { ready: 0, waiting: 1 } }))).toBe(
      true,
    );
    expect(
      indexWorking(
        status({
          enrichment: {
            ...status().enrichment,
            passages: { ready: 0, waiting: 4, failed: 0 },
          },
        }),
      ),
    ).toBe(true);
    expect(
      indexWorking(
        status({
          enrichment: {
            ...status().enrichment,
            enabled: false,
            passages: { ready: 0, waiting: 4, failed: 0 },
          },
        }),
      ),
    ).toBe(false);
    expect(
      indexWorking(
        status({
          vectors: {
            generation: "building",
            versions: { ready: 0, waiting: 2, failed: 0 },
            failures: [],
          },
        }),
      ),
    ).toBe(true);
  });
});
