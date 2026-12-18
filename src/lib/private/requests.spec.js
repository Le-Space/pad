import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_AGAIN_MS, hearRequests, keepAsking } from './requests.js';

const TOPIC = 'pad/requests/v1/zdpuProject';

/**
 * Two gossipsub ends on one wire: what one publishes on a topic the other
 * hears if it is subscribed at that moment, and is lost otherwise -- as
 * gossipsub does with a message nobody is subscribed for.
 */
function wire() {
	/** @param {string} name */
	const end = (name) => {
		const target = new EventTarget();
		/** @type {Set<string>} */
		const topics = new Set();
		return {
			name,
			topics,
			addEventListener: target.addEventListener.bind(target),
			removeEventListener: target.removeEventListener.bind(target),
			/** @param {string} type @param {any} detail */
			emit: (type, detail) => target.dispatchEvent(new CustomEvent(type, { detail })),
			/** @type {any} */
			other: null,
			/** @param {string} topic */
			subscribe(topic) {
				topics.add(topic);
				this.other.emit('subscription-change', {
					subscriptions: [{ topic, subscribe: true }]
				});
			},
			/** @param {string} topic */
			unsubscribe(topic) {
				topics.delete(topic);
				this.other.emit('subscription-change', {
					subscriptions: [{ topic, subscribe: false }]
				});
			},
			/** @param {string} topic */
			getSubscribers(topic) {
				return this.other.topics.has(topic) ? [this.other.name] : [];
			},
			/** @param {string} topic @param {Uint8Array} data */
			async publish(topic, data) {
				published.push({ from: name, topic });
				if (this.other.topics.has(topic)) this.other.emit('message', { topic, data });
			}
		};
	};
	/** @type {{ from: string, topic: string }[]} */
	const published = [];
	const a = end('creator');
	const b = end('asker');
	a.other = b;
	b.other = a;
	return { creator: a, asker: b, published };
}

/** What `readRequest` would make of the bytes: here, the bytes name who asked. */
const read = async (/** @type {Uint8Array} */ bytes) => {
	const [did, at] = new TextDecoder().decode(bytes).split('|');
	if (!did.startsWith('did:')) return null;
	return { did, name: did.slice(4), publicKey: new Uint8Array(0), at: Number(at) };
};
const request = (/** @type {string} */ did, at = 1) => new TextEncoder().encode(`${did}|${at}`);

/** Let the promise chains in the handlers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
	vi.useRealTimers();
});

describe('requests, live', () => {
	it('reach a creator who is listening, once per DID, with the code to compare', async () => {
		const { creator, asker } = wire();
		const desk = hearRequests({ pubsub: creator, topic: TOPIC, read, skip: () => false });

		await asker.publish(TOPIC, request('did:key:zBob', 1));
		await asker.publish(TOPIC, request('did:key:zBob', 2));
		await asker.publish(TOPIC, request('did:key:zCarol', 3));
		await settle();

		expect(desk.list().map(({ did, at }) => [did, at])).toEqual([
			['did:key:zBob', 2],
			['did:key:zCarol', 3]
		]);
		expect(desk.list()[0].code).toBe('did: key: zBob');
		desk.stop();
	});

	it('pass over what is not a request, what is skipped, and whom the creator dismissed', async () => {
		const { creator, asker } = wire();
		const desk = hearRequests({
			pubsub: creator,
			topic: TOPIC,
			read,
			skip: (did) => did === 'did:key:zMember'
		});

		await asker.publish(TOPIC, new TextEncoder().encode('garbage|1'));
		await asker.publish(TOPIC, request('did:key:zMember'));
		await asker.publish(TOPIC, request('did:key:zMallory', 1));
		await settle();
		desk.dismiss('did:key:zMallory');
		await asker.publish(TOPIC, request('did:key:zMallory', 2));
		await settle();

		expect(desk.list()).toEqual([]);
		desk.stop();
	});

	it('are taken off the list to be answered, and put back when that failed', async () => {
		const { creator, asker } = wire();
		const desk = hearRequests({ pubsub: creator, topic: TOPIC, read, skip: () => false });
		await asker.publish(TOPIC, request('did:key:zBob'));
		await settle();

		const taken = desk.take('did:key:zBob');
		expect(taken?.did).toBe('did:key:zBob');
		expect(desk.list()).toEqual([]);
		expect(desk.take('did:key:zBob')).toBeNull();
		desk.putBack(/** @type {any} */ (taken));
		expect(desk.list()).toHaveLength(1);
		desk.stop();
	});

	it('are lost while nobody listens, so the asking page repeats until stopped', async () => {
		vi.useFakeTimers();
		const { creator, asker, published } = wire();
		const asking = keepAsking({ pubsub: asker, topic: TOPIC, request: request('did:key:zBob') });
		await vi.advanceTimersByTimeAsync(0);
		expect(asking.creatorHere()).toBe(false);

		// The creator opens the project later: the subscription brings the request at once.
		const desk = hearRequests({ pubsub: creator, topic: TOPIC, read, skip: () => false });
		await vi.advanceTimersByTimeAsync(0);
		expect(asking.creatorHere()).toBe(true);
		expect(desk.list().map(({ did }) => did)).toEqual(['did:key:zBob']);

		const before = published.length;
		await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 3);
		expect(published.length - before).toBe(3);

		asking.stop();
		const stoppedAt = published.length;
		await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 3);
		expect(published.length).toBe(stoppedAt);
		desk.stop();
	});

	it('stop reaching the creator once the creator stops listening', async () => {
		const { creator, asker } = wire();
		const desk = hearRequests({ pubsub: creator, topic: TOPIC, read, skip: () => false });
		desk.stop();

		await asker.publish(TOPIC, request('did:key:zBob'));
		await settle();

		expect(desk.list()).toEqual([]);
		expect(creator.topics.has(TOPIC)).toBe(false);
	});
});
