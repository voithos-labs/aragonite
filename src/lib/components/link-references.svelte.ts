/**
 * The link reference definitions an editor renders with: the resolver that answers `[label]`, the
 * signature it was built from, and the counter render caches key on, which moves only when the
 * signature does.
 */
import type { Document } from '../core/nodes';
import type { LinkReferenceResolver } from '../core/inline/scan/definitions';
import type { ReplacedBlocks } from '../editor-actions/commit/emit-edit';
import { advanceSignatureEpoch, definitionsAfter } from './link-reference-map';

export interface LinkReferences {
	readonly resolver: LinkReferenceResolver;
	readonly signature: string;
	readonly epoch: number;
	/** Takes a whole document's definitions, as a swap reads them. */
	adopt(resolver: LinkReferenceResolver, signature: string): void;
	/** Reads the definitions again after a write that replaced `replaced` in `doc`. */
	refresh(doc: Document, replaced: ReplacedBlocks): void;
}

export function createLinkReferences(initial: {
	resolver: LinkReferenceResolver;
	signature: string;
}): LinkReferences {
	let currentResolver = $state<LinkReferenceResolver>(initial.resolver);
	let currentSignature = $state<string>(initial.signature);
	// Reference-bearing render memos key on this instead of the whole (~MB) signature.
	let signatureEpoch = $state<number>(0);

	return {
		get resolver() {
			return currentResolver;
		},
		get signature() {
			return currentSignature;
		},
		get epoch() {
			return signatureEpoch;
		},
		// The counter bumps only when the link-reference signature differs; the resolver
		// refreshes regardless.
		adopt(resolver, signature) {
			const next = advanceSignatureEpoch(currentSignature, signatureEpoch, signature);
			currentResolver = resolver;
			currentSignature = next.signature;
			signatureEpoch = next.epoch;
		},
		refresh(doc, replaced) {
			const map = definitionsAfter(doc, replaced, currentSignature);
			if (!map) return;
			// A fresh resolver only on a real signature change: one per write would re-render every
			// block that read it.
			const next = advanceSignatureEpoch(currentSignature, signatureEpoch, map.signature);
			if (next.epoch === signatureEpoch) return;
			currentResolver = map.resolve;
			currentSignature = next.signature;
			signatureEpoch = next.epoch;
		}
	};
}
