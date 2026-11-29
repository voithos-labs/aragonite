/**
 * Declaring the names a test's throwaway kinds take, block and inline: checked against the
 * built-in and reserved names, and once each.
 */
import {
	BLOCK_KIND_TABLE,
	isBuiltinInlineKind,
	type AnyInlineKind,
	type PluginBlockKind,
	type PluginInlineKind
} from '../core/nodes';
import { isValidPluginName } from './plugin-name';
import { createPluginRegistry } from './plugin-registry';

const declaredPluginKinds = createPluginRegistry<string, true>({
	label: 'declarePluginKind',
	isBuiltin: () => false
});

// Names a plugin kind must not take: `document` is `Document.kind` and `global` is the
// keybinding-override scope, so neither appears in `BLOCK_KIND_TABLE`.
const RESERVED_KIND_NAMES = new Set<string>(['document', 'global']);

export function declarePluginKind(name: string): PluginBlockKind {
	if (!isValidPluginName(name)) {
		throw new Error(
			`declarePluginKind: invalid kind name "${name}"; lowercase first letter, then letters/digits/hyphens`
		);
	}
	if (name in BLOCK_KIND_TABLE) {
		throw new Error(`declarePluginKind: "${name}" is a built-in BlockKind`);
	}
	if (RESERVED_KIND_NAMES.has(name)) {
		throw new Error(`declarePluginKind: "${name}" is a reserved structural sentinel`);
	}
	declaredPluginKinds.register(name, true, `declarePluginKind: "${name}" was already declared`);
	return name as PluginBlockKind;
}

/**
 * The branded kind for a declared name, without an unchecked cast. Throws for an undeclared name,
 * so a typo cannot quietly register against a kind that does not exist.
 */
export function declaredPluginKind(name: string): PluginBlockKind {
	if (!declaredPluginKinds.has(name)) {
		throw new Error(
			`declaredPluginKind: "${name}" has not been declared; call declarePluginKind first`
		);
	}
	return name as PluginBlockKind;
}

const declaredPluginInlineKinds = createPluginRegistry<string, true>({
	label: 'declarePluginInlineKind',
	isBuiltin: () => false
});

export function declarePluginInlineKind(name: string): PluginInlineKind {
	if (!isValidPluginName(name)) {
		throw new Error(
			`declarePluginInlineKind: invalid kind name "${name}"; lowercase first letter, then letters/digits/hyphens`
		);
	}
	if (isBuiltinInlineKind(name as AnyInlineKind)) {
		throw new Error(`declarePluginInlineKind: "${name}" is a built-in InlineNodeKind`);
	}
	declaredPluginInlineKinds.register(
		name,
		true,
		`declarePluginInlineKind: "${name}" was already declared`
	);
	return name as PluginInlineKind;
}

/** The inline mirror of {@link declaredPluginKind}; throws for an undeclared name. */
export function declaredPluginInlineKind(name: string): PluginInlineKind {
	if (!declaredPluginInlineKinds.has(name)) {
		throw new Error(
			`declaredPluginInlineKind: "${name}" has not been declared; call declarePluginInlineKind first`
		);
	}
	return name as PluginInlineKind;
}

/** Whether an inline kind name is declared, for the editor's own checks. */
export function isInlineKindDeclared(name: string): boolean {
	return declaredPluginInlineKinds.has(name);
}
