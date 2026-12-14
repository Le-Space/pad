import { describe, expect, it } from 'vitest';
import { buildHash, buildLink, parseLink } from './link.js';

describe('a link to a project', () => {
	it('reads the three words and the sheet', () => {
		expect(parseLink('#pad=coral-valle-mar&sheet=k3x9p2mwq1')).toEqual({
			words: 'coral-valle-mar',
			sheet: 'k3x9p2mwq1',
			refused: null,
			reason: null
		});
	});

	it('reads a link without a sheet, and without the #', () => {
		expect(parseLink('pad=coral-valle-mar')).toMatchObject({
			words: 'coral-valle-mar',
			sheet: null
		});
	});

	it('normalises what somebody typed by hand', () => {
		expect(parseLink('#pad=Coral%20VALLE%20mar').words).toBe('coral-valle-mar');
	});

	it('has nothing to say about an empty fragment', () => {
		expect(parseLink('')).toEqual({ words: null, sheet: null, refused: null, reason: null });
		expect(parseLink(undefined).words).toBeNull();
	});

	it('refuses words that are not on the list, and says which', () => {
		expect(parseLink('#pad=coral-valle-zzz')).toMatchObject({
			words: null,
			refused: 'coral-valle-zzz',
			reason: 'unknownWord'
		});
	});

	it('refuses two words', () => {
		expect(parseLink('#pad=coral-valle').reason).toBe('wordCount');
	});

	it('drops a sheet id that could not be one', () => {
		expect(parseLink('#pad=coral-valle-mar&sheet=<script>').sheet).toBeNull();
		expect(parseLink('#pad=coral-valle-mar&sheet=AB').sheet).toBeNull();
	});

	it('ignores a sheet that comes without its project', () => {
		expect(parseLink('#sheet=k3x9p2mwq1')).toMatchObject({ words: null, sheet: null });
	});

	it('writes what it reads', () => {
		const target = { words: 'coral-valle-mar', sheet: 'k3x9p2mwq1' };
		expect(buildHash(target)).toBe('#pad=coral-valle-mar&sheet=k3x9p2mwq1');
		expect(parseLink(buildHash(target))).toMatchObject(target);
		expect(buildHash({ words: 'coral-valle-mar' })).toBe('#pad=coral-valle-mar');
	});

	it('builds the whole address from where the app is served', () => {
		expect(
			buildLink(
				{ words: 'coral-valle-mar', sheet: 'k3x9p2mwq1' },
				{ origin: 'https://pad.example', pathname: '/' }
			)
		).toBe('https://pad.example/#pad=coral-valle-mar&sheet=k3x9p2mwq1');
	});
});
