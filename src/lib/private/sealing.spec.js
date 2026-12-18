import { describe, expect, it } from 'vitest';
import {
	AGREEMENT_PUBLIC_KEY_BYTES,
	makeGrant,
	newProjectKey,
	openGrant,
	openGrantBytes,
	ownAgreementKey,
	readGrant,
	readSealed,
	seal,
	unseal
} from './sealing.js';
import { makeEntry } from '../project/entry.js';

const ADDRESS = '/orbitdb/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
const OTHER = '/orbitdb/zdpuB2X9tq8jqhrA1Y4xGUzMSp6U9pQ5ftZXsTuC7mRWNi4e3';
const ALICE = 'did:key:zDnaeAliceAliceAliceAliceAliceAliceAliceAlice';
const BOB = 'did:key:zDnaeBobBobBobBobBobBobBobBobBobBobBobBobBob';

/** A PRF output, as a passkey would give it: 32 bytes, fixed per passkey. */
const prfOf = (/** @type {number} */ seed) => new Uint8Array(32).fill(seed);

const entry = () =>
	makeEntry('k3x9p2mwq1', new Uint8Array([1, 2, 3, 4]), 1765700000000, { name: 'Ana' });

describe('a sealed entry', () => {
	it('opens with its key, in its project and epoch, as the entry it was', async () => {
		const { key } = await newProjectKey();
		const sealed = await seal(entry(), key, { address: ADDRESS, epoch: 0 });

		const read = readSealed(sealed);
		expect(read).not.toBeNull();
		expect(await unseal(/** @type {any} */ (read), key, { address: ADDRESS })).toEqual(entry());
	});

	it('shows nothing of what it carries', async () => {
		const { key } = await newProjectKey();
		const sealed = await seal(entry(), key, { address: ADDRESS, epoch: 0 });

		expect(Object.keys(sealed)).toEqual(['v', 'sealed']);
		expect(Object.keys(sealed.sealed).sort()).toEqual(['ct', 'epoch', 'iv']);
		expect(new TextDecoder().decode(sealed.sealed.ct)).not.toContain('Ana');
		expect(new TextDecoder().decode(sealed.sealed.ct)).not.toContain('k3x9p2mwq1');
	});

	it('does not open with another key, in another project, under another epoch, or changed', async () => {
		const { key } = await newProjectKey();
		const { key: other } = await newProjectKey();
		const sealed = await seal(entry(), key, { address: ADDRESS, epoch: 0 });
		const read = /** @type {any} */ (readSealed(sealed));

		await expect(unseal(read, other, { address: ADDRESS })).rejects.toThrow();
		await expect(unseal(read, key, { address: OTHER })).rejects.toThrow();
		await expect(unseal({ ...read, epoch: 1 }, key, { address: ADDRESS })).rejects.toThrow();
		const changed = Uint8Array.from(read.ct);
		changed[0] ^= 1;
		await expect(unseal({ ...read, ct: changed }, key, { address: ADDRESS })).rejects.toThrow();
	});

	it('is told from anything else, and nothing malformed passes for one', async () => {
		const { key } = await newProjectKey();
		const sealed = await seal(entry(), key, { address: ADDRESS, epoch: 3 });

		expect(readSealed(sealed)?.epoch).toBe(3);
		expect(readSealed(entry())).toBeNull();
		expect(readSealed(null)).toBeNull();
		expect(readSealed({ v: 1, sealed: { ...sealed.sealed, epoch: -1 } })).toBeNull();
		expect(readSealed({ v: 1, sealed: { ...sealed.sealed, iv: new Uint8Array(8) } })).toBeNull();
		expect(readSealed({ v: 1, sealed: { ...sealed.sealed, ct: 'text' } })).toBeNull();
		expect(readSealed({ v: 2, sealed: sealed.sealed })).toBeNull();
	});
});

describe('a grant', () => {
	it('hands the project key to the member it was made for, and the key opens what it sealed', async () => {
		const alice = await ownAgreementKey(prfOf(1));
		const { raw, key } = await newProjectKey();
		const sealed = await seal(entry(), key, { address: ADDRESS, epoch: 0 });
		const grant = await makeGrant(raw, {
			address: ADDRESS,
			epoch: 0,
			to: ALICE,
			publicKey: alice.publicKey
		});

		const read = readGrant(grant);
		expect(read?.to).toBe(ALICE);
		// The same passkey in a later session: the same agreement key, from the same PRF output.
		const again = await ownAgreementKey(prfOf(1));
		const opened = await openGrant(/** @type {any} */ (read), again, { address: ADDRESS });
		expect(
			await unseal(/** @type {any} */ (readSealed(sealed)), opened, { address: ADDRESS })
		).toEqual(entry());
	});

	it('opens for nobody else, and not in another project, epoch or name', async () => {
		const alice = await ownAgreementKey(prfOf(1));
		const bob = await ownAgreementKey(prfOf(2));
		const { raw } = await newProjectKey();
		const grant = /** @type {any} */ (
			readGrant(
				await makeGrant(raw, { address: ADDRESS, epoch: 0, to: ALICE, publicKey: alice.publicKey })
			)
		);

		await expect(openGrant(grant, bob, { address: ADDRESS })).rejects.toThrow();
		await expect(openGrant(grant, alice, { address: OTHER })).rejects.toThrow();
		await expect(openGrant({ ...grant, epoch: 1 }, alice, { address: ADDRESS })).rejects.toThrow();
		await expect(openGrant({ ...grant, to: BOB }, alice, { address: ADDRESS })).rejects.toThrow();
	});

	it('names its member and epoch in the clear, and nothing malformed passes for one', async () => {
		const alice = await ownAgreementKey(prfOf(1));
		const { raw } = await newProjectKey();
		const grant = await makeGrant(raw, {
			address: ADDRESS,
			epoch: 2,
			to: ALICE,
			publicKey: alice.publicKey
		});

		expect(readGrant(grant)).toMatchObject({ epoch: 2, to: ALICE });
		expect(readGrant(entry())).toBeNull();
		expect(readGrant({ v: 1, grant: { ...grant.grant, to: 'alice' } })).toBeNull();
		expect(
			readGrant({ v: 1, grant: { ...grant.grant, envelope: { ...grant.grant.envelope, v: 1 } } })
		).toBeNull();
		expect(
			readGrant({
				v: 1,
				grant: { ...grant.grant, envelope: { ...grant.grant.envelope, enc: 'a b' } }
			})
		).toBeNull();
		await expect(
			makeGrant(raw, { address: ADDRESS, epoch: 0, to: 'alice', publicKey: alice.publicKey })
		).rejects.toThrow();
	});

	it('carries the member’s public agreement key, so a later key can be sealed to them', async () => {
		const alice = await ownAgreementKey(prfOf(1));
		const { raw } = await newProjectKey();
		const grant = await makeGrant(raw, {
			address: ADDRESS,
			epoch: 0,
			to: ALICE,
			publicKey: alice.publicKey
		});

		expect(alice.publicKey.length).toBe(AGREEMENT_PUBLIC_KEY_BYTES);
		expect(readGrant(grant)?.publicKey).toEqual(alice.publicKey);
		// A grant from step 1 has none, and still reads.
		const { publicKey, ...before } = grant.grant;
		void publicKey;
		expect(readGrant({ v: 1, grant: before })).toMatchObject({ to: ALICE, publicKey: null });
		expect(
			readGrant({ v: 1, grant: { ...grant.grant, publicKey: new Uint8Array(32) } })
		).toBeNull();
		await expect(
			makeGrant(raw, { address: ADDRESS, epoch: 0, to: ALICE, publicKey: new Uint8Array(32) })
		).rejects.toThrow();
	});

	it('gives its member the key’s bytes again, to seal for someone else', async () => {
		const alice = await ownAgreementKey(prfOf(1));
		const { raw } = await newProjectKey();
		const kept = Uint8Array.from(raw);
		const grant = /** @type {any} */ (
			readGrant(
				await makeGrant(raw, { address: ADDRESS, epoch: 0, to: ALICE, publicKey: alice.publicKey })
			)
		);

		expect(await openGrantBytes(grant, alice, { address: ADDRESS })).toEqual(kept);
	});
});
