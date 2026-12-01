const releaseOrigin = 'https://post.veyro.dk/webmail-downloads/';
const manifestLimit = 16 * 1024;
// Ed25519 SPKI pinned by the desktop app and the origin release publisher.
export const releaseKey = 'MCowBQYDK2VwAyEABmoqlwND8bMfPlrg1I8UDD+0aHLadJsx1BYgAt8TzBA=';
export const installerPlatforms = new Map<string, readonly [string,string]>([
  ['/download/windows', ['win32-x64', 'win-x64.exe']],
  ['/download/mac-apple', ['darwin-arm64', 'mac-arm64.dmg']],
  ['/download/mac-intel', ['darwin-x64', 'mac-x64.dmg']],
]);

function decode(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value || value.length > limit) throw new Error('Invalid release field');
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

async function readManifest(response: Response) {
  if (response.status !== 200 || !response.body || Number(response.headers.get('Content-Length')) > manifestLimit) {
    throw new Error('Release unavailable');
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(manifestLimit);
  let offset = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value.length > manifestLimit - offset) {
        await reader.cancel();
        throw new Error('Invalid release size');
      }
      buffer.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder().decode(buffer.subarray(0, offset)));
}

export async function desktopRelease(publicKey = releaseKey) {
  const response = await fetch(releaseOrigin + 'update.json', {
    redirect: 'manual', signal: AbortSignal.timeout(8000), cache: 'no-store',
  });
  const envelope = await readManifest(response);
  const key = await crypto.subtle.importKey('spki', decode(publicKey, 256), {name:'Ed25519'}, false, ['verify']);
  const payload = decode(envelope.payload, manifestLimit);
  const signature = decode(envelope.signature, 128);
  if (!await crypto.subtle.verify('Ed25519', key, signature, payload)) throw new Error('Invalid release signature');
  const manifest = JSON.parse(new TextDecoder().decode(payload));
  if (manifest.schema !== 1 || typeof manifest.version !== 'string' ||
      !/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:-beta\.(?:0|[1-9]\d{0,5}))?$/.test(manifest.version)) throw new Error('Invalid release version');
  if (!manifest.files || Object.keys(manifest.files).length !== installerPlatforms.size) throw new Error('Incomplete release');
  const installers = new Map<string, string>();
  for (const [path, [platform, suffix]] of installerPlatforms) {
    const file = manifest.files[platform];
    const name = 'Veyro-Mail-' + manifest.version + '-' + suffix;
    if (file?.name !== name || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 512 * 1024 * 1024 ||
        typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error('Invalid installer');
    installers.set(path, releaseOrigin + name);
  }
  return {version: manifest.version as string, installers};
}
