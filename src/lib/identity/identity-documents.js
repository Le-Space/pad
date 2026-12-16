/**
 * Identity documents travel beside the entries, over gossipsub.
 *
 * OrbitDB takes an entry into the log only once it holds the signer's
 * identity document, which it fetches by CID through bitswap -- and bitswap
 * does not run on a relayed connection (AGENTS.md, "A circuit carries data").
 * Gossipsub does. So a passkey's entry can reach a browser over a circuit, and
 * then wait 30 s for an identity document that cannot follow it, and be
 * refused. The relay usually holds the document and hands it over on its own
 * direct connection; when it has not opened the project (#9), nobody does.
 *
 * So each session publishes its own identity document on a topic of the
 * project's own, whenever a peer joins that topic, and files every document
 * it hears in its blockstore under the CID of its bytes. OrbitDB's
 * `getIdentity` finds it there. Nothing is trusted that a bitswap fetch would
 * not have been: a block is filed under the hash of its bytes, and OrbitDB
 * checks the identity and the entry exactly as before.
 *
 * One topic per project, not one for the whole app: identity documents are
 * public, and every entry names its signer's, but only to those who read the
 * project. A topic for all of pad would tell every browser on the relay which
 * passkey this peer writes with.
 *
 * Order is not guaranteed: an entry may be checked before its signer's
 * document is filed, and OrbitDB's fetch then waits. So `getIdentity` also
 * listens for a carried document (`withCarriedIdentityDocuments`).
 *
 * Ported from `apps/escrow01/src/lib/identity-blocks.js` in
 * Le-Space/simple-todo (#127 there), with the topic per project.
 */
import { CID } from 'multiformats/cid';
import * as dagCbor from '@ipld/dag-cbor';
import { sha256 } from 'multiformats/hashes/sha2';
import { base58btc } from 'multiformats/bases/base58';

/**
 * The topic a project's identity documents travel on. Not under `/orbitdb/`:
 * a relay reads such a topic as the name of a database to open.
 *
 * @param {string} address the project's OrbitDB address
 */
export function identityTopic(address) {
	return `pad/identities/v1/${String(address).split('/').filter(Boolean).pop()}`;
}

/** A document from this app's provider is well under 2 KiB; anything far larger is not one. */
export const MAX_IDENTITY_BLOCK_BYTES = 8 * 1024;

/**
 * The shape OrbitDB encodes an identity document in (`_encodeIdentity` in
 * `@orbitdb/core/src/identities/identity.js`).
 *
 * @param {unknown} value
 */
export function isIdentityDocument(value) {
	if (!value || typeof value !== 'object') return false;
	const { id, publicKey, signatures, type } = /** @type {Record<string, any>} */ (value);
	return (
		typeof id === 'string' &&
		id.length > 0 &&
		typeof publicKey === 'string' &&
		publicKey.length > 0 &&
		typeof type === 'string' &&
		typeof signatures?.id === 'string' &&
		typeof signatures?.publicKey === 'string'
	);
}

/** Joins of the topic closer together than this get one offer of this session's document. */
export const MIN_OFFER_INTERVAL_MS = 1_000;

/**
 * Who is waiting for which identity document, by OrbitDB's hash of it.
 *
 * @typedef {{ arrived: (hash: string) => void, whenArrives: (hash: string) => { promise: Promise<void>, cancel: () => void } }} CarriedDocuments
 * @returns {CarriedDocuments}
 */
export function createCarriedDocuments() {
	/** @type {Map<string, Set<() => void>>} */
	const waiting = new Map();
	return {
		arrived(hash) {
			const wakes = waiting.get(hash);
			waiting.delete(hash);
			for (const wake of wakes ?? []) wake();
		},
		whenArrives(hash) {
			/** @type {() => void} */
			let wake = () => {};
			const promise = new Promise((resolve) => {
				wake = () => resolve(undefined);
			});
			const wakes = waiting.get(hash) ?? new Set();
			wakes.add(wake);
			waiting.set(hash, wakes);
			return {
				promise: /** @type {Promise<void>} */ (promise),
				cancel() {
					wakes.delete(wake);
					if (wakes.size === 0 && waiting.get(hash) === wakes) waiting.delete(hash);
				}
			};
		}
	};
}

/**
 * Let OrbitDB's `getIdentity` take a document that is carried in while it
 * fetches: the fetch then asks the blockstore again, where it now is. The
 * first fetch runs on and is let go.
 *
 * @template {{ getIdentity: (hash: string) => Promise<any> }} T
 * @param {T} identities
 * @param {CarriedDocuments} carried
 * @returns {T}
 */
export function withCarriedIdentityDocuments(identities, carried) {
	const fetch = identities.getIdentity;
	identities.getIdentity = async (hash) => {
		const arrival = carried.whenArrives(hash);
		const fetching = fetch(hash);
		fetching.catch(() => {});
		try {
			return await Promise.race([fetching, arrival.promise.then(() => fetch(hash))]);
		} finally {
			arrival.cancel();
		}
	};
	return identities;
}

/**
 * File one identity document in the blockstore, under the CID of its bytes.
 *
 * @param {{ has: (cid: CID) => Promise<boolean>, put: (cid: CID, bytes: Uint8Array) => Promise<unknown> }} blockstore
 * @param {Uint8Array} bytes
 * @param {CarriedDocuments} [carried] told of the arrival
 * @returns {Promise<CID | null>} where it was filed; null for anything else
 */
export async function fileIdentityBlock(blockstore, bytes, carried) {
	if (!(bytes instanceof Uint8Array) || bytes.length > MAX_IDENTITY_BLOCK_BYTES) return null;
	let value;
	try {
		value = dagCbor.decode(bytes);
	} catch {
		return null;
	}
	if (!isIdentityDocument(value)) return null;
	const cid = CID.create(1, dagCbor.code, await sha256.digest(bytes));
	if (!(await blockstore.has(cid))) await blockstore.put(cid, bytes);
	carried?.arrived(cid.toString(base58btc));
	return cid;
}

/**
 * Listen for identity documents on a project's topic, and offer this
 * session's own to every peer that joins it.
 *
 * @param {{
 *   pubsub: any,
 *   blockstore: any,
 *   topic: string,
 *   carried?: CarriedDocuments,
 *   ownDocument?: () => Uint8Array | null | undefined,
 *   onFiled?: (hash: string) => void
 * }} parts the session's gossipsub and Helia blockstore; the project's
 *   topic; who waits for a document; this session's own; told of each filed
 * @returns {() => void} stops listening
 */
export function receiveIdentityBlocks({
	pubsub,
	blockstore,
	topic: projectTopic,
	carried,
	ownDocument = () => null,
	onFiled
}) {
	/** @param {any} event */
	const onMessage = (event) => {
		const { topic, data } = event?.detail ?? {};
		if (topic !== projectTopic) return;
		void fileIdentityBlock(blockstore, data, carried)
			.then((cid) => {
				if (cid) onFiled?.(cid.toString(base58btc));
			})
			.catch((error) => console.warn('Could not file an identity document:', error));
	};
	let offeredAt = 0;
	const offer = () => {
		const own = ownDocument();
		if (!own || Date.now() - offeredAt < MIN_OFFER_INTERVAL_MS) return;
		offeredAt = Date.now();
		void offerIdentityBlocks(pubsub, projectTopic, [own]);
	};
	/** @param {any} event */
	const onSubscriptionChange = (event) => {
		const joined = (event?.detail?.subscriptions ?? []).some(
			(/** @type {any} */ subscription) =>
				subscription.subscribe && subscription.topic === projectTopic
		);
		if (joined) offer();
	};
	pubsub.addEventListener('message', onMessage);
	pubsub.addEventListener('subscription-change', onSubscriptionChange);
	pubsub.subscribe(projectTopic);
	if ((pubsub.getSubscribers?.(projectTopic) ?? []).length > 0) offer();
	return () => {
		pubsub.removeEventListener('message', onMessage);
		pubsub.removeEventListener('subscription-change', onSubscriptionChange);
		try {
			pubsub.unsubscribe(projectTopic);
		} catch {
			// Already stopped with the node.
		}
	};
}

/**
 * Publish identity documents, for the peers that are about to receive entries
 * they signed. Nobody listening is not an error.
 *
 * @param {any} pubsub
 * @param {string} topic
 * @param {Uint8Array[]} documents
 */
export async function offerIdentityBlocks(pubsub, topic, documents) {
	for (const bytes of documents) {
		await pubsub.publish(topic, bytes).catch(() => {});
	}
}
