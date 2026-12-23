# HomeFix Server

Backend REST API for **HomeFix**, a home service booking platform connecting homeowners with admin-verified service providers across **Cleaning**, **Electrical**, **Plumbing**, **AC Repair**, and **Painting**.

## Tech Stack

- **Runtime & Framework:** Node.js, Express 5, TypeScript
- **Database:** MongoDB Atlas (Mongoose)
- **Authentication:** JWT (HTTP-only cookie + Bearer token) & Google Sign-In
- **Payments:** Stripe Checkout (test mode) & Mobile Banking (bKash, Nagad, Rocket)
- **PDF Generation:** `pdf-lib` + `qrcode` for downloadable payment invoices and service notes
- **AI Assistant:** Gemini API for home service category matching

## Key Features

- **Role-Based Access Control:** Separate permissions for `Customer`, `operator` (Service Provider), and `admin`.
- **Service Categories (`/api/categories`):** Admin-managed service categories with live provider counts.
- **Provider Verification:** Admin approval workflow before providers appear in the public directory.
- **Real-Time Slot Management & Atomic Double-Booking Prevention:** Slot reservation with a 30-minute unpaid hold timer and MongoDB unique index guard.
- **Service Packages (`/api/packages`):** Providers create fixed-price packages (name, description, price, included items); customers can pick a package when booking and the booking stores the package and its price.
- **Ratings & Reviews (`/api/reviews`):** Customers can rate a provider (1–5 stars + comment) only after a booking is marked `Completed`, limited to one review per booking. Average rating and review count are computed for provider profiles and search results.
- **Payments & PDF Invoices:** Stripe test-mode checkout, bKash/Nagad/Rocket verification workflow, and downloadable PDF invoices.

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create `.env` from `.env.example`:**
   ```bash
   cp .env.example .env
   ```
   Fill in your `MONGODB_URI`, `JWT_SECRET`, and any optional keys (Google OAuth, Stripe, Gemini, SMTP, ImgBB).

3. **Seed default service categories and test accounts:**
   ```bash
   npm run seed
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```
   The API runs on `http://localhost:5000`.

5. **Build for production:**
   ```bash
   npm run build
   npm start
   ```

## Seeded Test Accounts

Running `npm run seed` creates the 5 default service categories (`Cleaning`, `Electrical`, `Plumbing`, `AC Repair`, `Painting`) and 3 test accounts:

| Role | Email | Password |
| :--- | :--- | :--- |
| Admin | `admin@HomeFix.com` | `Admin@1234` |
| Provider (Operator) | `Provider@HomeFix.com` | `Provider@1234` |
| Customer | `Customer@HomeFix.com` | `Customer@1234` |

> Note: Emails are stored lowercase in MongoDB, so login works case-insensitively. The seeded Provider account starts unverified (`isVerified: false`) until approved from the Admin Dashboard.
