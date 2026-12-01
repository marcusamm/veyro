// Browser dependencies and demo media ship from the same origin as the Worker.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { build } from './build-site.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const buildDir = join(root, 'dist/beta');
const output = join(buildDir, 'public');
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(buildDir, 'build-'));
const temporaryFile = join(staging, 'next');
const expected = new Set();

// The live Wrangler dev server watches this directory. Keep both the directory
// and unchanged files in place, and publish each changed file atomically.
function writeChanged(destination, data) {
  try {
    if (readFileSync(destination).equals(data)) return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(temporaryFile, data);
  renameSync(temporaryFile, destination);
}

function asset(path, data) {
  expected.add(path);
  writeChanged(join(output, path), data);
}

function visitFiles(directory, visit, prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) visitFiles(join(directory, entry.name), visit, path + '/');
    else visit(path);
  }
}

try {
  const demos = join(root, 'public/demo');
  visitFiles(demos, path => asset('demo/' + path, readFileSync(join(demos, path))));
  for (const [module, filename] of [
    ['gsap', 'gsap.min.js'],
    ['gsap', 'ScrollTrigger.min.js'],
    ['lenis', 'lenis.min.js'],
  ]) {
    asset('studio-runtime/' + filename, readFileSync(join(root, 'node_modules', module, 'dist', filename)));
  }
  // Keep the site's cascade intact while the browser waits for one stylesheet.
  const homeStyles = [
    'base', 'motion', 'forms-dark', 'plan-picker', 'project-gallery', 'studio-capabilities',
    'studio-depth', 'brand', 'home-flow', 'entrance', 'beta-enquiry', 'beta-studio',
  ].map(name => readFileSync(join(root, 'site/theme/assets', name + '.css'), 'utf8'));
  homeStyles.push(readFileSync(join(root, 'node_modules/lenis/dist/lenis.css'), 'utf8'));
  const { code: css } = await transform(homeStyles.join('\n'), { loader: 'css', minifyWhitespace: true });
  asset('studio-runtime/home.css', Buffer.from(css));
  asset('studio-runtime/lenis-license.txt', readFileSync(join(root, 'node_modules/lenis/LICENSE')));
  visitFiles(output, path => {
    if (!expected.has(path)) rmSync(join(output, path), { force: true });
  });
  writeChanged(join(root, 'src/site/theme.generated.ts'), Buffer.from(build()));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
console.log('Prepared the beta theme, demo sites, and browser assets.');
