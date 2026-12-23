/** Separators, URL syntax and control characters: never allowed in a path segment. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects.
const UNSAFE_SEGMENT = /[\\/%?#:\u0000-\u001f\u007f]/;

/**
 * Checks a session path such as `2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/` (the form of
 * `SessionInfo.Path` and the archive index) and returns its three parts, or `undefined` if it
 * could escape a folder or change a URL. Session paths come from the feed or from users, so
 * they are untrusted.
 */
export function sessionSegments(
	path: string,
): [year: string, meeting: string, session: string] | undefined {
	const segments = path.replace(/\/$/, "").split("/");
	const [year, meeting, session] = segments;
	if (
		segments.length !== 3 ||
		year === undefined ||
		meeting === undefined ||
		session === undefined ||
		!/^\d{4}$/.test(year) ||
		!segments.every(
			(s) => s !== "" && s !== "." && s !== ".." && !UNSAFE_SEGMENT.test(s),
		)
	) {
		return undefined;
	}
	return [year, meeting, session];
}
