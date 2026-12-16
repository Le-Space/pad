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
import * as Y from 'yjs';

/**
 * @param {string} words the project's three words, normalised
 * @param {{ onChange?: () => void, passkey?: { credential: any, name: string | null } | null }} [options]
 */
export async function openSession(words, { onChange, passkey = null } = {}) {
	let node;
	try {
		node = await startNode({ passkeyCredential: passkey?.credential ?? null });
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
	const pubsub = node.libp2p.services.pubsub;
	/** Set once the project is open; nothing is written before. */
	let topic = '';
	// This session's identity document goes out only once it has written: an
	// entry then names it, and a reader who never writes stays unannounced.
	let wrote = false;
	const project = await openProject(node.orbitdb, words, {
		onChange,
		authorName: me.name,
		beforeFirstWrite: () => {
			wrote = true;
			// Ahead of the entry, for the peers already here. Order is not
			// guaranteed; withCarriedIdentityDocuments takes either.
			return offerIdentityBlocks(pubsub, topic, [identity.bytes]);
		}
	});
	topic = identityTopic(project.address);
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

	const session = { peerId: node.peerId, me, project, status, close };
	installTestHook({ ...session, heard, identityHash: identity.hash }, relays);
	return session;
}

/**
 * What the browser tests read. Present only in a build made for them.
 *
 * @param {{ peerId: string, me: { did: string | null, name: string | null }, project: Awaited<ReturnType<typeof openProject>>, heard: Set<string>, identityHash: string }} session
 * @param {Set<string>} relays
 */
function installTestHook({ peerId, me, project, heard, identityHash }, relays) {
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
			entries: project.entryCount(),
			refused: project.refusedCount(),
			peers: project.peers(),
			saving: project.isSaving()
		}),
		getHeads: () => project.heads(),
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
