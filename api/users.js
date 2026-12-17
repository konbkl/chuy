import { put } from '@vercel/blob';

const BLOB_USERS_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_users.json';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb'
    }
  }
};

let memoryUsers = [];

// Load users from Vercel Blob
export async function loadUsersFromBlob() {
  try {
    const res = await fetch(`${BLOB_USERS_URL}?download=1&t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        memoryUsers = data;
        return memoryUsers;
      }
    }
  } catch (err) {
    console.warn('Failed to load users from blob:', err.message);
  }
  return memoryUsers || [];
}

// Save users to Vercel Blob
export async function saveUsersToBlob(users) {
  memoryUsers = users;
  return await put('averon_users.json', JSON.stringify(users), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 0
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  await loadUsersFromBlob();

  // GET: Fetch users
  if (req.method === 'GET') {
    const { email, phone, userId } = req.query;

    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      const found = memoryUsers.find(u => u.email && u.email.trim().toLowerCase() === cleanEmail);
      return res.status(200).json({ success: true, user: found || null });
    }

    if (phone) {
      const cleanPhone = phone.trim().replace(/\D/g, '');
      const found = memoryUsers.find(u => u.phone && u.phone.trim().replace(/\D/g, '').endsWith(cleanPhone.slice(-10)));
      return res.status(200).json({ success: true, user: found || null });
    }

    if (userId) {
      const found = memoryUsers.find(u => u.id === userId);
      return res.status(200).json({ success: true, user: found || null });
    }

    return res.status(200).json({
      success: true,
      users: memoryUsers,
      total: memoryUsers.length
    });
  }

  // POST: Adjust balance, upsert user, or sync all
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }

      const { action = 'adjust_balance' } = body || {};

      // 1. Adjust Balance
      if (action === 'adjust_balance') {
        const { userId, email, phone, name, delta, newBalance, reason } = body;
        const numDelta = Number(delta);
        const targetEmail = (email || '').trim().toLowerCase();
        const targetPhone = (phone || '').trim().replace(/\D/g, '');

        let users = await loadUsersFromBlob();
        let targetIndex = users.findIndex(u => {
          if (userId && u.id === userId) return true;
          if (targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail) return true;
          if (!targetEmail && !u.email && targetPhone && u.phone && u.phone.trim().replace(/\D/g, '').endsWith(targetPhone.slice(-10))) return true;
          return false;
        });

        let targetUser = null;
        if (targetIndex !== -1) {
          const currentBal = Number(users[targetIndex].walletBalance) || 0;
          const calculatedBal = newBalance !== undefined 
            ? Math.max(0, Number(newBalance)) 
            : Math.max(0, Math.round((currentBal + numDelta) * 100) / 100);

          const txn = {
            id: `txn-${Date.now()}`,
            type: numDelta >= 0 ? 'credit' : 'debit',
            amount: Math.abs(numDelta),
            description: reason || (numDelta >= 0 ? 'Admin Wallet Credit' : 'Admin Wallet Debit'),
            date: new Date().toISOString(),
            status: 'completed'
          };

          targetUser = {
            ...users[targetIndex],
            walletBalance: calculatedBal,
            transactions: [txn, ...(users[targetIndex].transactions || [])]
          };
          users[targetIndex] = targetUser;
        } else {
          // User not found in registeredUsers yet -> create new account profile with this balance
          const initialBal = newBalance !== undefined 
            ? Math.max(0, Number(newBalance)) 
            : Math.max(0, numDelta || 0);

          const newId = userId || `user-${Date.now()}`;
          const txn = {
            id: `txn-${Date.now()}`,
            type: 'credit',
            amount: initialBal,
            description: reason || 'Initial Admin Wallet Credit',
            date: new Date().toISOString(),
            status: 'completed'
          };

          targetUser = {
            id: newId,
            name: name || 'Customer',
            email: targetEmail,
            phone: targetPhone,
            walletBalance: initialBal,
            tier: 'Member',
            role: 'user',
            joinedDate: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
            transactions: [txn]
          };
          users.push(targetUser);
        }

        await saveUsersToBlob(users);
        return res.status(200).json({ success: true, user: targetUser, users });
      }

      // 2. Upsert single user (e.g. signup / profile update)
      if (action === 'save_user' && body.user) {
        let users = await loadUsersFromBlob();
        const incoming = body.user;
        const incomingEmail = (incoming.email || '').trim().toLowerCase();
        const incomingPhone = (incoming.phone || '').trim().replace(/\D/g, '');

        const idx = users.findIndex(u => {
          if (incoming.id && u.id === incoming.id) return true;
          if (incomingEmail && u.email && u.email.trim().toLowerCase() === incomingEmail) return true;
          if (!incomingEmail && !u.email && incomingPhone && u.phone && u.phone.trim().replace(/\D/g, '').endsWith(incomingPhone.slice(-10))) return true;
          return false;
        });

        if (idx !== -1) {
          users[idx] = { ...users[idx], ...incoming };
        } else {
          users.push(incoming);
        }

        await saveUsersToBlob(users);
        return res.status(200).json({ success: true, user: incoming });
      }

      // 3. Sync full users array
      if (action === 'sync' && Array.isArray(body.users)) {
        await saveUsersToBlob(body.users);
        return res.status(200).json({ success: true, count: body.users.length });
      }

      return res.status(400).json({ error: 'Unknown action specified' });
    } catch (err) {
      console.error('Error in api/users:', err);
      return res.status(500).json({ error: err.message || 'User processing failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
