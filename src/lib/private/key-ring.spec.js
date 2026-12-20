import { describe, expect, it } from 'vitest';
import { createKeyRing } from './key-ring.js';
import { makeGrant, newProjectKey, ownAgreementKey, seal } from './sealing.js';
import { makeMoved } from './moved.js';
import { makeEntry } from '../project/entry.js';
import { HANDLED, WAITING } from '../project/codec.js';

const ADDRESS = '/orbitdb/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
const NEW_PROJECT = 'zdpuB1Lr6VfrgSHrKpVB8yQLXX5GAzxCK8P2nwdQqLB4uRqZu';
const ALICE = 'did:key:zDnaeAliceAliceAliceAliceAliceAliceAliceAlice';
const BOB = 'did:key:zDnaeBobBobBobBobBobBobBobBobBobBobBobBobBob';
const CAROL = 'did:key:zDnaeCarolCarolCarolCarolCarolCarolCarolCarol';

/** The log entry a value came in: here, only who signed it matters. */
const CREATOR_ENTRY = { identity: 'creator' };
const MEMBER_ENTRY = { identity: 'member' };
const signedByCreator = async (/** @type {any} */ logEntry) => logEntry?.identity === 'creator';

/** @param {{ did: string | null, agreementKey: any }} member */
const ringFor = ({ did, agreementKey }) =>
	createKeyRing({ address: ADDRESS, did, agreementKey, signedByCreator });

const entry = (/** @type {number} */ n) =>
	makeEntry('k3x9p2mwq1', new Uint8Array([n]), 1765700000000 + n);

/** A project of Alice's: its key, her grant, and two entries sealed with it. */
async function aliceProject() {
	const agreement = await ownAgreementKey(new Uint8Array(32).fill(1));
	const { raw, key } = await newProjectKey();
	const grant = await makeGrant(raw, {
		address: ADDRESS,
		epoch: 0,
		to: ALICE,
		publicKey: agreement.publicKey
	});
	const sealed = [
		await seal(entry(1), key, { address: ADDRESS, epoch: 0 }),
		await seal(entry(2), key, { address: ADDRESS, epoch: 0 })
	];
	return { agreement, key, grant, sealed };
}

describe('a private project’s keys in one browser', () => {
	it('hold its entries back until the member’s grant arrives, then open them', async () => {
		const { agreement, grant, sealed } = await aliceProject();
		const ring = ringFor({ did: ALICE, agreementKey: agreement });
		let told = 0;
		ring.onKey(() => (told += 1));

		expect(ring.member).toBe(false);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		expect(await ring.decode(grant, CREATOR_ENTRY)).toBe(HANDLED);
		expect(ring.member).toBe(true);
		expect(ring.epoch).toBe(0);
		expect(told).toBe(1);
		expect(await ring.decode(sealed[0])).toEqual(entry(1));
		expect(await ring.decode(sealed[1])).toEqual(entry(2));
	});

	it('read past a grant made for somebody else, and stay locked', async () => {
		const { agreement, grant, sealed } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const ring = ringFor({ did: BOB, agreementKey: bob });

		expect(await ring.decode(grant, CREATOR_ENTRY)).toBe(HANDLED);
		expect(ring.member).toBe(false);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		void agreement;
	});

	it('stay locked for a reader without a passkey, and write nothing', async () => {
		const { grant, sealed } = await aliceProject();
		const ring = ringFor({ did: null, agreementKey: null });

		expect(await ring.decode(grant, CREATOR_ENTRY)).toBe(HANDLED);
		expect(await ring.decode(sealed[0])).toBe(WAITING);
		await expect(ring.encode(entry(3))).rejects.toThrow(/no key/);
	});

	it('seal what a member writes so that another browser of theirs opens it', async () => {
		const { agreement, grant } = await aliceProject();
		const here = ringFor({ did: ALICE, agreementKey: agreement });
		const there = ringFor({ did: ALICE, agreementKey: agreement });
		await here.decode(grant, CREATOR_ENTRY);
		await there.decode(grant, CREATOR_ENTRY);

		const written = await here.encode(entry(7));
		expect(written).toHaveProperty('sealed');
		expect(await there.decode(written)).toEqual(entry(7));
	});

	it('refuse a sealed entry that does not open, and pass anything else to the entry reader', async () => {
		const { agreement, grant } = await aliceProject();
		const ring = ringFor({ did: ALICE, agreementKey: agreement });
		await ring.decode(grant, CREATOR_ENTRY);
		const { key: stranger } = await newProjectKey();

		expect(
			await ring.decode(await seal(entry(1), stranger, { address: ADDRESS, epoch: 0 }))
		).toBeNull();
		expect(await ring.decode({ v: 1, anything: true })).toBeNull();
	});

	it('take a grant only from the creator: a member’s grant is read past', async () => {
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const { raw: forged } = await newProjectKey();
		// A member writes a grant of their own to a newcomer, with a key they chose.
		const grant = await makeGrant(forged, {
			address: ADDRESS,
			epoch: 0,
			to: BOB,
			publicKey: bob.publicKey
		});
		const ring = ringFor({ did: BOB, agreementKey: bob });

		expect(await ring.decode(grant, MEMBER_ENTRY)).toBe(HANDLED);
		expect(ring.member).toBe(false);
		expect(ring.hasGrant(BOB)).toBe(false);
	});

	it('know who holds a grant of the current epoch', async () => {
		const { agreement, grant } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const ring = ringFor({ did: ALICE, agreementKey: agreement });
		await ring.decode(grant, CREATOR_ENTRY);

		expect(ring.hasGrant(ALICE)).toBe(true);
		expect(ring.hasGrant(BOB)).toBe(false);
		const toBob = await ring.withKeyBytes((raw, epoch) =>
			makeGrant(raw, { address: ADDRESS, epoch, to: BOB, publicKey: bob.publicKey })
		);
		await ring.decode(toBob, CREATOR_ENTRY);
		expect(ring.hasGrant(BOB)).toBe(true);
	});

	it('list the members with the key each grant was sealed to, and no grant a member wrote', async () => {
		const { agreement, grant } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const carol = await ownAgreementKey(new Uint8Array(32).fill(3));
		const ring = ringFor({ did: ALICE, agreementKey: agreement });
		expect(ring.members()).toEqual([]);
		await ring.decode(grant, CREATOR_ENTRY);

		const to = (/** @type {string} */ did, /** @type {Uint8Array} */ publicKey) =>
			ring.withKeyBytes((raw, epoch) =>
				makeGrant(raw, { address: ADDRESS, epoch, to: did, publicKey })
			);
		await ring.decode(await to(BOB, bob.publicKey), CREATOR_ENTRY);
		await ring.decode(await to(CAROL, carol.publicKey), MEMBER_ENTRY);

		expect(ring.members()).toEqual([
			{ did: ALICE, publicKey: agreement.publicKey },
			{ did: BOB, publicKey: bob.publicKey }
		]);
	});

	it('let the creator seal its key to a newcomer, who then reads what the creator wrote', async () => {
		const { agreement, grant, sealed } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const alices = ringFor({ did: ALICE, agreementKey: agreement });
		await alices.decode(grant, CREATOR_ENTRY);

		/** @type {Uint8Array | null} */
		let seen = null;
		const toBob = await alices.withKeyBytes(async (raw, epoch) => {
			seen = raw;
			return makeGrant(raw, { address: ADDRESS, epoch, to: BOB, publicKey: bob.publicKey });
		});
		// The bytes were wiped once the grant was made.
		expect(Array.from(/** @type {any} */ (seen)).every((byte) => byte === 0)).toBe(true);

		const bobs = ringFor({ did: BOB, agreementKey: bob });
		expect(await bobs.decode(sealed[0])).toBe(WAITING);
		expect(await bobs.decode(toBob, CREATOR_ENTRY)).toBe(HANDLED);
		expect(bobs.member).toBe(true);
		expect(await bobs.decode(sealed[0])).toEqual(entry(1));
		// And what Bob writes, Alice reads.
		expect(await alices.decode(await bobs.encode(entry(9)))).toEqual(entry(9));
	});

	it('hold a key it made at once, and open its own grant again for its bytes', async () => {
		const agreement = await ownAgreementKey(new Uint8Array(32).fill(1));
		const { raw, key } = await newProjectKey();
		const kept = Uint8Array.from(raw);
		const grant = await makeGrant(raw, {
			address: ADDRESS,
			epoch: 0,
			to: ALICE,
			publicKey: agreement.publicKey
		});
		const ring = ringFor({ did: ALICE, agreementKey: agreement });

		ring.addMine(grant.grant, key);
		expect(ring.member).toBe(true);
		expect(await ring.withKeyBytes(async (bytes) => Uint8Array.from(bytes))).toEqual(kept);
		expect(() => ring.addMine({ ...grant.grant, to: BOB }, key)).toThrow();
	});

	it('cannot seal for anyone without a grant of its own', async () => {
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const ring = ringFor({ did: BOB, agreementKey: bob });

		await expect(ring.withKeyBytes(async () => null)).rejects.toThrow(/no grant/);
	});

	it('learn where the project moved from the creator’s hint, and only from the creator’s', async () => {
		const { agreement } = await aliceProject();
		const bob = await ownAgreementKey(new Uint8Array(32).fill(2));
		const hint = (/** @type {number} */ at) =>
			makeMoved(NEW_PROJECT, [{ did: BOB, publicKey: bob.publicKey }], { address: ADDRESS, at });
		const bobs = ringFor({ did: BOB, agreementKey: bob });
		const alices = ringFor({ did: ALICE, agreementKey: agreement });
		let told = 0;
		bobs.onMoved(() => (told += 1));

		expect(await bobs.decode(await hint(2), MEMBER_ENTRY)).toBe(HANDLED);
		expect(bobs.moved).toBeNull();

		expect(await bobs.decode(await hint(2), CREATOR_ENTRY)).toBe(HANDLED);
		expect(bobs.moved).toEqual({ at: 2, to: NEW_PROJECT });
		expect(told).toBe(1);
		// An older hint changes nothing.
		await bobs.decode(await hint(1), CREATOR_ENTRY);
		expect(told).toBe(1);

		// Not sealed for Alice here: moved, and she does not learn where.
		await alices.decode(await hint(2), CREATOR_ENTRY);
		expect(alices.moved).toEqual({ at: 2, to: null });
	});
});
