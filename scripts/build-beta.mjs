// Browser dependencies and demo media ship from the same origin as the Worker.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { build } from './build-site.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist/beta/public');
const runtime = join(output, 'studio-runtime');
rmSync(output, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
cpSync(join(root, 'public/demo'), join(output, 'demo'), { recursive: true });

for (const [module, filename] of [
  ['gsap', 'gsap.min.js'],
  ['gsap', 'ScrollTrigger.min.js'],
  ['lenis', 'lenis.min.js'],
]) {
  cpSync(join(root, 'node_modules', module, 'dist', filename), join(runtime, filename));
}
// Keep the site's cascade intact while the browser waits for one stylesheet.
const homeStyles = [
  'base', 'motion', 'forms-dark', 'plan-picker', 'project-gallery', 'studio-capabilities',
  'studio-depth', 'brand', 'home-flow', 'entrance', 'beta-enquiry', 'beta-studio',
].map(name => readFileSync(join(root, 'site/theme/assets', name + '.css'), 'utf8'));
homeStyles.push(readFileSync(join(root, 'node_modules/lenis/dist/lenis.css'), 'utf8'));
const { code: css } = await transform(homeStyles.join('\n'), { loader: 'css', minifyWhitespace: true });
writeFileSync(join(runtime, 'home.css'), css);
cpSync(join(root, 'node_modules/lenis/LICENSE'), join(runtime, 'lenis-license.txt'));
writeFileSync(join(root, 'src/site/theme.generated.ts'), build());
console.log('Prepared the beta theme, demo sites, and browser assets.');
