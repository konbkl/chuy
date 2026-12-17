# Averon Deals - Complete E-Commerce Store Platform

Modern, full-stack digital tech deals & subscription platform with automated UPI QR payment integration, instant digital delivery, customer wallet balance, wholesale catalog price synchronization, and Telegram notifications.

## Tech Stack
- **Frontend:** React 18, Vite 8, Tailwind CSS, Lucide Icons, jsPDF
- **Backend / API:** Vercel Serverless Functions (`/api`)
- **Storage:** Vercel Blob Storage (`@vercel/blob`)
- **Payments:** GlobalNexPay Dynamic UPI QR + Manual Direct UPI QR fallback
- **Alerts:** Telegram Bot API for real-time order, payment, and refund notifications

## Quick Start Guide

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Update with your own Telegram bot token and payment credentials.

### 3. Run Development Server
```bash
npm run dev
```

### 4. Build for Production
```bash
npm run build
```

## Features Included
- **Dynamic Customer Store:** OTT, VPN, AI tools, and gaming subscriptions with duration selection and instant checkout.
- **Dynamic 50% Profit Markup:** Real-time wholesale catalog sync with profit margins and stock availability.
- **Dual Payment Engine:** GlobalNexPay dynamic UPI QR with real-time verification + direct UPI QR fallback.
- **Customer Wallet System:** Instant recharge, balance deductions, and automated refund handling.
- **Admin Command Center:** Full control over services ranking, orders fulfillment, customer directory, banners, and store configuration.
- **Consumer Protection:** 5-Clause Refund & Cancellation Policy integrated into Terms & Conditions.

## Premium, Email & Admin Controls (v2)
- Admin panel opens at **/admin** (gate key + `ADMIN_SECRET` for server-side pages).
- **Premium Plans**: add/edit plans (price, MRP, duration, benefits), turn each plan on/off, manage offers, activate/renew/cancel subscriptions.
- **APIs & Integrations**: on/off for GlobalNexPay, CouponShops, AccZone, Elite and Gmail email; test email; run reminders.
- **Broadcast**: send announcements to all customers' notifications, optionally by email.
- Emails (via Gmail): subscription confirmation, reminders 3 days & 1 day before expiry, expiry notice. Daily cron in `vercel.json`.
- All new data lives in MongoDB (`config`, `subscriptions`, `notifications`, `broadcasts`, `broadcast_reads`).
- Owner gets an email for every new signup and every sale (product, price, cost, profit, customer email & WhatsApp) at `OWNER_EMAIL`. Set "Your cost" on plans, or `costPrice` on services, for profit.
- Set every variable from `.env.example` in Vercel → Project → Settings → Environment Variables.
