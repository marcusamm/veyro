import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleCalendar } from './service';

// The named entry point is reachable only through Veyro Mail's service binding.
export class MailCalendar extends WorkerEntrypoint<{ DB: D1Database }> {
  override fetch(request: Request) { return handleCalendar(request, this.env.DB); }
}
export default { fetch() { return new Response(null, { status: 404 }); } };
