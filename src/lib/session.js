/**
 * One browser's session: its node, and the project it has open.
 *
 * Imported on demand, after the start screen was answered. Everything heavy
 * (libp2p, Helia, OrbitDB, Yjs) hangs off this module, so nothing of it loads
 * before somebody said they want to connect.
 */
import {
	describeConnections,
	describePubsub,
	onConnectionsChanged,
	relayPeerIds,
	startNode,
	stopNode
} from './p2p/node.js';
import { getWebRTCEnabled } from './net/webrtc-settings.js';
import { openProject } from './project/project.js';
import { cleanName, isNostrIdentity, isPasskeyIdentity } from './identity/author.js';
import { colourRanges } from './project/colour-ranges.js';
import {
	createCarriedDocuments,
	fileIdentityBlock,
	identityTopic,
	offerIdentityBlocks,
	receiveIdentityBlocks,
	withCarriedIdentityDocuments
} from './identity/identity-documents.js';
import { makeEntry } from './project/entry.js';
import { plainCodec } from './project/codec.js';
import { createKeyRing } from './private/key-ring.js';
import { makeGrant, newProjectKey, ownAgreementKey } from './private/sealing.js';
import { makeMoved } from './private/moved.js';
import { PrivateProjectNeedsPrf } from './private/needs-prf.js';
import { openOwnStore } from './own/own.js';
import { accessCode, makeRequest, readRequest, requestTopic } from './private/access-request.js';
import { hearRequests, keepAsking } from './private/requests.js';
import * as dagCbor from '@ipld/dag-cbor';
import { base58btc } from 'multiformats/bases/base58';
import * as Y from 'yjs';

/**
 * What a session opens: an open project by its words, a private one by its
 * address, or a new private one.
 *
 * @typedef {{ words: string } | { address: string } | { newPrivate: true }} SessionTarget
 */

/** Project keys made in this tab, for the browser tests only. @type {string[]} */
const keysMadeHere = [];

/** The digits of the pairing that waits, for the browser tests only. @type {string | null} */
let contactsCode = null;

/**
 * @param {SessionTarget} target
 * @param {{ onChange?: () => void, passkey?: { credential: any, name: string | null, prfOutput?: Uint8Array | null } | null, nostr?: { signer: any, name: string | null } | null }} [options]
 *   the passkey, with its PRF output if the start read it; the session wipes those bytes.
 *   Or `nostr`: the page's NIP-07 extension, to write under its key, asked for the public
 *   key and one statement as the node starts, and only for an open project; with the
 *   name typed beside it.
 */
export async function openSession(target, { onChange, passkey = null, nostr = null } = {}) {
	const nostrSigner = nostr?.signer ?? null;
	if (passkey && nostrSigner)
		throw new Error('a session writes as a passkey or a Nostr key, not both');
	// A private project's key is sealed to a passkey's agreement key; a Nostr
	// key gives none (decision 6 of the Nostr study: open projects first).
	if (nostrSigner && !('words' in target)) {
		throw new Error('a private project needs a passkey, not a Nostr key');
	}
	let node;
	try {
		node = await startNode({
			passkeyCredential: passkey?.credential ?? null,
			...(passkey && passkey.prfOutput !== undefined ? { prfOutput: passkey.prfOutput } : {}),
			...(nostrSigner ? { nostrSigner } : {})
		});
	} catch (error) {
		// The passkey is asked once the node runs, and may say no. Stop what
		// started, so that a second try starts clean rather than beside it.
		await stopNode();
		throw error;
	}
	const identity = node.orbitdb.identity;
	// Before the project opens: its first entries already ask for identity
	// documents, and one may come over gossipsub (identity-documents.js).
	const carried = createCarriedDocuments();
	withCarriedIdentityDocuments(node.orbitdb.identities, carried);
	// Who this browser writes as. A name only beside a key that is checked:
	// without a passkey or a Nostr key, entries say "anonymous", whatever was
	// typed.
	const me = isPasskeyIdentity(identity)
		? { did: identity.id, name: cleanName(passkey?.name) }
		: isNostrIdentity(identity)
			? { did: identity.id, name: cleanName(nostr?.name) }
			: { did: null, name: null };
	// The key that opens this member's grants, from the same PRF output as the
	// signing key. Derived, then the output is wiped; held for this tab only.
	const agreementKey =
		me.did && passkey?.prfOutput ? await ownAgreementKey(passkey.prfOutput) : null;
	// What this person keeps for themselves, sealed under the same passkey.
	// Only the keys, for now: nothing is opened or announced before it is used.
	const own =
		me.did && passkey?.prfOutput ? await openOwnStore(passkey.prfOutput, node.helia) : null;
	passkey?.prfOutput?.fill(0);
	const contacts = own && me.did ? contactsOf(node.libp2p, own, me.did, passkey?.credential) : null;
	if ('newPrivate' in target && !agreementKey) {
		await stopNode();
		throw new PrivateProjectNeedsPrf();
	}
	const session = await attach(
		{ node, identity, carried, me, agreementKey, own, contacts, onChange, names: new Map() },
		target
	);
	installTestHook(session);
	return session;
}

/**
 * What a session keeps from one project to the next: the node, who this
 * browser is, and the keys its passkey gave. A move (step 3) opens the next
 * project with them, so it costs no prompt.
 *
 * @typedef {{
 *   node: any,
 *   identity: any,
 *   carried: ReturnType<typeof createCarriedDocuments>,
 *   me: { did: string | null, name: string | null },
 *   agreementKey: { publicKey: Uint8Array, privateKey: CryptoKey } | null,
 *   own: import('./own/own.js').OwnStore | null,
 *   contacts: ReturnType<typeof contactsOf> | null,
 *   onChange?: () => void,
 *   names: Map<string, string>
 * }} Base `own`: this passkey's own store, null without a PRF output. `contacts`: its
 *   connection to an address book, made when it is first asked for; null where `own` is. `names`:
 *   the names members gave when they asked, by DID, for the list of members; kept in this tab
 *   only, and across a move
 */

/**
 * The connection to the passkey's address book. Loaded and made by the first
 * call, which has to come from a click: it opens the store all devices share,
 * and that is visible to other peers.
 *
 * @param {any} libp2p
 * @param {import('./own/own.js').OwnStore} own
 * @param {string} did
 * @param {{ rawCredentialId: Uint8Array }} credential
 * @returns {() => Promise<import('./contacts/contacts.js').Contacts>}
 */
function contactsOf(libp2p, own, did, credential) {
	const make = async () => {
		const [{ openContacts }, { passkeyProof }] = await Promise.all([
			import('./contacts/contacts.js'),
			import('./contacts/passkey-proof.js')
		]);
		return openContacts({ libp2p, shared: own.shared, did, sign: passkeyProof(credential) });
	};
	/** @type {ReturnType<typeof make> | null} */
	let made = null;
	return () =>
		(made ??= make().catch((error) => {
			// Its code did not load, offline for instance: the next click tries again.
			made = null;
			throw error;
		}));
}

/**
 * One project, opened on a node that runs, and everything this browser does
 * in it.
 *
 * @param {Base} base
 * @param {SessionTarget} target
 */
async function attach(base, target) {
	const { node, identity, carried, me, agreementKey, own, contacts, onChange } = base;
	const askedAs = base.names;
	/** @type {import('./private/key-ring.js').KeyRing | null} */
	let ring = null;
	const pubsub = node.libp2p.services.pubsub;
	/** Set once the project is open; nothing is written before. */
	let topic = '';
	// This session's identity document goes out only once it has written: an
	// entry then names it, and a reader who never writes stays unannounced.
	let wrote = false;
	const project = await openProject(node.orbitdb, projectTarget(target, me.did), {
		onChange,
		authorName: me.name,
		codecFor: (address, { signedByCreator }) =>
			'words' in target
				? plainCodec
				: (ring = createKeyRing({ address, did: me.did, agreementKey, signedByCreator })),
		beforeFirstWrite: () => {
			wrote = true;
			// Ahead of the entry, for the peers already here. Order is not
			// guaranteed; withCarriedIdentityDocuments takes either.
			return offerIdentityBlocks(pubsub, topic, [identity.bytes]);
		}
	});
	topic = identityTopic(project.address);
	if ('newPrivate' in target && ring && agreementKey && me.did) {
		await grantFirstKey(project, ring, { did: me.did, agreementKey });
	}
	/** Identity documents this session heard on the project's topic, by hash. */
	const heard = new Set();
	const stopHearing = receiveIdentityBlocks({
		pubsub,
		blockstore: node.helia.blockstore,
		topic,
		carried,
		// For the peers that join later.
		ownDocument: () => (wrote ? identity.bytes : null),
		onFiled: (hash) => heard.add(hash)
	});
	const stopWatching = onConnectionsChanged(() => onChange?.());

	// --- Letting members in (milestone 4, step 2) --------------------------
	//
	// Live only: a request goes from the asking page to the creator's over
	// gossipsub, while both have the project open (requests.js). What the
	// creator answers goes into the log and the access controller, and so
	// reaches the one who asked whenever they come back.

	const keys = /** @type {import('./private/key-ring.js').KeyRing | null} */ (ring);
	const creator = keys !== null && (await project.isCreator(me.did));
	const requestsTopic = requestTopic(project.address);
	/** DIDs let in during this session, until their grant has been read back. */
	const letIn = new Set();
	const desk =
		creator && keys
			? hearRequests({
					pubsub,
					topic: requestsTopic,
					read: (bytes) =>
						readRequest(bytes, {
							address: project.address,
							identities: node.orbitdb.identities,
							file: async (document) => {
								const cid = await fileIdentityBlock(node.helia.blockstore, document, carried);
								return cid ? cid.toString(base58btc) : null;
							}
						}),
					skip: (did) => did === me.did || letIn.has(did) || keys.hasGrant(did),
					onChange
				})
			: null;
	/** Whether this browser may ask: in a private project it holds no key for, with a passkey that has PRF. */
	const canAsk = keys !== null && !creator && me.did !== null && agreementKey !== null;
	/** @type {ReturnType<typeof keepAsking> | null} */
	let asking = null;
	const stopAskingOnKey = keys?.onKey(() => {
		asking?.stop();
		onChange?.();
	});
	// A project that moved lets nobody in any more: there is nothing to ask for.
	const stopOnMoved = keys?.onMoved(() => {
		asking?.stop();
		onChange?.();
	});

	/**
	 * Hand this project's key and the permission to write to a DID: the
	 * permission first, then the key, sealed to their agreement key. In that
	 * order, so that by the time a member holds the key, the permission is
	 * usually there too. Only the creator's browser can.
	 *
	 * @param {string} did
	 * @param {Uint8Array} publicKey
	 */
	async function admit(did, publicKey) {
		if (!keys) throw new Error('An open project has nobody to let in.');
		await project.grantWrite(did);
		const grant = await keys.withKeyBytes((raw, epoch) =>
			makeGrant(raw, { address: project.address, epoch, to: did, publicKey })
		);
		await project.appendAsIs(grant);
	}

	/** Ask the creator to be let in, and keep asking until the key arrives. */
	async function askForAccess() {
		if (!canAsk || !keys || !agreementKey || !me.did || asking || keys.member || keys.moved) return;
		const request = await makeRequest({
			address: project.address,
			identity,
			name: me.name,
			publicKey: agreementKey.publicKey
		});
		if (asking || keys.member) return;
		asking = keepAsking({ pubsub, topic: requestsTopic, request, onChange });
		onChange?.();
	}

	/** Where this browser's request stands. */
	function askingState() {
		return {
			asking: asking !== null && !keys?.member,
			creatorHere: asking?.creatorHere() ?? false
		};
	}

	/**
	 * Let in whoever asked under a DID, with the agreement key their request
	 * carried. Only the creator's browser can.
	 *
	 * @param {string} did
	 * @returns {Promise<boolean>} false when nobody under that DID is asking
	 */
	async function letInRequest(did) {
		if (!desk || !keys) throw new Error('Only the creator lets anyone in.');
		const request = desk.take(did);
		if (!request) return false;
		letIn.add(did);
		try {
			await admit(did, request.publicKey);
			if (request.name) askedAs.set(did, request.name);
			return true;
		} catch (error) {
			letIn.delete(did);
			desk.putBack(request);
			throw error;
		} finally {
			onChange?.();
		}
	}

	/** What the status line shows. */
	function status() {
		const connected = new Set(
			describeConnections().map(
				(/** @type {{ remotePeer: string | null }} */ connection) => connection.remotePeer
			)
		);
		// Asked each time: a relay found on Aleph comes later (net/aleph-relays.js).
		const relays = relayPeerIds();
		return {
			relay: Array.from(relays).some((relay) => connected.has(relay)),
			// The peers this project's log is exchanged with, without the relay.
			others: project.peers().filter((peer) => !relays.has(peer)).length,
			saving: project.isSaving()
		};
	}

	/** Close this project and leave the node running, for the next one. */
	async function detach() {
		stopWatching();
		stopHearing();
		stopAskingOnKey?.();
		stopOnMoved?.();
		asking?.stop();
		desk?.stop();
		await project.close();
	}

	async function close() {
		await detach();
		try {
			await own?.close();
		} finally {
			await stopNode();
		}
	}

	// --- Removing a member (milestone 4, step 3) ----------------------------
	//
	// Decided for milestone 4: removing a member moves the project. The
	// creator's browser opens a new private project with a new key, lets the
	// remaining members in without asking them again -- their agreement keys
	// are in their grants here -- and carries every sheet over as it stands.
	// The removed member keeps what they could read until now, here; nothing
	// takes that back. They get no key to the new project.

	/**
	 * The members of this project besides this browser, for its creator: who
	 * holds a grant of the current key, under what name they last wrote, and
	 * the code their screen shows.
	 *
	 * @returns {{ did: string, name: string | null, code: string }[]}
	 */
	function members() {
		if (!creator || !keys || keys.moved) return [];
		// The name a member last wrote under; else the one they asked under.
		/** @type {Map<string, string>} */
		const names = new Map();
		for (const { id } of project.sheets.list()) {
			for (const [did, name] of project.namesOn(id)) if (!names.has(did)) names.set(did, name);
		}
		for (const [did, name] of askedAs) if (!names.has(did)) names.set(did, name);
		return keys
			.members()
			.filter((member) => member.did !== me.did)
			.map(({ did }) => ({ did, name: names.get(did) ?? null, code: accessCode(did) }));
	}

	/**
	 * Remove a member: move to a new private project with everyone else and
	 * every sheet, and close this one. Only the creator's browser can.
	 *
	 * @param {string} did
	 * @returns {Promise<any>} the session of the new project, shaped as this one (a type naming itself would be circular)
	 */
	async function remove(did) {
		if (!creator || !keys || !me.did || !agreementKey) {
			throw new Error('Only the creator removes anyone.');
		}
		if (keys.moved) throw new Error('This project has moved already.');
		const all = keys.members();
		if (did === me.did || !all.some((member) => member.did === did)) {
			throw new Error('That is no member of this project.');
		}
		const staying = all.filter((member) => member.did !== did && member.did !== me.did);
		const unsealable = staying.find((member) => !member.publicKey);
		if (unsealable) {
			throw new Error(`The grant of ${unsealable.did} keeps no key to seal a new one to.`);
		}
		const sheets = await project.snapshot();
		const next = await attach(base, { newPrivate: true });
		try {
			for (const member of staying) {
				await next.admit(member.did, /** @type {Uint8Array} */ (member.publicKey));
			}
			await next.project.carryIn(sheets, project.address);
			// Last, once the new project holds everything: the hint of where it
			// went, for the creator's other browsers and every remaining member.
			const recipients = [
				{ did: me.did, publicKey: agreementKey.publicKey },
				...staying.map(({ did: member, publicKey }) => ({
					did: member,
					publicKey: /** @type {Uint8Array} */ (publicKey)
				}))
			];
			await project.appendAsIs(
				await makeMoved(next.project.address, recipients, { address: project.address })
			);
		} catch (error) {
			await next.detach();
			throw error;
		}
		await detach();
		installTestHook(next);
		return next;
	}

	/**
	 * Whether the creator moved this project: null while not; else where to,
	 * if this member moved along, or null for whoever was removed.
	 *
	 * @returns {{ to: string | null } | null}
	 */
	function moved() {
		const hint = keys?.moved;
		return hint ? { to: hint.to } : null;
	}

	/**
	 * Go to where this project moved, on the same node and with the same keys:
	 * no prompt. Only a member the hint was sealed for knows where.
	 *
	 * @returns {Promise<any>} the session of the new project, shaped as this one
	 */
	async function follow() {
		const to = keys?.moved?.to;
		if (!to) throw new Error('This browser does not know where the project went.');
		const next = await attach(base, { address: to });
		await detach();
		installTestHook(next);
		return next;
	}

	/**
	 * What this browser may do here: everything in an open project; in a
	 * private one, read and write as a member, or nothing while it holds no key.
	 *
	 * @returns {'open' | 'member' | 'locked'}
	 */
	function access() {
		if (!ring) return 'open';
		return ring.member ? 'member' : 'locked';
	}

	const session = {
		peerId: node.peerId,
		me,
		/** What this passkey keeps for itself, in no project; null without a PRF output. */
		own,
		/** The connection to this passkey's address book, made on the first call; null where `own` is. */
		contacts,
		project,
		status,
		access,
		close,
		/** Whether this browser created the private project, and so lets others in. */
		creator,
		/** Whether this browser may ask to be let in. */
		canAsk,
		/** The code both screens show for this browser's DID, to compare before letting it in. */
		code: me.did ? accessCode(me.did) : null,
		askForAccess,
		askingState,
		/** The requests waiting for the creator, oldest first; none once the project moved. */
		requests: () => (keys?.moved ? [] : (desk?.list() ?? [])),
		letIn: letInRequest,
		/** @param {string} did */
		dismiss: (did) => desk?.dismiss(did),
		members,
		remove,
		moved,
		follow,
		/** For a move, from the session it moves from. */
		admit,
		detach,
		/** What the browser tests read besides. */
		test: { heard, identityHash: /** @type {string} */ (identity.hash) }
	};
	return session;
}

/**
 * @param {SessionTarget} target
 * @param {string | null} did
 * @returns {import('./project/project.js').ProjectTarget}
 */
function projectTarget(target, did) {
	if ('words' in target) return { words: target.words };
	if ('address' in target) return { address: target.address };
	return { owner: /** @type {string} */ (did) };
}

/**
 * A new private project's first key: made here, sealed to its owner's own
 * agreement key as the project's first entry, and its bytes wiped.
 *
 * @param {Awaited<ReturnType<typeof openProject>>} project
 * @param {import('./private/key-ring.js').KeyRing} ring
 * @param {{ did: string, agreementKey: { publicKey: Uint8Array } }} owner
 */
async function grantFirstKey(project, ring, { did, agreementKey }) {
	const { raw, key } = await newProjectKey();
	try {
		const grant = await makeGrant(raw, {
			address: project.address,
			epoch: 0,
			to: did,
			publicKey: agreementKey.publicKey
		});
		if (import.meta.env.VITE_E2E === 'true') keysMadeHere.push(bytesToBase64(raw));
		ring.addMine(grant.grant, key);
		await project.appendAsIs(grant);
	} finally {
		raw.fill(0);
	}
}

/** @param {Uint8Array} bytes */
function bytesToBase64(bytes) {
	return btoa(String.fromCharCode(...bytes));
}

/**
 * What the browser tests read. Present only in a build made for them.
 *
 * @param {Awaited<ReturnType<typeof attach>>} session
 */
function installTestHook({
	peerId,
	me,
	own,
	contacts,
	project,
	access,
	creator,
	code,
	askForAccess,
	askingState,
	requests,
	letIn,
	dismiss,
	members,
	moved,
	test: { heard, identityHash }
}) {
	if (typeof window === 'undefined' || import.meta.env.VITE_E2E !== 'true') return;

	/** @type {any} */ (window).__padE2E = {
		getPeerId: () => peerId,
		getRelayPeerIds: () => Array.from(relayPeerIds()),
		getConnections: describeConnections,
		getPubsubState: describePubsub,
		getWebRTCEnabled,
		getProject: () => ({
			words: project.words,
			address: project.address,
			isPrivate: project.isPrivate,
			entries: project.entryCount(),
			refused: project.refusedCount(),
			peers: project.peers(),
			saving: project.isSaving()
		}),
		getHeads: () => project.heads(),
		getAccess: access,
		getWaiting: () => project.waitingCount(),
		isCreator: () => creator,
		getCode: () => code,
		askForAccess,
		getAsking: askingState,
		getRequests: () => requests().map(({ did, name, at, code }) => ({ did, name, at, code })),
		letIn,
		dismiss,
		getMembers: members,
		getMoved: moved,
		mayWrite: (/** @type {string} */ did) => project.mayWrite(did),
		// Every entry's value as the log holds it, dag-cbor in base64: what a
		// relay, or anyone with the address, holds of this project.
		getRawValues: async () =>
			(await project.rawValues()).map((/** @type {unknown} */ value) =>
				bytesToBase64(dagCbor.encode(value))
			),
		// The project keys this tab made, so a test can look for them where
		// they must not be.
		getKeysMadeHere: () => [...keysMadeHere],
		getSheets: () => project.sheets.list(),
		getText: (/** @type {string} */ id) => project.sheets.get(id)?.text.toString() ?? null,
		getMe: () => ({ ...me }),
		hasOwnStore: () => own !== null,
		keepOwn: (/** @type {string} */ shelf, /** @type {string} */ name, /** @type {any} */ value) =>
			own?.device.shelf(shelf).set(name, value),
		getOwn: async (/** @type {string} */ shelf, /** @type {string} */ name) =>
			(await own?.device.shelf(shelf).get(name)) ?? null,
		ownOutlivesPage: () => own?.device.outlivesPage(),
		// The same on all devices of the passkey, and the log it travels in.
		share: (/** @type {string} */ shelf, /** @type {string} */ name, /** @type {any} */ value) =>
			own?.shared.shelf(shelf).set(name, value),
		unshare: (/** @type {string} */ shelf, /** @type {string} */ name) =>
			own?.shared.shelf(shelf).delete(name),
		getShared: async (/** @type {string} */ shelf, /** @type {string} */ name) =>
			(await own?.shared.shelf(shelf).get(name)) ?? null,
		sharedArrived: (/** @type {number} */ timeoutMs) => own?.shared.arrived({ timeoutMs }),
		getSharedLog: async () => (await own?.shared.describe()) ?? null,
		// The address book: `onCode` cannot cross into the page, so the digits
		// are read from `getContactsCode` while the pairing waits.
		getPairing: async () => (await contacts?.())?.pairing(),
		pairContacts: async (/** @type {string} */ text) => {
			contactsCode = null;
			return (await contacts?.())?.pair(text, { onCode: (code) => (contactsCode = code) });
		},
		getContactsCode: () => contactsCode,
		visitContacts: async () => (await contacts?.())?.visit(),
		getContactsApps: async () => (await contacts?.())?.apps(),
		disconnectContacts: async () => (await contacts?.())?.disconnect(),
		getVersions: (/** @type {string} */ id) =>
			project.versions(id).map(({ hash, at, author, restores, name, carried }) => ({
				hash,
				at,
				author,
				restores,
				name,
				carried: carried ?? null
			})),
		getAuthor: (/** @type {string} */ identityHash) => project.author(identityHash),
		getHeardIdentities: () => Array.from(heard),
		// The hash of the identity document this browser signs with.
		getOwnIdentity: () => identityHash,
		getClientId: (/** @type {string} */ id) => project.sheets.get(id)?.doc.clientID ?? null,
		getColours: (/** @type {string} */ id) => {
			const sheet = project.sheets.get(id);
			if (!sheet) return [];
			return colourRanges(sheet.text, (client) => project.ownerOf(id, client), {
				client: sheet.doc.clientID,
				did: me.did
			});
		},
		getOwner: (/** @type {string} */ id, /** @type {number} */ client) =>
			project.ownerOf(id, client) ?? null,
		// What a forger does: write, under this browser's own signature, text
		// that claims another browser's client ID.
		forgeUnder: async (
			/** @type {string} */ id,
			/** @type {number} */ client,
			/** @type {string} */ words
		) => {
			const sheet = project.sheets.get(id);
			if (!sheet) throw new Error(`No sheet ${id}`);
			const forged = new Y.Doc();
			Y.applyUpdate(forged, Y.encodeStateAsUpdate(sheet.doc));
			// After reading the sheet in: Yjs moves a document that reads text
			// under its own client ID to a new one.
			forged.clientID = client;
			/** @type {Uint8Array[]} */
			const updates = [];
			forged.on('update', (/** @type {Uint8Array} */ update) => updates.push(update));
			forged.getText('text').insert(forged.getText('text').length, words);
			forged.destroy();
			return project.appendAsIs(makeEntry(id, updates[0], Date.now()));
		},
		getVersionText: async (/** @type {string} */ id, /** @type {string} */ hash) =>
			(await project.versionAt(id, hash)).text,
		settled: () => project.settled()
	};
}
