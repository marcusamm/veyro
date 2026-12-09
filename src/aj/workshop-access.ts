import { normalizeEmail } from '../lib/db';
import type { AjUser } from './types';

/** Resolve current grants, including revocations and disabled staff, for a verified identity. */
export async function workshopUser(db: D1Database, value: string, operators?: Set<string>): Promise<AjUser | null> {
  const address = normalizeEmail(value);
  if (!address) return null;
  const access = await db.prepare(`
    SELECT s.id AS staffId, s.role, s.active, a.email AS adminEmail
    FROM (SELECT ? AS email) AS login
    LEFT JOIN aj_staff s ON s.email = login.email
    LEFT JOIN aj_workshop_admins a ON a.email = login.email
  `).bind(address).first<{ staffId: number | null; role: 'owner' | 'staff' | null; active: number | null; adminEmail: string | null }>();
  if (access?.active && access.role) {
    const role = access.role === 'staff' && access.adminEmail ? 'admin' : access.role;
    return { email: address, role, staffId: access.staffId };
  }
  if (operators?.has(address)) return { email: address, role: 'operator', staffId: null };
  if (access?.adminEmail && access.staffId === null) return { email: address, role: 'admin', staffId: null };
  return null;
}
