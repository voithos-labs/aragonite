/**
 * The plugin command id, `plugin/id`, branded so built-in `CommandId` switches stay exhaustive
 * while a plugin's commands share the dispatch.
 */
import type { CommandId } from './commands';

declare const PluginCommandIdBrand: unique symbol;
export type PluginCommandId = string & { readonly [PluginCommandIdBrand]: true };

export type AnyCommandId = CommandId | PluginCommandId;
