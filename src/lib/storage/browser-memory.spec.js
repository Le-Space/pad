import { afterEach, describe, expect, it } from 'vitest';
import { forget, forgetSession, honourStorageChoice, recall, remember } from './browser-memory.js';
import { setPersistentStorageEnabled } from './storage-mode.js';

// These cases are about an app that offers the choice; one that does not keeps
// to the device whatever the flag says.
honourStorageChoice();

afterEach(() => {
	forgetSession();
	localStorage.clear();
});

describe('what a browser remembers', () => {
	it('writes nothing to the device in memory mode', () => {
		setPersistentStorageEnabled(false);
		remember('pad.sharedListMnemonic.v1', 'perro gato casa');

		expect(localStorage.length).toBe(0);
		expect(recall('pad.sharedListMnemonic.v1')).toBe('perro gato casa');
	});

	it('writes to the device once the reader asked for that', () => {
		setPersistentStorageEnabled(true);
		remember('pad.sharedListMnemonic.v1', 'perro gato casa');

		expect(localStorage.getItem('pad.sharedListMnemonic.v1')).toBe('perro gato casa');
	});

	it('does not read a leftover from an earlier persistent session', () => {
		// Somebody ran with IndexedDB, then chose memory. The old value is still
		// on the device until the wipe runs; it must not be handed out as if it
		// belonged to this session.
		localStorage.setItem('pad.identityMode', 'passkey');
		setPersistentStorageEnabled(false);

		expect(recall('pad.identityMode')).toBeNull();
	});

	it('forgets in both places', () => {
		setPersistentStorageEnabled(true);
		remember('pad.identityMode', 'anonymous');
		forget('pad.identityMode');

		expect(localStorage.getItem('pad.identityMode')).toBeNull();
		expect(recall('pad.identityMode')).toBeNull();
	});

	it('keeps what it was given when the device refuses to store it', () => {
		setPersistentStorageEnabled(true);
		const setItem = Storage.prototype.setItem;
		Storage.prototype.setItem = () => {
			throw new DOMException('quota', 'QuotaExceededError');
		};
		try {
			remember('pad.locale', 'de');
			expect(recall('pad.locale')).toBe('de');
		} finally {
			Storage.prototype.setItem = setItem;
		}
	});
});
