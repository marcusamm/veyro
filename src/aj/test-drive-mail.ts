import type { Env } from '../env';
import { EmailProviderError, sendEmail } from '../lib/email';
import { AJ_PHONE, AJ_TEST_DRIVE_SENDER } from './business';
import type { AjMailer } from './test-drive-service';

const formatter = new Intl.DateTimeFormat('da-DK', {
  timeZone: 'Europe/Copenhagen', dateStyle: 'long', timeStyle: 'short',
});

export function testDriveMailer(env: Env, origin: string): AjMailer | null {
  if (!env.RESEND_API_KEY) return null;
  return async ({ token, recipient, endAt, idempotencyKey }) => {
    const link = new URL('/koereseddel', origin);
    link.hash = 't=' + token;
    const intro = 'Udfyld din køreseddel inden prøvekørslen hos AJ AUTO.';
    const expiry = 'Linket kan åbnes flere gange, men kun bruges til én indsendelse. Det udløber den ' + formatter.format(new Date(endAt)) + '.';
    const contact = 'Du kan svare direkte på denne mail eller ringe til værkstedet på ' + AJ_PHONE + '.';
    try {
      // A text-only invitation preserves the original fragment and contains no HTML tracking links or open pixel.
      const accepted = await sendEmail(env, {
        to: recipient, subject: 'Din køreseddel til prøvekørsel hos AJ AUTO', replyTo: AJ_TEST_DRIVE_SENDER,
        text: ['Hej,', intro, link.href, expiry, contact, 'Venlig hilsen\nAJ AUTO'].join('\n\n'),
      }, { from: 'AJ AUTO <' + AJ_TEST_DRIVE_SENDER + '>', idempotencyKey });
      return accepted ? 'accepted' : 'configuration';
    } catch (error) {
      if (error instanceof EmailProviderError) {
        if (error.status === 401 || error.status === 403) return 'configuration';
        if (error.status === 429) return 'rate_limited';
        if ([400, 404, 405, 413, 415, 422].includes(error.status)) return 'rejected';
      }
      return 'uncertain';
    }
  };
}
