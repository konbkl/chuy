import { put } from '@vercel/blob';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb'
    }
  }
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch (_) {}
      }

      const { dataUrl, filename } = body || {};
      if (!dataUrl) {
        return res.status(400).json({ error: 'No dataUrl provided' });
      }

      // Check for base64 data URI format
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!match) {
        // If it's already an HTTP URL, return as is
        if (dataUrl.startsWith('http://') || dataUrl.startsWith('https://')) {
          return res.status(200).json({ success: true, url: dataUrl });
        }
        return res.status(400).json({ error: 'Invalid image data URL format' });
      }

      const mimeType = match[1];
      const base64Data = match[2];
      const buffer = Buffer.from(base64Data, 'base64');
      const ext = mimeType.split('/')[1] || 'png';
      const cleanName = (filename || 'logo').replace(/[^a-zA-Z0-9_-]/g, '_');
      const blobPath = `logos/${cleanName}_${Date.now()}.${ext}`;

      const blob = await put(blobPath, buffer, {
        access: 'public',
        contentType: mimeType,
        allowOverwrite: true,
        cacheControlMaxAge: 31536000
      });

      return res.status(200).json({
        success: true,
        url: blob.url
      });
    } catch (err) {
      console.error('Asset upload failed:', err);
      return res.status(500).json({ error: err.message || 'Asset upload failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
