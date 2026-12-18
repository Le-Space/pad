/**
 * Requests to be let in, as they travel: live, over gossipsub, on a topic of
 * the project's own (decided for milestone 4: nothing of a request is kept at
 * the relay).
 *
 * Two sides:
 *
 * - **The creator hears.** Only the creator's session subscribes to the
 *   topic. Every request it hears is checked (`access-request.js`) and the
 *   newest per DID waits on screen until the creator lets that DID in or
 *   dismisses it. Nothing of it is written down: a reload forgets it, and the
 *   asking page, still asking, brings it back.
 * - **Whoever asks repeats.** The asking page publishes its request at once,
 *   whenever a subscriber joins the topic, and every few seconds, until its
 *   key arrives. Gossipsub delivers to whoever is subscribed when it is
 *   published, and to nobody later, so asking once would reach the creator
 *   only if they happened to be there.
 */
import { accessCode } from './access-request.js';

/** How often an asking page publishes its request again. */
export const ASK_AGAIN_MS = 5_000;

/**
 * @typedef {{ did: string, name: string | null, publicKey: Uint8Array, at: number, code: string }} HeardRequest
 */

/**
 * The creator's side.
 *
 * @param {{
 *   pubsub: any,
 *   topic: string,
 *   read: (bytes: Uint8Array) => Promise<{ did: string, name: string | null, publicKey: Uint8Array, at: number } | null>,
 *   skip: (did: string) => boolean,
 *   onChange?: () => void,
 *   onError?: (error: unknown) => void
 * }} parts the session's gossipsub; the project's request topic; how a
 *   request is checked; which DIDs to pass over (this browser's own, anyone
 *   already let in)
 */
export function hearRequests({ pubsub, topic, read, skip, onChange, onError = console.warn }) {
	/** @type {Map<string, HeardRequest>} */
	const waiting = new Map();
	/** DIDs dismissed in this session. @type {Set<string>} */
	const dismissed = new Set();

	/** @param {any} event */
	const onMessage = (event) => {
		const { topic: heardOn, data } = event?.detail ?? {};
		if (heardOn !== topic) return;
		void read(data)
			.then((request) => {
				if (!request || dismissed.has(request.did) || skip(request.did)) return;
				const known = waiting.get(request.did);
				if (known && known.at >= request.at) return;
				waiting.set(request.did, { ...request, code: accessCode(request.did) });
				onChange?.();
			})
			.catch(onError);
	};
	pubsub.addEventListener('message', onMessage);
	pubsub.subscribe(topic);

	return {
		/** @returns {HeardRequest[]} oldest first */
		list() {
			return Array.from(waiting.values()).sort((a, b) => a.at - b.at);
		},

		/**
		 * Take a request off the list, to answer it.
		 *
		 * @param {string} did
		 */
		take(did) {
			const request = waiting.get(did) ?? null;
			waiting.delete(did);
			onChange?.();
			return request;
		},

		/**
		 * Put a request back, when answering it failed.
		 *
		 * @param {HeardRequest} request
		 */
		putBack(request) {
			if (!waiting.has(request.did)) waiting.set(request.did, request);
			onChange?.();
		},

		/**
		 * Pass over a DID's requests for the rest of this session.
		 *
		 * @param {string} did
		 */
		dismiss(did) {
			waiting.delete(did);
			dismissed.add(did);
			onChange?.();
		},

		stop() {
			pubsub.removeEventListener('message', onMessage);
			try {
				pubsub.unsubscribe(topic);
			} catch {
				// Already stopped with the node.
			}
		}
	};
}

/**
 * The asking side: publish the request now, whenever someone subscribes to
 * the topic, and every `intervalMs`, until stopped.
 *
 * @param {{
 *   pubsub: any,
 *   topic: string,
 *   request: Uint8Array,
 *   intervalMs?: number,
 *   onChange?: () => void
 * }} parts
 */
export function keepAsking({ pubsub, topic, request, intervalMs = ASK_AGAIN_MS, onChange }) {
	let stopped = false;
	const send = () => {
		if (stopped) return;
		// Nobody subscribed is not an error: the creator may come later.
		Promise.resolve()
			.then(() => pubsub.publish(topic, request))
			.catch(() => {});
	};
	/** @param {any} event */
	const onSubscriptionChange = (event) => {
		const changed = (event?.detail?.subscriptions ?? []).some(
			(/** @type {any} */ subscription) => subscription.topic === topic
		);
		if (!changed) return;
		if (
			event.detail.subscriptions.some((/** @type {any} */ s) => s.topic === topic && s.subscribe)
		) {
			send();
		}
		onChange?.();
	};
	pubsub.addEventListener('subscription-change', onSubscriptionChange);
	const timer = setInterval(send, intervalMs);
	send();

	return {
		/** Whether a peer that takes requests -- in pad, the creator's session -- is subscribed. */
		creatorHere() {
			return (pubsub.getSubscribers?.(topic) ?? []).length > 0;
		},

		stop() {
			if (stopped) return;
			stopped = true;
			clearInterval(timer);
			pubsub.removeEventListener('subscription-change', onSubscriptionChange);
		}
	};
}
