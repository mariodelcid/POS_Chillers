// Admin login with a PIN from the ADMIN_PIN environment variable (never stored in code).
// Tokens are HMAC-signed, so they survive server restarts; they expire after 12 hours.
import crypto from 'crypto';

const TOKEN_HOURS = 12;
const attempts = new Map(); // ip -> { count, resetAt }

function secret() {
  return process.env.ADMIN_SECRET || process.env.ADMIN_PIN || '';
}

const b64 = (s) => Buffer.from(s).toString('base64url');

export function signToken(name, hours = TOKEN_HOURS) {
  const payload = b64(JSON.stringify({ name, exp: Date.now() + hours * 3600 * 1000 }));
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token) {
  if (!token || !secret()) return null;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
}

export function checkPin(pin) {
  const real = process.env.ADMIN_PIN;
  if (!real || typeof pin !== 'string') return false;
  const a = crypto.createHash('sha256').update(pin).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

// 5 wrong PINs per 15 minutes per IP.
export function loginAllowed(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || rec.resetAt < now) return true;
  return rec.count < 5;
}
export function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || rec.resetAt < now) attempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
  else rec.count++;
}

export function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
}

export function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const user = verifyToken(header.startsWith('Bearer ') ? header.slice(7) : '');
  if (!user) return res.status(401).json({ error: 'Admin login required' });
  req.admin = user;
  next();
}

export function makeAccessLogger(prisma) {
  return async function logAccess(req, action, target = null) {
    try {
      await prisma.audioAccessLog.create({
        data: { who: req.admin?.name || 'unknown', action, target: target == null ? null : String(target), ip: clientIp(req) },
      });
    } catch (e) { console.error('access log failed', e.message); }
  };
}
