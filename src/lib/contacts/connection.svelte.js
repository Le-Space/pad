/**
 * The connection to the address book, as this page shows it: what is known of
 * it, and what the person can do about it (contacts.js does the work).
 *
 * Nothing is looked up before `look()`, and that comes from opening the app
 * switch: the first look opens the store all devices of the passkey share,
 * which other peers can see (threat-model.md).
 */
import { withPasskeySteps } from '@le-space/orbitdb-identity-provider-webauthn-did/elements';
import { ContactsProblem, problemOf } from './problem.js';

/**
 * - `lookup`: whether the passkey's pairing was looked up: `before` nobody asked
 * - `sure`: false when nobody answered who could know of a pairing
 * - `presence`: whether the address book is there, `unknown` until somebody
 *   looked; `ended` when whoever answered does not know the pairing
 * - `about`: what it says of itself, once it proved the pairing on this page
 * - `ending`: the person is disconnecting it right now
 *
 * @typedef {{
 *   lookup: 'before' | 'looking' | 'done' | 'failed',
 *   pairing: import('./contacts.js').Pairing | null,
 *   sure: boolean,
 *   presence: 'unknown' | 'looking' | 'here' | 'away' | 'ended',
 *   about: import('./contacts.js').About | null,
 *   ending: boolean
 * }} Known
 */

/**
 * What came of the last thing the person did.
 *
 * @typedef {'connected' | 'disconnected' | 'disconnected-here' | 'disconnected-expired' | 'still-connected'
 *   | 'disconnect-failed'} Outcome
 */

/** What a failed visit says about the address book. Anything else says nothing. */
const PRESENCE = /** @type {const} */ ({
	away: 'away',
	unproved: 'ended',
	ended: 'ended',
	// It is open, and cannot answer now.
	busy: 'here',
	locked: 'here'
});

/**
 * @param {() => Promise<Pick<import('./contacts.js').Contacts,
 *   'pairing' | 'visit' | 'pair' | 'asksPasskey' | 'disconnect'>>} contacts the session's
 */
export function createConnection(contacts) {
	/** @type {Known} */
	const known = $state({
		lookup: 'before',
		pairing: null,
		sure: false,
		presence: 'unknown',
		about: null,
		ending: false
	});
	/** @type {{ busy: boolean, code: string | null, problem: import('./problem.js').ContactsProblemKind | null }} */
	const connecting = $state({ busy: false, code: null, problem: null });
	/** @type {Outcome | null} */
	let outcome = $state(null);

	// Counts what changed the pairing here, so that a look that started before
	// does not put back what was.
	let turn = 0;

	/** Ends the pairing on its way. @type {AbortController | null} */
	let stopping = null;

	/** @param {import('./contacts.js').Pairing | null} pairing */
	function hold(pairing) {
		if (pairing?.grantId !== known.pairing?.grantId) {
			known.presence = 'unknown';
			known.about = null;
		}
		known.pairing = pairing;
	}

	async function visit() {
		const mine = turn;
		known.presence = 'looking';
		try {
			const about = await (await contacts()).visit();
			if (mine !== turn) return;
			known.about = about;
			known.presence = 'here';
		} catch (error) {
			if (mine !== turn) return;
			const { kind } = problemOf(error);
			if (kind === 'not-paired') hold(null);
			else
				known.presence =
					/** @type {Record<string, Known['presence']>} */ (PRESENCE)[kind] ?? 'unknown';
		}
	}

	return {
		get known() {
			return known;
		},
		/** The pairing on its way: whether it runs, the digits to type over there, what stopped it. */
		get connecting() {
			return connecting;
		},
		get outcome() {
			return outcome;
		},
		/** The person has read it. */
		dismiss() {
			outcome = null;
		},
		/** A new try: what stopped the last one is over. */
		forgetProblem() {
			connecting.problem = null;
		},

		/**
		 * Look whether this passkey is connected, and if so whether the address
		 * book is there. Asks the passkey nothing.
		 */
		async look() {
			if (known.lookup === 'looking' || known.presence === 'looking' || known.ending) return;
			const mine = turn;
			// A second look is quiet: another device may have changed something.
			if (known.lookup !== 'done') known.lookup = 'looking';
			try {
				const { pairing, sure } = await (await contacts()).pairing();
				if (mine !== turn) return;
				hold(pairing);
				known.sure = sure;
				known.lookup = 'done';
			} catch (error) {
				console.error(error);
				if (mine === turn && known.lookup === 'looking') known.lookup = 'failed';
				return;
			}
			if (known.pairing) await visit();
		},

		/**
		 * Connect with the address book an invitation names. A click leads here,
		 * and every prompt of the passkey waits for one of its own.
		 *
		 * @param {string} invitation
		 * @param {{ afresh?: boolean }} [options] `afresh`: after the problem `gone`
		 * @returns {Promise<boolean>} whether it is connected
		 */
		async connect(invitation, { afresh = known.presence === 'ended' } = {}) {
			if (connecting.busy) return false;
			Object.assign(connecting, { busy: true, code: null, problem: null });
			outcome = null;
			const { signal } = (stopping = new AbortController());
			try {
				const book = await contacts();
				const prompts = (await book.asksPasskey()) ? 2 : 1;
				// The address book is asked first, so the click may be too long ago
				// for the first prompt too.
				const pairing = await withPasskeySteps({ of: prompts, askFirst: true }, () =>
					book.pair(invitation, { onCode: (code) => (connecting.code = code), afresh, signal })
				);
				turn += 1;
				hold(pairing);
				Object.assign(known, { lookup: 'done', sure: true });
				outcome = 'connected';
				void visit();
				return true;
			} catch (error) {
				const problem = problemOf(error);
				if (problem.kind === 'other') console.error(problem.cause ?? problem);
				// Whoever stopped it need not be told.
				if (problem.kind !== 'stopped') connecting.problem = problem.kind;
				return false;
			} finally {
				stopping = null;
				Object.assign(connecting, { busy: false, code: null });
			}
		},

		/** End the pairing on its way. Nothing is connected, whatever is typed over there now. */
		stop() {
			stopping?.abort(new ContactsProblem('stopped'));
		},

		/** End the connection on all devices, and at the address book if it is there. */
		async disconnect() {
			if (known.ending || !known.pairing) return;
			known.ending = true;
			outcome = null;
			// Whoever does not know the connection any more need not be told.
			const forgotten = known.presence === 'ended';
			try {
				const book = await contacts();
				const { toldThem, expired } = await withPasskeySteps({ of: 1, askFirst: true }, () =>
					book.disconnect()
				);
				turn += 1;
				hold(null);
				if (expired) outcome = 'disconnected-expired';
				else outcome = toldThem || forgotten ? 'disconnected' : 'disconnected-here';
			} catch (error) {
				const problem = problemOf(error);
				if (problem.kind !== 'passkey') console.error(problem.cause ?? problem);
				outcome = problem.kind === 'passkey' ? 'still-connected' : 'disconnect-failed';
			} finally {
				known.ending = false;
			}
		}
	};
}

/** @typedef {ReturnType<typeof createConnection>} Connection */
