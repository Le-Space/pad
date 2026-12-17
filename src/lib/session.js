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
import { cleanName, isPasskeyIdentity } from './identity/author.js';
import { colourRanges } from './project/colour-ranges.js';
import {
	createCarriedDocuments,
	identityTopic,
	offerIdentityBlocks,
	receiveIdentityBlocks,
	withCarriedIdentityDocuments
} from './identity/identity-documents.js';
import { makeEntry } from './project/entry.js';
import { plainCodec } from './project/codec.js';
import { createKeyRing } from './private/key-ring.js';
import { makeGrant, newProjectKey, ownAgreementKey } from './private/sealing.js';
import { PrivateProjectNeedsPrf } from './private/needs-prf.js';
import * as dagCbor from '@ipld/dag-cbor';
import * as Y from 'yjs';

/**
 * What a session opens: an open project by its words, a private one by its
 * address, or a new private one.
 *
 * @typedef {{ words: string } | { address: string } | { newPrivate: true }} SessionTarget
 */

/** Project keys made in this tab, for the browser tests only. @type {string[]} */
const keysMadeHere = [];

/**
 * @param {SessionTarget} target
 * @param {{ onChange?: () => void, passkey?: { credential: any, name: string | null, prfOutput?: Uint8Array | null } | null }} [options]
 *   the passkey, with its PRF output if the start read it; the session wipes those bytes
 */
export async function openSession(target, { onChange, passkey = null } = {}) {
	let node;
	try {
		node = await startNode({
			passkeyCredential: passkey?.credential ?? null,
			...(passkey && passkey.prfOutput !== undefined ? { prfOutput: passkey.prfOutput } : {})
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
	// Who this browser writes as. A name only with a passkey: without one,
	// entries say "anonymous", whatever was typed.
	const me = isPasskeyIdentity(identity)
		? { did: identity.id, name: cleanName(passkey?.name) }
		: { did: null, name: null };
	// The key that opens this member's grants, from the same PRF output as the
	// signing key. Derived, then the output is wiped; held for this tab only.
	const agreementKey =
		me.did && passkey?.prfOutput ? await ownAgreementKey(passkey.prfOutput) : null;
	passkey?.prfOutput?.fill(0);
	if ('newPrivate' in target && !agreementKey) {
		await stopNode();
		throw new PrivateProjectNeedsPrf();
	}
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
		codecFor: (address) =>
			'words' in target
				? plainCodec
				: (ring = createKeyRing({ address, did: me.did, agreementKey })),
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
	const relays = relayPeerIds();

	/** What the status line shows. */
	function status() {
		const connected = new Set(
			describeConnections().map(
				(/** @type {{ remotePeer: string | null }} */ connection) => connection.remotePeer
			)
		);
		return {
			relay: Array.from(relays).some((relay) => connected.has(relay)),
			// The peers this project's log is exchanged with, without the relay.
			others: project.peers().filter((peer) => !relays.has(peer)).length,
			saving: project.isSaving()
		};
	}

	async function close() {
		stopWatching();
		stopHearing();
		await project.close();
		await stopNode();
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

	const session = { peerId: node.peerId, me, project, status, access, close };
	installTestHook({ ...session, heard, identityHash: identity.hash }, relays);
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
		ring.add(0, key);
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
 * @param {{ peerId: string, me: { did: string | null, name: string | null }, project: Awaited<ReturnType<typeof openProject>>, heard: Set<string>, identityHash: string, access: () => string }} session
 * @param {Set<string>} relays
 */
function installTestHook({ peerId, me, project, heard, identityHash, access }, relays) {
	if (typeof window === 'undefined' || import.meta.env.VITE_E2E !== 'true') return;

	/** @type {any} */ (window).__padE2E = {
		getPeerId: () => peerId,
		getRelayPeerIds: () => Array.from(relays),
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
		getVersions: (/** @type {string} */ id) =>
			project
				.versions(id)
				.map(({ hash, at, author, restores, name }) => ({ hash, at, author, restores, name })),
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
