// The generic `:::name` container mounted on its own, standing in for every plugin container. It
// is built on the public `createContainerBlock` helper and passes none of its optional
// dependencies, so every refusal fires here, and mounting it alone is what hands a test the
// published `containerApi`.

import { expect } from 'vitest';
import DirectiveContainerBlock from '#lib/components/blocks/directive/DirectiveContainerBlock.svelte';
import { directives } from '#lib/components/blocks/directive/directives.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import type { ContainerBlockComponent } from '#lib/block-component.js';
import { headless } from '#lib/testing.js';
import { mountBlock, type MountedBlock } from '../../harness/mount-block';
import type { MountContextOverrides } from '../../harness/mount-context';

export function installDirectiveStubs(): void {
	useFixturePlugins([directives]);
	headless();
}

export interface MountedDirective extends MountedBlock<unknown> {
	box: HTMLElement;
	containerApi: ContainerBlockComponent;
}

export function mountDirective(
	source: string,
	overrides: MountContextOverrides = {}
): MountedDirective {
	const mounted = mountBlock(DirectiveContainerBlock, { source, overrides });
	expect(mounted.node.kind).toBe('directiveContainer');
	return {
		...mounted,
		box: mounted.target.querySelector('.directive-block') as HTMLElement,
		containerApi: mounted.instance.containerApi
	};
}
