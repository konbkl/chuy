// Premium plans, subscriptions, notifications, broadcast, integrations & reminder cron.
// One function (action=...) to stay within Vercel's function limit.
import { ObjectId } from 'mongodb';
import { getDb } from './_lib/db.js';
import { isAdmin } from './_lib/admin.js';
import { sendMail, templates, notifyOwner, ownerTemplates } from './_lib/mailer.js';
import { DEFAULT_INTEGRATIONS, DEFAULT_PLANS } from './_lib/defaults.js';
import { loadUsersFromBlob } from './users.js';
import { handleAuth } from './_lib/auth.js';

const DAY = 86400000;
const REMINDER_DAYS = [3, 1]; // reminder emails N days before expiry
const MAX_BROADCAST_EMAILS = 400; // Gmail sends ~500/day per account
const cleanEmail = (e) => String(e || '').trim().toLowerCase();

async function getConfig(db) {
  const doc = await db.collection('config').findOne({ _id: 'premium' });
  const integrations = { ...DEFAULT_INTEGRATIONS };
  for (const [k, v] of Object.entries(doc?.integrations || {})) integrations[k] = { ...integrations[k], ...v };
  return { plans: doc?.plans || DEFAULT_PLANS, offers: doc?.offers || [], integrations };
}

export async function isIntegrationEnabled(key) {
  try { return (await getConfig(await getDb())).integrations[key]?.enabled !== false; } catch { return true; }
}

async function notify(db, email, n) {
  await db.collection('notifications').insertOne({ email, read: false, createdAt: new Date(), ...n });
}

// Creates a subscription, in-app notification and confirmation email.
export async function activateSubscription(db, { email, name, planId, orderId }) {
  const cfg = await getConfig(db);
  const plan = cfg.plans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  const to = cleanEmail(email);
  if (orderId) {
    const dup = await db.collection('subscriptions').findOne({ orderId });
    if (dup) return dup;
  }
  // Renewal: extend from current end date if still active
  const current = await db.collection('subscriptions').findOne({ email: to, planId, status: 'active' }, { sort: { endDate: -1 } });
  const start = current && current.endDate > new Date() ? new Date(current.endDate) : new Date();
  const sub = {
    email: to, customerName: name || '', planId, planName: plan.name, price: plan.price,
    startDate: start, endDate: new Date(start.getTime() + (plan.durationDays || 30) * DAY),
    status: 'active', orderId: orderId || null, remindersSent: [], createdAt: new Date(),
  };
  if (current) await db.collection('subscriptions').updateOne({ _id: current._id }, { $set: { status: 'renewed' } });
  const { insertedId } = await db.collection('subscriptions').insertOne(sub);
  sub._id = insertedId;
  await notify(db, to, { type: 'subscription', title: `${plan.name} activated`, message: `Valid till ${sub.endDate.toDateString()}.` });
  if (cfg.integrations.email.enabled) sub.emailResult = await sendMail(to, templates.subscriptionConfirmed(sub));
  const cost = Number(plan.costPrice) > 0 ? Number(plan.costPrice) : null;
  const acct = await db.collection('accounts').findOne({ email: to });
  await notifyOwner(ownerTemplates.sale({ product: plan.name, amount: plan.price, cost, profit: cost != null ? plan.price - cost : null,
    customerName: name || acct?.name, email: to, whatsapp: acct?.whatsapp, orderId, payment: 'Subscription activated' }));
  return sub;
}

async function runReminders(db) {
  const cfg = await getConfig(db);
  const now = Date.now();
  const subs = db.collection('subscriptions');
  let reminded = 0, expired = 0;
  const active = await subs.find({ status: 'active', endDate: { $lte: new Date(now + Math.max(...REMINDER_DAYS) * DAY + DAY) } }).toArray();
  for (const s of active) {
    const msLeft = new Date(s.endDate).getTime() - now;
    if (msLeft <= 0) {
      await subs.updateOne({ _id: s._id }, { $set: { status: 'expired' } });
      await notify(db, s.email, { type: 'renew', title: `${s.planName} expired`, message: 'Renew now to continue your benefits.', planId: s.planId });
      if (cfg.integrations.email.enabled) await sendMail(s.email, templates.expired(s));
      expired++;
      continue;
    }
    const daysLeft = Math.ceil(msLeft / DAY);
    const due = REMINDER_DAYS.find((d) => daysLeft <= d && !(s.remindersSent || []).includes(d));
    if (due === undefined) continue;
    await subs.updateOne({ _id: s._id }, { $addToSet: { remindersSent: due } });
    await notify(db, s.email, { type: 'renew', title: `${s.planName} expires in ${daysLeft} day(s)`, message: 'Tap to renew and avoid interruption.', planId: s.planId });
    if (cfg.integrations.email.enabled) await sendMail(s.email, templates.expiringSoon(s, daysLeft));
    reminded++;
  }
  return { reminded, expired };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const action = req.query.action;
  const body = req.body || {};
  try {
    const db = await getDb();

    // ---------- Customer auth (action=auth-signup, auth-login, ...) ----------
    if (action?.startsWith('auth-') && req.method === 'POST') {
      const [status, data] = await handleAuth(db, action.slice(5), body);
      return res.status(status).json(data);
    }

    // ---------- Cron (Vercel sends Authorization: Bearer CRON_SECRET) ----------
    if (action === 'cron') {
      if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
        if (!isAdmin(req)) return res.status(401).json({ error: 'Unauthorized' });
      }
      return res.json({ ok: true, ...(await runReminders(db)) });
    }

    // ---------- Public ----------
    if (action === 'catalog') {
      const cfg = await getConfig(db);
      const now = new Date();
      return res.json({
        plans: cfg.plans.filter((p) => p.enabled),
        offers: cfg.offers.filter((o) => o.enabled && (!o.endsAt || new Date(o.endsAt) > now)),
      });
    }
    if (action === 'notifications') {
      const email = cleanEmail(req.query.email);
      if (!email) return res.json({ notifications: [] });
      const list = await db.collection('notifications').find({ email: { $in: [email, '*'] } }).sort({ createdAt: -1 }).limit(50).toArray();
      const readDoc = await db.collection('broadcast_reads').findOne({ _id: email });
      const readSet = new Set(readDoc?.ids || []);
      return res.json({ notifications: list.map((n) => ({ ...n, id: String(n._id), read: n.email === '*' ? readSet.has(String(n._id)) : n.read })) });
    }
    if (action === 'read' && req.method === 'POST') {
      const email = cleanEmail(body.email);
      const ids = (body.ids || []).filter((i) => ObjectId.isValid(i));
      if (!email || !ids.length) return res.json({ ok: true });
      await db.collection('notifications').updateMany({ email, _id: { $in: ids.map((i) => new ObjectId(i)) } }, { $set: { read: true } });
      await db.collection('broadcast_reads').updateOne({ _id: email }, { $addToSet: { ids: { $each: ids } } }, { upsert: true });
      return res.json({ ok: true });
    }
    if (action === 'my-subscriptions') {
      const email = cleanEmail(req.query.email);
      if (!email) return res.json({ subscriptions: [] });
      const subscriptions = await db.collection('subscriptions').find({ email, status: { $in: ['active', 'expired'] } }).sort({ endDate: -1 }).limit(20).toArray();
      return res.json({ subscriptions });
    }

    // ---------- Admin ----------
    if (!isAdmin(req)) return res.status(401).json({ error: 'Admin key required' });

    if (action === 'admin-config' && req.method === 'GET') {
      const cfg = await getConfig(db);
      for (const v of Object.values(cfg.integrations)) v.keyConfigured = Boolean(process.env[v.envKey]);
      const subs = db.collection('subscriptions');
      const [active, expiringSoon, revenue] = await Promise.all([
        subs.countDocuments({ status: 'active' }),
        subs.countDocuments({ status: 'active', endDate: { $lte: new Date(Date.now() + 3 * DAY) } }),
        subs.aggregate([{ $group: { _id: null, total: { $sum: '$price' } } }]).toArray(),
      ]);
      return res.json({ ...cfg, stats: { active, expiringSoon, revenue: revenue[0]?.total || 0 }, emailReady: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) });
    }
    if (action === 'admin-config' && req.method === 'PUT') {
      const $set = {};
      if (Array.isArray(body.plans)) $set.plans = body.plans.map((p) => ({
        id: String(p.id || '').trim(), name: String(p.name || ''), category: String(p.category || ''),
        price: Number(p.price) || 0, costPrice: Number(p.costPrice) || 0, mrp: Number(p.mrp) || 0, durationDays: Math.max(1, Number(p.durationDays) || 30),
        benefits: (p.benefits || []).map(String).filter(Boolean), enabled: Boolean(p.enabled), featured: Boolean(p.featured),
      })).filter((p) => p.id && p.name);
      if (Array.isArray(body.offers)) $set.offers = body.offers.map((o) => ({
        id: String(o.id), title: String(o.title || ''), description: String(o.description || ''), code: String(o.code || ''),
        discountPercent: Number(o.discountPercent) || 0, endsAt: o.endsAt || null, enabled: Boolean(o.enabled),
      }));
      if (body.integrations) $set.integrations = Object.fromEntries(Object.entries(body.integrations)
        .filter(([k]) => k in DEFAULT_INTEGRATIONS).map(([k, v]) => [k, { enabled: Boolean(v.enabled), baseUrl: String(v.baseUrl || '') }]));
      await db.collection('config').updateOne({ _id: 'premium' }, { $set }, { upsert: true });
      return res.json({ ok: true });
    }
    if (action === 'admin-subscriptions') {
      const subscriptions = await db.collection('subscriptions').find({}).sort({ createdAt: -1 }).limit(300).toArray();
      return res.json({ subscriptions });
    }
    if (action === 'activate' && req.method === 'POST') {
      if (!cleanEmail(body.email)) return res.status(400).json({ error: 'Email required' });
      return res.json({ subscription: await activateSubscription(db, body) });
    }
    if (action === 'cancel' && req.method === 'POST') {
      await db.collection('subscriptions').updateOne({ _id: new ObjectId(body.id) }, { $set: { status: 'cancelled' } });
      return res.json({ ok: true });
    }
    if (action === 'run-reminders' && req.method === 'POST') return res.json({ ok: true, ...(await runReminders(db)) });
    if (action === 'test-email' && req.method === 'POST') {
      return res.json(await sendMail(cleanEmail(body.to), templates.broadcast({ title: 'Test email from Averon Deals', message: 'Your Gmail email setup is working correctly.' })));
    }
    if (action === 'broadcast' && req.method === 'POST') {
      const title = String(body.title || '').trim(), message = String(body.message || '').trim();
      if (!title || !message) return res.status(400).json({ error: 'Title and message required' });
      const b = { title, message, link: body.link || '', linkLabel: body.linkLabel || '' };
      await notify(db, '*', { type: 'broadcast', ...b });
      await db.collection('broadcasts').insertOne({ ...b, sendEmail: Boolean(body.sendEmail), createdAt: new Date() });
      let emailed = 0, failed = 0;
      const cfg = await getConfig(db);
      if (body.sendEmail && cfg.integrations.email.enabled) {
        const users = await loadUsersFromBlob();
        const subEmails = await db.collection('subscriptions').distinct('email');
        const emails = [...new Set([...users.map((u) => cleanEmail(u.email)), ...subEmails].filter(Boolean))].slice(0, MAX_BROADCAST_EMAILS);
        for (const e of emails) (await sendMail(e, templates.broadcast(b))).sent ? emailed++ : failed++;
      }
      return res.json({ ok: true, emailed, failed });
    }
    if (action === 'broadcasts') {
      return res.json({ broadcasts: await db.collection('broadcasts').find({}).sort({ createdAt: -1 }).limit(50).toArray() });
    }
    if (action === 'supplier' && req.method === 'POST') {
      const cfg = await getConfig(db);
      const sup = cfg.integrations[body.supplier];
      if (!sup || !['couponshops', 'acczone', 'elite'].includes(body.supplier)) return res.status(400).json({ error: 'Unknown supplier' });
      if (!sup.enabled) return res.status(403).json({ error: `${sup.label} is turned off in admin` });
      if (!sup.baseUrl) return res.status(400).json({ error: 'Set the supplier API base URL in admin first' });
      const r = await fetch(sup.baseUrl.replace(/\/$/, '') + '/' + String(body.path || '').replace(/^\//, ''), {
        method: body.method || 'GET',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env[sup.envKey] || '', Authorization: `Bearer ${process.env[sup.envKey] || ''}` },
        body: body.method && body.method !== 'GET' ? JSON.stringify(body.payload || {}) : undefined,
        signal: AbortSignal.timeout(10000),
      });
      const text = await r.text();
      return res.status(r.status).send(text);
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    console.error('[premium]', e);
    return res.status(500).json({ error: e.message });
  }
}
