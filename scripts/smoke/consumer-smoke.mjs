// Full external-consumer realism gate: build the packages, pack them, install the tarballs of the
// ones examples/consumer depends on, build it, and run the SSR-no-crash + hydration smoke.
import { withPrivateInstall } from './private-install.mjs';
import { installOwnTarballs, run, withDeps } from './smoke-steps.mjs';
import { packWorkspaces } from '../pack/pack-workspaces.mjs';

const PACKS = 'tmp/packs';

run('npm run package');
run('node scripts/pack/verify-pack.mjs'); // published paths present and no test files ship
const tarballs = packWorkspaces(PACKS);
// A worktree's consumer install is a link to the main checkout's, so the smoke installs privately.
withPrivateInstall('examples/consumer/node_modules', () => {
	installOwnTarballs('examples/consumer', tarballs);
	// The consumer's check/build/test pre-hooks sync the dogfood plugin sources, as a fresh clone does.
	run('npm run check', { cwd: 'examples/consumer' }); // public entry points type-resolve from outside
	run('npm run build', { cwd: 'examples/consumer' }); // a cycle through a published entry fails it
	run(`npx playwright install ${withDeps}chromium`, { cwd: 'examples/consumer' });
	run('npm test', { cwd: 'examples/consumer' }); // request-time SSR no-crash + hydration gate
});

console.log('consumer-smoke: OK');
