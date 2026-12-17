export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // GlobalNexPay sends webhook payload as application/x-www-form-urlencoded:
  // remark1=INV-001&order_id=INV-001&status=SUCCESS&amount=100.00&utr=625372710622
  const payload = req.body || {};
  console.log('[GlobalNexPay Webhook Received]:', payload);

  // Return HTTP 200 to acknowledge receipt
  return res.status(200).json({
    status: true,
    message: 'Webhook received successfully',
    order_id: payload.order_id || null,
    txnStatus: payload.status || 'SUCCESS'
  });
}
