/**
 * What can go wrong with the address book, in words the page can answer for.
 *
 * - `no-invitation`: the text is no invitation of an address book
 * - `no-link`: the text is no link to an address book
 * - `expired`: the invitation's time is over; `used`: it was used already
 * - `away`: nobody answered at the address book's addresses: it is closed
 * - `no-contacts`: somebody answered, but offers no address book
 * - `too-old`: the address book cannot do what pad needs (sign-in) yet
 * - `denied`: its person said no; `no-answer`: they did not answer in time
 * - `gone`: the address book no longer knows the pairing this one would
 *   replace. Offer to pair afresh (`pair(text, { afresh: true })`)
 * - `not-paired`: there is no pairing to use
 * - `unproved`: whoever answered did not prove the pairing: it was ended
 *   there, or this is another app at the same address
 * - `ended`: the pairing's time is over
 * - `scope`: the pairing does not allow this
 * - `busy`: asked too often, `retryAfterMs` says when to try again
 * - `locked`: the address book is open but cannot answer now
 * - `clock`: this device's clock and the address book's differ too much
 * - `passkey`: the prompt was stopped, or the passkey gave nothing
 * - `stopped`: the person ended the pairing themselves while it was asked for
 * - `answer`: the answer breaks the rules
 * - `other`: anything else; `cause` has it
 *
 * @typedef {'no-invitation' | 'no-link' | 'expired' | 'used' | 'away' | 'no-contacts' | 'too-old' | 'denied'
 *   | 'no-answer' | 'gone' | 'not-paired' | 'unproved' | 'ended' | 'scope' | 'busy' | 'locked'
 *   | 'clock' | 'passkey' | 'stopped' | 'answer' | 'other'} ContactsProblemKind
 */

export class ContactsProblem extends Error {
	/**
	 * @param {ContactsProblemKind} kind
	 * @param {{ cause?: unknown, retryAfterMs?: number }} [details]
	 */
	constructor(kind, { cause, retryAfterMs } = {}) {
		super(`address book: ${kind}`, cause === undefined ? undefined : { cause });
		this.name = 'ContactsProblem';
		this.kind = kind;
		if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
	}
}

/** @type {Record<string, ContactsProblemKind>} by the library's error code */
const KINDS = {
	INVITATION_EXPIRED: 'expired',
	INVITATION_USED: 'used',
	INVITATION_UNKNOWN: 'used',
	PAIRING_PROOF_INVALID: 'no-invitation',
	PAIRING_DENIED: 'denied',
	PAIRING_DISABLED: 'too-old',
	PAIRING_UNKNOWN: 'no-answer',
	PAIRING_REQUIRED: 'not-paired',
	REPLACE_REFUSED: 'gone',
	UNKNOWN_EXTENSION: 'no-contacts',
	GRANT_EXPIRED: 'ended',
	SCOPE_MISSING: 'scope',
	SCOPE_NOT_OFFERED: 'too-old',
	RATE_LIMITED: 'busy',
	UNAVAILABLE: 'locked',
	STATEMENT_REFUSED: 'clock'
};

/** What WebAuthn and the provider's step dialog call a prompt that was stopped or refused. */
const STOPPED = new Set([
	'NotAllowedError',
	'SecurityError',
	'PasskeyStepCancelled',
	'PasskeyGaveNothing'
]);

/** A mistake in this code, not an address book that is away. */
const MISTAKES = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError']);

/**
 * @param {unknown} error
 * @returns {ContactsProblem}
 */
export function problemOf(error) {
	if (error instanceof ContactsProblem) return error;
	const { code, data, signIn, name, cause } = /** @type {any} */ (error) ?? {};
	const wait = signIn?.retryAfterMs ?? data?.retryAfterMs;
	const more = { cause: error, ...(Number.isFinite(wait) ? { retryAfterMs: wait } : {}) };
	if (code === 'SIGN_IN_FAILED') {
		// With a cause the connection broke before anything could be proved.
		if (signIn?.proved === false) {
			return new ContactsProblem(cause ? 'away' : 'unproved', more);
		}
		return new ContactsProblem(more.retryAfterMs === undefined ? 'other' : 'busy', more);
	}
	if (typeof code === 'string') return new ContactsProblem(KINDS[code] ?? 'other', more);
	if (STOPPED.has(name)) return new ContactsProblem('passkey', more);
	// No code: the dial failed, the stream broke, or the answer took too long.
	return new ContactsProblem(MISTAKES.has(name) ? 'other' : 'away', more);
}
