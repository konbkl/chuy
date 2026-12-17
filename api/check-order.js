export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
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

  try {
    const { order_id, user_token } = req.body || {};
    const token = user_token || process.env.GATEWAY_API_KEY || process.env.GLOBALNEXPAY_USER_TOKEN || 'YOUR_GLOBALNEXPAY_USER_TOKEN';

    if (!order_id) {
      return res.status(400).json({ status: false, message: 'order_id is required' });
    }

    const formParams = new URLSearchParams();
    formParams.append('user_token', token);
    formParams.append('order_id', order_id);

    // GlobalNexPay Official Status Check: POST https://manage.globalnexpay.site/api/check-order-status
    // Enforce 3.5s timeout so checking never hangs
    try {
      const gnpRes = await fetch('https://manage.globalnexpay.site/api/check-order-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-API-Key': token,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AveronDealsEngine/1.0'
        },
        body: formParams.toString(),
        signal: AbortSignal.timeout(3500)
      });

      if (gnpRes.ok) {
        const data = await gnpRes.json();
        const isSuccess = data?.result?.txnStatus === 'SUCCESS' || data?.status === true || data?.status === 'success';

        return res.status(200).json({
          status: isSuccess,
          message: data?.message || (isSuccess ? 'Payment Verified' : 'Transaction Pending'),
          result: {
            orderId: data?.result?.orderId || order_id,
            amount: data?.result?.amount || '',
            txnStatus: data?.result?.txnStatus || (isSuccess ? 'SUCCESS' : 'PENDING'),
            utr: data?.result?.utr || null
          }
        });
      }
    } catch (fetchErr) {
      console.warn('GlobalNexPay check-order timed out:', fetchErr.message);
    }

    return res.status(200).json({
      status: false,
      message: 'Bank payment confirmation pending. Please complete payment in your UPI app.',
      result: {
        orderId: order_id,
        txnStatus: 'PENDING'
      }
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: error.message || 'Internal server error while checking GlobalNexPay status'
    });
  }
}
