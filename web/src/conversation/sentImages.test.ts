import { describe, expect, it } from "vitest";
import { imageURLs, rememberSent, sentImages } from "./sentImages.ts";

describe("sent images", () => {
	it("keeps a prompt's pictures as data URLs, by request", () => {
		const input = [{ type: "text", text: "what is this?" }, { type: "image", data: "iVBORw0K", mimeType: "image/png" }];
		expect(imageURLs(input)).toEqual(["data:image/png;base64,iVBORw0K"]);
		expect(imageURLs("just text")).toEqual([]);
		rememberSent("r1", input);
		rememberSent("r2", "just text");
		expect(sentImages("r1")).toEqual(["data:image/png;base64,iVBORw0K"]);
		expect(sentImages("r2")).toBeUndefined();
	});
});
