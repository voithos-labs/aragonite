// The steps the smoke gates share: a command run with its output shown, the browser install's OS
// flag, and the packed workspaces installed into an app the way a user's `npm install` would.
import { execSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';

/**
 * @param {string} cmd
 * @param {import('node:child_process').ExecSyncOptions} [opts]
 */
export const run = (cmd, opts = {}) => execSync(cmd, { stdio: 'inherit', ...opts });

// `--with-deps` installs OS libraries and only works on Linux (CI).
export const withDeps = process.platform === 'linux' ? '--with-deps ' : '';

/**
 * Installs into the app at `cwd` the packed tarballs of the workspace packages it depends on.
 * @param {string} cwd
 * @param {Map<string, string>} tarballs package name to tarball path, as `packWorkspaces` returns
 */
export function installOwnTarballs(cwd, tarballs) {
	// Force a fresh extract: npm may reuse a cached copy for an unchanged version.
	rmSync(`${cwd}/node_modules/@voithos-labs`, { recursive: true, force: true });
	const { dependencies } = JSON.parse(readFileSync(`${cwd}/package.json`, 'utf8'));
	const own = Object.keys(dependencies).filter((name) => tarballs.has(name));
	// `--no-save` keeps the tracked `file:` pins from churning to the tarball names.
	run(`npm install --no-save ${own.map((name) => `"${tarballs.get(name)}"`).join(' ')}`, { cwd });
}
