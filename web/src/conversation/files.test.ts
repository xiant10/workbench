import { describe, expect, it } from "vitest";
import { filesOf } from "../lib/agent.ts";
import { fileParts, readsAsText } from "./attachments.tsx";
import { sizeOf } from "./files.ts";

// What a message's file parts carry (chat-files, "Workbench gives the model what it can read").

const uploaded = (name: string, size: number, mimeType: string, excerpt?: string) => ({
	id: `upl_${name}`,
	name,
	path: `uploads/${name}`,
	size,
	mimeType,
	staged: true,
	...(excerpt === undefined ? {} : { excerpt }),
});

describe("fileParts", () => {
	it("gives a small CSV's whole text", () => {
		expect(fileParts([{ text: "region,total\nnorth,5\n", uploaded: uploaded("q3.csv", 12 << 10, "text/csv") }])).toEqual([
			{ type: "file", uploadId: "upl_q3.csv", name: "q3.csv", path: "uploads/q3.csv", mimeType: "text/csv", size: 12 << 10, text: "region,total\nnorth,5\n" },
		]);
	});

	it("gives a large CSV as a note only", () => {
		const [part] = fileParts([{ uploaded: uploaded("q3-full.csv", 3 << 20, "text/csv") }]);
		expect(part).not.toHaveProperty("text");
		expect(part?.path).toBe("uploads/q3-full.csv");
	});

	it("gives a document's excerpt, marked as one", () => {
		expect(fileParts([{ uploaded: uploaded("contract.pdf", 90000, "application/pdf", "第一条 租期三年") }])).toEqual([
			{ type: "file", uploadId: "upl_contract.pdf", name: "contract.pdf", path: "uploads/contract.pdf", mimeType: "application/pdf", size: 90000, text: "第一条 租期三年", excerpt: true },
		]);
	});

	it("leaves out a file still uploading", () => {
		expect(fileParts([{ text: "x" }])).toEqual([]);
	});
});

describe("filesOf", () => {
	it("lists a prompt's files as a transcript does, without their text", () => {
		const input = [
			{ type: "text", text: "汇总一下" },
			{ type: "file", uploadId: "upl_1", name: "sales.xlsx", path: "uploads/sales.xlsx", mimeType: "application/x", size: 2411520, text: "secret" },
		];
		expect(filesOf(input)).toEqual([{ name: "sales.xlsx", path: "uploads/sales.xlsx", mimeType: "application/x", size: 2411520 }]);
		expect(filesOf("just text")).toEqual([]);
	});
});

describe("sizeOf", () => {
	it("reads as people say it", () => {
		expect(sizeOf(2411520)).toBe("2.3 MB");
		expect(sizeOf(3174)).toBe("3.1 KB");
		expect(sizeOf(512)).toBe("512 B");
	});
});

describe("readsAsText", () => {
	it("takes text with tabs and line ends, not control bytes or nothing", () => {
		expect(readsAsText("a\tb\r\nc")).toBe(true);
		expect(readsAsText("第一条")).toBe(true);
		expect(readsAsText("%PDF\u0002\u0003")).toBe(false);
		expect(readsAsText("")).toBe(false);
	});
});
