import { describe, expect, it } from 'vitest';
import { safeHref } from './links.js';

describe('the address a link opens', () => {
	it.each([
		['https://example.org/a?b=c#d', 'https://example.org/a?b=c#d'],
		['http://example.org', 'http://example.org/'],
		['<https://example.org/a>', 'https://example.org/a'],
		['www.example.org', 'https://www.example.org/'],
		['mailto:someone@example.org', 'mailto:someone@example.org'],
		['someone@example.org', 'mailto:someone@example.org']
	])('%s', (written, href) => {
		expect(safeHref(written)).toBe(href);
	});

	it.each([
		'javascript:alert(1)',
		'JavaScript:alert(1)',
		' java\nscript:alert(1)',
		'data:text/html,<script>alert(1)</script>',
		'blob:https://example.org/1',
		'file:///etc/hosts',
		'#pad=one-two-three',
		'/somewhere',
		'example.org',
		''
	])('is none for %j', (written) => {
		expect(safeHref(written)).toBeNull();
	});

	it('shows a look-alike host for what it is', () => {
		// The first letter is a Cyrillic а.
		expect(safeHref('https://аpple.com')).toBe('https://xn--pple-43d.com/');
	});
});
