/**
 * This browser's node: libp2p, Helia on top of it, OrbitDB on top of that.
 *
 * Adapted from `apps/collab01/src/lib/p2p.js` in Le-Space/simple-todo. How a
 * discovered peer is dialled and how a relay is reserved, below the marked
 * line, are that file's, unchanged. What opened a todo database, the manual
 * connect form and the start-up steps are gone: pad opens its project in
 * `project/project.js`.
 */
import { createLibp2p } from 'libp2p';
import { createHeliaLight } from 'helia';
import { withBitswap } from '@helia/bitswap';
import { withLibp2p } from '@helia/libp2p';
import { createOrbitDB, useIdentityProvider } from '@orbitdb/core';
import {
	OrbitDBWebAuthnIdentityProviderFunction,
	configureWebAuthn,
	withoutStaleIdentityCache
} from '@le-space/orbitdb-identity-provider-webauthn-did';
import * as dagCbor from '@ipld/dag-cbor';
import * as dagJson from '@ipld/dag-json';
import * as json from 'multiformats/codecs/json';
import { sha512 } from 'multiformats/hashes/sha2';
import { createLibp2pConfig, getRelayBootstrapAddrs } from '../net/libp2p-config.js';
import { ALEPH_RELAY_TAG } from '../net/aleph-relays.js';
import { normalizeDiscoveredMultiaddrs } from '../net/multiaddr-utils.js';
import { getWebRTCEnabled, initializeWebRTCSetting } from '../net/webrtc-settings.js';
import { createMemoryIdentities } from '../storage/memory-identities.js';
import { keepLogsWhereTheChoiceSays } from '../storage/keep-logs-in-memory.js';
import { recall, remember, forgetByPrefix } from '../storage/browser-memory.js';
import { seedRestoredSigningKey } from '../identity/restored-signing-key.js';
import { nostrProvider, registerNostrAuthors } from '../identity/nostr.js';
import { IDENTITY_PROOF_PREFIX } from '../identity/passkey.js';
import { getPersistentStorageEnabled, PERSISTENT_STORAGE_PATHS } from '../storage/storage-mode.js';
import { keepAskingForBlocks } from './ask-again.js';

let libp2p = /** @type {any} */ (null);
let helia = /** @type {any} */ (null);
let orbitdb = /** @type {any} */ (null);
let peerId = /** @type {string | null} */ (null);
let stopAskingForBlocks = () => {};

const ORBITDB_IDENTITY_STORAGE_KEY = 'pad.orbitdbIdentityId';
const DISCOVERY_DIAL_PERIODIC_RETRY_MS = 2_000;
const DISCOVERY_DIAL_RETRY_COOLDOWN_MS = 5_000;
const DISCOVERY_DIAL_TIMEOUT_MS = 10_000;
const CIRCUIT_RELAY_HOP_PROTOCOL = '/libp2p/circuit/relay/0.2.0/hop';
const CIRCUIT_RELAY_PROTOCOL_WAIT_MS = 5_000;
/** @type {Map<string, Promise<boolean>>} */
const relayReservationAttempts = new Map();
/** @type {Map<string, { peer: any, multiaddrs: any[], isDialing: boolean, lastDialAttemptAt: number }>} */
const discoveredPeers = new Map();
/** @type {ReturnType<typeof setInterval> | null} */
let discoveryDialRetryInterval = null;
/** The peer IDs of the relays found on Aleph since the node started. @type {Set<string>} */
const relaysFoundOnAleph = new Set();

/**
 * The stores for a session that asked to keep its sheets.
 *
 * Imported dynamically so a browser that chose "in memory" never loads
 * `blockstore-level` and `datastore-level` at all: the choice is made on the
 * start screen, before this runs, and in memory is the default.
 *
 * @returns {Promise<{ blockstore?: any, datastore?: any }>}
 */
async function createPersistentStores() {
	if (!getPersistentStorageEnabled()) return {};

	const [{ LevelBlockstore }, { LevelDatastore }] = await Promise.all([
		import('blockstore-level'),
		import('datastore-level')
	]);

	return {
		blockstore: new LevelBlockstore(PERSISTENT_STORAGE_PATHS.blockstore),
		datastore: new LevelDatastore(PERSISTENT_STORAGE_PATHS.datastore)
	};
}

/**
 * Helia as pad runs it, on a libp2p node. Exported for its unit test.
 *
 * @param {any} libp2pNode
 * @param {{ blockstore?: any, datastore?: any }} [stores]
 * @returns {any}
 */
export function createHeliaWithLibp2p(libp2pNode, stores = {}) {
	return withBitswap(
		// Typed against the @libp2p/interface that bitswap 4.0.20 brings, which
		// is newer than this libp2p's: the same interface at runtime.
		/** @type {any} */ (
			withLibp2p(
				// Bitswap only, deliberately. Helia's HTTP gateways are not wired
				// in: a sheet's entries are written in a browser and can be on no
				// public gateway, so asking would only announce the CID to
				// strangers.
				createHeliaLight({
					codecs: [dagCbor, dagJson, json],
					hashers: [sha512],
					// Omitted when the choice is "in memory": Helia then falls back
					// to MemoryBlockstore and MemoryDatastore.
					...stores
				}),
				libp2pNode
			)
		),
		// Not over the relay's circuit, on purpose, although bitswap can since
		// 4.0.17 (ipfs/helia#1129). libp2p's `dialProtocol` never uses a limited
		// connection that is already there (libp2p/js-libp2p#3698): to a browser
		// reachable only through the circuit, each bitswap send starts a dial of
		// its own and waits for it until the 10 s send timeout. Measured in
		// simple-todo with two browsers (2026-12-06): with the option on, one
		// direction took 7.4 to 11.5 s; off, 2.4 to 2.9 s. The gossipsub update
		// itself crossed in under a second either way.
		{ runOnLimitedConnections: false }
	);
}

/**
 * Start the node. Call it only after the start screen was answered: it
 * connects to a relay, which sees this browser's IP address.
 *
 * With a passkey credential, OrbitDB writes as the passkey's DID, and the
 * passkey is asked for whatever the identity still needs (see
 * `identity/passkey.js` for how often). With a Nostr signer, as the Nostr key
 * (`identity/nostr.js`): the browser tests only, until the start card offers
 * it. Without either, as a key this browser makes up.
 *
 * @param {{ passkeyCredential?: any, prfOutput?: Uint8Array | null, nostrSigner?: any }} [options] the
 *   passkey's credential; and its PRF output when the start read it already
 *   (`identity/passkey.js`, `prfOutputOf`): null for a passkey without PRF,
 *   left out to let the provider ask. Or a NIP-07 signer.
 * @returns {Promise<{ libp2p: any, helia: any, orbitdb: any, peerId: string }>}
 */
export async function startNode({ passkeyCredential = null, prfOutput, nostrSigner = null } = {}) {
	if (orbitdb) return { libp2p, helia, orbitdb, peerId: /** @type {string} */ (peerId) };

	// Read the stored WebRTC choice before the transports are decided. Through
	// the storage facade: in memory mode only a value set in this tab counts.
	initializeWebRTCSetting();

	libp2p = await createLibp2p(await createLibp2pConfig());
	peerId = libp2p.peerId.toString();
	discoveredPeers.clear();
	followRelaysFoundOnAleph();
	setupPubsubDiscoveryAutoDial();
	setupAutomaticRelayReservations();

	helia = await createHeliaWithLibp2p(libp2p, await createPersistentStores()).start();
	stopAskingForBlocks = keepAskingForBlocks(helia);

	orbitdb = keepLogsWhereTheChoiceSays(
		nostrSigner
			? await createOrbitDBForNostr(helia, nostrSigner)
			: await createOrbitDBFor(helia, passkeyCredential, prfOutput)
	);

	return { libp2p, helia, orbitdb, peerId: /** @type {string} */ (peerId) };
}

/**
 * Let this browser check every kind of author pad's entries come from, on
 * every browser, whoever it writes as: OrbitDB cannot check an identity whose
 * kind it does not know, and an anonymous reader would keep none of what a
 * passkey wrote (simple-todo#78). A Nostr key's too, although pad does not
 * offer it yet: once somebody writes with one, every browser has to know it.
 */
function knowEveryAuthor() {
	// Identity proofs in the provider's first format are refused: their
	// challenge was a bare hash, so one signature the passkey made for anything
	// else could stand in for an identity of its DID (provider 0.14.0,
	// GHSA-7j39-c465-x35x). pad never wrote such proofs; this keeps it so.
	configureWebAuthn({ acceptLegacyProofs: false });
	try {
		useIdentityProvider(OrbitDBWebAuthnIdentityProviderFunction);
	} catch {
		// Registered already.
	}
	registerNostrAuthors();
}

/**
 * OrbitDB, writing as a passkey or as this browser.
 *
 * @param {any} heliaNode
 * @param {any} passkeyCredential
 * @param {Uint8Array | null | undefined} prfOutput
 */
async function createOrbitDBFor(heliaNode, passkeyCredential, prfOutput) {
	knowEveryAuthor();

	if (!passkeyCredential) {
		return createOrbitDB({
			ipfs: heliaNode,
			id: getOrCreateOrbitDBIdentityId(),
			// Without identities of our own, `createOrbitDB` builds a keystore
			// under `./orbitdb/keystore`, which browser-level writes to
			// IndexedDB: the signing key, on a device that was promised nothing
			// would be kept.
			...(getPersistentStorageEnabled()
				? { directory: PERSISTENT_STORAGE_PATHS.orbitdb }
				: { identities: await createMemoryIdentities(heliaNode) })
		});
	}

	// The DID is the passkey's own P-256 key. Entries are signed with a key the
	// provider derives from the passkey's PRF output, so one passkey gives one
	// signing key on every device. That key lives in a keystore in memory, in
	// both storage modes: it never reaches the disk (decided for milestone 3),
	// and a new session asks the passkey for it again.
	//
	// Wrapped: OrbitDB's cache of verified identities refuses an earlier
	// session of the same passkey, whose proof differs (orbitdb/orbitdb#1258).
	const identities = withoutStaleIdentityCache(await createMemoryIdentities(heliaNode));
	// A passkey found on the authenticator brought its signing key along; in
	// the keystore first, it spares the prompt that would derive it again.
	await seedRestoredSigningKey(identities.keystore, passkeyCredential);
	const identity = await identities.createIdentity({
		provider: OrbitDBWebAuthnIdentityProviderFunction({
			webauthnCredential: passkeyCredential,
			// Read once at the start, for the signing key and the agreement key
			// of private projects alike: the provider derives from it and does
			// not ask again. A copy, since the session wipes its own. Null means
			// the passkey has no PRF, so the provider does not ask in vain.
			...(prfOutput ? { prfOutput: Uint8Array.from(prfOutput) } : {}),
			...(prfOutput === null ? { deriveSigningKeyFromPrf: false } : {})
		})
	});
	// The provider files the identity signature in localStorage as well as in
	// memory. It is a public statement, not a key, and keeping it spares a
	// prompt -- but a reader who chose to keep nothing gets nothing kept.
	if (!getPersistentStorageEnabled()) forgetByPrefix(IDENTITY_PROOF_PREFIX);

	return createOrbitDB({
		ipfs: heliaNode,
		// @ts-expect-error `identities` is a documented option the bundled types omit
		identities,
		identity,
		...(getPersistentStorageEnabled() ? { directory: PERSISTENT_STORAGE_PATHS.orbitdb } : {})
	});
}

/**
 * OrbitDB, writing as a Nostr key: the extension signs one statement that
 * lets a key this browser makes write as the person. That key lives in a
 * keystore in memory, in both storage modes, like a passkey's: a key on disk
 * would write as the person without asking, and a new session asks for a new
 * statement.
 *
 * @param {any} heliaNode
 * @param {any} signer a NIP-07 signer, `window.nostr`
 */
async function createOrbitDBForNostr(heliaNode, signer) {
	knowEveryAuthor();

	const identities = await createMemoryIdentities(heliaNode);
	const identity = await identities.createIdentity({ provider: nostrProvider(signer) });
	return createOrbitDB({
		ipfs: heliaNode,
		// @ts-expect-error `identities` is a documented option the bundled types omit
		identities,
		identity,
		...(getPersistentStorageEnabled() ? { directory: PERSISTENT_STORAGE_PATHS.orbitdb } : {})
	});
}

export async function stopNode() {
	stopDiscoveryDialRetryInterval();
	stopAskingForBlocks();
	discoveredPeers.clear();
	relayReservationAttempts.clear();

	const resources = [orbitdb, helia, libp2p];
	orbitdb = null;
	helia = null;
	libp2p = null;
	peerId = null;

	await Promise.allSettled(resources.map((resource) => resource?.stop?.()));
}

/**
 * The peer IDs of the relays this browser knows: the ones this build was made
 * with, read from their addresses, and the ones found on Aleph since
 * (`net/aleph-relays.js`). Ask again for each answer: Aleph may name one later.
 *
 * @returns {Set<string>}
 */
export function relayPeerIds() {
	const ids = new Set(relaysFoundOnAleph);
	for (const addr of getRelayBootstrapAddrs()) {
		const match = /\/p2p\/([^/]+)$/.exec(String(addr));
		if (match) ids.add(match[1]);
	}
	return ids;
}

/** Note every relay the Aleph discovery announces, remembered or new. */
function followRelaysFoundOnAleph() {
	relaysFoundOnAleph.clear();
	const note = (/** @type {string | undefined} */ id) => {
		if (id) relaysFoundOnAleph.add(id);
	};
	libp2p?.services?.alephRelays?.addEventListener?.('peer', (/** @type {any} */ event) =>
		note(event?.detail?.id?.toString?.())
	);
	// One announced while the node was still starting, before the line above:
	// the discovery tagged it in the peer store when it announced it.
	libp2p?.addEventListener?.('connection:open', async (/** @type {any} */ event) => {
		const remote = event?.detail?.remotePeer;
		if (!remote || !libp2p) return;
		try {
			const peer = await libp2p.peerStore.get(remote);
			if (peer?.tags?.has?.(ALEPH_RELAY_TAG)) note(remote.toString());
		} catch {
			// Not in the peer store: not a relay found on Aleph either.
		}
	});
}

/**
 * Every open connection, with what tells a relayed one from a direct one.
 *
 * Relayed or direct is the connection's limits, never its address
 * (AGENTS.md): `/noise` + `/yamux` is relayed, `native` + `/webrtc` is not.
 */
export function describeConnections() {
	return (
		libp2p?.getConnections?.().map((/** @type {any} */ connection) => ({
			remotePeer: connection.remotePeer?.toString() ?? null,
			remoteAddr: connection.remoteAddr?.toString() ?? null,
			limited: connection.limits != null,
			direction: connection.direction ?? null,
			encryption: connection.encryption ?? null,
			multiplexer: connection.multiplexer ?? null
		})) ?? []
	);
}

/**
 * Tell a listener whenever connections open or close.
 *
 * @param {() => void} listener
 * @returns {() => void} stop listening
 */
export function onConnectionsChanged(listener) {
	const node = libp2p;
	if (!node) return () => {};

	node.addEventListener('connection:open', listener);
	node.addEventListener('connection:close', listener);
	return () => {
		node.removeEventListener('connection:open', listener);
		node.removeEventListener('connection:close', listener);
	};
}

/** What gossipsub knows: topics, who subscribes, who is in the mesh. */
export function describePubsub() {
	const pubsub = /** @type {any} */ (libp2p?.services?.pubsub);
	if (!pubsub) return null;
	const topics = pubsub.getTopics?.() ?? [];
	return {
		topics,
		peers: (pubsub.getPeers?.() ?? []).map(String),
		subscribers: Object.fromEntries(
			topics.map((/** @type {string} */ topic) => [
				topic,
				(pubsub.getSubscribers?.(topic) ?? []).map(String)
			])
		),
		mesh: Object.fromEntries(
			Array.from(pubsub.mesh?.entries?.() ?? [], ([topic, peers]) => [
				topic,
				Array.from(peers ?? [], String)
			])
		)
	};
}

/**
 * Keep a browser-profile identity id so entries from separate browsers have
 * distinct authors while every browser opens the same project.
 */
function getOrCreateOrbitDBIdentityId() {
	const existingIdentityId = recall(ORBITDB_IDENTITY_STORAGE_KEY);
	if (existingIdentityId) return existingIdentityId;

	const identityId = `pad-${crypto.randomUUID()}`;
	// Through the facade: in memory mode this stays in the tab, so a reload
	// starts a new identity rather than leaving the old one on the device.
	remember(ORBITDB_IDENTITY_STORAGE_KEY, identityId);
	return identityId;
}

// ---------------------------------------------------------------------------
// From here on: simple-todo's dialling of discovered peers and its relay
// reservation, unchanged.
// ---------------------------------------------------------------------------

function setupPubsubDiscoveryAutoDial() {
	if (!libp2p) return;

	/** @param {Event} event */
	const handlePeerDiscovery = async (event) => {
		const detail = /** @type {CustomEvent<{ id?: { toString(): string }, multiaddrs?: any[] }>} */ (
			event
		).detail;
		const discoveredPeer = detail?.id;
		const discoveredPeerId = discoveredPeer?.toString();

		if (!discoveredPeer || !discoveredPeerId || discoveredPeerId === peerId) {
			return;
		}

		const peerInfo = updateDiscoveredPeer(discoveredPeer, detail?.multiaddrs ?? []);

		await dialDiscoveredPeer(discoveredPeerId, peerInfo, 'peer:discovery');
	};

	const handleConnectivityChanged = async () => {
		await retryDiscoveredPeerDials('connectivity:update');
	};

	libp2p.addEventListener('peer:discovery', handlePeerDiscovery);
	libp2p.addEventListener('self:peer:update', handleConnectivityChanged);
	libp2p.addEventListener('peer:update', handleConnectivityChanged);
	libp2p.addEventListener('connection:close', handleConnectivityChanged);
	startDiscoveryDialRetryInterval();
}

/**
 * Circuit Relay discovery and bootstrap dialing are independent libp2p
 * subsystems. If Identify learns that an already-connected bootstrap peer is a
 * HOP relay after the generic `/p2p-circuit` listener searched for one, no
 * reservation may be created. Explicitly reserve one connected HOP relay so
 * AddressManager can advertise a browser-dialable circuit/WebRTC address.
 */
function setupAutomaticRelayReservations() {
	if (!libp2p) return;

	const reserveFromConnections = () => {
		if (!libp2p || hasCircuitRelayAddress()) return;

		for (const connection of libp2p.getConnections()) {
			const remotePeerId = connection.remotePeer?.toString?.();
			const remoteAddr = connection.remoteAddr;
			if (!remotePeerId || !remoteAddr || remoteAddr.toString().includes('/p2p-circuit/')) continue;
			void reserveConnectedRelayOnce(remoteAddr, connection.remotePeer).then((reserved) => {
				if (reserved) {
					console.info(`Reserved Circuit Relay v2 peer ${remotePeerId}`);
				}
			});
		}
	};

	libp2p.addEventListener('connection:open', reserveFromConnections);
	libp2p.addEventListener('peer:update', reserveFromConnections);
	reserveFromConnections();
}

function hasCircuitRelayAddress() {
	return (
		libp2p
			?.getMultiaddrs?.()
			.some((/** @type {any} */ addr) => addr.toString().includes('/p2p-circuit')) ?? false
	);
}

function startDiscoveryDialRetryInterval() {
	stopDiscoveryDialRetryInterval();
	discoveryDialRetryInterval = setInterval(() => {
		void retryDiscoveredPeerDials('periodic:discovery-retry').catch((error) => {
			console.warn(
				'Failed to retry discovered peer dials:',
				error instanceof Error ? error.message : String(error)
			);
		});
	}, DISCOVERY_DIAL_PERIODIC_RETRY_MS);
}

function stopDiscoveryDialRetryInterval() {
	if (!discoveryDialRetryInterval) return;

	clearInterval(discoveryDialRetryInterval);
	discoveryDialRetryInterval = null;
}

/**
 * @param {any} discoveredPeer
 * @param {any[]} multiaddrs
 */
function updateDiscoveredPeer(discoveredPeer, multiaddrs) {
	const discoveredPeerId = discoveredPeer.toString();
	const existingPeerInfo = discoveredPeers.get(discoveredPeerId);
	const normalizedMultiaddrs = normalizeDiscoveredMultiaddrs(discoveredPeerId, multiaddrs);
	const mergedMultiaddrs = dedupeMultiaddrs([
		...(existingPeerInfo?.multiaddrs ?? []),
		...normalizedMultiaddrs
	]);

	const peerInfo = {
		peer: discoveredPeer,
		multiaddrs: mergedMultiaddrs,
		isDialing: existingPeerInfo?.isDialing ?? false,
		lastDialAttemptAt: existingPeerInfo?.lastDialAttemptAt ?? 0
	};

	discoveredPeers.set(discoveredPeerId, peerInfo);
	return peerInfo;
}

/**
 * @param {string} discoveredPeerId
 * @param {any[]} multiaddrs
 * @returns {any[]}
 */
/**
 * @param {any[]} multiaddrs
 * @returns {any[]}
 */
function dedupeMultiaddrs(multiaddrs) {
	return Array.from(new Map(multiaddrs.map((addr) => [addr.toString(), addr])).values());
}

/**
 * @param {string} discoveredPeerId
 * @param {{ peer: any, multiaddrs: any[], isDialing: boolean, lastDialAttemptAt: number }} peerInfo
 * @param {string} reason
 */
async function dialDiscoveredPeer(discoveredPeerId, peerInfo, reason) {
	return dialDiscoveredPeerWithOptions(discoveredPeerId, peerInfo, reason, {});
}

/**
 * @param {string} discoveredPeerId
 * @param {{ peer: any, multiaddrs: any[], isDialing: boolean, lastDialAttemptAt: number }} peerInfo
 * @param {string} reason
 * @param {{ force?: boolean }} options
 */
async function dialDiscoveredPeerWithOptions(
	discoveredPeerId,
	peerInfo,
	reason,
	{ force = false } = {}
) {
	if (!libp2p) return;

	if (peerInfo.isDialing) {
		return;
	}

	if (!force && !shouldDialDiscoveredPeer(peerInfo)) {
		return;
	}

	const dialCandidates = selectDiscoveredDialCandidates(peerInfo.multiaddrs);
	const existingConnections = libp2p.getConnections(peerInfo.peer) ?? [];
	const shouldAttemptWebRTCUpgrade =
		getWebRTCEnabled() &&
		existingConnections.length > 0 &&
		!hasWebRTCConnection(existingConnections) &&
		dialCandidates.some(isWebRTCDialCandidate);

	if (existingConnections.length > 0 && !shouldAttemptWebRTCUpgrade) {
		return;
	}

	peerInfo.isDialing = true;
	peerInfo.lastDialAttemptAt = Date.now();

	try {
		await mergeDiscoveredPeerMultiaddrs(peerInfo.peer, dialCandidates);

		console.log('🔍 Pubsub discovered peer, dialing:', {
			peerId: discoveredPeerId,
			reason,
			candidates: dialCandidates.map((addr) => addr.toString())
		});

		await dialDiscoveredPeerCandidates(peerInfo.peer, dialCandidates);
	} catch (error) {
		console.warn(
			'Failed to dial pubsub-discovered peer:',
			discoveredPeerId,
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		peerInfo.isDialing = false;
	}
}

/**
 * @param {any[]} connections
 * @returns {boolean}
 */
function hasWebRTCConnection(connections) {
	return connections.some(isWebRTCConnection);
}

/**
 * @param {any} connection
 * @returns {boolean}
 */
function isWebRTCConnection(connection) {
	return connection.remoteAddr?.toString().toLowerCase().includes('/webrtc') ?? false;
}

/**
 * @param {any} peer
 * @param {any[]} multiaddrs
 */
async function mergeDiscoveredPeerMultiaddrs(peer, multiaddrs) {
	if (!libp2p?.peerStore?.merge || multiaddrs.length === 0) return;

	await libp2p.peerStore.merge(peer, { multiaddrs });
}

/**
 * @param {any} peer
 * @param {any[]} dialCandidates
 */
async function dialDiscoveredPeerCandidates(peer, dialCandidates) {
	const errors = [];

	for (const candidate of dialCandidates) {
		try {
			return await libp2p.dial(candidate, { signal: createDialTimeoutSignal() });
		} catch (error) {
			errors.push({
				target: candidate.toString(),
				error: error instanceof Error ? error.message : String(error)
			});
		}
	}

	if (!getWebRTCEnabled()) {
		throw new Error(JSON.stringify(errors));
	}

	try {
		return await libp2p.dial(peer, { signal: createDialTimeoutSignal() });
	} catch (error) {
		errors.push({
			target: peer.toString(),
			error: error instanceof Error ? error.message : String(error)
		});
	}

	throw new Error(JSON.stringify(errors));
}

/**
 * @returns {AbortSignal | undefined}
 */
function createDialTimeoutSignal() {
	return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
		? AbortSignal.timeout(DISCOVERY_DIAL_TIMEOUT_MS)
		: undefined;
}

/**
 * @param {any[]} multiaddrs
 * @returns {any[]}
 */
function selectDiscoveredDialCandidates(multiaddrs) {
	const candidates = multiaddrs.filter(isBrowserDialableDiscoveredAddress);

	if (!getWebRTCEnabled()) {
		return candidates
			.filter((addr) => !isWebRTCDialCandidate(addr))
			.sort(rankDiscoveredDialCandidate);
	}

	return candidates.sort(rankDiscoveredDialCandidate);
}

/**
 * @param {any} addr
 * @returns {boolean}
 */
function isBrowserDialableDiscoveredAddress(addr) {
	const normalized = addr.toString().toLowerCase();
	const usesBrowserReachableTransport =
		normalized.includes('/ws') ||
		normalized.includes('/wss') ||
		normalized.includes('/webrtc') ||
		normalized.includes('/webrtc-direct');

	return normalized.includes('/p2p/') && usesBrowserReachableTransport;
}

/**
 * @param {any} a
 * @param {any} b
 * @returns {number}
 */
function rankDiscoveredDialCandidate(a, b) {
	return rankDiscoveredDialCandidateAddress(a) - rankDiscoveredDialCandidateAddress(b);
}

/**
 * @param {any} addr
 * @returns {number}
 */
function rankDiscoveredDialCandidateAddress(addr) {
	const normalized = addr.toString().toLowerCase();
	const usesRelayCircuit = normalized.includes('/p2p-circuit');
	const usesWebSocket = normalized.includes('/ws') || normalized.includes('/wss');
	const usesWebRTC = normalized.includes('/webrtc');

	if (usesRelayCircuit && usesWebSocket && usesWebRTC) return 0;
	if (usesRelayCircuit && usesWebSocket && !usesWebRTC) return 1;
	if (normalized.includes('/webrtc-direct')) return 2;
	if (usesWebRTC) return 3;
	if (usesWebSocket) return 4;
	return 10;
}

/**
 * @param {any} addr
 * @returns {boolean}
 */
function isWebRTCDialCandidate(addr) {
	return addr.toString().toLowerCase().includes('/webrtc');
}

/**
 * @param {string} reason
 */
async function retryDiscoveredPeerDials(reason, { force = false } = {}) {
	for (const [discoveredPeerId, peerInfo] of discoveredPeers) {
		await dialDiscoveredPeerWithOptions(discoveredPeerId, peerInfo, reason, { force });
	}
}

/**
 * @param {{ lastDialAttemptAt: number }} peerInfo
 * @returns {boolean}
 */
function shouldDialDiscoveredPeer(peerInfo) {
	if (!peerInfo.lastDialAttemptAt) return true;

	return Date.now() - peerInfo.lastDialAttemptAt >= DISCOVERY_DIAL_RETRY_COOLDOWN_MS;
}

/**
 * Reserve a connected Circuit Relay v2 peer so this browser advertises a
 * dialable circuit address through an automatic bootstrap or manually selected
 * relay.
 *
 * @param {any} target
 * @param {any} remotePeer
 */
async function reserveConnectedRelay(target, remotePeer) {
	if (!libp2p || target.toString().includes('/p2p-circuit/')) return false;

	const relaySegment = `/p2p/${remotePeer.toString()}/p2p-circuit`;
	if (
		libp2p.getMultiaddrs().some((/** @type {any} */ addr) => addr.toString().includes(relaySegment))
	)
		return true;

	const deadline = Date.now() + CIRCUIT_RELAY_PROTOCOL_WAIT_MS;
	let supportsCircuitRelay = false;
	while (Date.now() < deadline) {
		const peer = await libp2p.peerStore.get(remotePeer).catch(() => null);
		supportsCircuitRelay = peer?.protocols?.includes(CIRCUIT_RELAY_HOP_PROTOCOL) ?? false;
		if (supportsCircuitRelay) break;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}

	if (!supportsCircuitRelay) return false;

	try {
		await libp2p.components.transportManager.listen([target.encapsulate('/p2p-circuit')]);
		return true;
	} catch (error) {
		console.warn(
			'Connected to relay but could not create a circuit reservation:',
			error instanceof Error ? error.message : String(error)
		);
		return false;
	}
}

/**
 * Share one reservation attempt between automatic connection events and the
 * manual custom-multiaddress flow. Calling TransportManager.listen twice for
 * the same relay creates competing listeners and can stall relay setup.
 *
 * @param {any} target
 * @param {any} remotePeer
 * @returns {Promise<boolean>}
 */
function reserveConnectedRelayOnce(target, remotePeer) {
	const remotePeerId = remotePeer.toString();
	const existingAttempt = relayReservationAttempts.get(remotePeerId);
	if (existingAttempt) return existingAttempt;

	const attempt = reserveConnectedRelay(target, remotePeer).finally(() => {
		if (relayReservationAttempts.get(remotePeerId) === attempt) {
			relayReservationAttempts.delete(remotePeerId);
		}
	});
	relayReservationAttempts.set(remotePeerId, attempt);
	return attempt;
}
