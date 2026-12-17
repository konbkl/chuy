import { put, get } from '@vercel/blob';

const BOT_TOKEN = 'YOUR_TELEGRAM_SUPPORT_BOT_TOKEN';
const ADMIN_CHAT_ID = 'YOUR_TELEGRAM_ADMIN_CHAT_ID';
const BLOB_CHAT_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_chat_history.json';

// In-memory cache backed by permanent Vercel Blob cloud storage
let sharedMessages = [
  {
    id: 'msg-default',
    sessionId: 'default',
    sender: 'admin',
    senderName: 'Averon Support',
    text: '👋 Welcome to Averon Deals! How can we assist you with your subscription, delivery, or account today?',
    timestamp: 'Just now',
    createdAt: 1795360000000
  }
];

let lastTelegramUpdateId = 0;
let lastActiveSessionId = 'default';

// Load historical messages from permanent Vercel Blob storage (bypassing any CDN cache)
async function loadHistoryFromBlob() {
  try {
    const res = await fetch(`${BLOB_CHAT_URL}?download=1&t=${Date.now()}`, {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        const map = new Map();
        data.forEach(m => {
          if (m && m.id) map.set(m.id, m);
        });
        sharedMessages.forEach(m => {
          if (m && m.id) map.set(m.id, m);
        });
        sharedMessages = Array.from(map.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      }
    }
  } catch (err) {
    // ignore
  }
}

// Save messages to permanent Vercel Blob storage - ALWAYS union-merge before writing & MUST BE AWAITED
async function persistHistoryToBlob() {
  try {
    await loadHistoryFromBlob();
    await put('averon_chat_history.json', JSON.stringify(sharedMessages), {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0
    });
  } catch (err) {
    console.error('Blob persist error:', err);
  }
}

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendToTelegram(formattedHtml, plainTextFallback = '') {
  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: ADMIN_CHAT_ID,
        text: formattedHtml,
        parse_mode: 'HTML'
      })
    });
    const data = await res.json();
    if (data.ok) return data;

    // Retry with raw plain text fallback if HTML parser complains
    if (!data.ok && plainTextFallback) {
      const fallbackRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: ADMIN_CHAT_ID,
          text: plainTextFallback
        })
      });
      return await fallbackRes.json();
    }
    return data;
  } catch (err) {
    return null;
  }
}

async function checkTelegramReplies() {
  try {
    const url = lastTelegramUpdateId
      ? `https://api.telegram.org/bot${BOT_TOKEN}/getUpdates?offset=${lastTelegramUpdateId + 1}&limit=20`
      : `https://api.telegram.org/bot${BOT_TOKEN}/getUpdates?limit=20`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.ok && Array.isArray(data.result)) {
      let hasNewReply = false;
      for (const update of data.result) {
        lastTelegramUpdateId = Math.max(lastTelegramUpdateId, update.update_id);
        const msg = update.message;
        if (msg && String(msg.chat?.id) === ADMIN_CHAT_ID && msg.text && !msg.text.startsWith('/')) {
          let targetSession = lastActiveSessionId || 'default';
          let matchedEmail = '';
          if (msg.reply_to_message?.text) {
            const match = msg.reply_to_message.text.match(/Chat Session:<\/b>\s*<code>([^<]+)<\/code>/i) ||
                          msg.reply_to_message.text.match(/Chat Session:\s*([a-zA-Z0-9_-]+)/i);
            if (match && match[1]) {
              targetSession = match[1].trim();
            }
            const mailMatch = msg.reply_to_message.text.match(/Mail:<\/b>\s*([^<\n]+)/i) ||
                              msg.reply_to_message.text.match(/Mail:\s*([^\n]+)/i);
            if (mailMatch && mailMatch[1] && mailMatch[1].trim() !== 'Not Provided') {
              matchedEmail = mailMatch[1].trim();
            }
          }

          const newReply = {
            id: `tg-${update.update_id}`,
            sessionId: targetSession,
            sender: 'admin',
            senderName: 'Averon Support',
            customerEmail: matchedEmail,
            text: msg.text,
            timestamp: new Date(msg.date * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            createdAt: Date.now()
          };

          if (!sharedMessages.some(m => m.id === newReply.id)) {
            sharedMessages.push(newReply);
            hasNewReply = true;
          }
        }
      }
      if (hasNewReply) {
        await persistHistoryToBlob();
      }
    }
  } catch (err) {
    // Ignore polling errors
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Always load latest persistent history from blob before responding
  await loadHistoryFromBlob();

  // Poll any replies admin typed in Telegram
  await checkTelegramReplies();

  // Helper to extract session list for Admin Dashboard (unified by customer identity)
  const buildConversations = () => {
    const map = new Map();
    sharedMessages.forEach(m => {
      const sId = m.sessionId || 'default';
      const cleanEmail = m.customerEmail && m.customerEmail.toLowerCase().trim() !== 'not provided'
        ? m.customerEmail.toLowerCase().trim()
        : '';
      const cleanPhone = m.customerPhone && m.customerPhone.trim() !== 'not provided'
        ? m.customerPhone.trim()
        : '';

      const groupKey = cleanEmail ? `email_${cleanEmail}` : (cleanPhone ? `phone_${cleanPhone}` : sId);
      const isCust = m.sender === 'customer';
      const nameCandidate = m.customerName || (isCust ? m.senderName : null);

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          sessionId: sId,
          sessionIds: [sId],
          customerName: nameCandidate || (sId.startsWith('cust_') ? sId.replace('cust_', '').replace(/[-_]/g, ' ') : 'Customer'),
          customerEmail: m.customerEmail || '',
          customerPhone: m.customerPhone || '',
          lastMessage: m.text,
          lastTimestamp: m.timestamp,
          lastCreatedAt: m.createdAt || Date.now(),
          unreadCount: isCust ? 1 : 0,
          totalMessages: 1
        });
      } else {
        const c = map.get(groupKey);
        if (!c.sessionIds.includes(sId)) {
          c.sessionIds.push(sId);
        }
        c.sessionId = sId; // keep latest active session ID
        c.lastMessage = m.text;
        c.lastTimestamp = m.timestamp;
        c.lastCreatedAt = m.createdAt || Date.now();
        c.totalMessages += 1;
        if (nameCandidate) c.customerName = nameCandidate;
        if (m.customerEmail) c.customerEmail = m.customerEmail;
        if (m.customerPhone) c.customerPhone = m.customerPhone;
        if (isCust) c.unreadCount += 1;
      }
    });

    return Array.from(map.values()).sort((a, b) => b.lastCreatedAt - a.lastCreatedAt);
  };

  if (req.method === 'GET') {
    const { sessionId, all } = req.query || {};
    const conversations = buildConversations();

    if (sessionId && all !== 'true') {
      const cleanEmail = req.query.email ? req.query.email.toLowerCase().trim() : '';
      const cleanPhone = req.query.phone ? req.query.phone.trim() : '';
      const userMsgs = sharedMessages.filter(m => {
        if (m.sessionId === 'default' && m.id === 'msg-default') return true;
        if (m.sessionId === sessionId) return true;
        if (cleanEmail && m.customerEmail && m.customerEmail.toLowerCase().trim() === cleanEmail) return true;
        if (cleanPhone && m.customerPhone && m.customerPhone.trim() === cleanPhone) return true;
        return false;
      });
      return res.status(200).json({
        status: true,
        sessionId,
        messages: userMsgs,
        allMessages: sharedMessages,
        conversations
      });
    }

    // Admin view: returns all messages and active conversations list
    return res.status(200).json({
      status: true,
      messages: sharedMessages,
      conversations
    });
  }

  if (req.method === 'POST') {
    try {
      const {
        id,
        sessionId = 'default',
        sender = 'customer',
        senderName = 'Customer',
        text = '',
        customerEmail = '',
        customerPhone = '',
        clientMessages = []
      } = req.body || {};

      let hasNewMessage = false;

      // Sync and back up any client messages (ensures nothing is ever lost)
      if (Array.isArray(clientMessages) && clientMessages.length > 0) {
        clientMessages.forEach(cMsg => {
          if (cMsg && cMsg.id && !sharedMessages.some(m => m.id === cMsg.id)) {
            if (cMsg.sender === 'admin') cMsg.senderName = 'Averon Support';
            if (!cMsg.sessionId) cMsg.sessionId = sessionId;
            sharedMessages.push(cMsg);
            hasNewMessage = true;
          }
        });
      }

      const cleanText = (text || '').trim();

      if (cleanText) {
        lastActiveSessionId = sessionId;
        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        
        let finalEmail = customerEmail;
        let finalPhone = customerPhone;
        let finalCustName = sender === 'customer' ? senderName : undefined;

        // If admin is replying, resolve customer info from existing session messages
        if (sender === 'admin' && !finalEmail) {
          const matched = sharedMessages.find(
            m => (m.sessionId === sessionId || m.customerEmail) && m.customerEmail && m.customerEmail !== 'Not Provided'
          );
          if (matched) {
            finalEmail = matched.customerEmail;
            finalPhone = matched.customerPhone || '';
            finalCustName = matched.customerName || matched.senderName || '';
          }
        }

        const newMsg = {
          id: id || `msg-${Date.now()}`,
          sessionId,
          sender: sender === 'admin' ? 'admin' : 'customer',
          senderName: sender === 'admin' ? 'Averon Support' : senderName,
          customerName: finalCustName,
          customerEmail: finalEmail,
          customerPhone: finalPhone,
          text: cleanText,
          timestamp: timeStr,
          createdAt: Date.now()
        };

        if (!sharedMessages.some(m => m.id === newMsg.id)) {
          sharedMessages.push(newMsg);
          hasNewMessage = true;
        }

        // If message is from customer, alert Admin via Telegram Bot with Session ID
        if (sender === 'customer') {
          const emailVal = finalEmail || 'Not Provided';
          const nameVal = senderName || 'Customer';
          const phoneVal = finalPhone || 'Not Provided';

          const safeSession = escapeHtml(sessionId);
          const safeEmail = escapeHtml(emailVal);
          const safeName = escapeHtml(nameVal);
          const safePhone = escapeHtml(phoneVal);
          const safeMsg = escapeHtml(cleanText);

          const tgHtml = `💬 <b>NEW IN-APP LIVE CHAT MESSAGE</b>\n\n` +
            `🆔 <b>Chat Session:</b> <code>${safeSession}</code>\n` +
            `📧 <b>Mail:</b> ${safeEmail}\n` +
            `👤 <b>Name:</b> ${safeName}\n` +
            `📱 <b>Number:</b> ${safePhone}\n\n` +
            `📝 <b>Message:</b>\n${safeMsg}\n\n` +
            `<i>💡 Reply to this message in Telegram to answer ${safeName} directly!</i>`;

          const tgPlain = `💬 NEW IN-APP LIVE CHAT MESSAGE\n\n` +
            `Chat Session: ${sessionId}\n` +
            `Mail: ${emailVal}\n` +
            `Name: ${nameVal}\n` +
            `Number: ${phoneVal}\n\n` +
            `Message:\n${cleanText}\n\n` +
            `💡 Reply to this message in Telegram to answer ${nameVal} directly!`;

          await sendToTelegram(tgHtml, tgPlain);
        }

        // Keep up to 10,000 historical messages for permanent record keeping
        if (sharedMessages.length > 10000) {
          sharedMessages = sharedMessages.slice(-10000);
        }

        // MUST AWAIT PERSISTENCE BEFORE RETURNING!
        if (hasNewMessage) {
          await persistHistoryToBlob();
        }

        return res.status(200).json({
          status: true,
          message: newMsg,
          messages: sharedMessages,
          conversations: buildConversations()
        });
      }

      if (hasNewMessage) {
        await persistHistoryToBlob();
      }

      return res.status(200).json({
        status: true,
        messages: sharedMessages,
        conversations: buildConversations()
      });
    } catch (err) {
      return res.status(500).json({ status: false, error: err.message });
    }
  }

  if (req.method === 'DELETE') {
    const { sessionId } = req.query || {};
    if (sessionId) {
      sharedMessages = sharedMessages.filter(m => m.sessionId !== sessionId);
    } else {
      sharedMessages = [
        {
          id: 'msg-default',
          sessionId: 'default',
          sender: 'admin',
          senderName: 'Averon Support',
          text: '👋 Welcome to Averon Deals! How can we assist you with your subscription, delivery, or account today?',
          timestamp: 'Just now',
          createdAt: 1795360000000
        }
      ];
    }
    await persistHistoryToBlob();
    return res.status(200).json({
      status: true,
      message: 'Chat thread reset',
      messages: sharedMessages,
      conversations: buildConversations()
    });
  }

  return res.status(405).json({ status: false, message: 'Method Not Allowed' });
}
