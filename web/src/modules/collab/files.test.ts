import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api.ts";
import { checkUploads, fileHref, fileSize, type ItemFile, listFiles, MAX_FILE_BYTES, removeFile, uploadFile } from "./api.ts";

// A task's files through collab's routes behind the module proxy (workbench/task-files), against a stubbed fetch and XHR.

const file = (over: Partial<ItemFile>): ItemFile => ({ id: "fil_1", name: "report.md", size: 4096, mime_type: "text/markdown", sha256: "x", added_by: "acc_builder", created_at: "2026-12-10T10:00:00Z", ...over });
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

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
		queueMicrotask(() => this.onload?.());
	}
}

afterEach(() => vi.unstubAllGlobals());

describe("a task's files", () => {
	it("lists them, newest first as collab sends them, and removes one", async () => {
		const calls: string[] = [];
		vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
			calls.push(`${init?.method ?? "GET"} ${input}`);
			return input.endsWith("/files") ? reply({ files: [file({ id: "fil_2", name: "b.png" }), file({})] }) : reply(undefined, 204);
		}));
		expect((await listFiles("wi_1")).map((each) => each.name)).toEqual(["b.png", "report.md"]);
		await removeFile("wi_1", "fil_1");
		expect(calls).toEqual(["GET /api/modules/collab/work-items/wi_1/files", "DELETE /api/modules/collab/work-items/wi_1/files/fil_1"]);
	});

	it("downloads through the module proxy", () => {
		expect(fileHref("wi_1", "fil_1")).toBe("/api/modules/collab/work-items/wi_1/files/fil_1");
	});

	it("uploads the bytes with the name, and reports progress", async () => {
		FakeXHR.answer = { status: 201, body: JSON.stringify(file({ id: "fil_9", name: "error.png", added_by: "u1" })) };
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		const progress: number[] = [];
		const blob = new Blob(["png"], { type: "image/png" });
		const added = await uploadFile("wi_1", blob, "error (1).png", (sent) => progress.push(sent));
		const sent = FakeXHR.last as FakeXHR;
		expect(sent.method).toBe("POST");
		expect(sent.url).toBe("/api/modules/collab/work-items/wi_1/files?name=error%20(1).png");
		expect(sent.headers["content-type"]).toBe("image/png");
		expect(sent.body).toBe(blob);
		expect(added.id).toBe("fil_9");
		expect(progress).toEqual([0.5, 1]);
	});

	it("rejects with collab's refusal", async () => {
		FakeXHR.answer = { status: 413, body: JSON.stringify({ error: "account_file_limit", message: "your files have reached 50 MB" }) };
		vi.stubGlobal("XMLHttpRequest", FakeXHR);
		const error = await uploadFile("wi_1", new Blob(["x"]), "a.txt").catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).code).toBe("account_file_limit");
		expect((error as ApiError).status).toBe(413);
		expect((FakeXHR.last as FakeXHR).headers["content-type"]).toBe("application/octet-stream");
	});
});

describe("what's refused before uploading", () => {
	it("refuses a file over 5 MB", () => {
		const big = { name: "big.zip", size: 6 * 1024 * 1024 };
		expect(checkUploads([big, { name: "ok.txt", size: MAX_FILE_BYTES }], [], "u1")).toEqual({ ok: [{ name: "ok.txt", size: MAX_FILE_BYTES }], tooLarge: [big], tooMany: [] });
	});
	it("refuses what takes a task past 10, but not a file that replaces the person's own", () => {
		const nine = Array.from({ length: 9 }, (_, n) => file({ id: `f${n}`, name: `${n}.txt`, added_by: n === 0 ? "u1" : "acc_builder" }));
		const result = checkUploads([{ name: "a.txt", size: 1 }, { name: "b.txt", size: 1 }, { name: "0.txt", size: 1 }, { name: "1.txt", size: 1 }], nine, "u1");
		expect(result.ok.map((each) => each.name)).toEqual(["a.txt", "0.txt"]);
		expect(result.tooMany.map((each) => each.name)).toEqual(["b.txt", "1.txt"]);
	});
	it("says sizes in people's units", () => {
		expect([fileSize(300), fileSize(4096), fileSize(1536 * 1024), fileSize(5 * 1024 * 1024)]).toEqual(["300 B", "4 KB", "1.5 MB", "5 MB"]);
	});
});
