// A plugin value named `tags` with one `#` caret menu over fixed rows, for suites that open the
// inline menu in a mounted editor and drive its list, not its pick.
import { definePlugin } from '#lib/plugin.js';
import type { PluginView } from '#lib/plugin-view.js';
import type { InlineMenuRowProps } from '#lib/inline-menu/types.js';
import { menu, type CaretMenu, type MenuRow } from '#lib/schema/caret-menu.js';

export function tagsMenu(ids: readonly string[], row?: PluginView<InlineMenuRowProps>) {
	const tags = menu<MenuRow>({
		label: 'Tags',
		trigger: '#',
		rows: () => ids.map((id) => ({ id, label: id })),
		// The list hands a row view the item beside the row; these suites' views read the item.
		view: row as CaretMenu<MenuRow>['view'],
		pick: () => {}
	});
	const plugin = definePlugin({
		name: 'tags',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ menus: [tags] })
	});
	return { menu: tags, plugin };
}
