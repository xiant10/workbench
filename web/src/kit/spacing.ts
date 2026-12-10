/**
 * Chinese text with values put into it: a space goes between a Chinese character in the template and a value's
 * Latin letter or digit next to it, as Chinese typesetting writes mixed text ("由 sample-member 负责"). A Chinese value
 * gets none ("由梅负责"), and neither does Chinese punctuation, the text's start or end, or a template that already
 * has a space there.
 */
const CJK = /[㐀-鿿豈-﫿]/;
const LATIN = /[A-Za-z0-9]/;

export type Vars = Record<string, string | number>;

/** Fills a template's `{name}` places from vars; `chinese` adds the spaces above. A place with no value stays as written. */
export function spaced(template: string, vars: Vars, chinese = true): string {
	return template.replace(/\{(\w+)\}/g, (match, name: string, offset: number) => {
		const value = vars[name];
		if (value === undefined) return match;
		const text = String(value);
		if (!chinese || text === "") return text;
		const before = template[offset - 1] ?? "";
		const after = template[offset + match.length] ?? "";
		const lead = CJK.test(before) && LATIN.test(text[0] ?? "") ? " " : "";
		const tail = CJK.test(after) && LATIN.test(text.at(-1) ?? "") ? " " : "";
		return lead + text + tail;
	});
}
