/**
 * Every workspace package releases with the core, and the library's version constant names it
 * (G4.181), as does every version the plugin template names (G4.278):
 * `scripts/release/check-lockstep.mjs` holds the rule, and the publish script runs it first.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
	libraryVersionDrift,
	lockstepDrift,
	PLUGIN_VALUE_SITES,
	readManifests,
	readSites,
	readTemplate,
	siteDrift,
	TEMPLATE_VERSION_SITES,
	templateDrift
} from '../../../../../scripts/release/check-lockstep.mjs';

/** Each file under `roots` that git doesn't ignore and whose text matches `pattern`. */
function filesStating(roots: string[], extensions: string[], pattern: RegExp): string[] {
	return execFileSync(
		'git',
		['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...roots],
		{ timeout: 30_000 }
	)
		.toString()
		.split('\0')
		.filter((file) => extensions.some((extension) => file.endsWith(extension)))
		.filter((file) => !file.startsWith('docs/changelog') && existsSync(file))
		.filter((file) => pattern.test(readFileSync(file, 'utf8')));
}

const ROOT = { version: '1.2.0' };
const wrapper = (version: string, peer?: string) => ({
	name: '@voithos-labs/aragonite-x',
	version,
	peerDependencies:
		peer === undefined ? {} : ({ '@voithos-labs/aragonite': peer } as Record<string, string>)
});

describe('lockstep versions', () => {
	const pins = filesStating(['packages'], ['.ts'], /editor: '\d/);
	it('holds on this tree: wrappers, plugin packages and the plugin starter', () => {
		const { root, packages, libraryVersion } = readManifests();
		const names = packages.map((pkg) => pkg.name);

		expect(names).toContain('@voithos-labs/aragonite-react');
		expect(names).toContain('@voithos-labs/aragonite-latex');
		expect(names).toContain('@voithos-labs/create-aragonite-plugin');
		expect(lockstepDrift(root, packages)).toEqual([]);
		expect(libraryVersionDrift(root, libraryVersion)).toEqual([]);
	});

	it('holds each first-party plugin value to the version it states', () => {
		const { root } = readManifests();
		expect(siteDrift(root, readSites(PLUGIN_VALUE_SITES))).toEqual([]);
	});

	it('lists every package source that pins the editor it states', () => {
		expect(pins.sort()).toEqual(PLUGIN_VALUE_SITES.map(([file]) => file).sort());
	});

	it('reports a stale version once per site, however often the site names it', () => {
		const text = "editor: '^1.1.0' and again editor: '^1.1.0'";
		expect(siteDrift(ROOT, [['guide.md', text, /editor: '\^(\d[\w.-]*)'/g]])).toHaveLength(1);
	});

	it('reports a version constant left behind by a release', () => {
		expect(libraryVersionDrift(ROOT, '1.1.0')).toHaveLength(1);
	});

	it.each([
		['its own version', wrapper('1.1.0', '1.2.0')],
		['its peer on the core', wrapper('1.2.0', '1.1.0')],
		['a range instead of the exact version', wrapper('1.2.0', '^1.2.0')],
		['no peer on the core at all', wrapper('1.2.0')]
	])('reports a package that drifts by %s', (_, drifted) => {
		expect(lockstepDrift(ROOT, [drifted])).toHaveLength(1);
	});

	// `npm create` installs the starter's peers too, so a peer on the core would fetch the editor.
	it('holds the plugin starter to the version and to no peer on the core', () => {
		const starter = (version: string, peer?: string) => ({
			...wrapper(version, peer),
			name: '@voithos-labs/create-aragonite-x'
		});
		expect(lockstepDrift(ROOT, [starter('1.2.0')])).toEqual([]);
		expect(lockstepDrift(ROOT, [starter('1.1.0')])).toHaveLength(1);
		expect(lockstepDrift(ROOT, [starter('1.2.0', '1.2.0')])).toHaveLength(1);
	});
});

describe('G4.278 the plugin template names the editor it ships with', () => {
	const CORE = '@voithos-labs/aragonite';
	const inStep = { devDependencies: { [CORE]: '1.2.0' }, peerDependencies: { [CORE]: '^1.2.0' } };
	const workflow = (text: string): [string, string, RegExp] => [
		'ci.yml',
		text,
		/plugin-check\.yml@v(\d[\w.-]*)/g
	];
	const tagged = (tag: string) => workflow(`uses: o/aragonite/x/plugin-check.yml@v${tag}`);

	it('holds on this tree', () => {
		const { root } = readManifests();
		const { manifest, sites } = readTemplate();
		expect(sites).toHaveLength(12);
		expect(templateDrift(root, manifest, sites)).toEqual([]);
	});

	it('lists every plugin example that asks for an editor range', () => {
		const listed = new Set<string>(TEMPLATE_VERSION_SITES.map(([file]) => file));
		const examples = filesStating(
			['docs', 'packages', 'src/routes'],
			['.md', '.ts', '.svelte'],
			/editor: '\^\d/
		);
		expect(examples.filter((file) => !listed.has(file))).toEqual([]);
	});

	it.each([
		[
			'an exact peer, which no later patch satisfies',
			{ ...inStep, peerDependencies: { [CORE]: '1.2.0' } },
			tagged('1.2.0')
		],
		[
			'a devDependency left on the last release',
			{ ...inStep, devDependencies: { [CORE]: '1.1.0' } },
			tagged('1.2.0')
		],
		['a workflow tag left on the last release', inStep, tagged('1.1.0')],
		['a file that stopped naming any version', inStep, workflow('uses: nothing')]
	])('reports %s', (_, manifest, site) => {
		expect(templateDrift(ROOT, manifest, [site])).toHaveLength(1);
	});
});
