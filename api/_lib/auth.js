// Customer accounts in MongoDB: email+password with email OTP verification, password reset, Google sign-in.
import crypto from 'node:crypto';
import { sendMail, otpEmail, notifyOwner, ownerTemplates, welcomeEmail, resetLinkEmail, passwordChangedEmail } from './mailer.js';

const OTP_TTL_MS = 10 * 60 * 1000; // OTP valid for 10 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_GAP_MS = 45 * 1000;
const SESSION_DAYS = 30;
const RESET_TTL_MS = 30 * 60 * 1000; // reset link valid for 30 minutes
const RESET_GAP_MS = 60 * 1000;
const siteUrl = () => (process.env.SITE_URL || 'https://averondeals.vercel.app').replace(/\/+$/, '');

const clean = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const digits = (p) => String(p || '').replace(/\D/g, '');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const a = crypto.scryptSync(pw, salt, 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function sessionToken(email) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET is not configured');
  const payload = Buffer.from(JSON.stringify({ email, exp: Date.now() + SESSION_DAYS * 86400000 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
}
export function verifySession(token) {
  try {
    const [payload, sig] = String(token || '').split('.');
    const good = crypto.createHmac('sha256', process.env.AUTH_SECRET || '').update(payload).digest('base64url');
    if (!sig || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data.email : null;
  } catch { return null; }
}

const publicUser = (u) => ({
  id: u.userId, name: u.name, email: u.email, phone: u.whatsapp || '', whatsapp: u.whatsapp || '',
  avatar: u.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(u.name || u.email)}`,
  authProvider: u.provider, emailVerified: u.verified, walletBalance: 0, tier: 'Member',
  joinedDate: new Date(u.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
  totalOrders: 0, totalSpent: 0,
});

async function issueOtp(db, email, purpose) {
  const existing = await db.collection('otps').findOne({ _id: `${purpose}:${email}` });
  if (existing && Date.now() - existing.sentAt < OTP_RESEND_GAP_MS) {
    return { ok: false, error: 'Please wait a few seconds before requesting a new code.' };
  }
  const code = String(crypto.randomInt(100000, 1000000));
  await db.collection('otps').updateOne({ _id: `${purpose}:${email}` },
    { $set: { hash: sha(code), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0, sentAt: Date.now() } }, { upsert: true });
  const r = await sendMail(email, otpEmail(code, purpose));
  if (!r.sent) return { ok: false, error: 'Could not send the verification email. Please try again later.' };
  return { ok: true };
}
async function consumeOtp(db, email, purpose, code) {
  const id = `${purpose}:${email}`;
  const o = await db.collection('otps').findOne({ _id: id });
  if (!o || o.expiresAt < Date.now()) return 'Code expired. Please request a new one.';
  if (o.attempts >= OTP_MAX_ATTEMPTS) return 'Too many wrong attempts. Please request a new code.';
  if (sha(String(code || '').trim()) !== o.hash) {
    await db.collection('otps').updateOne({ _id: id }, { $inc: { attempts: 1 } });
    return 'Incorrect code. Please check and try again.';
  }
  await db.collection('otps').deleteOne({ _id: id });
  return null;
}

export async function handleAuth(db, action, body) {
  const users = db.collection('accounts');
  const email = clean(body.email);

  if (action === 'signup') {
    const name = String(body.name || '').trim(), whatsapp = digits(body.whatsapp), pw = String(body.password || '');
    if (name.length < 2) return [400, { error: 'Please enter your full name.' }];
    if (!validEmail(email)) return [400, { error: 'Please enter a valid email address.' }];
    if (whatsapp.length < 10 || whatsapp.length > 13) return [400, { error: 'Please enter a valid WhatsApp number.' }];
    if (pw.length < 8) return [400, { error: 'Password must be at least 8 characters.' }];
    const existing = await users.findOne({ email });
    if (existing?.verified) return [409, { error: 'An account with this email already exists. Please sign in.' }];
    await users.updateOne({ email }, { $set: { name, whatsapp, passwordHash: hashPassword(pw), provider: 'email', verified: false },
      $setOnInsert: { userId: `usr-${crypto.randomUUID()}`, createdAt: new Date() } }, { upsert: true });
    const r = await issueOtp(db, email, 'verify');
    return r.ok ? [200, { ok: true, next: 'verify' }] : [429, { error: r.error }];
  }
  if (action === 'verify') {
    const err = await consumeOtp(db, email, 'verify', body.code);
    if (err) return [400, { error: err }];
    const before = await users.findOne({ email });
    const u = await users.findOneAndUpdate({ email }, { $set: { verified: true } }, { returnDocument: 'after' });
    if (!before?.verified) {
      await notifyOwner(ownerTemplates.newUser(u));
      await sendMail(email, welcomeEmail(u));
    }
    return [200, { user: publicUser(u), token: sessionToken(email) }];
  }
  if (action === 'resend') {
    const purpose = 'verify';
    if (!(await users.findOne({ email }))) return [200, { ok: true }];
    const r = await issueOtp(db, email, purpose);
    return r.ok ? [200, { ok: true }] : [429, { error: r.error }];
  }
  if (action === 'login') {
    const u = await users.findOne({ email });
    if (!u || !checkPassword(String(body.password || ''), u.passwordHash)) return [401, { error: 'Incorrect email or password.' }];
    if (!u.verified) { await issueOtp(db, email, 'verify'); return [403, { error: 'Please verify your email. We sent you a new code.', next: 'verify' }]; }
    return [200, { user: publicUser(u), token: sessionToken(email) }];
  }
  if (action === 'forgot') {
    // Same answer whether or not the account exists, so emails cannot be probed.
    const u = validEmail(email) ? await users.findOne({ email }) : null;
    if (u) {
      const resets = db.collection('resets');
      const last = await resets.find({ email }).sort({ createdAt: -1 }).limit(1).next();
      if (last && Date.now() - last.createdAt < RESET_GAP_MS) return [429, { error: 'A reset link was just sent. Please wait a minute before requesting another.' }];
      await resets.deleteMany({ email }); // only the newest link works
      const token = crypto.randomBytes(32).toString('hex');
      await resets.insertOne({ _id: sha(token), email, createdAt: Date.now(), expiresAt: Date.now() + RESET_TTL_MS });
      await sendMail(email, resetLinkEmail(`${siteUrl()}/reset-password?token=${token}`));
    }
    return [200, { ok: true }];
  }
  if (action === 'reset-check') {
    const r = await db.collection('resets').findOne({ _id: sha(String(body.token || '')) });
    if (!r || r.expiresAt < Date.now()) return [400, { error: 'This reset link is invalid or has expired. Please request a new one.' }];
    return [200, { ok: true }];
  }
  if (action === 'reset') {
    const pw = String(body.password || '');
    if (pw.length < 8) return [400, { error: 'Password must be at least 8 characters.' }];
    if (pw !== String(body.confirmPassword || '')) return [400, { error: 'New password and confirm password do not match.' }];
    const resets = db.collection('resets');
    const r = await resets.findOne({ _id: sha(String(body.token || '')) });
    if (!r || r.expiresAt < Date.now()) return [400, { error: 'This reset link is invalid or has expired. Please request a new one.' }];
    const u = await users.findOneAndUpdate({ email: r.email }, { $set: { passwordHash: hashPassword(pw), verified: true } }, { returnDocument: 'after' });
    await resets.deleteMany({ email: r.email }); // link is single-use
    if (!u) return [400, { error: 'Account not found.' }];
    await sendMail(r.email, passwordChangedEmail());
    return [200, { ok: true }];
  }
  if (action === 'google') {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return [500, { error: 'Google sign-in is not configured.' }];
    const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential || '')}`);
    const t = await r.json();
    if (!r.ok || t.aud !== clientId || t.email_verified !== 'true') return [401, { error: 'Google sign-in failed. Please try again.' }];
    const gEmail = clean(t.email);
    const isNew = !(await users.findOne({ email: gEmail }));
    const u = await users.findOneAndUpdate({ email: gEmail },
      { $set: { verified: true, googleSub: t.sub, avatar: t.picture }, $setOnInsert: { name: t.name || gEmail.split('@')[0], provider: 'google', whatsapp: '', userId: `usr-${crypto.randomUUID()}`, createdAt: new Date() } },
      { upsert: true, returnDocument: 'after' });
    if (isNew) await sendMail(gEmail, welcomeEmail(u));
    if (!u.whatsapp && !u.ownerNotified) { await users.updateOne({ _id: u._id }, { $set: { ownerNotified: 'pending' } }); }
    return [200, { user: publicUser(u), token: sessionToken(gEmail), needsWhatsapp: !u.whatsapp }];
  }
  if (action === 'update-whatsapp') {
    const sEmail = verifySession(body.token);
    const whatsapp = digits(body.whatsapp);
    if (!sEmail) return [401, { error: 'Please sign in again.' }];
    if (whatsapp.length < 10 || whatsapp.length > 13) return [400, { error: 'Please enter a valid WhatsApp number.' }];
    const u = await users.findOneAndUpdate({ email: sEmail }, { $set: { whatsapp } }, { returnDocument: 'after' });
    if (u.ownerNotified === 'pending') { await users.updateOne({ _id: u._id }, { $set: { ownerNotified: true } }); await notifyOwner(ownerTemplates.newUser(u)); }
    return [200, { user: publicUser(u) }];
  }
  return [400, { error: 'Unknown auth action' }];
}
