import { put } from '@vercel/blob';
import { loadRefundsFromBlob, saveRefundsToBlob, notifyTelegramRefund } from './refunds.js';

const BOT_TOKEN = 'YOUR_TELEGRAM_BOT_TOKEN';
const DEFAULT_ADMIN_CHAT_ID = 'YOUR_TELEGRAM_ADMIN_CHAT_ID';
const BLOB_ORDERS_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_orders.json';

// Send Telegram Message Helper
async function sendTelegramMessage(chatId, text, replyToMessageId = null) {
  try {
    const payload = {
      chat_id: chatId,
      text: text,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    };
    if (replyToMessageId) {
      payload.reply_to_message_id = replyToMessageId;
    }
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    console.error('Failed to send Telegram message:', err);
    return null;
  }
}

// Format and send order notification to Telegram admin
export async function notifyTelegramOrder(order, customChatId = null) {
  if (!order || !order.id) return null;
  const targetChatId = customChatId || DEFAULT_ADMIN_CHAT_ID;

  const orderType = order.credentials?.isPendingApi
    ? '⚡ Instant API Order (Awaiting Gateway / Manual Fulfill)'
    : (order.credentials?.isManualDelivery ? '🕒 Manual Order (12-24h Dispatch)' : 'Standard Digital Service');

  const text = `🛒 <b>NEW ORDER RECEIVED ON AVERON DEALS!</b>

📦 <b>Order ID:</b> <code>${order.id}</code>
⚡ <b>Service:</b> <b>${order.serviceName || 'Premium Subscription'}</b> (${order.duration || '1 Month'})
💰 <b>Amount Paid:</b> <b>₹${order.finalAmount || order.unitPrice || 0}</b> via ${order.paymentMethod || 'Wallet'}
👤 <b>Customer Name:</b> ${order.customer?.name || 'Customer'}
📧 <b>Gmail / Email:</b> <code>${order.customer?.email || 'N/A'}</code>
📱 <b>Mobile Phone:</b> <code>${order.customer?.phone || 'N/A'}</code>
🕒 <b>Category / Mode:</b> ${orderType}
📅 <b>Date:</b> ${new Date(order.createdAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}

👉 <b>HOW TO FULFILL & DELIVER:</b>
Swipe right on this message and <b>Reply</b> with either:
1️⃣ <b>Redeem / Promo Link:</b> e.g. <code>https://spotify.com/ppt/...</code>
2️⃣ <b>License Key:</b> e.g. <code>AAAA-BBBB-CCCC-DDDD</code>
3️⃣ <b>Account Login:</b> e.g. <code>email@gmail.com:password123</code>

<i>Whatever you reply here will instantly and permanently appear in the customer's Orders tab on averon-deals.vercel.app!</i>`;

  return await sendTelegramMessage(targetChatId, text);
}

// Load and save orders from Vercel Blob
async function getCloudOrders() {
  try {
    const res = await fetch(`${BLOB_ORDERS_URL}?download=1&t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    console.warn('Failed to load orders from blob:', err.message);
  }
  return [];
}

async function saveCloudOrders(orders) {
  return await put('averon_orders.json', JSON.stringify(orders), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 0
  });
}

// Smart Parser for Admin Fulfillment Inputs (Link vs Account vs Key)
function parseFulfillmentPayload(rawText, serviceName = '') {
  const clean = String(rawText || '').trim();
  const isUrl = clean.startsWith('http://') || clean.startsWith('https://');

  let email = '';
  let password = '';
  if (!isUrl && (clean.includes(':') || clean.includes('|'))) {
    const sep = clean.includes('|') ? '|' : ':';
    const parts = clean.split(sep);
    email = parts[0].trim();
    password = parts.slice(1).join(sep).trim();
  }

  const type = isUrl 
    ? 'Official Redeem Link' 
    : (email ? 'Instant Account Access' : 'Official License / Activation Key');

  return {
    type,
    title: serviceName || 'Delivered Subscription',
    content: clean,
    rawContent: clean,
    accessLink: isUrl ? clean : '',
    redeemLink: isUrl ? clean : '',
    licenseKey: (!isUrl && !email) ? clean : '',
    email: email || '',
    password: password || '',
    rules: isUrl
      ? 'Click the official redeem link above to activate this subscription onto your personal account.'
      : (email
        ? 'Single profile usage on personal device. Do not alter master credentials.'
        : 'Official activation license key with 100% replacement warranty.'),
    fulfilledVia: 'Telegram Bot Admin (@AveronDealsOrders_bot)',
    fulfilledAt: new Date().toISOString()
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // GET: Setup webhook or test notification
  if (req.method === 'GET') {
    const { setup, test, chatId } = req.query;

    if (setup === '1') {
      const webhookUrl = 'https://averon-deals.vercel.app/api/telegram';
      const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook?url=${encodeURIComponent(webhookUrl)}`);
      const data = await tgRes.json();
      return res.status(200).json({ success: true, result: data });
    }

    if (test === '1') {
      const target = chatId || DEFAULT_ADMIN_CHAT_ID;
      const testOrder = {
        id: 'ORD-TEST-999',
        serviceName: 'Netflix Premium 4K UHD',
        duration: '1 Month',
        finalAmount: 199,
        paymentMethod: 'Wallet',
        createdAt: new Date().toISOString(),
        customer: {
          name: 'Admin Test',
          email: 'admin@averondeals.com',
          phone: '98765 43210'
        },
        credentials: { isManualDelivery: true }
      };
      const result = await notifyTelegramOrder(testOrder, target);
      return res.status(200).json({ success: true, result });
    }

    return res.status(200).json({ status: 'Averon Telegram Orders Gateway Active' });
  }

  // POST: Either internal notification dispatch or Telegram incoming webhook update
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }

      if (!body) return res.status(400).json({ error: 'Empty body' });

      // Internal API Call: Dispatch order notification to Telegram
      if (body.action === 'notify_order' && body.order) {
        const result = await notifyTelegramOrder(body.order, body.chatId || DEFAULT_ADMIN_CHAT_ID);
        return res.status(200).json({ success: true, result });
      }

      // Internal API Call: Dispatch wallet deposit notification to Telegram
      if (body.action === 'notify_wallet_deposit' && body.deposit) {
        const d = body.deposit;
        const depositText = `💰 <b>NEW WALLET DEPOSIT VERIFIED!</b>

👤 <b>Customer:</b> ${d.customerName || 'Customer'}
📧 <b>Email:</b> <code>${d.customerEmail || 'N/A'}</code>
📱 <b>Phone:</b> <code>${d.customerPhone || 'N/A'}</code>
💵 <b>Amount Credited:</b> <b>₹${d.amount}</b>
🔢 <b>12-Digit Bank UTR:</b> <code>${d.utr || 'AutoGateway'}</code>
💳 <b>Method:</b> ${d.method || 'Merchant UPI'}
🕒 <b>Timestamp:</b> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
🛡️ <b>Anti-Fraud:</b> Unique UTR Verified • Replay Protected

<i>Averon Wallet balance has been credited successfully.</i>`;
        const result = await sendTelegramMessage(body.chatId || DEFAULT_ADMIN_CHAT_ID, depositText);
        return res.status(200).json({ success: true, result });
      }

      // Telegram Incoming Webhook Update
      const message = body.message || body.edited_message;
      if (message && message.chat) {
        const chatId = message.chat.id;
        const msgText = String(message.text || '').trim();
        const replyTo = message.reply_to_message;

        // Command: /start
        if (msgText === '/start') {
          const welcome = `👋 <b>Welcome to Averon Deals Orders Bot!</b>

Your Admin Chat ID: <code>${chatId}</code>
Bot: @AveronDealsOrders_bot

✅ <b>You will now receive instant notifications here for every new order.</b>

When an order arrives:
👉 <b>Swipe right and reply to the message</b> with the Redeem Link, License Key, or Email:Password.
The customer will immediately see it in their Orders tab on the Averon Deals website!`;
          await sendTelegramMessage(chatId, welcome);
          return res.status(200).json({ ok: true });
        }

        // Command: /status or /ping
        if (msgText === '/status' || msgText === '/ping') {
          await sendTelegramMessage(chatId, `🟢 <b>Averon Deals Order Gateway is ONLINE!</b>\nTarget Cloud: averon-deals.vercel.app\nAdmin ID: <code>${chatId}</code>`);
          return res.status(200).json({ ok: true });
        }

        // ==========================================
        // 1. REFUND / WITHDRAWAL HANDLER (REF-XXXXXX)
        // ==========================================
        const combinedRefundSearch = [
          replyTo?.text || '',
          replyTo?.caption || '',
          msgText,
          message.caption || ''
        ].join(' ');
        const refundMatch = combinedRefundSearch.match(/(REF-\d+)/i);
        const targetRefundId = refundMatch ? refundMatch[1].toUpperCase() : null;

        if (targetRefundId) {
          const refunds = await loadRefundsFromBlob();
          const targetIndex = refunds.findIndex(r => r.id === targetRefundId);

          if (targetIndex !== -1) {
            let screenshotUrl = '';
            let adminNote = msgText || message.caption || '';

            // Check if admin sent a screenshot photo in reply
            const photos = message.photo;
            if (Array.isArray(photos) && photos.length > 0) {
              const bestPhoto = photos[photos.length - 1];
              try {
                const fileInfoRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getFile?file_id=${bestPhoto.file_id}`);
                const fileInfo = await fileInfoRes.json();
                if (fileInfo.ok && fileInfo.result?.file_path) {
                  const tgFileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.result.file_path}`;
                  const imgRes = await fetch(tgFileUrl);
                  if (imgRes.ok) {
                    const buffer = Buffer.from(await imgRes.arrayBuffer());
                    const blob = await put(`refunds/proof_${targetRefundId}_${Date.now()}.jpg`, buffer, {
                      access: 'public',
                      contentType: 'image/jpeg',
                      allowOverwrite: true,
                      cacheControlMaxAge: 31536000
                    });
                    screenshotUrl = blob.url;
                  }
                }
              } catch (err) {
                console.error('Failed to download TG photo proof:', err);
              }
            } else if (adminNote.startsWith('http://') || adminNote.startsWith('https://')) {
              screenshotUrl = adminNote.trim();
            }

            const existingRefund = refunds[targetIndex];
            refunds[targetIndex] = {
              ...existingRefund,
              status: 'COMPLETED',
              proofScreenshot: screenshotUrl || existingRefund.proofScreenshot || '',
              completedAt: new Date().toISOString(),
              adminNotes: adminNote
            };

            await saveRefundsToBlob(refunds);

            // Finalize transaction in customer profile
            try {
              const { loadUsersFromBlob, saveUsersToBlob } = await import('./users.js');
              const users = await loadUsersFromBlob();
              const targetEmail = (existingRefund.customer?.email || '').trim().toLowerCase();
              const uIdx = users.findIndex(u => targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail);
              if (uIdx !== -1 && users[uIdx].transactions) {
                users[uIdx].transactions = users[uIdx].transactions.map(t => {
                  if (t.description && t.description.includes(targetRefundId)) {
                    return { ...t, status: 'completed', proofScreenshot: screenshotUrl || '' };
                  }
                  return t;
                });
                await saveUsersToBlob(users);
              }
            } catch (_) {}

            const refundConfirmMsg = `✅ <b>REFUND ${targetRefundId} MARKED COMPLETED!</b>

💰 <b>Amount Paid:</b> ₹${existingRefund.amount}
👤 <b>Customer:</b> ${existingRefund.customer?.name || 'Customer'} (${existingRefund.customer?.email || 'N/A'})
⚡ <b>UPI ID:</b> <code>${existingRefund.upiId}</code>
${screenshotUrl ? `\n📸 <b>Payment Screenshot Attached:</b>\n<a href="${screenshotUrl}">View Payment Proof</a>\n` : ''}
🚀 <i>Customer can now view this payment screenshot directly in their wallet under Refund History! Status has been updated to COMPLETED.</i>`;

            await sendTelegramMessage(chatId, refundConfirmMsg, message.message_id);
            return res.status(200).json({ ok: true, fulfilledRefund: targetRefundId });
          }
        }

        // ==========================================
        // 2. ORDER FULFILLMENT HANDLER (ORD-XXXXX)
        // ==========================================
        let targetOrderId = null;
        let fulfillmentText = '';

        // Case A: Reply to an order notification message
        if (replyTo && replyTo.text) {
          const orderMatch = replyTo.text.match(/(ORD-\d+)/i);
          if (orderMatch) {
            targetOrderId = orderMatch[1].toUpperCase();
            fulfillmentText = msgText;
          }
        }

        // Case B: Direct command `/fulfill ORD-XXXXX <creds>` or `ORD-XXXXX <creds>`
        if (!targetOrderId) {
          const cmdMatch = msgText.match(/(?:\/fulfill\s+)?(ORD-\d+)[\s:]+([\s\S]+)/i);
          if (cmdMatch) {
            targetOrderId = cmdMatch[1].toUpperCase();
            fulfillmentText = cmdMatch[2].trim();
          }
        }

        // Execute Fulfillment if an Order ID was detected
        if (targetOrderId && fulfillmentText) {
          const orders = await getCloudOrders();
          const targetIndex = orders.findIndex(o => o.id === targetOrderId);

          if (targetIndex === -1) {
            await sendTelegramMessage(
              chatId,
              `⚠️ <b>Order Not Found:</b> Could not find order <code>${targetOrderId}</code> in the cloud database.`,
              message.message_id
            );
            return res.status(200).json({ ok: true });
          }

          const existingOrder = orders[targetIndex];
          const newCredentials = parseFulfillmentPayload(fulfillmentText, existingOrder.serviceName);

          // Update order in cloud storage
          orders[targetIndex] = {
            ...existingOrder,
            orderStatus: 'Delivered',
            credentials: newCredentials
          };

          await saveCloudOrders(orders);

          const successMsg = `✅ <b>ORDER ${targetOrderId} FULFILLED SUCCESSFULLY!</b>

📦 <b>Order ID:</b> <code>${targetOrderId}</code>
⚡ <b>Service:</b> ${existingOrder.serviceName}
🎯 <b>Fulfillment Type:</b> <b>${newCredentials.type}</b>
👤 <b>Customer:</b> ${existingOrder.customer?.email || 'Customer'}
📱 <b>Phone:</b> ${existingOrder.customer?.phone || 'N/A'}

🔑 <b>Delivered Access:</b>
<code>${newCredentials.content}</code>

🚀 <i>Dispatched to customer! Customer will see the updated credentials/link immediately upon viewing their Orders tab on Averon Deals.</i>`;

          await sendTelegramMessage(chatId, successMsg, message.message_id);
          return res.status(200).json({ ok: true, fulfilled: targetOrderId });
        }
      }

      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error('Error handling Telegram webhook:', err);
      return res.status(200).json({ ok: false, error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
