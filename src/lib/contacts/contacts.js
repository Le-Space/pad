/**
 * pad's connection to its person's address book: the `contacts` extension of
 * UCEP (Le-Space/ucep-spec), asked by pad and answered by the address book
 * while that is open somewhere.
 *
 * - **One pairing holds on all devices** of the passkey (decided 2026-12-30).
 *   The grant is kept in `own.shared`, sealed. It is opened by the passkey's
 *   DID and a secret of its own, with a sign-in on each connection, so pad's
 *   peer ID may be new on every load.
 * - **Only an address book that offers sign-in.** The older kind of grant
 *   belongs to a peer ID, and pad's is gone with the next reload. pad asks
 *   the manifest first and drops a grant that comes without a secret.
 * - **Only by invitation**, the link or QR code the address book shows. Both
 *   screens then show six digits, and the person at the address book compares
 *   them and says yes.
 * - **One address book at a time.** The newest pairing counts; pairing with
 *   another one ends the pairing before.
 * - **It asks nobody else.** The library can watch every peer for extensions
 *   (`consumer.start()`); pad's node meets strangers, so that is never called.
 *
 * Nothing happens before the first call, and the first call is a click: it
 * opens `own.shared`, which other peers can see (threat-model.md).
 */
import {
	canonicalDidKey,
	createConsumer,
	encodeProviderLink,
	parseInvitation,
	parseProviderInput
} from '@le-space/ucep';
import { cleanName } from '../identity/author.js';
import { APPS_PER_ANSWER, appsAnswerOf } from './apps-answer.js';
import { ContactsProblem, problemOf } from './problem.js';

export const EXTENSION = 'contacts';

/** What pad asks for: which apps the person's contacts show them, and nothing of the cards. */
export const SCOPES = Object.freeze(['contacts:app:read']);

/** What the address book shows of this app, in its dialog and its list. */
export const LABEL = 'pad';

/** How long a first look waits for what other devices of the passkey wrote. */
const ARRIVE_MS = 10_000;
/** How long ending a pairing may take before it is dropped on this side only. */
const END_MS = 15_000;
/** Pages of apps asked for at most: 100 entries. */
const MOST_PAGES = 5;

/**
 * @typedef {{
 *   grantId: string,
 *   scopes: string[],
 *   since: number,
 *   peerId: string
 * }} Pairing `since`: when it was made, in ms; `peerId`: where the address book was last
 */

/**
 * A grant to sign in to, as the library shows it: everything but its secret.
 *
 * @typedef {Extract<Awaited<ReturnType<ReturnType<typeof createConsumer>['grants']>>[number], { signIn: true }>} Grant
 */

/** @typedef {{ name: string | null, url: string | null }} About what a proved address book says of itself */

/**
 * @param {unknown} url
 * @returns {string | null} an https address without a login in it, else null
 */
function webAddress(url) {
	if (typeof url !== 'string' || url.length > 200 || !URL.canParse(url)) return null;
	const { protocol, username, password, href } = new URL(url);
	return protocol === 'https:' && !username && !password ? href : null;
}

/**
 * @param {{
 *   libp2p: any,
 *   shared: Pick<import('../own/shared-store.js').SharedStore, 'shelf' | 'arrived'>,
 *   did: string,
 *   sign: import('./passkey-proof.js').SignProof,
 *   arriveMs?: number
 * }} init `did`: the passkey's, as OrbitDB spells it
 */
export function openContacts({ libp2p, shared, did, sign, arriveMs = ARRIVE_MS }) {
	const consumer = createConsumer({
		libp2p,
		label: LABEL,
		did,
		signDid: (hash) => sign(hash, 'pairing'),
		signStatement: (hash) => sign(hash, 'day'),
		// The statement of the day stays in this tab: it names a peer ID that is
		// gone after a reload. So does the catalogue of what was met.
		store: { grants: shared.shelf('ucep/grants') }
	});
	const boundDid = canonicalDidKey(did);

	/** The pairings held here, the newest first. More than one only after two devices paired apart. */
	async function held() {
		const grants = /** @type {Grant[]} */ (
			(await consumer.grants()).filter(
				(/** @type {any} */ grant) =>
					grant.signIn && grant.extensionId === EXTENSION && grant.did === boundDid
			)
		);
		return grants.sort((a, b) => b.createdAt - a.createdAt);
	}

	/** @param {Grant | undefined} grant @returns {Pairing | null} */
	const shown = (grant) =>
		grant
			? {
					grantId: grant.grantId,
					scopes: [...grant.scopes],
					since: grant.createdAt,
					peerId: grant.providerPeerId
				}
			: null;

	async function newest() {
		const [grant] = await held();
		if (!grant) throw new ContactsProblem('not-paired');
		return grant;
	}

	/**
	 * The library's errors, as the page can answer for them.
	 *
	 * @template T
	 * @param {() => Promise<T>} run
	 * @returns {Promise<T>}
	 */
	async function told(run) {
		try {
			return await run();
		} catch (error) {
			throw problemOf(error);
		}
	}

	/**
	 * End one pairing: at the address book if it can be reached, here in any case.
	 * Only a prompt its person stops keeps it: then nothing was ended anywhere.
	 *
	 * @param {Grant} grant
	 * @returns {Promise<'ended' | 'expired' | 'untold'>} what came of it at the address book:
	 *   it takes no word about a pairing whose time is over
	 */
	async function end(grant) {
		const there = await consumer
			.unpair(grant.providerPeerId, EXTENSION, {
				grantId: grant.grantId,
				signal: AbortSignal.timeout(END_MS)
			})
			.then(
				(/** @type {boolean} */ ended) => (ended ? 'ended' : 'untold'),
				(/** @type {unknown} */ error) => {
					const { kind } = problemOf(error);
					if (kind === 'passkey') throw error;
					return kind === 'ended' ? 'expired' : 'untold';
				}
			);
		await consumer.forgetGrant(grant.grantId);
		return there;
	}

	return {
		/**
		 * Whether this passkey is paired. `sure` is false when neither the relay
		 * nor another device answered: then there may be a pairing nobody has
		 * told this browser about yet, and it is not the moment to offer a new one
		 * as if there were none.
		 *
		 * @returns {Promise<{ pairing: Pairing | null, sure: boolean }>}
		 */
		async pairing() {
			const here = shown((await held())[0]);
			if (here) return { pairing: here, sure: true };
			const sure = await shared.arrived({ timeoutMs: arriveMs });
			const pairing = shown((await held())[0]);
			return { pairing, sure: sure || pairing !== null };
		},

		/**
		 * Pair with the address book an invitation names. Asks the passkey twice,
		 * once the address book has answered: for the statement of the day and for
		 * this pairing.
		 *
		 * @param {string} text the invitation, as a link or as the text of its QR code
		 * @param {{ onCode: (code: string) => void, afresh?: boolean, signal?: AbortSignal }} options
		 *   `onCode`: the six digits the person compares at the address book. `afresh`: after
		 *   `gone`, pair without replacing the pairing there was. `signal`: ends it, with the
		 *   signal's reason. Without it this asks until the address book answers, or for minutes
		 *   after the invitation's end when nobody does. What is approved over there after it was
		 *   ended is not fetched, and nothing is connected
		 * @returns {Promise<Pairing>}
		 */
		pair(text, { onCode, afresh = false, signal }) {
			return told(async () => {
				const link = text.trim();
				const { providerPeerId: peerId, addrs, expiresAt } = invitationOf(link);
				if (Date.now() / 1000 > expiresAt) throw new ContactsProblem('expired');

				const [met] = await Promise.all([
					consumer.addProvider(encodeProviderLink({ peerId, addrs, extensionIds: [EXTENSION] })),
					// So that a pairing made on another device is replaced, not doubled.
					shared.arrived({ timeoutMs: arriveMs })
				]);
				if (!met.reachable) throw new ContactsProblem('away');
				const served = met.extensions.find((/** @type {any} */ one) => one.status === 'online');
				if (!served) throw new ContactsProblem('no-contacts');
				// Before anybody is asked to sign.
				const manifest = await consumer.fetchManifest(peerId, served.protocol);
				if (!manifest.signIn) throw new ContactsProblem('too-old');

				const before = await held();
				const grant = /** @type {any} */ (
					await consumer.pairWithInvitation(link, {
						scopes: [...SCOPES],
						onCode,
						signal,
						...(afresh ? { replace: false } : {})
					})
				);
				if (!grant.signIn) {
					// The manifest changed its mind in between. Of no use after a reload.
					await consumer.forgetGrant(grant.grantId);
					throw new ContactsProblem('too-old');
				}
				for (const old of before) if (old.grantId !== grant.replaced) await end(old);
				return /** @type {Pairing} */ (shown(grant));
			});
		},

		/**
		 * Whether the address book is there and proves the pairing, and what it says
		 * of itself. Asks the passkey nothing and sends no DID.
		 *
		 * @returns {Promise<About>}
		 */
		visit() {
			return told(async () => {
				const { providerPeerId, grantId } = await newest();
				await consumer.call(providerPeerId, EXTENSION, 'help', {}, { grantId });
				const { providerPeerId: now } = await newest();
				const entry = (await consumer.catalogue()).find(
					(/** @type {any} */ one) =>
						one.peerId === now && one.extensionId === EXTENSION && one.manifestProved
				);
				return {
					name: cleanName(entry?.manifest?.name),
					url: webAddress(entry?.manifest?.publicUrl)
				};
			});
		},

		/**
		 * The address book is at another address now: another device, or the same one
		 * with a new peer ID. It proves the pairing there, and no new one is needed.
		 *
		 * @param {string} text the link the address book shows of itself
		 * @returns {Promise<Pairing>}
		 */
		findAgain(text) {
			return told(async () => {
				const { grantId } = await newest();
				await consumer.addGrantAddress(grantId, providerLinkOf(text.trim()));
				return /** @type {Pairing} */ (shown(await newest()));
			});
		},

		/**
		 * The apps the person's contacts show them. Asks the passkey for the
		 * statement of the day when this page has none yet (`asksPasskey`).
		 *
		 * @returns {Promise<{ apps: import('./apps-answer.js').ContactApp[], more: boolean }>}
		 */
		apps() {
			return told(async () => {
				const { providerPeerId, grantId } = await newest();
				/** @type {import('./apps-answer.js').ContactApp[]} */
				const apps = [];
				/** @type {string | null} */
				let after = null;
				for (let page = 0; page < MOST_PAGES; page += 1) {
					const answer = appsAnswerOf(
						await consumer.call(
							providerPeerId,
							EXTENSION,
							'apps',
							{ limit: APPS_PER_ANSWER, ...(after ? { after } : {}) },
							{ grantId }
						)
					);
					if (!answer) throw new ContactsProblem('answer');
					apps.push(...answer.apps);
					after = answer.next;
					if (!after) break;
				}
				return { apps, more: after !== null };
			});
		},

		/** Whether the next `apps()` leads to a passkey prompt. */
		asksPasskey: async () => (await consumer.signInReady()) === null,

		/**
		 * End the connection, on every device of the passkey.
		 *
		 * @returns {Promise<{ toldThem: boolean, expired: boolean }>} `toldThem` is false when the
		 *   address book was not there to be told, or the connection had `expired`: then it keeps
		 *   pad in its list until its person removes it
		 */
		disconnect() {
			return told(async () => {
				await shared.arrived({ timeoutMs: arriveMs });
				const ends = [];
				for (const grant of await held()) ends.push(await end(grant));
				return {
					toldThem: ends.every((there) => there === 'ended'),
					expired: ends.includes('expired')
				};
			});
		}
	};
}

/** @typedef {ReturnType<typeof openContacts>} Contacts */

/** @param {string} text */
function invitationOf(text) {
	let invitation;
	try {
		invitation = parseInvitation(text);
	} catch (cause) {
		throw new ContactsProblem('no-invitation', { cause });
	}
	if (invitation.extensionId !== EXTENSION) throw new ContactsProblem('no-invitation');
	return invitation;
}

/** @param {string} text @returns {string} the text, when it is a link to an address book */
function providerLinkOf(text) {
	let extensionIds;
	try {
		({ extensionIds } = parseProviderInput(text));
	} catch (cause) {
		throw new ContactsProblem('no-link', { cause });
	}
	// A bare peer ID or address names no extension: whoever is there has to prove the pairing.
	if (extensionIds.length > 0 && !extensionIds.includes(EXTENSION)) {
		throw new ContactsProblem('no-link');
	}
	return text;
}
