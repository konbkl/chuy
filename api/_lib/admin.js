import crypto from 'node:crypto';

// Server-side admin check: x-admin-key header must equal the ADMIN_SECRET env var.
export function isAdmin(req) {
  const expected = process.env.ADMIN_SECRET || '';
  const given = String(req.headers['x-admin-key'] || '');
  if (!expected || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
