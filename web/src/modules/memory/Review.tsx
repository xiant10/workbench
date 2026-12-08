import { useQuery } from "@tanstack/react-query";
import { Brain, CheckCircle2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { listSuggestions } from "./api.ts";
import { type ReviewPlace, reviewPlaces } from "./logic.ts";
import { RecordRow, Who } from "./Records.tsx";

const suggestionsQuery = { queryKey: ["memory", "suggestions"], queryFn: listSuggestions, retry: false, refetchInterval: 60_000 };

/** Home's 记忆建议待审核: how many suggestions this person may accept or reject now. None, no row. */
export function HomeRows() {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const suggestions = useQuery(suggestionsQuery);
	const count = suggestions.data?.count ?? suggestions.data?.suggestions.length ?? 0;
	if (count === 0) return null;
	return (
		<li className="row" data-testid="memory-suggestions-row">
			<span className="row-icon warn">
				<Brain size={16} aria-hidden="true" />
			</span>
			<div className="row-main">
				<Link to={path("memory/review")}>{t("Memory suggestions to review")}</Link>
				<span className="quiet">{t("{n} waiting for you", { n: count })}</span>
			</div>
			<span className="badge">{count}</span>
		</li>
	);
}

function PlaceName({ place }: { place: ReviewPlace }) {
	const { t } = useI18n();
	if (place.kind === "org") return <>{t("Org memory")}</>;
	if (place.kind === "team") return <>{place.name ?? t("A work group")}</>;
	return place.to === "settings" ? <>{t("My memory")}</> : <Who id={place.ref} />;
}

/** `/t/<tenant>/memory/review`: every suggestion waiting for this person, by where it goes, each place linking to its memory. */
export function ReviewPage() {
	const { t, describe } = useI18n();
	const { path, me } = useWorkspace();
	const suggestions = useQuery(suggestionsQuery);
	const places = reviewPlaces(suggestions.data?.suggestions ?? [], me.user_id);
	return (
		<div className="page memory-review">
			<header className="page-head">
				<h1>{t("Memory suggestions to review")}</h1>
			</header>
			<p className="quiet">{t("Suggestions for memory you look after: your teams', the org's, and your agent teammates'. Accepted ones reach their assistants' next conversations.")}</p>
			{suggestions.isPending && <Skeleton rows={3} />}
			{suggestions.isError && <p className="inline-error" role="alert">{describe(suggestions.error)}</p>}
			{suggestions.isSuccess && places.length === 0 && <Empty icon={CheckCircle2} title={t("Nothing to review.")} />}
			{places.map((place) => (
				<section key={place.key} className="memory-place" aria-label={place.kind === "org" ? t("Org memory") : place.name ?? place.ref}>
					<h2>
						<Link to={path(place.to)}>
							<PlaceName place={place} />
						</Link>{" "}
						<span className="badge">{place.suggestions.length}</span>
					</h2>
					<ul className="rows memory-list">
						{place.suggestions.map((suggestion) => (
							<RecordRow key={suggestion.id} record={suggestion} actions={{ verbs: ["reject", "accept"] }}>
								<span className="quiet">
									{t("Suggested by")} <Who id={suggestion.author} />
								</span>
							</RecordRow>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}
