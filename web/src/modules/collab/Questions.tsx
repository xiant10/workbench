import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircleQuestion } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { answerQuestion, type Handoff, type Item, listHandoffs, type Question, withdrawQuestion } from "./api.ts";
import { shownValue } from "./outputs.ts";
import { usePeople } from "./usePeople.ts";

/**
 * Who is waited on: a task's open questions, each with who asked whom and since when. The one asked answers here, and the asker
 * may withdraw. A question nobody answers goes to the workflow's lead or the asker's manager (t10-collab's docs/questions.md).
 */
export function TaskQuestions({ item }: { item: Item }) {
	const { t, dateTime } = useI18n();
	const { me } = useWorkspace();
	const { name } = usePeople();
	const open = item.questions ?? [];
	if (open.length === 0) return null;
	return (
		<section className="task-questions" aria-label={t("Questions")}>
			<ul className="plain-list">
				{open.map((question) => (
					<li key={question.id} className="card">
						<p className="quiet">
							<MessageCircleQuestion size={14} aria-hidden="true" />{" "}
							{t("{asker} is waiting on {to} since {when}", { asker: name(question.asker), to: question.to === me.user_id ? t("you") : name(question.to), when: dateTime(question.asked_at) })}
							{question.first_to !== question.to && ` · ${t("first asked {name}", { name: name(question.first_to) })}`}
						</p>
						<div className="plain">{question.question}</div>
						{question.to === me.user_id && <AnswerBox item={item} question={question} />}
						{question.asker === me.user_id && <Withdraw item={item} question={question} />}
					</li>
				))}
			</ul>
		</section>
	);
}

function useRefresh(item: Item) {
	const client = useQueryClient();
	return () => {
		void client.invalidateQueries({ queryKey: ["item", item.id] });
		void client.invalidateQueries({ queryKey: ["items"] });
		void client.invalidateQueries({ queryKey: ["events", item.id] });
	};
}

function AnswerBox({ item, question }: { item: Item; question: Question }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const refresh = useRefresh(item);
	const [answer, setAnswer] = useState("");
	const send = useMutation({
		mutationFn: () => answerQuestion(question.id, answer.trim()),
		onSuccess: () => {
			setAnswer("");
			refresh();
			toast(t("Answered"));
		},
		onError: (error: Error) => toast(describe(error)),
	});
	return (
		<form
			className="fix-note"
			onSubmit={(event) => {
				event.preventDefault();
				if (answer.trim() !== "") send.mutate();
			}}
		>
			<label>
				{t("Your answer")}
				<textarea rows={3} value={answer} maxLength={4000} onChange={(event) => setAnswer(event.target.value)} />
			</label>
			<div className="row-actions">
				<button type="submit" className="primary small" disabled={answer.trim() === "" || send.isPending}>
					{t("Answer")}
				</button>
			</div>
		</form>
	);
}

function Withdraw({ item, question }: { item: Item; question: Question }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const refresh = useRefresh(item);
	const withdraw = useMutation({ mutationFn: () => withdrawQuestion(question.id), onSuccess: refresh, onError: (error: Error) => toast(describe(error)) });
	return (
		<button type="button" className="link small" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
			{t("Withdraw the question")}
		</button>
	);
}

/** A task's hand-offs, by ID, for its history. */
export function useHandoffs(item: Item) {
	const handoffs = useQuery({ queryKey: ["handoffs", item.id, item.version], queryFn: () => listHandoffs(item.id), enabled: item.work_group_id !== undefined, staleTime: 30_000 });
	return new Map((handoffs.data ?? []).map((handoff) => [handoff.id, handoff]));
}

/** What a workflow move handed on: its note, and each output under its field's title. */
export function HandoffResult({ handoff, item }: { handoff: Handoff | undefined; item: Item }) {
	if (handoff === undefined) return null;
	const stage = item.workflow?.workflow.stages.find((each) => each.id === handoff.from_stage);
	const keys = Object.keys(handoff.output);
	if (handoff.note === "" && keys.length === 0) return null;
	const order = [...(stage?.outputs?.order ?? []).filter((key) => keys.includes(key)), ...keys.filter((key) => !(stage?.outputs?.order ?? []).includes(key))];
	return (
		<div className="move-result handoff-result">
			{handoff.note !== "" && <div className="plain">{handoff.note}</div>}
			{order.length > 0 && (
				<dl className="handoff-output">
					{order.map((key) => {
						const value = shownValue(handoff.output[key]);
						return (
							<div key={key}>
								<dt>{stage?.outputs?.properties[key]?.title ?? key}</dt>
								<dd>
									{value.url !== undefined ? (
										<a href={value.url} target="_blank" rel="noreferrer noopener">
											{value.text}
										</a>
									) : (
										value.text
									)}
								</dd>
							</div>
						);
					})}
				</dl>
			)}
		</div>
	);
}
