# AMAPELS - Luxury Jewelry E-commerce

A modern, elegant e-commerce platform for artisan jewelry, built with Next.js 14, TypeScript, and Supabase.

## 🌟 Features

### Customer Features
- **Product Catalog** - Browse curated collections of earrings, necklaces, bracelets, and jewelry sets
- **Shopping Cart** - Add items, update quantities, and manage selections
- **Secure Checkout** - Integrated with Bachs for Nigerian payments (₦), server-side pricing, zoned delivery fees, and gifting
- **Order Tracking** - Track order status from confirmed to delivered
- **Email Updates** - Order confirmation, plus packed/shipped/delivered/cancelled updates
- **Customer Accounts** - Passwordless email sign-in to review orders
- **Mobile Responsive** - Optimized experience on all devices

### Admin Features
- **Dashboard** - Real-time statistics and recent orders overview
- **Product Management** - Full CRUD operations for products
- **Order Management** - Search, filter, fulfil, add tracking, and cancel orders; paid-order email alerts
- **Delivery Zones** - Edit Nigerian zone fees, ETAs, express options, and covered states
- **Journal** - Publish and manage blog posts
- **Featured Products** - Mark products to appear on homepage
- **Mobile Admin** - Manage your store from any device

## 🚀 Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Database**: Supabase (PostgreSQL)
- **Payments**: Bachs
- **Email**: Resend or Gmail SMTP
- **Animations**: Framer Motion
- **State Management**: Zustand
- **Deployment**: Vercel

## 📋 Prerequisites

- Node.js 18+ 
- npm or yarn
- Supabase project
- Bachs account

## 🔧 Installation

1. Clone the repository:
```bash
git clone https://github.com/yourusername/AMAPELS.git
cd AMAPELS
```

2. Install dependencies:
```bash
npm install
```

3. Set up environment variables:
```bash
cp .env.example .env
```

Edit `.env` with your configuration. Required / recommended values:
```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
BACHS_API_KEY=sk_sandbox_your_bachs_secret_key
BACHS_WEBHOOK_SECRET=your_bachs_webhook_signing_secret
ADMIN_EMAIL=you@yourdomain.com
ADMIN_PASSWORD=your_admin_password
SECRET_KEY=your-admin-hmac-secret-key
JWT_SECRET=your-customer-session-secret-key
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

See `.env.example` for email delivery (`RESEND_API_KEY`, `EMAIL_FROM`,
`EMAIL_REPLY_TO`, optional `ORDER_ALERT_EMAIL`), newsletter, Shopify and cron
settings. Apply the SQL files in `supabase/migrations/` in order before starting
checkout and admin delivery features.

4. Run the development server:
```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000)

## 📦 Building for Production

```bash
npm run build
npm run start
```

## 🌐 Deployment

### Vercel (Recommended)

1. Push code to GitHub
2. Import project in Vercel
3. Add environment variables
4. Deploy

See [docs/deploy-checklist.md](docs/deploy-checklist.md) for the production checklist.

## 📚 Documentation

- [Delivery, Checkout & Fulfilment](docs/DELIVERY_CHECKOUT.md) - Pricing, delivery zones, gifting, Bachs webhooks, emails and admin order management
- [Bachs Payments](docs/BACHS_PAYMENTS.md) - Payment API and webhook integration details
- [Deployment Checklist](docs/deploy-checklist.md) - Pre-deploy and post-deploy verification
- [Image Upload Setup](docs/image-upload-setup.md) - Supabase storage setup
- [Shopify Setup](docs/SHOPIFY_SETUP.md) - Optional Shopify product backend

## 🎨 Project Structure

```
AMAPELS/
├── src/
│   ├── app/                 # Next.js app router pages
│   │   ├── admin/          # Admin dashboard pages
│   │   ├── api/            # API routes
│   │   ├── shop/           # Shop pages
│   │   └── ...
│   ├── components/         # Reusable React components
│   ├── hooks/              # Custom React hooks
│   ├── lib/                # Utility functions
│   ├── store/              # Zustand state management
│   └── types/              # TypeScript type definitions
├── public/                 # Static assets
├── docs/                   # Documentation
└── ...
```

## 🔐 Admin Access

Default admin route: `/admin/login`

**Important**: Change default admin credentials in production!

## 🛠️ Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run lint` - Run ESLint

## 🎯 Key Features Breakdown

### Product Management
- Add, edit, delete products
- Multiple images per product
- Product options (sizes, colors)
- Category management
- Featured product toggle

### Order Management
- View all orders
- Filter by status
- Update order status
- View customer details
- Track shipments

### Payment Integration
- Bachs payment gateway (hosted overlay checkout)
- Server-created checkout sessions with catalogue pricing
- Payment verification plus signed webhooks
- Customer confirmation and owner paid-order alerts
- Customer fulfilment status emails with tracking details

### Mobile Optimization
- Responsive design at all breakpoints
- Touch-friendly interfaces
- Mobile admin dashboard
- Optimized images and layouts

## 🌍 Browser Support

- Chrome/Edge (latest)
- Firefox (latest)
- Safari (latest)
- Mobile browsers (iOS Safari, Chrome)

## 📱 Responsive Breakpoints

- Mobile: < 640px
- Tablet: 640px - 1024px
- Desktop: 1024px+
- Large Desktop: 1280px+

## 🔒 Security Features

- Environment variable protection
- Admin authentication
- Secure payment processing
- Input validation
- HTTPS recommended for production

## 🤝 Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📄 License

This project is proprietary and confidential.

## 💬 Support

For issues or questions:
- Check the [documentation](docs/)
- Open an issue on GitHub
- Contact: amapelsng@gmail.com

## 🎉 Acknowledgments

- Next.js team for the amazing framework
- Bachs for payment integration
- All contributors and supporters

---

**Built with ❤️ for AMAPELS**

**Version**: 2.1.0
**Last Updated**: December 27, 2026
