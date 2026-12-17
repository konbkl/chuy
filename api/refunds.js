import { put } from '@vercel/blob';
import { loadUsersFromBlob, saveUsersToBlob } from './users.js';

// User explicitly designated @AveronDealsOrders_bot for manual delivery & refunds
const BOT_TOKEN = 'YOUR_TELEGRAM_BOT_TOKEN';
const DEFAULT_ADMIN_CHAT_ID = 'YOUR_TELEGRAM_ADMIN_CHAT_ID';
const BLOB_REFUNDS_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_refunds.json';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb'
    }
  }
};

let memoryRefunds = [];

// Load refunds from Vercel Blob
export async function loadRefundsFromBlob() {
  try {
    const res = await fetch(`${BLOB_REFUNDS_URL}?download=1&t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        memoryRefunds = data.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return memoryRefunds;
      }
    }
  } catch (err) {
    console.warn('Failed to load refunds from blob:', err.message);
  }
  return memoryRefunds || [];
}

// Save refunds to Vercel Blob
export async function saveRefundsToBlob(refunds) {
  memoryRefunds = refunds;
  return await put('averon_refunds.json', JSON.stringify(refunds), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 0
  });
}

// Send Telegram Refund Notification strictly to @AveronDealsOrders_bot
export async function notifyTelegramRefund(refund, customChatId) {
  if (!refund || !refund.id) return null;
  const targetChatId = customChatId || DEFAULT_ADMIN_CHAT_ID;

  // Handle QR code: if base64 data URL, upload to Blob to avoid Telegram length limit crash
  let cleanQrUrl = '';
  if (refund.qrCode) {
    if (refund.qrCode.startsWith('http://') || refund.qrCode.startsWith('https://')) {
      cleanQrUrl = refund.qrCode;
    } else if (refund.qrCode.startsWith('data:image')) {
      try {
        const matches = refund.qrCode.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        if (matches && matches[2]) {
          const buffer = Buffer.from(matches[2], 'base64');
          const ext = matches[1].includes('png') ? 'png' : 'jpg';
          const blob = await put(`refunds/qr_${refund.id}_${Date.now()}.${ext}`, buffer, {
            access: 'public',
            contentType: matches[1],
            addRandomSuffix: false,
            allowOverwrite: true,
            cacheControlMaxAge: 31536000
          });
          cleanQrUrl = blob.url;
          refund.qrCode = blob.url;
        }
      } catch (err) {
        console.error('Failed to upload base64 QR to blob:', err);
      }
    }
  }

  // Telegram caption must strictly stay within 1024 characters
  const caption = `💸 <b>NEW WALLET REFUND REQUEST!</b>

🆔 <b>Refund ID:</b> <code>${refund.id}</code>
💰 <b>Amount to Pay:</b> <b>₹${refund.amount}</b>
⚡ <b>Customer UPI ID:</b> <code>${refund.upiId}</code>
👤 <b>Customer Name:</b> ${refund.customer?.name || 'Customer'}
📧 <b>Email:</b> <code>${refund.customer?.email || 'N/A'}</code>
📱 <b>Phone:</b> <code>${refund.customer?.phone || 'N/A'}</code>
📅 <b>Date:</b> ${new Date(refund.createdAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
${cleanQrUrl ? `📸 <b>QR Code:</b> Attached below (Scan to Pay)\n` : ''}
👉 <b>HOW TO PAY & CONFIRM:</b>
1️⃣ Transfer <b>₹${refund.amount}</b> to <code>${refund.upiId}</code>.
2️⃣ <b>Swipe right & REPLY to this message with Payment Screenshot.</b>
3️⃣ The customer's wallet status will immediately flip to <b>COMPLETED</b> and screenshot will be visible!`;

  try {
    if (cleanQrUrl) {
      const photoRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: targetChatId,
          photo: cleanQrUrl,
          caption: caption,
          parse_mode: 'HTML'
        })
      });
      const pData = await photoRes.json().catch(() => ({}));
      if (pData?.ok) return pData;
    }

    const msgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetChatId,
        text: caption,
        parse_mode: 'HTML',
        disable_web_page_preview: false
      })
    });
    return await msgRes.json().catch(() => ({}));
  } catch (err) {
    console.error('Failed to notify @AveronDealsOrders_bot:', err);
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  await loadRefundsFromBlob();

  // GET: Fetch refund requests
  if (req.method === 'GET') {
    const { email, all, id } = req.query;

    if (id) {
      const found = memoryRefunds.find(r => r.id === id);
      return res.status(200).json({ success: true, refund: found || null });
    }

    if (all === 'true') {
      return res.status(200).json({
        success: true,
        refunds: memoryRefunds,
        total: memoryRefunds.length
      });
    }

    if (email) {
      const cleanEmail = String(email).trim().toLowerCase();
      const userRefunds = memoryRefunds.filter(r => 
        r.customer?.email && r.customer.email.trim().toLowerCase() === cleanEmail
      );
      return res.status(200).json({
        success: true,
        refunds: userRefunds,
        total: userRefunds.length
      });
    }

    return res.status(200).json({
      success: true,
      refunds: memoryRefunds,
      total: memoryRefunds.length
    });
  }

  // POST: Create or update refund request
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }

      const { action } = body || {};

      // 1. Create new refund request
      if (action === 'create' || body.amount) {
        const refundId = body.id || `REF-${Math.floor(100000 + Math.random() * 900000)}`;
        const refundAmount = Number(body.amount) || 0;
        const newRefund = {
          id: refundId,
          amount: refundAmount,
          upiId: String(body.upiId || '').trim(),
          qrCode: body.qrCode || '',
          customer: {
            name: body.customer?.name || body.name || 'Customer',
            email: (body.customer?.email || body.email || '').toLowerCase().trim(),
            phone: body.customer?.phone || body.phone || ''
          },
          status: 'PENDING',
          proofScreenshot: '',
          createdAt: new Date().toISOString(),
          completedAt: null,
          whatsappSupport: '+91 98765 43210',
          adminNotes: ''
        };

        // Deduct from customer's cloud wallet balance in averon_users.json immediately
        try {
          const users = await loadUsersFromBlob();
          const targetEmail = newRefund.customer.email;
          const targetPhone = newRefund.customer.phone.replace(/\D/g, '');

          const uIdx = users.findIndex(u => {
            if (targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail) return true;
            if (!targetEmail && !u.email && targetPhone && u.phone && u.phone.trim().replace(/\D/g, '').endsWith(targetPhone.slice(-10))) return true;
            return false;
          });

          if (uIdx !== -1) {
            const curBal = Number(users[uIdx].walletBalance) || 0;
            const newBal = Math.max(0, Math.round((curBal - refundAmount) * 100) / 100);
            const debitTxn = {
              id: `txn-${Date.now()}`,
              type: 'debit',
              amount: refundAmount,
              description: `Wallet Refund Request (${refundId})`,
              date: new Date().toISOString(),
              status: 'pending'
            };
            users[uIdx] = {
              ...users[uIdx],
              walletBalance: newBal,
              transactions: [debitTxn, ...(users[uIdx].transactions || [])]
            };
            await saveUsersToBlob(users);
          }
        } catch (uErr) {
          console.error('Failed to deduct user balance in cloud:', uErr);
        }

        const existing = await loadRefundsFromBlob();
        const updated = [newRefund, ...existing.filter(r => r.id !== refundId)];
        await saveRefundsToBlob(updated);

        // Await Telegram notification strictly to @AveronDealsOrders_bot
        try {
          await notifyTelegramRefund(newRefund);
        } catch (tgErr) {
          console.error('TG refund notify error:', tgErr);
        }

        return res.status(200).json({
          success: true,
          message: 'Refund request created and dispatched to Admin Telegram',
          refund: newRefund
        });
      }

      // 2. Admin updates refund status / attaches screenshot
      if (action === 'update' && body.refundId) {
        const existing = await loadRefundsFromBlob();
        const targetIndex = existing.findIndex(r => r.id === body.refundId);

        if (targetIndex === -1) {
          return res.status(404).json({ error: 'Refund request not found' });
        }

        const targetRefund = existing[targetIndex];
        const newStatus = body.status || targetRefund.status;

        existing[targetIndex] = {
          ...targetRefund,
          status: newStatus,
          proofScreenshot: body.proofScreenshot !== undefined ? body.proofScreenshot : targetRefund.proofScreenshot,
          completedAt: newStatus === 'COMPLETED' ? new Date().toISOString() : targetRefund.completedAt,
          adminNotes: body.adminNotes || targetRefund.adminNotes
        };

        await saveRefundsToBlob(existing);

        // If REJECTED -> Return funds back to customer wallet
        if (newStatus === 'REJECTED') {
          try {
            const users = await loadUsersFromBlob();
            const targetEmail = (targetRefund.customer?.email || '').trim().toLowerCase();
            const uIdx = users.findIndex(u => targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail);
            if (uIdx !== -1) {
              const curBal = Number(users[uIdx].walletBalance) || 0;
              const newBal = Math.round((curBal + Number(targetRefund.amount)) * 100) / 100;
              const returnTxn = {
                id: `txn-${Date.now()}`,
                type: 'credit',
                amount: Number(targetRefund.amount),
                description: `Refund Request Rejected - Funds Returned (${targetRefund.id})`,
                date: new Date().toISOString(),
                status: 'completed'
              };
              users[uIdx] = {
                ...users[uIdx],
                walletBalance: newBal,
                transactions: [returnTxn, ...(users[uIdx].transactions || [])]
              };
              await saveUsersToBlob(users);
            }
          } catch (rErr) {
            console.error('Failed to return rejected refund to user wallet:', rErr);
          }
        }

        // If COMPLETED -> finalize transaction in customer profile
        if (newStatus === 'COMPLETED') {
          try {
            const users = await loadUsersFromBlob();
            const targetEmail = (targetRefund.customer?.email || '').trim().toLowerCase();
            const uIdx = users.findIndex(u => targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail);
            if (uIdx !== -1 && users[uIdx].transactions) {
              users[uIdx].transactions = users[uIdx].transactions.map(t => {
                if (t.description && t.description.includes(targetRefund.id)) {
                  return { ...t, status: 'completed', proofScreenshot: body.proofScreenshot || '' };
                }
                return t;
              });
              await saveUsersToBlob(users);
            }
          } catch (_) {}
        }

        return res.status(200).json({
          success: true,
          refund: existing[targetIndex]
        });
      }

      return res.status(400).json({ error: 'Invalid action or payload' });
    } catch (err) {
      console.error('Error in api/refunds:', err);
      return res.status(500).json({ error: err.message || 'Refund processing failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}