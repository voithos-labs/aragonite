// @vitest-environment jsdom
// What a renderer-drawn view shows when its renderer is missing or fails.
import { describe, it, expect } from 'vitest';
import { renderSourceFallback } from '#lib/plugin.js';

describe('renderSourceFallback', () => {
	it('shows the source itself, with the message on hover rather than beside it', () => {
		const el = renderSourceFallback('\\frac{', 'Expected group after \\frac');
		expect(el.textContent).toBe('\\frac{');
		expect(el.title).toBe('Expected group after \\frac');
	});

	// A missing renderer is a legal install, so its fallback reads as code, not as an error.
	it('draws the source in the code font and no error color', () => {
		const el = renderSourceFallback('x^2', 'No renderer');
		expect(el.style.fontFamily).toContain('--font-code');
		expect(el.style.cursor).toBe('help');
		expect(el.style.color).toBe('');
	});
});
