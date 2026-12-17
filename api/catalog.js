import { put } from '@vercel/blob';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb'
    }
  }
};

const BLOB_CATALOG_URL = 'https://y479lfooqgxxr96n.public.blob.vercel-storage.com/averon_catalog.json';

// In-memory cache for fast serverless responses
let memoryCatalog = null;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // GET: Fetch the live catalog published by Admin
  if (req.method === 'GET') {
    try {
      const blobRes = await fetch(`${BLOB_CATALOG_URL}?download=1&t=${Date.now()}`, {
        cache: 'no-store'
      });
      if (blobRes.ok) {
        const data = await blobRes.json();
        if (data && Array.isArray(data.services) && data.services.length > 0) {
          if (data.settings && (!data.settings.whatsappSupportNumber || data.settings.whatsappSupportNumber.includes('999999999'))) {
            data.settings.whatsappSupportNumber = '+91 98765 43210';
          }
          memoryCatalog = data;
          return res.status(200).json({
            success: true,
            catalog: data,
            source: 'blob'
          });
        }
      }
    } catch (err) {
      console.warn('Failed to fetch catalog from blob:', err.message);
    }

    if (memoryCatalog && memoryCatalog.services?.length > 0) {
      return res.status(200).json({
        success: true,
        catalog: memoryCatalog,
        source: 'memory'
      });
    }

    return res.status(200).json({
      success: true,
      catalog: null,
      source: 'none'
    });
  }

  // POST: Admin publishes updated catalog (services, custom logos, order, banners, settings)
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch (_) {}
      }

      if (!body) {
        return res.status(400).json({ error: 'Missing catalog payload' });
      }

      // Read current blob catalog to ensure we never wipe existing data unintentionally
      let existingCatalog = memoryCatalog;
      if (!existingCatalog || !existingCatalog.services?.length) {
        try {
          const prevRes = await fetch(`${BLOB_CATALOG_URL}?download=1&t=${Date.now()}`, { cache: 'no-store' });
          if (prevRes.ok) {
            existingCatalog = await prevRes.json();
          }
        } catch (_) {}
      }

      const services = (Array.isArray(body.services) && body.services.length > 0) 
        ? body.services 
        : (existingCatalog?.services || []);

      const banners = (Array.isArray(body.banners) && body.banners.length > 0) 
        ? body.banners 
        : (existingCatalog?.banners || []);

      const settings = (body.settings && typeof body.settings === 'object' && Object.keys(body.settings).length > 0) 
        ? { ...(existingCatalog?.settings || {}), ...body.settings } 
        : (existingCatalog?.settings || {});

      if (settings && (!settings.whatsappSupportNumber || settings.whatsappSupportNumber.includes('999999999'))) {
        settings.whatsappSupportNumber = '+91 98765 43210';
      }

      const payload = {
        services,
        banners,
        settings,
        updatedAt: Date.now()
      };

      // Persist permanently to Vercel Blob with zero CDN caching
      const blob = await put('averon_catalog.json', JSON.stringify(payload), {
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0
      });

      memoryCatalog = payload;

      return res.status(200).json({
        success: true,
        message: 'Catalog permanently published to global cloud',
        url: blob.url,
        updatedAt: payload.updatedAt,
        servicesCount: services.length,
        bannersCount: banners.length
      });
    } catch (err) {
      console.error('Error publishing catalog to blob:', err);
      return res.status(500).json({ error: err.message || 'Failed to publish catalog' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
