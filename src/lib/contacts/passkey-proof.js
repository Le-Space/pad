/**
 * What the passkey signs for a connection to another app (UCEP).
 *
 * Two things, each its own prompt, and neither without a click:
 *
 * - `pairing`: that this passkey's DID stands behind one pairing, once;
 * - `day`: that this DID uses this session's peer ID until tomorrow. pad's
 *   peer ID is new on every load, so this is asked once per load, and only
 *   when something needs it.
 *
 * Both sign a hash the UCEP library computed, as the challenge of an
 * assertion. The authenticator has to verify its user: an address book that
 * offers sign-in takes no other proof (ucep-auth.md §9).
 */

/** @typedef {'pairing' | 'day'} ProofPurpose */

/**
 * As `@le-space/ucep` takes it.
 *
 * @typedef {{ format: 'WEBAUTHN', signature: Uint8Array, authenticatorData: Uint8Array,
 *   clientDataJSON: Uint8Array }} PasskeyProof
 */

/** @typedef {(hash: Uint8Array, purpose: ProofPurpose) => Promise<PasskeyProof>} SignProof */

/**
 * @param {{ rawCredentialId: Uint8Array }} credential the passkey that writes in this session
 * @param {{
 *   before?: (purpose: ProofPurpose) => Promise<unknown>,
 *   get?: (options: CredentialRequestOptions) => Promise<any>
 * }} [options] `before` runs ahead of each prompt and may stop it by throwing
 * @returns {SignProof}
 */
export function passkeyProof(
	{ rawCredentialId },
	{ before = async () => {}, get = (options) => navigator.credentials.get(options) } = {}
) {
	// The id alone: the credential object may carry more than is needed here.
	const id = Uint8Array.from(rawCredentialId);

	return async (hash, purpose) => {
		await before(purpose);
		const answer = await get({
			publicKey: {
				challenge: Uint8Array.from(hash),
				allowCredentials: [{ type: 'public-key', id }],
				userVerification: 'required',
				timeout: 60_000
			}
		});
		const response = answer?.response;
		if (!response?.signature) {
			throw Object.assign(new Error('the passkey gave no signature'), {
				name: 'PasskeyGaveNothing'
			});
		}
		return {
			format: 'WEBAUTHN',
			signature: new Uint8Array(response.signature),
			authenticatorData: new Uint8Array(response.authenticatorData),
			clientDataJSON: new Uint8Array(response.clientDataJSON)
		};
	};
}
