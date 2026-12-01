// Browser dependencies and demo media ship from the same origin as the Worker.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  ['lenis', 'lenis.css'],
]) {
  cpSync(join(root, 'node_modules', module, 'dist', filename), join(runtime, filename));
}
cpSync(join(root, 'node_modules/lenis/LICENSE'), join(runtime, 'lenis-license.txt'));
writeFileSync(join(root, 'src/site/theme.generated.ts'), build());
console.log('Prepared the beta theme, demo sites, and browser assets.');
