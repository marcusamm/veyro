import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const dir = 'dist/demo';
await mkdir(dir, {recursive:true});
for (const name of ['style.css', 'client.js', 'booking.css', 'coupe.svg']) {
  await copyFile(name, dir + '/' + name);
}
for (const font of ['inter', 'plus-jakarta-sans']) {
  const pkg = 'node_modules/@fontsource-variable/' + font;
  await copyFile(pkg+'/files/'+font+'-latin-wght-normal.woff2', dir+'/'+font+'.woff2');
  await copyFile(pkg+'/LICENSE',dir+'/'+font+'-license.txt');
}
const names = ['map-pin','phone','calendar-days','car-front','arrow-right','arrow-up-right','chevron-left','chevron-right','wrench','shield-check','check','clock','circle-check','menu','x','tag','handshake','disc-3','droplet','clipboard-check','scan-search','settings','user-round','mail','lock-keyhole','message-circle','arrow-left-right','external-link','chevron-down','map','circle-alert','key-round','car'];
let sprite = '<svg xmlns="http://www.w3.org/2000/svg">';
for (const name of names) {
  const svg = await readFile('node_modules/lucide-static/icons/'+name+'.svg','utf8');
  sprite += '<symbol id="'+name+'" viewBox="0 0 24 24">'+svg.match(/<svg[^>]*>([\s\S]+)<\/svg>/)[1]+'</symbol>';
}
await writeFile(dir+'/icons.svg', sprite+'</svg>');
await copyFile('node_modules/lucide-static/LICENSE',dir+'/lucide-license.txt');
