// The connection as the page shows it, over a stand-in for contacts.js, whose
// own spec has the real address book.
import { describe, expect, it } from 'vitest';
import { createConnection } from './connection.svelte.js';
import { ContactsProblem } from './problem.js';

/** @param {string} grantId @returns {import('./contacts.js').Pairing} */
const pairing = (grantId) => ({ grantId, scopes: [], since: 0, peerId: 'peer' });
const ABOUT = { name: 'Contacts (test)', url: null };

/** A promise and the hands to settle it. @template T */
function held() {
	/** @type {(value: T) => void} */
	let resolve = () => {};
	/** @type {(error: unknown) => void} */
	let reject = () => {};
	const promise = /** @type {Promise<T>} */ (
		new Promise((yes, no) => {
			resolve = yes;
			reject = no;
		})
	);
	return { promise, resolve, reject };
}

/**
 * @param {Partial<import('./contacts.js').Contacts>} [answers]
 */
function connectionOver(answers = {}) {
	/** @type {string[]} */
	const called = [];
	const contacts = /** @type {any} */ ({
		pairing: async () => ({ pairing: null, sure: true }),
		visit: async () => ABOUT,
		pair: async () => pairing('new'),
		asksPasskey: async () => true,
		disconnect: async () => ({ toldThem: true, expired: false }),
		...answers
	});
	const connection = createConnection(async () => {
		called.push('contacts');
		return contacts;
	});
	return { connection, called };
}

const problem = (/** @type {import('./problem.js').ContactsProblemKind} */ kind) => async () => {
	throw new ContactsProblem(kind);
};

describe('the connection on the page', () => {
	it('looks nothing up by itself', () => {
		const { connection, called } = connectionOver();
		expect(connection.known.lookup).toBe('before');
		expect(called).toEqual([]);
	});

	it('looks up the pairing, then whether the address book is there', async () => {
		const visit = held();
		const { connection } = connectionOver({
			pairing: async () => ({ pairing: pairing('one'), sure: true }),
			visit: () => /** @type {any} */ (visit.promise)
		});
		const looking = connection.look();
		expect(connection.known.lookup).toBe('looking');
		await expect.poll(() => connection.known.presence).toBe('looking');
		expect(connection.known).toMatchObject({ lookup: 'done', pairing: { grantId: 'one' } });
		visit.resolve(ABOUT);
		await looking;
		expect(connection.known).toMatchObject({ presence: 'here', about: ABOUT });
	});

	it('tells an address book that is away from one that ended the pairing', async () => {
		for (const [kind, presence] of /** @type {const} */ ([
			['away', 'away'],
			['unproved', 'ended'],
			['ended', 'ended'],
			['locked', 'here'],
			['answer', 'unknown']
		])) {
			const { connection } = connectionOver({
				pairing: async () => ({ pairing: pairing('one'), sure: true }),
				visit: problem(kind)
			});
			await connection.look();
			expect(connection.known.presence, kind).toBe(presence);
		}
	});

	it('says when it could not be looked up, and tries again', async () => {
		let fails = true;
		const { connection } = connectionOver({
			pairing: async () => {
				if (fails) throw new TypeError('its code did not load');
				return { pairing: null, sure: false };
			}
		});
		await connection.look();
		expect(connection.known.lookup).toBe('failed');
		fails = false;
		await connection.look();
		expect(connection.known).toMatchObject({ lookup: 'done', pairing: null, sure: false });
	});

	it('shows the digits while they are waited for, then the connection', async () => {
		const answer = held();
		const { connection } = connectionOver({
			pair: async (_, { onCode }) => {
				onCode('123456');
				return /** @type {any} */ (answer.promise);
			}
		});
		await connection.look();
		const connecting = connection.connect('web+ucep:pair?…');
		expect(connection.connecting.busy).toBe(true);
		await expect.poll(() => connection.connecting.code).toBe('123456');
		// A second click starts no second pairing.
		expect(await connection.connect('web+ucep:pair?…')).toBe(false);
		answer.resolve(pairing('new'));
		expect(await connecting).toBe(true);
		expect(connection.connecting).toEqual({ busy: false, code: null, problem: null });
		expect(connection.known.pairing?.grantId).toBe('new');
		expect(connection.outcome).toBe('connected');
		await expect.poll(() => connection.known.presence).toBe('here');
	});

	it('names what stopped a connection, and keeps what was there', async () => {
		const { connection } = connectionOver({
			pairing: async () => ({ pairing: pairing('one'), sure: true }),
			pair: problem('denied')
		});
		await connection.look();
		expect(await connection.connect('web+ucep:pair?…')).toBe(false);
		expect(connection.connecting).toEqual({ busy: false, code: null, problem: 'denied' });
		expect(connection.known.pairing?.grantId).toBe('one');
		expect(connection.outcome).toBeNull();
	});

	it('ends a pairing the person stops, says nothing of it, and can start another', async () => {
		/** @type {AbortSignal | undefined} */ let given;
		const { connection } = connectionOver({
			pair: (_text, { onCode, signal }) => {
				given = signal;
				onCode('123456');
				return new Promise((_yes, no) =>
					signal?.addEventListener('abort', () => no(signal.reason))
				);
			}
		});
		connection.stop();
		const connecting = connection.connect('text');
		await expect.poll(() => connection.connecting.code).toBe('123456');
		expect(given?.aborted).toBe(false);
		connection.stop();
		expect(await connecting).toBe(false);
		expect(connection.connecting).toEqual({ busy: false, code: null, problem: null });
		expect(connection.outcome).toBe(null);

		const next = connection.connect('text');
		await expect.poll(() => connection.connecting.code).toBe('123456');
		expect(given?.aborted).toBe(false);
		connection.stop();
		await next;
	});

	it('replaces no pairing the address book does not know any more', async () => {
		/** @type {(boolean | undefined)[]} */
		const afresh = [];
		const pair = async (/** @type {string} */ _, /** @type {any} */ options) => {
			afresh.push(options.afresh);
			return pairing('new');
		};
		const paired = { pairing: async () => ({ pairing: pairing('one'), sure: true }), pair };
		const there = connectionOver(paired).connection;
		await there.look();
		await there.connect('web+ucep:pair?…');
		const ended = connectionOver({ ...paired, visit: problem('unproved') }).connection;
		await ended.look();
		await ended.connect('web+ucep:pair?…');
		expect(afresh).toEqual([false, true]);
	});

	it('does not put back what a look found before the person changed it', async () => {
		const slow = held();
		let looks = 0;
		const { connection } = connectionOver({
			pairing: async () => {
				looks += 1;
				if (looks === 1) return { pairing: pairing('one'), sure: true };
				return /** @type {any} */ (slow.promise);
			}
		});
		await connection.look();
		const again = connection.look();
		await connection.disconnect();
		slow.resolve({ pairing: pairing('one'), sure: true });
		await again;
		expect(connection.known.pairing).toBeNull();
	});

	it('says what became of the address book’s side when it disconnects', async () => {
		const paired = { pairing: async () => ({ pairing: pairing('one'), sure: true }) };
		for (const [toldThem, expired, visit, outcome] of /** @type {const} */ ([
			[true, false, async () => ABOUT, 'disconnected'],
			[false, false, problem('away'), 'disconnected-here'],
			[false, false, problem('unproved'), 'disconnected'],
			[false, true, async () => ABOUT, 'disconnected-expired'],
			[false, true, problem('ended'), 'disconnected-expired']
		])) {
			const { connection } = connectionOver({
				...paired,
				visit,
				disconnect: async () => ({ toldThem, expired })
			});
			await connection.look();
			await connection.disconnect();
			expect(connection.outcome).toBe(outcome);
			expect(connection.known).toMatchObject({ pairing: null, ending: false });
		}
	});

	it('keeps the connection when the passkey prompt is stopped', async () => {
		const { connection } = connectionOver({
			pairing: async () => ({ pairing: pairing('one'), sure: true }),
			disconnect: problem('passkey')
		});
		await connection.look();
		await connection.disconnect();
		expect(connection.outcome).toBe('still-connected');
		expect(connection.known).toMatchObject({ pairing: { grantId: 'one' }, ending: false });
		connection.dismiss();
		expect(connection.outcome).toBeNull();
	});
});
