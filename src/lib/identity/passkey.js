/**
 * The passkey a person writes with: creating one, or finding the one they
 * have.
 *
 * Adapted from `apps/passkey01/src/lib/passkey-identity.js` in
 * Le-Space/simple-todo. What differs: the storage key, and that nothing but
 * the credential's public part is ever kept. The signing key the passkey
 * yields stays in memory (decided for milestone 3), so every session asks the
 * passkey again; only how often depends on what this browser kept.
 *
 * Prompts, as `PROMPTS` counts them and `e2e/passkey.spec.js` asserts:
 *
 * - create: three -- the passkey, the PRF output the signing key comes from,
 *   the signature on the identity.
 * - come back, in a browser that kept the passkey's public part: one, for the
 *   PRF output; the identity signature was kept too. Two if it was not.
 * - come back, in a browser that kept nothing: three -- two to find the
 *   passkey and its key (an assertion does not carry the public key, so the
 *   provider recovers it from two), one for the identity signature. The PRF
 *   output the first of them read gives the signing key, which is handed to
 *   the keystore in memory, so it is not asked for again.
 *
 * A passkey belongs to the address it was made for: one made on localhost does
 * not work on pad.le-space.de, and the other way round.
 */
import {
	WebAuthnDIDProvider,
	clearWebAuthnCredential,
	loadWebAuthnCredential,
	restoreIdentityFromAuthenticator,
	storeWebAuthnCredential,
	PasskeyStepCancelled
} from '@le-space/orbitdb-identity-provider-webauthn-did';
import {
	PrfUnavailableError,
	readPrfOutput
} from '@le-space/orbitdb-identity-provider-webauthn-did/vault';
import { getPersistentStorageEnabled } from '../storage/storage-mode.js';
import { withRestoredSigningKey } from './restored-signing-key.js';

const CREDENTIAL_STORAGE_KEY = 'pad.webauthnCredential';

/** Where the provider files identity signatures in localStorage. */
export const IDENTITY_PROOF_PREFIX = 'webauthn-identity-proof:';

/**
 * How many prompts a start with a passkey takes, as this browser stands.
 *
 * @param {'create' | 'use'} mode
 * @returns {number}
 */
export function promptsFor(mode) {
	if (mode === 'create') return 3;
	if (!hasStoredPasskeyCredential()) return 3;
	return hasStoredIdentityProof() ? 1 : 2;
}

/**
 * The credential's public part, kept only when the reader chose to keep
 * things. It holds the credential id and the public key, nothing secret; it
 * spares the two prompts that would find them again.
 *
 * @param {any} credential
 * @returns {any} the credential
 */
export function rememberCredential(credential) {
	if (getPersistentStorageEnabled()) storeWebAuthnCredential(credential, CREDENTIAL_STORAGE_KEY);
	return credential;
}

/**
 * A new passkey, for this address. Its PRF output is read next
 * (`prfOutputOf`), as the second of its three prompts.
 *
 * @param {{ name: string | null }} options the name the authenticator shows in its list
 * @returns {Promise<any>} the credential, for the identity provider
 */
export async function createPasskeyCredential({ name }) {
	const credential = await WebAuthnDIDProvider.createCredential({
		// WebAuthn's user handle. Random: it is the authenticator's way to tell
		// two passkeys of one site apart, and pad has no accounts to name.
		userId: `pad-${crypto.randomUUID()}`,
		displayName: name ?? 'pad'
	});
	rememberCredential(credential);
	return credential;
}

/**
 * The passkey this person has: what this browser kept of it, or, if nothing,
 * what the authenticator gives back in two prompts.
 *
 * @returns {Promise<any | null>} null when the authenticator has no passkey for this address
 */
export async function findPasskeyCredential() {
	const stored = loadWebAuthnCredential(CREDENTIAL_STORAGE_KEY);
	if (stored) return stored;

	let restored;
	try {
		restored = await restoreIdentityFromAuthenticator();
	} catch (error) {
		// Somebody stopped between two prompts: that is their answer.
		if (error instanceof PasskeyStepCancelled) throw error;
		// A device with no passkey for this address answers with a WebAuthn
		// error that says nothing to a reader; the caller says it plainly.
		console.warn('the authenticator could not answer for a passkey:', error);
		return null;
	}

	const credential = credentialFromRestored(restored);
	if (restored.prfOutput instanceof Uint8Array) {
		restoredPrfOutputs.set(credential, restored.prfOutput);
	}
	rememberCredential(credential);
	return credential;
}

/**
 * What the provider needs, rebuilt from what the authenticator gave back.
 * The constants are what `createCredential()` writes for a P-256 passkey.
 * `attestationObject` is empty: a restored passkey has none, and
 * `storeWebAuthnCredential` reads it.
 *
 * The signing key the restore derived rides along out of every serialiser's
 * reach, and goes into the keystore in memory (`restored-signing-key.js`).
 *
 * @param {{ did: string, publicKey: { x: Uint8Array, y: Uint8Array },
 *   credentialId: string, rawCredentialId: Uint8Array, prfInput: Uint8Array,
 *   signingKey: Uint8Array }} restored
 */
function credentialFromRestored(restored) {
	return withRestoredSigningKey(
		{
			did: restored.did,
			credentialId: restored.credentialId,
			rawCredentialId: restored.rawCredentialId,
			attestationObject: new Uint8Array(0),
			publicKey: {
				algorithm: -7,
				keyType: 2,
				curve: 1,
				x: restored.publicKey.x,
				y: restored.publicKey.y
			},
			prfInput: restored.prfInput
		},
		restored.signingKey
	);
}

/**
 * PRF outputs a restore already read, by credential, until the start takes
 * them. Never written anywhere, and gone with the credential object.
 *
 * @type {WeakMap<object, Uint8Array>}
 */
const restoredPrfOutputs = new WeakMap();

/**
 * The passkey's PRF output, read once per start: the signing key and a
 * private project's agreement key both come from it, so nothing that derives
 * from it is ever stored, and no second prompt asks for it.
 *
 * One prompt, the one the provider would otherwise have made for the signing
 * key: the counts in `promptsFor` stay what they were. None after a restore,
 * which read it in its first prompt.
 *
 * Whoever holds the bytes holds every key of this passkey: the caller derives
 * what it needs and wipes them.
 *
 * @param {any} credential
 * @returns {Promise<Uint8Array | null>} null for a passkey without PRF
 */
export async function prfOutputOf(credential) {
	const restored = restoredPrfOutputs.get(credential);
	if (restored) {
		restoredPrfOutputs.delete(credential);
		return restored;
	}
	// Only a plain false counts: a credential that says nothing is asked.
	if (credential?.extensionSupport?.prf === false) return null;
	try {
		return await readPrfOutput(credential);
	} catch (error) {
		// A refused or stopped prompt is no answer about PRF: it stops the start.
		if (error instanceof PrfUnavailableError) return null;
		throw error;
	}
}

/** True when this browser kept a passkey's public part. */
export function hasStoredPasskeyCredential() {
	try {
		return Boolean(loadWebAuthnCredential(CREDENTIAL_STORAGE_KEY));
	} catch {
		return false;
	}
}

/** True when this browser kept an identity signature the provider made. */
function hasStoredIdentityProof() {
	try {
		for (let i = 0; i < localStorage.length; i += 1) {
			if (localStorage.key(i)?.startsWith(IDENTITY_PROOF_PREFIX)) return true;
		}
	} catch {
		// Private modes throw on access: nothing was kept.
	}
	return false;
}

/** Forget the passkey's public part here. The passkey stays on the authenticator. */
export function forgetStoredPasskeyCredential() {
	clearWebAuthnCredential(CREDENTIAL_STORAGE_KEY);
}
