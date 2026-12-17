import { describe, expect, it } from 'vitest';
import { buildHash, buildLink, parseLink } from './link.js';

describe('a link to a project', () => {
	it('reads the three words and the sheet', () => {
		expect(parseLink('#pad=coral-valle-mar&sheet=k3x9p2mwq1')).toEqual({
			words: 'coral-valle-mar',
			address: null,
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
		expect(parseLink('')).toEqual({
			words: null,
			address: null,
			sheet: null,
			refused: null,
			reason: null
		});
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

	it('opens a private project by its address, and refuses anything that is none', () => {
		const id = 'zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
		expect(parseLink(`#db=${id}&sheet=k3x9p2mwq1`)).toEqual({
			words: null,
			address: id,
			sheet: 'k3x9p2mwq1',
			refused: null,
			reason: null
		});
		expect(parseLink('#db=not-an-address')).toMatchObject({
			address: null,
			refused: 'not-an-address',
			reason: 'address'
		});
		expect(buildHash({ words: null, address: `/orbitdb/${id}`, sheet: 'k3x9p2mwq1' })).toBe(
			`#db=${id}&sheet=k3x9p2mwq1`
		);
		expect(buildHash({ words: null, address: id })).toBe(`#db=${id}`);
	});
});
