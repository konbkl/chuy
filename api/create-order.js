import { isIntegrationEnabled } from './premium.js';

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ status: false, message: 'Method Not Allowed' });
  }

  if (!(await isIntegrationEnabled('gateway'))) {
    return res.status(503).json({ status: false, message: 'Online payments are temporarily turned off. Please use wallet or contact support.' });
  }

  try {
    const {
      amount,
      customer_name,
      customer_mobile,
      user_token
    } = req.body || {};

    const apiKey = user_token || process.env.GATEWAY_API_KEY || process.env.GLOBALNEXPAY_USER_TOKEN || 'YOUR_GLOBALNEXPAY_USER_TOKEN';
    const numAmount = Math.max(1, Number(amount) || 10);
    const custName = customer_name || 'Averon Customer';
    const custMobile = customer_mobile || '9876543210';
    const defaultUpiId = 'merchant@upi';

    // GlobalNexPay Official API: POST https://manage.globalnexpay.site/api/create-link
    // Enforce strict 3.5s timeout so the serverless function NEVER hangs
    try {
      const gnpRes = await fetch('https://manage.globalnexpay.site/api/create-link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AveronDealsEngine/1.0'
        },
        body: JSON.stringify({
          amount: numAmount,
          customer_name: custName,
          customer_mobile: custMobile
        }),
        signal: AbortSignal.timeout(3500)
      });

      if (gnpRes.ok) {
        const data = await gnpRes.json();
        if (data && (data.status === 'success' || data.status === true) && data.order_id) {
          const formattedAmt = Number(numAmount).toFixed(2);
          const validUpiString = `upi://pay?pa=merchant@upi&pn=AVERON%20DEALS&am=${formattedAmt}&cu=INR&tr=${data.order_id}&tn=AveronDeals-${data.order_id}`;

          return res.status(200).json({
            status: true,
            result: {
              orderId: data.order_id,
              payment_url: data.payment_url,
              qr_code: validUpiString,
              upi_intent: validUpiString,
              amount: numAmount
            }
          });
        }
      }
    } catch (fetchErr) {
      // Gateway timed out or unreachable - gracefully fall back to official merchant UPI
      console.warn('GlobalNexPay fetch unreachable/timeout:', fetchErr.message);
    }

    const fallbackOrderId = `AVG-${Date.now().toString().slice(-6)}`;
    const formattedAmt = Number(numAmount).toFixed(2);
    const validFallbackUpi = `upi://pay?pa=merchant@upi&pn=AVERON%20DEALS&am=${formattedAmt}&cu=INR&tr=${fallbackOrderId}&tn=AveronDeals-${fallbackOrderId}`;

    // High-reliability official UPI merchant fallback
    return res.status(200).json({
      status: false,
      message: 'Dynamic gateway channel offline. Instant Merchant UPI active.',
      fallback: {
        upiId: defaultUpiId,
        merchantName: 'AVERON DEALS',
        amount: numAmount,
        orderId: fallbackOrderId,
        qr_code: validFallbackUpi,
        upi_intent: validFallbackUpi
      }
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: error.message || 'Internal server error'
    });
  }
}
