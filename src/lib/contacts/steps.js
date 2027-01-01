/**
 * What the passkey is asked for on the way to the address book, in the words
 * of the dialog between two prompts (<passkey-step-dialog>).
 *
 * The prompts are pad's own, not the identity provider's, so the provider has
 * no words for them. They still go through its dialog: one place on the page
 * says why the passkey is asked, and each prompt starts from a click, which
 * Safari wants for every WebAuthn call.
 */

/** @type {Readonly<Record<import('./passkey-proof.js').ProofPurpose, string>>} */
export const STEPS = Object.freeze({ day: 'pad-day', pairing: 'pad-pairing' });

/** For the dialog's `strings`. */
export const STEP_STRINGS = {
	en: {
		purposes: {
			[STEPS.day]: {
				title: 'Confirm that this page is yours',
				why: 'Your passkey signs that this page speaks for you. Your address book checks it. It counts for a day at most, and pad asks again after a reload.'
			},
			[STEPS.pairing]: {
				title: 'Confirm this connection',
				why: 'Your passkey signs that you connect pad with this address book. The signature counts for this one connection and nothing else.'
			}
		}
	}
};
