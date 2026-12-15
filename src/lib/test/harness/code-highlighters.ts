// Editor activations whose plugins highlight code, for a block that reads the editor's
// highlighters (the code block's picker, its painter), and a stub highlighter the core's own
// rows paint with, so they need no grammar engine; a code block's element drawn with it.
import {
	definePlugin,
	type CodeHighlighter,
	type CodeLanguage,
	type CodeToken
} from '#lib/plugin.js';
import { installPluginList, type PluginError } from '#lib/schema/plugin-unit.js';
import { createEditorContributions } from '#lib/schema/editor-contributions.js';
import { DETACHED_READING } from '#lib/schema/doc-view.js';
import { createEditorActivation, type PluginActivation } from '#lib/schema/plugin-activation.js';
import { createCodePainter, createTokenSource } from '#lib/components/blocks/code/code-painter.js';
import { createCodeView } from '#lib/components/blocks/code/code-body.js';
import { createCodeColours } from '#lib/components/blocks/code/code-colours.js';
import { codeBlockParts } from '#lib/components/blocks/code/code-renderer.js';
import type { NodeView } from '#lib/core/node-views.js';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';

/** An activation listing one plugin per highlighter, in order; `errors` collects what they report. */
export function activationWith(...highlighters: { name: string; code: CodeHighlighter }[]): {
	activation: PluginActivation;
	errors: PluginError[];
} {
	const errors: PluginError[] = [];
	const report = (error: PluginError) => errors.push(error);
	const contributions = createEditorContributions({
		asking: createPluginAsking(),
		editorFor: () => undefined,
		report,
		blocksAround: () => ({ blocks: [] }),
		controlsOf: () => undefined,
		blockOf: (node) => DETACHED_READING.blockOf(node, null),
		pastedReader: () => ({
			doc: () => {
				throw new Error('no clipboard is read here');
			},
			blockOf: (node) => DETACHED_READING.blockOf(node, null)
		})
	});
	const plugins = highlighters.map(({ name, code }) =>
		definePlugin({ name, version: '1.0.0', editor: '*', contributes: () => ({ code }) })
	);
	const units = contributions.read(installPluginList(plugins, report));
	const activation = createEditorActivation(
		units.map((unit) => unit.name),
		contributions
	);
	return { activation, errors };
}

/** An activation whose one plugin lists `languages` and paints them all plain. */
export function activationHighlighting(languages: readonly CodeLanguage[]): PluginActivation {
	return activationWith({
		name: 'stub-highlighter',
		code: { languages: () => languages, highlight: () => null }
	}).activation;
}

/** A painter over `activation` that never repaints, for a fragment drawn once. */
export const painterOver = (activation: PluginActivation) =>
	createCodePainter(
		() => activation,
		() => {}
	);

// `const` and `let`, and template literals with each `${…}` nested inside: enough for nested runs
// and runs that cross line endings, CRLF included.
const STUB_RUN = /(?<keyword>\b(?:const|let)\b)|(?<string>`[^`]*`)/g;

/** Highlights `javascript` (alias `js`) synchronously with the core's own `code-tok-*` classes. */
export const stubHighlighter: CodeHighlighter = {
	languages: () => [{ name: 'javascript', aliases: ['js'] }],
	highlight(body) {
		const tokens: CodeToken[] = [];
		for (const run of body.matchAll(STUB_RUN)) {
			const from = run.index;
			const to = from + run[0].length;
			if (run.groups?.keyword) {
				tokens.push({ from, to, class: 'code-tok-keyword' });
				continue;
			}
			tokens.push({ from, to, class: 'code-tok-string' });
			for (const subst of run[0].matchAll(/\$\{[^}]*\}/g)) {
				const at = from + subst.index;
				tokens.push({ from: at, to: at + subst[0].length, class: 'code-tok-subst' });
			}
		}
		return tokens;
	}
};

/** A painter that highlights `javascript` through {@link stubHighlighter}. */
export const stubPainter = () =>
	painterOver(activationWith({ name: 'stub', code: stubHighlighter }).activation);

/** Draws `node` into `host` as the code block draws it, coloured by {@link stubHighlighter}, every
 *  run treated as shown. */
export function drawCodeInto(host: HTMLElement, node: NodeView): void {
	const { activation } = activationWith({ name: 'stub', code: stubHighlighter });
	const tokens = createTokenSource(
		() => activation,
		() => {}
	);
	const colours = createCodeColours({ tokens, inBurst: () => false, now: () => 0 });
	const parts = codeBlockParts(node);
	createCodeView({ visibleBand: () => null, selectionEnds: () => [] }).drawCodeBlock(
		host,
		parts,
		colours.colours(parts.body, parts.language),
		false
	);
}

/** {@link drawCodeInto} a detached element, returned. */
export function drawnCode(node: NodeView): HTMLElement {
	const host = document.createElement('div');
	drawCodeInto(host, node);
	return host;
}
