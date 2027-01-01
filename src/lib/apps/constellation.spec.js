// The app switch's element (constellation.js) is taken unchanged from
// Le-Space/invoice. It is given names by other apps and runs under the page's
// Content-Security-Policy. Two rules it keeps are checked here by reading it:
// a name never becomes markup, and its styles are no style element. What it
// shows is checked in a browser (e2e/contacts.spec.js, e2e/app-switch.spec.js).
import { describe, expect, it } from 'vitest';
import { TAG, defineAppConstellation } from './constellation.js';
import source from './constellation.js?raw';

/** Whether the element's code holds it: a failure names the rule, not the whole file. */
const holds = (/** @type {RegExp | string} */ what) =>
	typeof what === 'string' ? source.includes(what) : what.test(source);

describe('the app switch element', () => {
	it('never turns text into markup', () => {
		for (const way of [
			'innerHTML',
			'outerHTML',
			'insertAdjacentHTML',
			'setHTMLUnsafe',
			'document.write',
			'DOMParser',
			'createContextualFragment'
		]) {
			expect(holds(way), way).toBe(false);
		}
	});

	it('brings its styles as a constructed stylesheet, not as a style element', () => {
		expect(holds('adoptedStyleSheets')).toBe(true);
		expect(holds(/<style/i), 'a style element in markup').toBe(false);
		expect(holds(/createElement\(\s*['"`]style/), 'a style element').toBe(false);
	});

	it('loads nothing from anywhere', () => {
		expect(holds(/^import /m), 'an import').toBe(false);
		expect(holds(/\bfetch\(|url\(|@import/), 'a request').toBe(false);
		expect(holds(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/), 'an address').toBe(false);
	});

	it('is defined once, however often it is asked for', () => {
		defineAppConstellation();
		const defined = customElements.get(TAG);
		expect(defined).toBeDefined();
		defineAppConstellation();
		expect(customElements.get(TAG)).toBe(defined);
	});
});
