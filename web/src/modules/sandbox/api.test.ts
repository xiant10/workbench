import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api.ts";
import { onUploadsChanged, removeUpload, upload } from "./api.ts";

// A chat upload through t10-sandbox's owner routes behind the module proxy (chat-files), against a stubbed XHR and fetch.

/** An XHR that records what it sent and answers as told, reporting progress on the way. */
class FakeXHR {
	static last: FakeXHR | undefined;
	static answer = { status: 201, body: "" };
	method = "";
	url = "";
	headers: Record<string, string> = {};
	withCredentials = false;
	body: unknown;
	status = 0;
	statusText = "";
	responseText = "";
	upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
	onload?: () => void;
	onerror?: () => void;
	onabort?: () => void;
	aborted = false;
	open(method: string, url: string) {
		this.method = method;
		this.url = url;
		FakeXHR.last = this;
	}
	setRequestHeader(name: string, value: string) {
		this.headers[name] = value;
	}
	send(body: unknown) {
		this.body = body;
		this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
		this.status = FakeXHR.answer.status;
		this.responseText = FakeXHR.answer.body;
		queueMicrotask(() => (this.aborted ? this.onabort?.() : this.onload?.()));
	}
	abort() {
		this.aborted = true;
	}
}

const sales = () => new File(["a,b\n"], "sales 2026.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

afterEach(() => {
	vi.unstubAllGlobals();
	FakeXHR.last = undefined;
});

describe("upload", () => {
	it("puts the file to the conversation's workspace, with its type, reporting progress", async () => {
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		const answer = { id: "upl_1", name: "sales 2026.xlsx", path: "uploads/sales 2026.xlsx", size: 4, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", staged: true };
		FakeXHR.answer = { status: 201, body: JSON.stringify(answer) };
		const progress: number[] = [];
		const seen: string[] = [];
		const stop = onUploadsChanged((id) => seen.push(id));
		const file = sales();
		await expect(upload("ti.r0.1", file, false, (fraction) => progress.push(fraction))).resolves.toEqual(answer);
		stop();
		const xhr = FakeXHR.last as FakeXHR;
		expect(xhr.method).toBe("PUT");
		expect(xhr.url).toBe("/api/modules/sandbox/me/workspaces/ti.r0.1/uploads?name=sales%202026.xlsx");
		expect(xhr.headers["content-type"]).toBe(file.type);
		expect(xhr.withCredentials).toBe(true);
		expect(xhr.body).toBe(file);
		expect(progress).toEqual([0.5]);
		expect(seen).toEqual(["ti.r0.1"]);
	});

	it("goes to the throwaway workspace in a test chat", async () => {
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		FakeXHR.answer = { status: 201, body: JSON.stringify({ id: "upl_1" }) };
		await upload("ti.r0.1", sales(), true);
		expect(FakeXHR.last?.url).toMatch(/&simulated=true$/);
	});

	it("passes t10-sandbox's refusal on as an ApiError", async () => {
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		FakeXHR.answer = { status: 413, body: JSON.stringify({ error: "too_large", message: "your uploads have reached 50 MB; deleting old conversations frees space" }) };
		const failure = await upload("ti.r0.1", sales(), false).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(ApiError);
		expect(failure).toMatchObject({ status: 413, code: "too_large" });
		expect((failure as ApiError).message).toContain("50 MB");
	});

	it("stops when asked", async () => {
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		FakeXHR.answer = { status: 201, body: "{}" };
		const controller = new AbortController();
		const sent = upload("ti.r0.1", sales(), false, undefined, controller.signal);
		controller.abort();
		await expect(sent).rejects.toMatchObject({ name: "AbortError" });
	});
});

describe("removeUpload", () => {
	it("deletes the upload from the conversation's workspace", async () => {
		const fetch = vi.fn(async (_path: string, _init?: RequestInit) => new Response(null, { status: 204 }));
		vi.stubGlobal("fetch", fetch);
		await removeUpload("ti.r0.1", "upl_1", false);
		await removeUpload("ti.r0.1", "upl_2", true);
		expect(fetch.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
			["/api/modules/sandbox/me/workspaces/ti.r0.1/uploads/upl_1", "DELETE"],
			["/api/modules/sandbox/me/workspaces/ti.r0.1/uploads/upl_2?simulated=true", "DELETE"],
		]);
	});
});
