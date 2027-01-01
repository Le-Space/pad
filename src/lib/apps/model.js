/**
 * What the app switch shows (constellation.js), from what this page knows of
 * its person's address book (contacts/connection.svelte.js). Pure.
 *
 * It says no more than pad knows. Before somebody opened the switch nothing
 * was looked up, and "not reachable" means that pad has just tried.
 */

/** @typedef {import('./constellation.js').App} App */
/** @typedef {import('../contacts/connection.svelte.js').Known} Known */

/** How pad and the address book look. The colours are the page's (app.css), one per theme. */
export const LOOKS = Object.freeze({
	self: {
		name: 'pad',
		color: 'var(--app-pad)',
		glyph: 'M4.5 19.5l1-4.2L16 4.8a2.1 2.1 0 0 1 3 3L8.7 18.4zM14 6.8l3 3M13 19.5h6.5'
	},
	// The same sign as in Le-Space/invoice, so that an app looks the same from everywhere.
	contacts: {
		color: 'var(--app-contacts)',
		glyph:
			'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM10.3 11a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM5.8 15.4c.6-1.6 4.8-1.6 5.4 0M14.5 10.2h3.6M14.5 13.6h2.4'
	}
});

/** Le Space's address book, for whoever is not connected, or whose own names no address. */
export const CONTACTS_URL = 'https://kontakte.le-space.de/';

/** What `contacts:app:read` allows, in words (SCOPES in contacts/contacts.js). */
export const MAY = 'ask which apps your contacts show you, not what is on their cards';

/**
 * Every word the switch shows. pad only ever asks others to connect; what
 * stands under "asks" is there because the element wants a word for it.
 *
 * @type {import('./constellation.js').Texts}
 */
export const TEXTS = Object.freeze({
	button: 'Your apps',
	heading: 'Your apps',
	close: 'Close',
	back: 'Back',
	asking: 'asking: {count}',
	asks: 'Wants to connect',
	paired: 'Connected',
	possible: 'Goes with pad',
	off: 'pad is not connected to anybody.',
	starting: 'Looking up what this passkey is connected to…',
	failed: 'That could not be looked up. Is this device online?',
	retry: 'Try again',
	words: {
		here: 'reachable',
		away: 'not reachable',
		looking: 'looking…',
		unknown: 'connected',
		possible: 'not connected',
		asks: 'asks',
		ended: 'ended there'
	},
	asksIntro: '{name} wants to connect and may then:',
	code: 'Six digits, shown by {name}',
	approve: 'Allow',
	decline: 'Decline',
	approved: 'Allowed.',
	connect: 'Connect',
	disconnect: 'Disconnect',
	open: 'Open {name}',
	saidAsks: '{name} wants to connect.',
	saidHere: '{name} is reachable again.'
});

/** @type {Readonly<Record<Known['lookup'], 'on' | 'starting' | 'failed'>>} */
const NETWORK = Object.freeze({ before: 'on', looking: 'starting', done: 'on', failed: 'failed' });

/**
 * @param {Known} known
 * @returns {{ network: 'on' | 'starting' | 'failed', apps: App[] }}
 */
export function switchState(known) {
	const network = NETWORK[known.lookup];
	// Until the look-up is over, neither "connected" nor "not connected" is true.
	if (known.lookup !== 'done') return { network, apps: [] };
	return { network, apps: [known.pairing ? connected(known, known.pairing) : possible(known)] };
}

/** @param {Known} known @returns {App} */
function possible({ sure }) {
	return {
		id: 'contacts',
		...LOOKS.contacts,
		state: 'possible',
		name: 'Contacts',
		who: 'Your address book',
		canTitle: 'Once connected, pad may',
		can: [MAY],
		...(sure
			? {}
			: {
					note: 'Neither the relay nor another device of yours answered, so pad cannot tell whether you connected it before.'
				}),
		url: CONTACTS_URL
	};
}

/**
 * @param {Known} known
 * @param {import('../contacts/contacts.js').Pairing} pairing
 * @returns {App}
 */
function connected({ presence, about, ending }, pairing) {
	const ended = presence === 'ended';
	return {
		id: 'contacts',
		...LOOKS.contacts,
		state: ended ? 'ended' : 'paired',
		...(ended ? {} : { presence }),
		name: about?.name ?? 'Contacts',
		who: ending
			? 'Disconnecting…'
			: ended
				? 'No longer knows this connection'
				: `Connected by you on ${new Date(pairing.since).toLocaleDateString()}`,
		canTitle: 'pad may',
		can: [MAY],
		...(ending || (!ended && presence !== 'away')
			? {}
			: {
					...(ended
						? {}
						: {
								note: 'It answers only while it is open somewhere. If it is open and still not found, connect it again.'
							}),
					action: 'Connect again'
				}),
		url: about?.url ?? CONTACTS_URL,
		short: `…${pairing.peerId.slice(-8)}`,
		...(ending ? { fixed: true } : {})
	};
}
