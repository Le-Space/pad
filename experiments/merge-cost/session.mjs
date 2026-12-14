/**
 * The writing session both variants replay, and the small helpers around it.
 * No Node and no browser API in here: `measure.mjs` and `browser/main.js`
 * both import it.
 */

export const SHEET = 'sheet-1';

/** @param {number} seed */
function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const WORDS = (
	'the a of and to in is that it was for on are as with they be at one have this from or had by ' +
	'word but what some we can out other were all there when up use your how said an each she which ' +
	'their time will way about many then them write would like so these her long make thing see him ' +
	'two has look more day could go come did number sound no most people over know water than call ' +
	'first who may down side been now find any new work part take get place made live where after ' +
	'back little only round man year came show every good give our under name very through just form ' +
	'sentence great think say help low line differ turn cause much mean before move right boy old too ' +
	'same tell does set three want air well also play small end put home read hand port large spell'
).split(' ');

/**
 * One save is one of: a burst of typing at the cursor, a correction, or an
 * edit somewhere earlier in the text.
 *
 * @param {number} saves
 * @param {number} seed
 * @returns {{ at: number, del: number, ins: string }[]} splices, one per save
 */
export function writingSession(saves, seed = 1) {
	const random = mulberry32(seed);
	const pick = (/** @type {number} */ n) => Math.floor(random() * n);
	const phrase = (/** @type {number} */ min, /** @type {number} */ max) => {
		let out = '';
		const target = min + pick(max - min + 1);
		while (out.length < target) {
			out += WORDS[pick(WORDS.length)] + (random() < 0.08 ? '.\n' : ' ');
		}
		return out.slice(0, target);
	};

	const splices = [];
	let length = 0;
	let cursor = 0;
	for (let i = 0; i < saves; i++) {
		const dice = random();
		/** @type {{ at: number, del: number, ins: string }} */
		let splice;
		if (dice < 0.82 || length < 80) {
			// typing on: a couple of seconds' worth
			splice = { at: cursor, del: 0, ins: phrase(5, 40) };
		} else if (dice < 0.9) {
			// a typo: back a few characters, then the right ones
			const del = Math.min(cursor, 1 + pick(5));
			splice = { at: cursor - del, del, ins: phrase(1, 8) };
		} else if (dice < 0.96) {
			// a phrase put in earlier in the text
			splice = { at: pick(length), del: 0, ins: phrase(5, 25) };
		} else {
			// a word taken out earlier in the text
			const at = pick(length);
			splice = { at, del: Math.min(length - at, 4 + pick(8)), ins: '' };
		}
		splices.push(splice);
		length += splice.ins.length - splice.del;
		cursor = splice.at + splice.ins.length;
	}
	return splices;
}

/** @param {string} text @param {{ at: number, del: number, ins: string }} s */
export const applySplice = (text, s) => text.slice(0, s.at) + s.ins + text.slice(s.at + s.del);

/** @param {number[]} values */
export function stats(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const sum = sorted.reduce((a, b) => a + b, 0);
	return {
		total: sum,
		mean: Math.round(sum / sorted.length),
		median: sorted[Math.floor(sorted.length / 2)],
		max: sorted[sorted.length - 1]
	};
}
