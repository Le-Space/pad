import { describe, expect, it } from 'vitest';
import { makeEntry, readEntry } from './entry.js';
import { entriesUpTo, newestFirst, stepsTo } from './history.js';
import { createSheets, stateFrom } from './sheets.js';

const SHEET = 'k3x9p2mwq1';
const OTHER = 'zzzzzz0000';

/**
 * A log, as far as versions are concerned: entries that name the entries they
 * were written on top of.
 */
function log() {
	/** @type {Map<string, any>} */
	const entries = new Map();
	let count = 0;
	return {
		/**
		 * @param {unknown} value
		 * @param {string[]} next the newest entries its author held
		 * @param {{ time?: number, clockId?: string }} [clock]
		 */
		add(value, next, { time = next.length ? 0 : 1, clockId = 'a' } = {}) {
			const hash = `h${(count += 1)}`;
			const after = Math.max(0, ...next.map((before) => entries.get(before)?.clock.time ?? 0));
			entries.set(hash, {
				hash,
				next,
				payload: { value },
				clock: { time: time || after + 1, id: clockId }
			});
			return hash;
		},
		get: async (/** @type {string} */ hash) => entries.get(hash)
	};
}

/**
 * Someone writing: a sheet, and the entries their typing becomes.
 *
 * Whoever joins a sheet that exists does not make it: what a browser made on
 * its own and never wrote to the log would be missing from every version that
 * rests on what it wrote afterwards.
 *
 * @param {string} [sheet]
 * @param {{ joins?: boolean }} [options] `joins`: the sheet comes from the log, not from here
 */
function writer(sheet = SHEET, { joins = false } = {}) {
	/** @type {Uint8Array[]} */
	let typed = [];
	const sheets = createSheets({ onLocalUpdate: (_sheet, update) => typed.push(update) });
	if (!joins) sheets.create(sheet, 'Notes');
	return {
		sheets,
		text: () => sheets.get(sheet)?.text.toString(),
		/** @param {string} text */
		type(text) {
			const doc = /** @type {any} */ (sheets.get(sheet));
			doc.text.insert(doc.text.length, text);
		},
		/** What was typed since the last call, as entry values. */
		entries() {
			const values = typed.map((update, index) => makeEntry(sheet, update, 1000 + index));
			typed = [];
			return values;
		}
	};
}

/**
 * What one entry of the log says, as a reader would take it.
 *
 * @param {ReturnType<typeof log>} from
 * @param {string} hash
 */
async function said(from, hash) {
	const value = readEntry((await from.get(hash)).payload.value);
	if (!value) throw new Error(`Entry ${hash} is no entry.`);
	return value;
}

/** @param {unknown} value an entry's value, as it was made */
function read(value) {
	const entry = readEntry(value);
	if (!entry) throw new Error('This is no entry.');
	return entry;
}

/**
 * @param {ReturnType<typeof log>} from
 * @param {string} hash
 * @param {string} [sheet]
 */
async function textAt(from, hash, sheet = SHEET) {
	const { entries } = await entriesUpTo(from.get, hash);
	const updates = entries
		.reverse()
		.map((entry) => readEntry(entry.payload.value))
		.filter((value) => value?.sheet === sheet)
		.map((value) => /** @type {Uint8Array} */ (value?.update));
	return stateFrom(updates).text;
}

describe('what a version shows', () => {
	it('is what the entries before it fold to, itself included', async () => {
		const history = log();
		const alice = writer();
		/** @type {string[]} */
		const versions = [];
		let head = /** @type {string[]} */ ([]);
		for (const word of ['one', ' two', ' three']) {
			alice.type(word);
			for (const value of alice.entries()) head = [history.add(value, head)];
			versions.push(head[0]);
		}

		expect(await textAt(history, versions[0])).toBe('one');
		expect(await textAt(history, versions[1])).toBe('one two');
		expect(await textAt(history, versions[2])).toBe('one two three');
	});

	it('leaves out what was written beside it and not before it', async () => {
		const history = log();
		const alice = writer();
		alice.type('shared. ');
		const [title, first] = alice.entries();
		const base = history.add(title, []);
		const start = history.add(first, [base]);

		// Bob has what Alice wrote so far, and from here both write without
		// seeing each other.
		const bob = writer(SHEET, { joins: true });
		for (const hash of [base, start]) bob.sheets.apply(await said(history, hash));

		alice.type('Alice.');
		const fromAlice = history.add(alice.entries()[0], [start]);
		bob.type('Bob.');
		const fromBob = history.add(bob.entries()[0], [start]);

		expect(await textAt(history, fromAlice)).toBe('shared. Alice.');
		expect(await textAt(history, fromBob)).toBe('shared. Bob.');

		// An entry written on top of both shows both.
		alice.sheets.apply(await said(history, fromBob));
		alice.type(' End.');
		const merged = history.add(alice.entries()[0], [fromAlice, fromBob]);
		const text = await textAt(history, merged);
		expect(text).toContain('Alice.');
		expect(text).toContain('Bob.');
		expect(text.endsWith(' End.')).toBe(true);
		expect(text).toBe(alice.text());
	});

	it('is of one sheet only', async () => {
		const history = log();
		const notes = writer(SHEET);
		const plans = writer(OTHER);
		notes.type('notes');
		plans.type('plans');
		let head = /** @type {string[]} */ ([]);
		for (const value of [...notes.entries(), ...plans.entries()]) head = [history.add(value, head)];

		expect(await textAt(history, head[0], SHEET)).toBe('notes');
		expect(await textAt(history, head[0], OTHER)).toBe('plans');
	});

	it('says which entries the log names and does not hold', async () => {
		const history = log();
		const alice = writer();
		alice.type('one');
		const [title, typed] = alice.entries();
		const first = history.add(title, []);
		const second = history.add(typed, [first, 'gone']);

		const { entries, missing } = await entriesUpTo(history.get, second);
		expect(entries.map((entry) => entry.hash)).toEqual([second, first]);
		expect(missing).toEqual(['gone']);
	});

	it('reads each entry once, however many name it', async () => {
		const history = log();
		const root = history.add({ n: 0 }, []);
		const left = history.add({ n: 1 }, [root]);
		const right = history.add({ n: 2 }, [root]);
		const top = history.add({ n: 3 }, [left, right]);

		const { entries } = await entriesUpTo(history.get, top);
		expect(entries.map((entry) => entry.hash).sort()).toEqual([root, left, right, top].sort());
	});
});

describe('the order of versions', () => {
	it('is newest first by the clock of the log, never by the time an entry states', () => {
		const versions = [
			{ hash: 'a', time: 1, clockId: 'x', at: 9999 },
			{ hash: 'b', time: 3, clockId: 'x', at: 1 },
			{ hash: 'c', time: 2, clockId: 'x', at: 5000 }
		];
		expect(versions.sort(newestFirst).map((version) => version.hash)).toEqual(['b', 'c', 'a']);
	});

	it('is the same in every browser when two entries share a clock', () => {
		const one = { hash: 'a', time: 2, clockId: 'x' };
		const two = { hash: 'b', time: 2, clockId: 'y' };
		const three = { hash: 'c', time: 2, clockId: 'y' };
		const forwards = [one, two, three].sort(newestFirst).map((version) => version.hash);
		const backwards = [three, two, one].sort(newestFirst).map((version) => version.hash);
		expect(forwards).toEqual(backwards);
	});
});

describe('the change a restore makes', () => {
	/**
	 * @param {string} current
	 * @param {NonNullable<ReturnType<typeof stepsTo>>} steps
	 */
	const apply = (current, steps) =>
		current.slice(0, steps.from) +
		steps.inserts.join('') +
		current.slice(steps.from + steps.remove);

	it('is none when the text is already that', () => {
		expect(stepsTo('same', 'same', 100)).toBeNull();
	});

	it.each([
		['one two three', 'one three'],
		['one three', 'one two three'],
		['', 'everything'],
		['everything', ''],
		['aaaa', 'aa'],
		['aa', 'aaaa'],
		['the start differs', 'The start differs'],
		['the end differs.', 'the end differs!'],
		['völlig anders', 'something else']
	])('turns %j into %j', (current, target) => {
		const steps = /** @type {NonNullable<ReturnType<typeof stepsTo>>} */ (
			stepsTo(current, target, 100)
		);
		expect(apply(current, steps)).toBe(target);
	});

	it('leaves alone what both share at the start and at the end', () => {
		expect(stepsTo('one two three', 'one 2 three', 100)).toEqual({
			from: 4,
			remove: 3,
			inserts: ['2']
		});
	});

	it('never cuts a character in two', () => {
		// 😀 and 😁 share their first half, 🙂 and 😀 their second... as UTF-16.
		for (const [current, target] of [
			['a😀b', 'a😁b'],
			['a😀', 'a😁'],
			['😀b', '😁b'],
			['x\u{1F600}', 'x\u{1F601}\u{1F600}']
		]) {
			const steps = /** @type {NonNullable<ReturnType<typeof stepsTo>>} */ (
				stepsTo(current, target, 100)
			);
			expect(apply(current, steps)).toBe(target);
			const halves = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
			for (const piece of steps.inserts) expect(halves.test(piece)).toBe(false);
			expect(halves.test(current.slice(0, steps.from))).toBe(false);
			expect(halves.test(current.slice(steps.from + steps.remove))).toBe(false);
		}
	});

	it('comes in pieces no longer than asked for', () => {
		const target = 'x'.repeat(95) + '😀'.repeat(60);
		const steps = /** @type {NonNullable<ReturnType<typeof stepsTo>>} */ (stepsTo('', target, 50));
		expect(steps.inserts.every((piece) => piece.length <= 50)).toBe(true);
		expect(steps.inserts.join('')).toBe(target);
		expect(steps.inserts.length).toBeGreaterThan(4);
	});
});

describe('restoring a sheet', () => {
	it('is an edit: it is handed back to be written, and the text is the old one', () => {
		const alice = writer();
		alice.type('one two three');
		alice.entries();

		expect(alice.sheets.setText(SHEET, 'one')).toBe(true);
		expect(alice.text()).toBe('one');
		expect(alice.entries().length).toBeGreaterThan(0);
	});

	it('does nothing when the sheet already has that text', () => {
		const alice = writer();
		alice.type('one');
		alice.entries();

		expect(alice.sheets.setText(SHEET, 'one')).toBe(false);
		expect(alice.entries()).toEqual([]);
	});

	it('keeps what somebody else types elsewhere at the same moment', () => {
		const alice = writer();
		alice.type('one two three');
		const shared = alice.entries();
		const bob = writer(SHEET, { joins: true });
		for (const value of shared) bob.sheets.apply(read(value));
		expect(bob.text()).toBe('one two three');

		// Alice goes back to "one three" while Bob writes at the end.
		alice.sheets.setText(SHEET, 'one three');
		bob.type('!');
		const [fromAlice, fromBob] = [alice.entries(), bob.entries()];
		for (const value of fromBob) alice.sheets.apply(read(value));
		for (const value of fromAlice) bob.sheets.apply(read(value));

		expect(alice.text()).toBe('one three!');
		expect(bob.text()).toBe('one three!');
	});

	it('writes a long text in pieces that each fit an entry', () => {
		const alice = writer();
		alice.entries();
		const long = 'abcdefghij'.repeat(10_000);
		expect(alice.sheets.setText(SHEET, long)).toBe(true);
		const written = alice.entries();
		expect(written.length).toBe(3);
		expect(alice.text()).toBe(long);
	});
});
