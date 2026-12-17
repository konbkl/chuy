import { put } from '@vercel/blob';

const BLOB_ORDERS_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_orders.json';

// In-memory cache backed by permanent Vercel Blob cloud storage
let memoryOrders = [];

// Load orders from permanent Vercel Blob storage
async function loadOrdersFromBlob() {
  try {
    const res = await fetch(`${BLOB_ORDERS_URL}?download=1&t=${Date.now()}`, {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        memoryOrders = data.sort((a, b) => {
          const tA = new Date(a.createdAt || 0).getTime();
          const tB = new Date(b.createdAt || 0).getTime();
          return tB - tA;
        });
      }
    }
  } catch (err) {
    console.warn('Blob orders fetch notice:', err.message);
  }
}

// Write orders directly to permanent Vercel Blob storage
async function saveOrdersToBlob(ordersToSave) {
  try {
    memoryOrders = ordersToSave;
    const blob = await put('averon_orders.json', JSON.stringify(ordersToSave), {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0
    });
    return blob;
  } catch (err) {
    console.error('Failed to save orders to blob:', err);
    throw err;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Ensure fresh state from cloud
  await loadOrdersFromBlob();

  // GET: Fetch orders list (with optional customer email filter)
  if (req.method === 'GET') {
    const { email, all } = req.query;

    if (all === 'true') {
      return res.status(200).json({
        success: true,
        orders: memoryOrders,
        total: memoryOrders.length
      });
    }

    if (email) {
      const cleanEmail = String(email).trim().toLowerCase();
      const filtered = memoryOrders.filter(o => 
        o.customer?.email && o.customer.email.trim().toLowerCase() === cleanEmail
      );
      return res.status(200).json({
        success: true,
        orders: filtered,
        total: filtered.length
      });
    }

    return res.status(200).json({
      success: true,
      orders: memoryOrders,
      total: memoryOrders.length
    });
  }

  // POST: Add new confirmed order, update status, or bulk update
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }

      if (!body) {
        return res.status(400).json({ error: 'Missing request body' });
      }

      // Case 1: Bulk overwrite / Purge
      if (body.action === 'purge_all' || body.action === 'bulk_set') {
        const list = Array.isArray(body.orders) ? body.orders : [];
        await saveOrdersToBlob(list);
        return res.status(200).json({ success: true, message: 'Orders updated', total: list.length });
      }

      // Case 2: Update status or credentials of an existing order
      if (body.orderId && body.updateStatus) {
        let found = false;
        const updated = [];
        for (const o of memoryOrders) {
          if (o.id === body.orderId) {
            found = true;
            const next = {
              ...o,
              orderStatus: body.updateStatus,
              credentials: body.credentials ? body.credentials : o.credentials
            };
            // Customer thank-you + product details email when the order gets delivered
            if (body.updateStatus === 'Delivered') {
              const { mailCustomerForOrder } = await import('./_lib/mailer.js');
              await mailCustomerForOrder(o, next);
            }
            updated.push(next);
          } else {
            updated.push(o);
          }
        }
        if (found) {
          await saveOrdersToBlob(updated);
          return res.status(200).json({ success: true, message: 'Order status updated' });
        }
        return res.status(404).json({ error: 'Order not found' });
      }

      // Case 3: Create new confirmed order
      const newOrder = body.order || body;
      if (!newOrder.id) {
        newOrder.id = `ORD-${Math.floor(10000 + Math.random() * 90000)}`;
      }

      // Guarantee unique transaction ID, service license ID, and invoice number
      if (!newOrder.transactionId) {
        newOrder.transactionId = `TXN-AVR-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
      if (!newOrder.serviceLicenseId) {
        const code = (newOrder.shortCode || 'SRV').toUpperCase();
        newOrder.serviceLicenseId = `LIC-${code}-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
      if (!newOrder.invoiceNumber) {
        newOrder.invoiceNumber = `INV-${new Date().getFullYear()}-${newOrder.id.replace('ORD-', '')}`;
      }

      // Automated Flat 18% Tax / GST Calculations
      if (newOrder.taxAmount === undefined && newOrder.finalAmount !== undefined) {
        const amt = Number(newOrder.finalAmount) || 0;
        newOrder.taxRate = 18;
        newOrder.taxAmount = Math.round(amt * 0.18);
        newOrder.baseAmount = amt - newOrder.taxAmount;
        newOrder.cgst = Math.round(newOrder.taxAmount / 2);
        newOrder.sgst = newOrder.taxAmount - newOrder.cgst;
      }

      const map = new Map();
      memoryOrders.forEach(o => {
        if (o && o.id) map.set(o.id, o);
      });

      // Safeguard: Never let a pending state overwrite an already delivered order
      const existing = map.get(newOrder.id);
      if (existing) {
        const existingHasCreds = existing.credentials && !existing.credentials.isPendingApi && (existing.credentials.accessLink || existing.credentials.redeemLink || existing.credentials.licenseKey || existing.credentials.email || existing.credentials.rawContent);
        if (existingHasCreds && newOrder.credentials?.isPendingApi) {
          newOrder.credentials = existing.credentials;
          newOrder.orderStatus = existing.orderStatus || 'Delivered';
        }
      }

      // Customer email: thank-you + order details (and product credentials once delivered)
      {
        const { mailCustomerForOrder } = await import('./_lib/mailer.js');
        await mailCustomerForOrder(existing, newOrder);
      }

      map.set(newOrder.id, newOrder);

      const sorted = Array.from(map.values()).sort((a, b) => {
        const tA = new Date(a.createdAt || 0).getTime();
        const tB = new Date(b.createdAt || 0).getTime();
        return tB - tA;
      });

      await saveOrdersToBlob(sorted);

      // Owner sale email: product, price, cost, profit, customer email & WhatsApp (only for new paid orders)
      if (!existing && (newOrder.paymentStatus === 'Paid' || newOrder.verified)) {
        try {
          const { notifyOwner, ownerTemplates } = await import('./_lib/mailer.js');
          const qty = Number(newOrder.quantity) || 1;
          const amount = Number(newOrder.finalAmount ?? (Number(newOrder.unitPrice) || 0) * qty) || 0;
          const cost = Number(newOrder.unitCost) > 0 ? Number(newOrder.unitCost) * qty : null;
          let whatsapp = newOrder.customer?.phone || '';
          try {
            const { getDb } = await import('./_lib/db.js');
            const acct = await (await getDb()).collection('accounts').findOne({ email: String(newOrder.customer?.email || '').toLowerCase() });
            whatsapp = acct?.whatsapp || whatsapp;
          } catch (_) {}
          await notifyOwner(ownerTemplates.sale({
            product: newOrder.serviceName, quantity: qty, amount, cost, profit: cost != null ? amount - cost : null,
            customerName: newOrder.customer?.name, email: newOrder.customer?.email, whatsapp,
            orderId: newOrder.id, payment: newOrder.utr ? `UPI · UTR ${newOrder.utr}` : (newOrder.paymentMethod || 'Paid'),
          }));
        } catch (mailErr) {
          console.warn('Owner sale email failed:', mailErr.message);
        }
      }

      // Instant Telegram Admin Notification (@AveronDealsOrders_bot)
      try {
        const { notifyTelegramOrder } = await import('./telegram.js');
        notifyTelegramOrder(newOrder).catch(e => console.warn('Telegram notify error:', e.message));
      } catch (tgErr) {
        console.warn('Could not import telegram notify:', tgErr.message);
      }

      return res.status(200).json({
        success: true,
        message: 'Order recorded in cloud database & invoice generated',
        order: newOrder
      });
    } catch (err) {
      console.error('Error saving order to cloud database:', err);
      return res.status(500).json({ error: err.message || 'Failed to save order' });
    }
  }

  // DELETE: Delete single order
  if (req.method === 'DELETE') {
    const { orderId } = req.query;
    if (!orderId) {
      return res.status(400).json({ error: 'Missing orderId parameter' });
    }

    const remaining = memoryOrders.filter(o => o.id !== orderId);
    await saveOrdersToBlob(remaining);
    return res.status(200).json({ success: true, message: `Order ${orderId} deleted` });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
