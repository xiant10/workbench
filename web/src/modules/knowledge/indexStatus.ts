import type { Doc, IndexStatus } from "./api.ts";

/** The list's index mark for a document: only when AI search terms or vectors wait or failed. */
export function indexPill(
  doc: Doc,
): { label: string; kind: "kn-busy" | "kn-failed" } | null {
  const x = doc.index;
  if (!x || doc.state === "deleted") return null;
  if (x.enrichment.state === "failed")
    return { label: "AI search terms failed", kind: "kn-failed" };
  if (x.vectors.state === "failed")
    return { label: "Semantic index failed", kind: "kn-failed" };
  if (x.enrichment.state === "waiting")
    return { label: "AI search terms waiting", kind: "kn-busy" };
  if (x.vectors.state === "waiting")
    return { label: "Semantic index waiting", kind: "kn-busy" };
  return null;
}

/** Whether the status view should keep refreshing. */
export function indexWorking(s: IndexStatus | undefined) {
  return (
    !!s &&
    (s.words.waiting > 0 ||
      (s.enrichment.enabled && s.enrichment.passages.waiting > 0) ||
      (s.vectors?.versions.waiting ?? 0) > 0)
  );
}
