// Silvex AI Reseller API Integration Engine
// Base URL: https://silvex-ai.com/api/public/reseller
// Private Reseller Key: set SILVEX_API_KEY env variable

const SILVEX_BASE_URL = 'https://silvex-ai.com/api/public/reseller';
const DEFAULT_API_KEY = process.env.SILVEX_API_KEY || '';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const apiKey = req.headers['x-api-key'] || req.query.apiKey || DEFAULT_API_KEY;

  try {
    // 1. GET Requests: Profile, Balance, Products, Orders
    if (req.method === 'GET') {
      const { action = 'me', orderId } = req.query;

      if (action === 'me') {
        const resp = await fetch(`${SILVEX_BASE_URL}/me`, {
          headers: { 'x-api-key': apiKey }
        });
        const data = await resp.json();
        return res.status(resp.status).json(data);
      }

      if (action === 'balance') {
        const resp = await fetch(`${SILVEX_BASE_URL}/balance`, {
          headers: { 'x-api-key': apiKey }
        });
        const data = await resp.json();
        return res.status(resp.status).json(data);
      }

      if (action === 'products') {
        const resp = await fetch(`${SILVEX_BASE_URL}/products`, {
          headers: { 'x-api-key': apiKey }
        });
        const data = await resp.json();
        return res.status(resp.status).json(data);
      }

      if (action === 'orders') {
        if (orderId) {
          const resp = await fetch(`${SILVEX_BASE_URL}/orders/${encodeURIComponent(orderId)}`, {
            headers: { 'x-api-key': apiKey }
          });
          const data = await resp.json();
          return res.status(resp.status).json(data);
        }

        const resp = await fetch(`${SILVEX_BASE_URL}/orders`, {
          headers: { 'x-api-key': apiKey }
        });
        const data = await resp.json();
        return res.status(resp.status).json(data);
      }

      return res.status(400).json({ ok: false, error: 'Unknown action specified' });
    }

    // 2. POST Requests: Create Order, Sync Catalog
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const { action = 'order', productId, qty = 1, exchangeRate = 100, marginPercent = 50 } = body;

      // A. Create Live Order via Silvex Reseller API
      if (action === 'order') {
        if (!productId) {
          return res.status(400).json({ ok: false, error: 'productId is required to create order' });
        }

        const orderResp = await fetch(`${SILVEX_BASE_URL}/order`, {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            productId: String(productId),
            qty: Math.max(1, Number(qty) || 1)
          })
        });

        const orderData = await orderResp.json().catch(() => ({}));
        return res.status(orderResp.status).json(orderData);
      }

      // B. Fetch & Transform Silvex Products into Averon Deals Services
      if (action === 'transform_products') {
        const prodResp = await fetch(`${SILVEX_BASE_URL}/products`, {
          headers: { 'x-api-key': apiKey }
        });
        const prodData = await prodResp.json();

        if (!prodData || !prodData.ok || !Array.isArray(prodData.products)) {
          return res.status(502).json({ ok: false, error: 'Failed to retrieve products from Silvex AI' });
        }

        const rate = Number(exchangeRate) || 100;
        const margin = (Number(marginPercent) !== undefined ? Number(marginPercent) : 50) / 100;

        const transformedServices = prodData.products.map((p, idx) => {
          // Convert USD to INR with markup
          const costInr = Math.max(1, (Number(p.price) || 0) * rate);
          const dealPrice = Math.max(29, Math.round(costInr * (1 + margin)));
          const originalPrice = Math.round(dealPrice * 1.6);
          const discountPercent = Math.round(((originalPrice - dealPrice) / originalPrice) * 100);

          // Infer category & brand color from title
          const titleLower = (p.title || '').toLowerCase();
          let category = 'entertainment';
          let categoryLabel = 'Entertainment & OTT';
          let brandColor = '#F59E0B';
          let shortCode = 'SV';

          if (titleLower.includes('gemini') || titleLower.includes('chatgpt') || titleLower.includes('muse') || titleLower.includes('ai') || titleLower.includes('notion') || titleLower.includes('arize')) {
            category = 'ai';
            categoryLabel = 'AI & Productivity';
            brandColor = '#10A37F';
            shortCode = 'AI';
          } else if (titleLower.includes('spotify') || titleLower.includes('music')) {
            category = 'music';
            categoryLabel = 'Music & Audio';
            brandColor = '#1DB954';
            shortCode = 'SP';
          } else if (titleLower.includes('vpn') || titleLower.includes('nord')) {
            category = 'vpn';
            categoryLabel = 'VPN & Security';
            brandColor = '#0052FF';
            shortCode = 'NV';
          } else if (titleLower.includes('youtube')) {
            category = 'entertainment';
            categoryLabel = 'Entertainment & OTT';
            brandColor = '#FF0000';
            shortCode = 'YT';
          } else if (titleLower.includes('hotstar')) {
            category = 'entertainment';
            categoryLabel = 'Entertainment & OTT';
            brandColor = '#0C2461';
            shortCode = 'JP';
          } else if (titleLower.includes('netflix')) {
            category = 'entertainment';
            categoryLabel = 'Entertainment & OTT';
            brandColor = '#E50914';
            shortCode = 'NF';
          } else if (titleLower.includes('canva')) {
            category = 'ai';
            categoryLabel = 'AI & Productivity';
            brandColor = '#7D2AE8';
            shortCode = 'CP';
          } else if (titleLower.includes('game') || titleLower.includes('xbox') || titleLower.includes('discord')) {
            category = 'gaming';
            categoryLabel = 'Gaming & Social';
            brandColor = '#5865F2';
            shortCode = 'GM';
          }

          // Extract duration
          let duration = '1 Month';
          if (titleLower.includes('3m') || titleLower.includes('3 month')) duration = '3 Months';
          else if (titleLower.includes('2m') || titleLower.includes('2 month')) duration = '2 Months';
          else if (titleLower.includes('12m') || titleLower.includes('1 year') || titleLower.includes('yearly')) duration = '1 Year';
          else if (titleLower.includes('1m') || titleLower.includes('1 month')) duration = '1 Month';

          return {
            id: `silvex-${p.id}`,
            silvexProductId: p.id,
            silvexPriceUsd: p.price,
            name: p.title,
            shortCode,
            category,
            categoryLabel,
            tagline: p.description?.split('\n')[0] || `${p.title} subscription with instant auto-delivery.`,
            brandColor,
            logo: '',
            coverImage: '',
            originalPrice,
            dealPrice,
            discountPercent,
            duration,
            durationType: duration.toLowerCase().includes('year') ? 'yearly' : 'monthly',
            stock: Boolean(p.inStock) && (Boolean(p.unlimited) || (Number(p.stock) > 0)) ? (p.unlimited ? 999 : Number(p.stock)) : 0,
            stockStatus: (Boolean(p.inStock) && (Boolean(p.unlimited) || (Number(p.stock) > 0))) ? 'In Stock' : 'Out of Stock',
            instantDelivery: p.delivery === 'auto',
            deliveryType: p.delivery || 'auto',
            isPopular: idx < 4,
            featured: idx < 6,
            rating: 4.9,
            reviewsCount: Math.floor(120 + Math.random() * 200),
            replacementPolicy: 'Instant replacement warranty via Averon Deals & Silvex AI.',
            terms: 'Use credentials strictly in accordance with service terms. Valid for selected duration.',
            specs: [
              { label: 'Delivery', value: p.delivery === 'auto' ? 'Instant within 60s' : 'Manual within 15-30m' },
              { label: 'Validity', value: duration },
              { label: 'Warranty', value: 'Full Warranty Included' },
              { label: 'Provider', value: 'Silvex AI Reseller' }
            ]
          };
        });

        return res.status(200).json({
          ok: true,
          count: transformedServices.length,
          services: transformedServices
        });
      }

      return res.status(400).json({ ok: false, error: 'Unknown POST action' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (error) {
    console.error('Silvex API handler error:', error);
    return res.status(500).json({ ok: false, error: error.message || 'Internal server error in Silvex AI proxy' });
  }
}
