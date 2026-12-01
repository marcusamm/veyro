const legacyAjHost = 'aj.veyro.dk';
export const legacyAjOrigin = 'https://' + legacyAjHost;
const workshopDomains = new Set(['aj-auto-slagelse.dk', 'ajauto-slagelse.dk']);

export function isWorkshopApex(hostname: string): boolean {
  return workshopDomains.has(hostname);
}

// Serve existing booking and login links on their original host during the move.
export function publicAjOrigin(hostname: string): string | undefined {
  if (hostname === legacyAjHost) return legacyAjOrigin;
  const apex = hostname.replace(/^www\./, '');
  return isWorkshopApex(apex) ? 'https://' + apex : undefined;
}
