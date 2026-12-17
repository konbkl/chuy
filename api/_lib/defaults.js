// Default premium plans & integrations. Admin can edit everything from /admin → Premium Plans.
export const DEFAULT_INTEGRATIONS = {
  gateway: { label: 'GlobalNexPay (UPI Gateway)', enabled: true, envKey: 'GATEWAY_API_KEY' },
  couponshops: { label: 'CouponShops Supplier', enabled: true, envKey: 'COUPONSHOPS_API_KEY', baseUrl: '' },
  acczone: { label: 'AccZone Supplier', enabled: true, envKey: 'ACCZONE_API_KEY', baseUrl: '' },
  elite: { label: 'Elite Supplier', enabled: true, envKey: 'ELITE_API_KEY', baseUrl: '' },
  email: { label: 'Gmail Email Notifications', enabled: true, envKey: 'GMAIL_APP_PASSWORD' },
};

export const DEFAULT_PLANS = [
  {
    id: 'gmail-fresh', name: 'Gmail Account – Fresh', category: 'Gmail', price: 49, mrp: 99, durationDays: 30,
    benefits: ['Fresh, phone-verified Gmail account', 'Full login access + recovery details', 'Password change allowed', '30 days replacement warranty'],
    enabled: true, featured: true,
  },
  {
    id: 'gmail-aged', name: 'Gmail Account – Aged (1+ Year)', category: 'Gmail', price: 149, mrp: 299, durationDays: 30,
    benefits: ['Aged 1+ year Gmail account', 'Higher trust for ads & signups', 'Recovery email included', '30 days replacement warranty'],
    enabled: true, featured: false,
  },
  {
    id: 'youtube-premium-1m', name: 'YouTube Premium', category: 'Streaming', price: 59, mrp: 149, durationDays: 30,
    benefits: ['Ad-free YouTube & YouTube Music', 'Background play', 'Offline downloads', 'Works on your own Gmail'],
    enabled: true, featured: true,
  },
  {
    id: 'google-one-2tb', name: 'Google One 2TB', category: 'Storage', price: 199, mrp: 650, durationDays: 30,
    benefits: ['2TB Drive, Gmail & Photos storage', 'Gemini Advanced (where available)', 'Share with family', 'Activated on your Gmail'],
    enabled: false, featured: false,
  },
];
