import nodemailer from 'nodemailer';

let transporter;
function getTransport() {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });
  }
  return transporter;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE = () => process.env.STORE_NAME || 'Averon Deals';
const SITE = () => process.env.SITE_URL || 'https://averondeals.vercel.app';

function layout({ title, intro, rows = [], blocks = '', cta, note }) {
  const rowsHtml = rows.map(([k, v]) => `<tr><td style="padding:8px 0;color:#64748b;font-size:13px">${esc(k)}</td><td style="padding:8px 0;color:#0f172a;font-size:13px;font-weight:600;text-align:right">${esc(v)}</td></tr>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#ffffff;font-family:Segoe UI,Arial,sans-serif">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <div style="font-size:18px;font-weight:800;color:#0f172a;letter-spacing:.5px">${esc(STORE())}</div>
    <div style="height:3px;width:48px;background:#2563eb;margin:10px 0 24px"></div>
    <h1 style="font-size:22px;color:#0f172a;margin:0 0 12px">${esc(title)}</h1>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 20px">${esc(intro)}</p>
    ${rowsHtml ? `<table style="width:100%;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;margin-bottom:24px">${rowsHtml}</table>` : ''}
    ${blocks}
    ${cta ? `<a href="${esc(cta.url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;font-size:14px">${esc(cta.label)}</a>` : ''}
    ${note ? `<p style="font-size:12px;color:#94a3b8;margin-top:28px;line-height:1.5">${esc(note)}</p>` : ''}
    <p style="font-size:12px;color:#94a3b8;margin-top:28px">© ${new Date().getFullYear()} ${esc(STORE())} · This is an automated message about your account.</p>
  </div></body></html>`;
}

const SUPPORT_URL = 'https://t.me/KAVISH_KHOKAR';
const box = (title, inner) => `<div style="margin:0 0 24px;padding:16px 18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px"><div style="font-size:12px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#2563eb;margin-bottom:10px">${esc(title)}</div>${inner}</div>`;
const credLine = (k, v) => `<div style="font-size:13px;color:#334155;margin:6px 0;word-break:break-all"><span style="color:#64748b">${esc(k)}:</span> <strong style="color:#0f172a;font-family:Consolas,monospace">${esc(v)}</strong></div>`;

const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const templates = {
  subscriptionConfirmed: (s) => ({
    subject: `Your ${s.planName} is active ✅`,
    html: layout({
      title: 'Subscription confirmed', intro: `Hi ${s.customerName || 'there'}, thank you for your purchase. Your subscription is now active.`,
      rows: [['Plan', s.planName], ['Amount paid', `₹${s.price}`], ['Start date', fmtDate(s.startDate)], ['Valid till', fmtDate(s.endDate)], ['Order ID', s.orderId || s._id]],
      cta: { label: 'View my subscription', url: SITE() }, note: 'Keep this email for your records. Reply to our support chat if you need help.',
    }),
  }),
  expiringSoon: (s, daysLeft) => ({
    subject: `${s.planName} expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} – renew now`,
    html: layout({
      title: 'Your subscription is ending soon', intro: `Hi ${s.customerName || 'there'}, your ${s.planName} ends on ${fmtDate(s.endDate)}. Renew now to avoid any interruption.`,
      rows: [['Plan', s.planName], ['Expires on', fmtDate(s.endDate)], ['Renewal price', `₹${s.price}`]],
      cta: { label: 'Renew now', url: `${SITE()}/?renew=${encodeURIComponent(s.planId)}` },
    }),
  }),
  expired: (s) => ({
    subject: `${s.planName} has expired`,
    html: layout({
      title: 'Your subscription has expired', intro: `Hi ${s.customerName || 'there'}, your ${s.planName} expired on ${fmtDate(s.endDate)}. Renew any time to continue.`,
      cta: { label: 'Renew subscription', url: `${SITE()}/?renew=${encodeURIComponent(s.planId)}` },
    }),
  }),
  broadcast: (b) => ({
    subject: b.title,
    html: layout({ title: b.title, intro: b.message, cta: b.link ? { label: b.linkLabel || 'Open', url: b.link } : null }),
  }),
};

// Sends one email to one recipient. Returns { sent, reason }.
export async function sendMail(to, { subject, html }) {
  const t = getTransport();
  if (!t) return { sent: false, reason: 'email_not_configured' };
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { sent: false, reason: 'invalid_email' };
  try {
    await t.sendMail({ from: `"${STORE()}" <${process.env.GMAIL_USER}>`, to, subject, html });
    return { sent: true };
  } catch (e) {
    console.error('[mail] failed', e.message);
    return { sent: false, reason: e.message };
  }
}

export function otpEmail(code, purpose) {
  const reset = purpose === 'reset';
  return {
    subject: `${code} is your ${STORE()} ${reset ? 'password reset' : 'verification'} code`,
    html: layout({
      title: reset ? 'Reset your password' : 'Verify your email',
      intro: `Use this code to ${reset ? 'reset your password' : 'finish creating your account'}. It expires in 10 minutes.`,
      rows: [['Your code', code]],
      note: "If you didn't request this, you can safely ignore this email. Never share this code with anyone.",
    }),
  };
}


// ---------- Customer emails ----------
export function welcomeEmail(u) {
  const name = (u.name || '').split(' ')[0] || 'there';
  const perks = ['Instant automated delivery on every order', 'Track all your orders and invoices in one place', 'Renewal reminders before your subscription expires', 'Friendly customer support whenever you need help']
    .map((p) => `<div style="font-size:13px;color:#334155;margin:7px 0">✔&nbsp; ${esc(p)}</div>`).join('');
  return {
    subject: `Welcome to ${STORE()}, ${name}! 🎉`,
    html: layout({
      title: `Welcome aboard, ${name}!`,
      intro: `Thank you for joining ${STORE()}. Your account is ready, and you can start exploring premium subscriptions at the best prices right away.`,
      blocks: box('What you get', perks),
      cta: { label: 'Start shopping', url: SITE() },
      note: `Need help? Contact our customer support on Telegram: ${SUPPORT_URL}`,
    }),
  };
}

export function resetLinkEmail(link) {
  return {
    subject: `Reset your ${STORE()} password`,
    html: layout({
      title: 'Reset your password',
      intro: 'We received a request to reset the password for your account. Click the button below to choose a new password. This link is valid for 30 minutes and can be used only once.',
      cta: { label: 'Reset password', url: link },
      note: `If the button does not work, copy and paste this link into your browser: ${link}  —  If you did not request this, you can safely ignore this email; your password will not change.`,
    }),
  };
}

export function passwordChangedEmail() {
  return {
    subject: `Your ${STORE()} password was changed`,
    html: layout({
      title: 'Password changed successfully',
      intro: 'Your account password was just updated. If this was you, no further action is needed.',
      note: `If you did not make this change, please contact customer support immediately: ${SUPPORT_URL}`,
    }),
  };
}

// Order thank-you email. Includes full order details and, once delivered, the product credentials.
export function orderEmail(o, { delivered }) {
  const c = o.credentials || {};
  const qty = Number(o.quantity) || 1;
  const amount = Number(o.finalAmount ?? (Number(o.unitPrice) || 0) * qty) || 0;
  const rows = [
    ['Order ID', o.id], ['Product', o.serviceName || '—'], ['Plan / Duration', o.duration || '—'], ['Quantity', qty],
    ['Amount paid', `₹${amount}`], ['Order date', fmtDate(o.createdAt || Date.now())],
  ];
  if (o.discount > 0) rows.push(['Discount', `₹${o.discount}`]);
  if (o.invoiceNumber) rows.push(['Invoice no.', o.invoiceNumber]);
  if (o.utr) rows.push(['Payment', `UPI · UTR ${o.utr}`]); else if (o.paymentMethod) rows.push(['Payment', o.paymentMethod]);
  rows.push(['Status', delivered ? 'Delivered ✅' : 'Confirmed – delivery in progress']);

  let blocks = '';
  if (delivered) {
    const lines = [];
    if (c.email) lines.push(credLine('Email / Username', c.email));
    if (c.password) lines.push(credLine('Password', c.password));
    if (c.profileName) lines.push(credLine('Profile', c.profileName));
    if (c.licenseKey) lines.push(credLine('License key', c.licenseKey));
    if (c.accessLink) lines.push(credLine('Access link', c.accessLink));
    if (c.redeemLink) lines.push(credLine('Redeem link', c.redeemLink));
    const raw = c.rawContent || c.content;
    if (raw) lines.push(`<pre style="white-space:pre-wrap;word-break:break-all;font-family:Consolas,monospace;font-size:12px;color:#0f172a;margin:8px 0 0">${esc(raw)}</pre>`);
    if (c.rules) lines.push(`<div style="font-size:12px;color:#64748b;margin-top:10px;white-space:pre-wrap">${esc(c.rules)}</div>`);
    if (lines.length) blocks += box('Your product details', lines.join(''));
  } else {
    blocks += box('Delivery', '<div style="font-size:13px;color:#334155">Your order is confirmed and being prepared. You will receive another email with your product details as soon as it is delivered.</div>');
  }
  blocks += `<p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 22px">Thank you for shopping with us — <strong>we hope to see you again soon!</strong> 🙏<br/>Need help with your order? <a href="${esc(SUPPORT_URL)}" style="color:#2563eb;font-weight:600">Contact customer support</a>.</p>`;

  return {
    subject: delivered ? `Thank you! Your ${o.serviceName || 'order'} is delivered (${o.id})` : `Thank you for your order ${o.id}`,
    html: layout({
      title: 'Thank you for your purchase!',
      intro: `Hi ${o.customer?.name || 'there'}, ${delivered ? 'your order has been delivered. Here are your order and product details.' : 'we have received your payment. Here are your order details.'}`,
      rows, blocks, cta: { label: 'Visit the store again', url: SITE() },
      note: 'Keep this email safe — it contains your product details. Never share your login details with anyone.',
    }),
  };
}

// True when the order carries real (non-pending) delivered product details.
export function orderHasCredentials(o) {
  const c = o?.credentials;
  return Boolean(c && !c.isPendingApi && (c.accessLink || c.redeemLink || c.licenseKey || c.email || c.rawContent || c.content));
}

// Sends the customer's thank-you / delivery email at most once per stage. Mutates `next` flags.
export async function mailCustomerForOrder(prev, next) {
  try {
    if (prev?.customerConfirmMailed) next.customerConfirmMailed = true;
    if (prev?.customerDeliveryMailed) next.customerDeliveryMailed = true;
    const to = String(next?.customer?.email || '').trim().toLowerCase();
    if (!to || !(next.paymentStatus === 'Paid' || next.verified)) return;
    if (orderHasCredentials(next)) {
      if (prev?.customerDeliveryMailed) { next.customerDeliveryMailed = true; return; }
      const r = await sendMail(to, orderEmail(next, { delivered: true }));
      if (r.sent) next.customerDeliveryMailed = true;
    } else if (!prev && !next.customerConfirmMailed) {
      const r = await sendMail(to, orderEmail(next, { delivered: false }));
      if (r.sent) next.customerConfirmMailed = true;
    } else if (prev?.customerConfirmMailed) {
      next.customerConfirmMailed = true;
    }
  } catch (e) { console.warn('Customer order email failed:', e.message); }
}

// ---------- Owner alerts (sent to OWNER_EMAIL) ----------
export async function notifyOwner(mail) {
  const to = process.env.OWNER_EMAIL || process.env.GMAIL_USER;
  if (!to) return { sent: false, reason: 'owner_email_missing' };
  return sendMail(to, mail);
}
export const ownerTemplates = {
  newUser: (u) => ({
    subject: `New customer: ${u.name || u.email}`,
    html: layout({ title: 'New customer signed up', intro: 'A new customer just created an account.',
      rows: [['Name', u.name || '—'], ['Email', u.email], ['WhatsApp', u.whatsapp || 'Not added yet'], ['Signed up with', u.provider === 'google' ? 'Google' : 'Email'], ['Time', new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })]] }),
  }),
  sale: (s) => ({
    subject: `New sale ₹${s.amount} – ${s.product}${s.profit != null ? ` (profit ₹${s.profit})` : ''}`,
    html: layout({ title: 'New sale 🎉', intro: `${s.customerName || 'A customer'} just bought ${s.product}.`,
      rows: [['Product', s.product], ['Quantity', s.quantity || 1], ['Sale price', `₹${s.amount}`], ['Cost price', s.cost != null ? `₹${s.cost}` : 'Not set'],
        ['Your profit', s.profit != null ? `₹${s.profit}` : 'Set cost price to calculate'], ['Customer', s.customerName || '—'], ['Email', s.email || '—'], ['WhatsApp', s.whatsapp || '—'], ['Order ID', s.orderId || '—'], ['Payment', s.payment || '—']] }),
  }),
};
