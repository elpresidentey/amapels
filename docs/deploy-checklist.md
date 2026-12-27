# AMAPELS Deployment Checklist

## Pre-Deployment Verification

### ✅ Products & Content
- [x] Expanded product catalog from 6 to 18 products
- [x] All 24 images from public/images folder utilized
- [x] Product categories well distributed:
  - Earrings: 4 products
  - Necklaces: 4 products  
  - Bracelets: 6 products
  - Jewellery Sets: 4 products
- [x] Featured products balanced across categories
- [x] Price range covers ₦95,000 to ₦680,000

### ✅ Technical Requirements
- [x] Checkout system fully functional
- [x] Order model aligned with checkout data
- [x] Payment integration with Bachs ready
- [x] Environment variables documented
- [x] MVP validation script available

### 🔧 Pre-Deploy Steps

1. **Database migrations**
   - Apply `supabase/migrations/20261226090000_delivery_zones_gifting.sql` in the
     Supabase SQL Editor (adds delivery zones, gifting/delivery columns on orders,
     `payment_events`). Checkout and Admin → Delivery need it.
   - Apply `supabase/migrations/20261227000000_replace_mongo.sql` (adds
     `blog_posts` and `customer_login_challenges` for the Supabase-backed
     journal and customer sign-in flow).

2. **Build Test**
   ```bash
   npm run build
   ```

3. **Environment Variables for Vercel**
   - `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`
   - `BACHS_API_KEY` (`sk_live_...` in production)
   - `BACHS_WEBHOOK_SECRET` (Developer Portal -> Webhooks)
   - `NEXT_PUBLIC_SITE_URL` (public HTTPS URL, used for checkout return links)
   - `CRON_SECRET` (for the daily `/api/cron/sweep-orders` Vercel Cron in `vercel.json`)
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `SECRET_KEY` (admin login + session)
   - `JWT_SECRET` (customer session signing)
   - `RESEND_API_KEY` + verified `EMAIL_FROM` (or `GMAIL_USER` + `GMAIL_APP_PASSWORD`); `ORDER_ALERT_EMAIL` is optional and defaults to `ADMIN_EMAIL`

4. **Vercel Configuration**
   - Domain settings
   - Environment variables
   - Build settings
   - Cron: `vercel.json` schedules `/api/cron/sweep-orders` daily (`0 2 * * *`)

5. **Checkout tests**
   - `node scripts/test-delivery-checkout.mjs`
   - `node scripts/test-delivery-checkout.mjs --full` (sandbox orders + webhooks)
   - See `docs/DELIVERY_CHECKOUT.md` for the full manual/automated matrix.

## Product Highlights

### Featured Products (7 total)
1. AMAPELS SIGNATURE HOOP - ₦250,000
2. CRYSTAL HALO BRACELET - ₦180,000  
3. GIFTED GLOW BRACELET - ₦95,000
4. MIDNIGHT ELEGANCE EARRINGS - ₦320,000
5. ROYAL HERITAGE BRACELET - ₦390,000
6. CRYSTAL CASCADE EARRINGS - ₦375,000
7. PEARL RADIANCE SET - ₦680,000
8. INFINITY LOVE SET - ₦420,000

### Product Collections
- **Heritage Collection**: Traditional Nigerian-inspired pieces
- **Contemporary Collection**: Modern geometric designs
- **Celestial Collection**: Moon and star inspired jewelry
- **Glamour Collection**: Crystal and pearl luxury pieces
- **Cultural Fusion**: Traditional meets modern designs

## Post-Deployment Testing

### Critical User Flows
1. **Browse Products**: /shop
2. **Product Details**: /shop/[id]
3. **Add to Cart**: Functional across all products  
4. **Checkout Process**: Complete 4-step flow (contact → address → delivery option → review & pay) with gifting
5. **Payment**: Bachs overlay checkout; server-priced totals and zoned delivery fees
6. **Order Confirmation**: Success flow; admin packing slip (no prices)
7. **Admin**: `/admin/delivery` zone fees, `/admin/orders` fulfilment

### Test Cards (Bachs sandbox)
- **Success**: any card number not listed below (e.g. 4242 4242 4242 4242)
- **Declined**: 4000 0000 0000 0002
- **Insufficient funds**: 4000 0000 0000 9995
- **Expired card**: 4000 0000 0000 0069

## Deployment Ready! 🚀

The application now features:
- ✅ 18 beautiful product cards
- ✅ Complete e-commerce functionality  
- ✅ Responsive design
- ✅ Payment processing
- ✅ Order management
- ✅ Professional product photography
- ✅ Rich product descriptions and details