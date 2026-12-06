import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import * as api from "./api.ts";
import { indexWorking } from "./indexStatus.ts";
import { indexFailureLabel, indexStateLabel } from "./labels.ts";
import { Problem } from "./shared.tsx";

/** For admins: how search's index stands, and the switch for AI search terms. */
export function IndexStatusView() {
  const { t } = useI18n();
  const { tenant } = useWorkspace();
  const status = useQuery({
    queryKey: ["knowledge", tenant, "index-status"],
    queryFn: api.indexStatus,
    gcTime: 0,
    refetchInterval: (q) => (indexWorking(q.state.data) ? 5000 : false),
  });
  const s = status.data;
  const words: api.IndexPart["state"] =
    s && s.words.waiting > 0 ? "waiting" : "ready";
  return (
    <>
      <header className="kn-head">
        <div className="kn-head-text">
          <h1>{t("Search index")}</h1>
          <p className="quiet">
            {t(
              "How people's and agents' searches find your published documents and drafts, and what is still being prepared.",
            )}
          </p>
        </div>
      </header>
      <Problem
        text={
          status.isError ? "The search index status could not be loaded." : ""
        }
      />
      {status.isPending && <Skeleton rows={3} />}
      {s && (
        <>
          <section className="card kn-card" aria-label={t("Word search")}>
            <div className="kn-head">
              <h2 className="kn-row-title">{t("Word search")}</h2>
              <span
                className={
                  words === "waiting" ? "pill kn-busy" : "pill kn-live"
                }
              >
                {t(indexStateLabel(words))}
              </span>
            </div>
            <p className="quiet">
              {t(
                "Finds passages that share the question's words, in any language, with no AI model. Always on.",
              )}
            </p>
            <p>
              {t("{ready} of {total} versions ready", {
                ready: s.words.ready,
                total: s.versions,
              })}
            </p>
          </section>
          <Enrichment status={s} />
          <section className="card kn-card" aria-label={t("Semantic search")}>
            <div className="kn-head">
              <h2 className="kn-row-title">{t("Semantic search")}</h2>
              {!s.vectors && (
                <span className="pill kn-muted">{t("Not set up")}</span>
              )}
            </div>
            {s.vectors ? (
              <>
                <p className="quiet">
                  {t(
                    "Finds passages by meaning, with the deployment's embedding model.",
                  )}
                </p>
                <Totals counts={s.vectors.versions} unit="versions" />
                {s.vectors.generation === "building" && (
                  <p className="quiet">
                    {t(
                      "Building: search uses words only until every published document is indexed.",
                    )}
                  </p>
                )}
                <Failures failures={s.vectors.failures} />
              </>
            ) : (
              <p className="quiet">
                {t(
                  "This deployment has no embedding model, so search doesn't use meaning. Word search and AI search terms cover most questions.",
                )}
              </p>
            )}
          </section>
        </>
      )}
    </>
  );
}

function Enrichment({ status }: { status: api.IndexStatus }) {
  const { t } = useI18n();
  const { confirm, toast } = useFeedback();
  const { tenant } = useWorkspace();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const e = status.enrichment;
  async function change(on: boolean) {
    if (
      on &&
      !(await confirm({
        title: t("Turn on AI search terms"),
        body: t(
          "Passages of this organization's knowledge documents will be sent to the deployment's AI model, which writes extra search terms for each, and this uses the organization's model tokens. Turn it on?",
        ),
        action: t("Turn on"),
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api.setEnrichment(on);
      toast(
        t(
          on
            ? "AI search terms are on. Documents are being prepared."
            : "AI search terms are off. Terms already made stay in use.",
        ),
      );
      await client.invalidateQueries({ queryKey: ["knowledge", tenant] });
    } catch (err) {
      setError(api.message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card kn-card" aria-label={t("AI search terms")}>
      <div className="kn-head">
        <h2 className="kn-row-title">{t("AI search terms")}</h2>
        {!e.available ? (
          <span className="pill kn-muted">{t("Not set up")}</span>
        ) : (
          <label className="switch">
            <span className="sr-only">{t("AI search terms")}</span>
            <input
              type="checkbox"
              role="switch"
              checked={e.enabled}
              disabled={busy}
              onChange={(ev) => void change(ev.target.checked)}
            />
            <span aria-hidden="true" />
          </label>
        )}
      </div>
      <p className="quiet">
        {t(
          e.available
            ? "The AI model writes other words, other-language terms and likely questions for each passage, so a question in different words or another language still finds it."
            : "This deployment has no AI model for search terms. Word search still works.",
        )}
      </p>
      {e.available &&
        (e.enabled ||
          e.passages.ready + e.passages.waiting + e.passages.failed > 0) && (
          <>
            <Totals counts={e.passages} unit="passages" />
            {e.partial_versions > 0 && (
              <p className="quiet">
                {t(
                  "{count} long documents have terms for their first passages only; the rest are found by their words.",
                  { count: e.partial_versions },
                )}
              </p>
            )}
            <Failures failures={e.failures} />
          </>
        )}
      <Problem text={error} />
    </section>
  );
}

function Totals({
  counts,
  unit,
}: {
  counts: api.Counts;
  unit: "passages" | "versions";
}) {
  const { t } = useI18n();
  return (
    <p className="kn-totals">
      <span>
        {t(
          unit === "passages"
            ? "{count} passages ready"
            : "{count} versions ready",
          { count: counts.ready },
        )}
      </span>
      {counts.waiting > 0 && (
        <span className="pill kn-busy">
          {t("{count} waiting", { count: counts.waiting })}
        </span>
      )}
      {counts.failed > 0 && (
        <span className="pill kn-failed">
          {t("{count} failed", { count: counts.failed })}
        </span>
      )}
    </p>
  );
}

function Failures({ failures }: { failures: api.Failure[] }) {
  const { t } = useI18n();
  if (failures.length === 0) return null;
  return (
    <ul className="kn-failures">
      {failures.map((f) => (
        <li key={f.code}>
          {t(indexFailureLabel(f.code))}{" "}
          <span className="quiet">
            {t("({count} documents)", { count: f.count })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One line on a document's page: each part of its index, as it applies. */
export function DocIndexLine({ index }: { index?: api.DocIndex }) {
  const { t } = useI18n();
  if (!index) return null;
  const parts: [string, api.IndexPart][] = [["Word search", index.words]];
  if (index.enrichment.state !== "off")
    parts.push(["AI search terms", index.enrichment]);
  if (index.vectors.state !== "off")
    parts.push(["Semantic search", index.vectors]);
  const failed = parts.find(([, p]) => p.state === "failed");
  return (
    <div className="kn-index-line">
      <span className="quiet">
        {t("Search (v{version}):", { version: index.version })}
      </span>
      {parts.map(([name, p]) => (
        <span
          key={name}
          className={
            p.state === "failed"
              ? "pill kn-failed"
              : p.state === "waiting"
                ? "pill kn-busy"
                : "pill kn-live"
          }
        >
          {t(name)} · {t(indexStateLabel(p.state))}
        </span>
      ))}
      {failed?.[1].code && (
        <span className="quiet">
          {t(indexFailureLabel(failed[1].code))}{" "}
          {t("It is still found by its words.")}
        </span>
      )}
    </div>
  );
}
