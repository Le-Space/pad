/**
 * Versions of a sheet, read from the log.
 *
 * A version is an entry. What a sheet looked like at a version is what the
 * entries before it fold to, that entry included. "Before" is the log's own
 * back-references, never a clock: an entry names the newest entries its
 * author's browser held when it was written.
 *
 * Nothing here knows OrbitDB or Yjs. It is handed a way to fetch an entry by
 * its hash, and strings.
 */

/**
 * @typedef {object} Version
 * @property {string} hash the entry's hash, which is the version's name
 * @property {number} at when, by its author's own clock
 * @property {number} time the log's clock, which orders entries
 * @property {string} clockId whose clock that was
 * @property {string} author the identity that signed the entry: the hash of its document
 * @property {string | null} restores the version its author says it restores
 * @property {string | null} name the name its author gives, if any
 * @property {string | null} [carried] the project the creator carried this sheet over from, when a member was removed
 */

/**
 * Newest first, and the same order in every browser: by the log's clock, then
 * by whose clock it was, then by hash. The stated time plays no part, since
 * anyone can state any time.
 *
 * @param {Pick<Version, 'time' | 'clockId' | 'hash'>} a
 * @param {Pick<Version, 'time' | 'clockId' | 'hash'>} b
 */
export function newestFirst(a, b) {
	if (a.time !== b.time) return b.time - a.time;
	if (a.clockId !== b.clockId) return a.clockId < b.clockId ? 1 : -1;
	if (a.hash === b.hash) return 0;
	return a.hash < b.hash ? 1 : -1;
}

/**
 * An entry and every entry it rests on, oldest last.
 *
 * @param {(hash: string) => Promise<any>} get fetches an entry of the log by its hash
 * @param {string} hash
 * @returns {Promise<{ entries: any[], missing: string[] }>} `missing`: hashes the log names and does not hold
 */
export async function entriesUpTo(get, hash) {
	const seen = new Set([hash]);
	const stack = [hash];
	const entries = [];
	const missing = [];

	while (stack.length > 0) {
		const next = /** @type {string} */ (stack.pop());
		const entry = await get(next);
		if (!entry) {
			missing.push(next);
			continue;
		}
		entries.push(entry);
		for (const before of entry.next ?? []) {
			if (seen.has(before)) continue;
			seen.add(before);
			stack.push(before);
		}
	}

	return { entries, missing };
}

/** @param {number} unit a UTF-16 code unit */
const isHighSurrogate = (unit) => unit >= 0xd800 && unit <= 0xdbff;
/** @param {number} unit a UTF-16 code unit */
const isLowSurrogate = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The smallest single change that turns one text into another: what both
 * share at the start and at the end stays, the middle is replaced.
 *
 * A restore is an edit like any other, so it should touch as little as an
 * edit would: what somebody else types meanwhile outside the middle is not in
 * its way.
 *
 * @param {string} current
 * @param {string} target
 * @param {number} mostAtOnce the longest piece to insert in one go
 * @returns {{ from: number, remove: number, inserts: string[] } | null} null if the texts are the same
 */
export function stepsTo(current, target, mostAtOnce) {
	if (current === target) return null;

	const shorter = Math.min(current.length, target.length);
	let start = 0;
	while (start < shorter && current.charCodeAt(start) === target.charCodeAt(start)) start += 1;
	// Never cut a character in two: half of a pair on its own is not text.
	if (start > 0 && isHighSurrogate(current.charCodeAt(start - 1))) start -= 1;

	let end = 0;
	while (
		end < shorter - start &&
		current.charCodeAt(current.length - 1 - end) === target.charCodeAt(target.length - 1 - end)
	) {
		end += 1;
	}
	if (end > 0 && isLowSurrogate(current.charCodeAt(current.length - end))) end -= 1;

	const middle = target.slice(start, target.length - end);
	const inserts = [];
	for (let from = 0; from < middle.length; ) {
		let to = Math.min(middle.length, from + Math.max(2, mostAtOnce));
		if (to < middle.length && isHighSurrogate(middle.charCodeAt(to - 1))) to -= 1;
		inserts.push(middle.slice(from, to));
		from = to;
	}

	return { from: start, remove: current.length - start - end, inserts };
}
