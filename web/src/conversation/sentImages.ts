/**
 * A message's pictures as this page sent them, by request ID: what its thumbnails show until the page is left, so a
 * sent picture doesn't blink out while the transcript's copy is read.
 */
const sent = new Map<string, string[]>();

/** The data URLs of a prompt's image parts. */
export function imageURLs(input: unknown): string[] {
	if (!Array.isArray(input)) return [];
	return input.flatMap((part: { type?: string; data?: string; mimeType?: string }) =>
		part.type === "image" && typeof part.data === "string" ? [`data:${part.mimeType ?? "image/png"};base64,${part.data}`] : [],
	);
}

/** Keeps what a prompt sent, for its message's thumbnails. */
export function rememberSent(requestId: string, input: unknown) {
	const urls = imageURLs(input);
	if (urls.length > 0) sent.set(requestId, urls);
}

export function sentImages(requestId: string): string[] | undefined {
	return sent.get(requestId);
}
