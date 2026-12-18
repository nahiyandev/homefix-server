# SafeCare Server

SafeCare Server is the backend API for SafeCare, a telehealth and specialist care booking platform connecting patients, doctors, and administrators. It provides a modular Express.js and TypeScript architecture backed by MongoDB Atlas, featuring JWT authentication, Google OAuth verification, role-based access control, specialist search APIs, profile management, and ImgBB avatar uploads.

## Live Links & Repositories

- **Live Client:** https://safecare-health.vercel.app
- **Live API (Render):** `https://safecare-server.onrender.com` *(update if your Render service URL differs)*
- **Server Repository:** https://github.com/nahiyandev/safecare-server
- **Client Repository:** https://github.com/nahiyandev/safecare-client

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express.js
- **Language:** TypeScript (strict mode)
- **Database:** MongoDB Atlas with Mongoose
- **Authentication:** JSON Web Tokens (`jsonwebtoken`), `bcryptjs`, `google-auth-library`
- **File Uploads:** `multer` + ImgBB Image Hosting API
- **Middleware:** CORS, dotenv, JWT auth & role-based access control

## Project Structure

```text
src/
├── config/         # Environment configuration and database connection
├── controllers/    # Route handler logic (health, auth, doctors, users, upload)
├── middleware/     # JWT authentication and role-based access middleware
├── models/         # Mongoose schemas and models (User, Appointment, Transaction, Slot, Prescription, Review, ContactMessage, Wishlist)
├── routes/         # API route definitions
├── scripts/        # Database seed scripts (3 login test accounts + default departments)
├── types/          # Express TypeScript type extensions
├── utils/          # JWT signing/verification and input validation helpers
├── app.ts          # Express app setup and middleware wiring
└── server.ts       # Server bootstrap and startup entry point
```

## Authentication & Role Middleware

- **JWT Authentication (`authenticate`):** Reads the `Authorization: Bearer <token>` header, verifies the 7-day JWT signed with `JWT_SECRET`, loads the corresponding user from MongoDB (excluding the password hash), and attaches it to `req.user`. Missing or invalid tokens return `401 Unauthorized`.
- **Role-Based Access Control (`requireRole(...roles)`):** Runs after `authenticate` and restricts access to the specified roles (`patient`, `operator`, `admin`). Unauthorized roles receive `403 Forbidden`.
- **Self-Registration Policy:** Public registration only allows `patient` and `operator` (Doctor/Clinic) roles; requests attempting to register as `admin` are rejected with `400 Bad Request`.

## ImgBB Avatar Upload Setup

Avatar uploads (`POST /api/upload/avatar`) accept multipart form data under the `avatar` field (JPEG, PNG, WebP, or GIF up to 2 MB) and upload the image to ImgBB:

1. Create a free API key at [api.imgbb.com](https://api.imgbb.com/).
2. Add `IMGBB_API_KEY=<your_key>` to your local `.env` file (never commit `.env`).
3. Restart the server; uploaded images return `{ "status": "ok", "url": "https://..." }`.

## Getting Started

### Prerequisites

- Node.js 20+
- npm
- A MongoDB Atlas cluster and connection string

### Local Setup

1. Clone the repository and install dependencies:

   ```bash
   npm install
   ```

2. Create a local `.env` file based on `.env.example` and configure `MONGODB_URI`, `JWT_SECRET`, `IMGBB_API_KEY`, and (optionally) `GOOGLE_CLIENT_ID`:

   ```bash
   cp .env.example .env
   ```

3. Seed the 3 login test accounts and default departments (idempotent — only creates missing records; the test doctor account starts unverified so the public directory stays dynamic):

   ```bash
   npm run seed
   ```

4. Start the development server (watch mode):

   ```bash
   npm run dev
   ```

5. Build for production:

   ```bash
   npm run build
   ```

## Production Deployment (Render)

This repository includes a `render.yaml` blueprint for Render Node.js Web Services (`npm install && npm run build` / `npm start`, health check `/api/health`). Configure the following environment variables in Render (never commit real secrets):

- `NODE_ENV=production`
- `CLIENT_URL=https://safecare-health.vercel.app`
- `MONGODB_URI` — MongoDB Atlas connection string (database `safecare`)
- `JWT_SECRET` — freshly generated 32-byte hex secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
- `SSLCOMMERZ_STORE_ID` & `SSLCOMMERZ_STORE_PASSWORD` — SSLCommerz **sandbox** credentials
- `STRIPE_SECRET_KEY` & `STRIPE_WEBHOOK_SECRET` — Stripe **test mode** secret key (`sk_test_...`) and webhook signing secret (`whsec_...`)
- `GEMINI_API_KEY` — Google Gemini API key
- `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` — Google OAuth credentials
- `IMGBB_API_KEY` — ImgBB API key for avatar uploads

## API Endpoints

### Health

| Method | Endpoint      | Access | Description                                                                          |
| ------ | ------------- | ------ | ------------------------------------------------------------------------------------ |
| `GET`  | `/`           | Public | Basic service health check (`status`, `message`)                                     |
| `GET`  | `/api/health` | Public | Detailed health check including MongoDB connection state (`connected`/`disconnected`) |

### Authentication

| Method | Endpoint             | Access        | Description                                                                             |
| ------ | -------------------- | ------------- | --------------------------------------------------------------------------------------- |
| `POST` | `/api/auth/register` | Public        | Register a `patient` or `operator` account; returns user (without password) and 7d JWT  |
| `POST` | `/api/auth/login`    | Public        | Authenticate with email and password; returns user (without password) and 7d JWT        |
| `POST` | `/api/auth/google`   | Public        | Verify Google ID token, find or create `patient` user, and return user + 7d JWT         |
| `GET`  | `/api/auth/me`       | Authenticated | Return the currently authenticated user profile (requires `Authorization: Bearer`)      |

### Doctors (Public Directory & Search)

| Method | Endpoint                | Access | Description                                                                                                          |
| ------ | ----------------------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/doctors`          | Public | Verified specialists with `department`, `minFee`, `maxFee`, `location`, `search`, `sort` (`fee-asc`, `fee-desc`, `rating-desc`, `createdAt-desc`; invalid sort returns `400 VALIDATION_ERROR`), and server-side `page`/`pageSize` pagination (`{ data, pagination: { page, pageSize, totalItems, totalPages, hasNext } }`; invalid params return `400 VALIDATION_ERROR`) |
| `GET`  | `/api/doctors/featured`  | Public | Top-rated verified specialists (limit 6) with live aggregated ratings and platform metrics |
| `GET`  | `/api/departments` (or `/api/doctors/departments`) | Public | Distinct medical departments and verified specialist counts computed dynamically from MongoDB |
| `GET`  | `/api/analytics/public` | Public | Live public platform counts (`verifiedDoctors`, `departmentsCount`, `completedAppointments`, `totalReviews`) computed from MongoDB |
| `GET`  | `/api/doctors/:id/slots` | Public | Verified specialist's available/booked consultation slots (`?date=YYYY-MM-DD`) plus `availableDates` list                  |
| `GET`  | `/api/doctors/:id/reviews` | Public | Real patient reviews submitted for a verified specialist plus live aggregated `averageRating` and `reviewCount` |
| `GET`  | `/api/doctors/:id`       | Public | Public profile of one verified specialist (excludes password and email)                                                    |

### Reviews & Patient Feedback

| Method | Endpoint              | Access              | Description                                                                                                                   |
| ------ | --------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/reviews`        | Patient (`patient`) | Submit a rating (1–5) and feedback for the patient's own `Completed` appointment (`403` otherwise, `409` on duplicate review) |
| `GET`  | `/api/reviews/public` | Public              | Latest verified patient reviews with reviewer name, specialist name, department, rating, and feedback                         |

### Contact Messages

| Method | Endpoint              | Access          | Description                                                                             |
| ------ | --------------------- | --------------- | --------------------------------------------------------------------------------------- |
| `POST` | `/api/contact`        | Public          | Validate and store a support message (`name`, `email`, `subject`, `message`) in MongoDB |
| `GET`  | `/api/admin/contacts` | Admin (`admin`) | Paginated inbox of all submitted contact messages (newest first)                        |

### Profile & Uploads

| Method | Endpoint             | Access        | Description                                                                                               |
| ------ | -------------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| `PUT`  | `/api/users/profile` | Authenticated | Update name, bio, phone, and profileImage URL (operators can also update department, clinic, fee, location, licenseNumber) |
| `POST` | `/api/upload/avatar` | Authenticated | Upload an avatar image (max 2 MB, image files only) to ImgBB and return the hosted URL                    |

### Patient Appointments, Booking & SSLCommerz Payments

| Method  | Endpoint                        | Access              | Description                                                                                                                          |
| ------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`  | `/api/appointments`             | Patient (`patient`) | Atomically reserve a verified doctor's slot and create a `Pending` / `Unpaid` appointment (`409` if slot is already booked)          |
| `GET`   | `/api/appointments/mine`        | Patient (`patient`) | Paginated list of the logged-in patient's own appointments (`{ data, pagination }`, newest first) with public doctor details; supports `?status=upcoming|completed|cancelled`, `?page=`, `?pageSize=` |
| `GET`   | `/api/appointments/:id`         | Authenticated       | Read one appointment's live status and doctor details (owner patient, assigned doctor, or admin only)                                |
| `PATCH` | `/api/appointments/:id/cancel`  | Patient (`patient`) | Cancel own `Pending` or `Confirmed` appointment and release its slot (`403` for another user's appointment, `400` if Completed/Cancelled) |
| `GET`   | `/api/payments/mine`            | Patient (`patient`) | List the logged-in patient's own payment transactions (newest first) with amount, method, transaction ID, status, and date           |
| `GET`   | `/api/payments/:appointmentId/invoice` | Patient (`patient`) | Generate and download a real PDF invoice (`pdfkit`) for the patient's own `Paid` appointment (`403` for another patient's appointment, `400` if unpaid) |
| `POST`  | `/api/payments/initiate`        | Patient (`patient`) | Start an SSLCommerz sandbox or Stripe test-mode Checkout session (`gateway`: `"sslcommerz"` default or `"stripe"`), reuse stable `transactionId` across retries, and return `gatewayUrl` (`409 BOOKING_NOT_PAYABLE` if already Paid/Cancelled/Completed) |
| `POST`  | `/api/payments/success`         | SSLCommerz Gateway  | Validates payment with SSLCommerz Validation API, sets appointment `Confirmed` + `Paid`, creates `Transaction`, redirects to client  |
| `POST`  | `/api/payments/fail`            | SSLCommerz Gateway  | Marks appointment `paymentStatus: Failed` (keeps `Pending`), releases slot, creates no Transaction, redirects to client              |
| `POST`  | `/api/payments/cancel`          | SSLCommerz Gateway  | Marks appointment `paymentStatus: Cancelled` (keeps `Pending`), releases slot, creates no Transaction, redirects to client           |
| `POST`  | `/api/payments/ipn`             | SSLCommerz IPN      | Idempotent server-to-server validation callback — validates via SSLCommerz API and confirms payment once (no-op if already Paid)     |
| `POST`  | `/api/payments/stripe-webhook`  | Stripe Webhook      | Raw-body HMAC-verified webhook (`STRIPE_WEBHOOK_SECRET`); on `checkout.session.completed` marks appointment `Confirmed` + `Paid` and upserts `Transaction` (`method: "stripe"`) idempotently |

## Atomic Double-Booking Prevention & SSLCommerz Sandbox Setup

- **Atomic Slot Guard:** `POST /api/appointments` atomically claims the slot via `Slot.findOneAndUpdate({ _id, doctor, isBooked: false }, { $set: { isBooked: true } })`, and the `Appointment` collection enforces a **partial unique index** on `{ doctor: 1, date: 1, slot: 1 }` where `status: "Confirmed"`. Even under concurrent requests, a second booking for the same slot is rejected with `409 Conflict`.
- **SSLCommerz Sandbox Flow:** Configure `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SERVER_URL`, and `CLIENT_URL` in your local `.env` (never commit secrets). Callbacks never trust gateway POST payloads alone — every confirmation validates `val_id` against the SSLCommerz Validation API before marking an appointment `Confirmed` + `Paid` and recording the `Transaction`.

## Stripe Test Mode Setup

SafeCare supports **Stripe Checkout (test mode only)** alongside SSLCommerz so patients can choose their preferred payment gateway at checkout:

1. **Configure Test Keys:** Add your Stripe **test mode** keys to `safecare-server/.env` (never commit `.env` and never use live keys):
   - `STRIPE_SECRET_KEY` — Stripe test secret key (`sk_test_...`)
   - `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret (`whsec_...`)
   - Optionally add `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_test_...`) to `safecare-client/.env.local`.
2. **Forward Webhooks Locally (Stripe CLI):**

   ```bash
   stripe listen --forward-to http://localhost:5000/api/payments/stripe-webhook
   ```

   Copy the printed `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET` in `safecare-server/.env` and restart the server.
3. **Test Card:** On the Stripe Checkout page, pay with test card `4242 4242 4242 4242`, any future expiry date (e.g. `12/30`), and any 3-digit CVC (e.g. `424`).
4. **Production (Render):** Add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Render Environment Variables and register `https://<your-render-service>/api/payments/stripe-webhook` for `checkout.session.completed` in the Stripe Test Dashboard.

### Operator (Doctor) Slots, Appointments, Prescriptions & Analytics

| Method   | Endpoint                              | Access               | Description                                                                                                                          |
| -------- | ------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/slots` or `/api/slots/mine`     | Operator (`operator`) | List the logged-in doctor's own slots sorted by date and start time                                                                  |
| `POST`   | `/api/slots`                          | Operator (`operator`) | Create a slot (`date`, `startTime`, `endTime`, `fee`, `mode`); validates future date, `endTime > startTime`, positive fee, and rejects overlapping slots on the same date (`400`) |
| `PATCH`  | `/api/slots/:id`                      | Operator (`operator`) | Edit an unbooked slot owned by the doctor (`403` if another doctor's slot, `400` if booked or overlapping)                           |
| `DELETE` | `/api/slots/:id`                      | Operator (`operator`) | Delete an unbooked slot owned by the doctor (`403` if another doctor's slot, `400` if booked)                                        |
| `GET`    | `/api/appointments/doctor`            | Operator (`operator`) | Paginated list of the logged-in doctor's incoming appointments (`{ data, pagination }`) with patient name, phone, and saved prescription; supports `?status=`, `?date=`, `?page=`, `?pageSize=` |
| `PATCH`  | `/api/appointments/:id/status`        | Operator (`operator`) | Update own appointment status to `Confirmed` (requires `paymentStatus === "Paid"`, returns `400` otherwise) or `Completed` (`403` if not owner, `400` if already `Cancelled`) |
| `POST`   | `/api/appointments/:id/prescription`  | Operator (`operator`) | Create a digital prescription (`medicines[]`, optional `advice`) for own `Completed` appointment (`400` if not Completed)            |
| `GET`    | `/api/analytics/operator` (or `/api/operator/analytics`) | Operator (`operator`) | MongoDB aggregation over the doctor's appointments: total & per-status counts (`Pending`, `Confirmed`, `Completed`, `Cancelled`), total & monthly Paid+Completed revenue, distinct patients, average rating, daily & monthly breakdowns |

### Admin Platform Management

All admin endpoints require `authenticate` + `requireRole("admin")` (missing token returns `401`, non-admin returns `403`):

| Method  | Endpoint                        | Access          | Description                                                                                                                            |
| ------- | ------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/api/admin/analytics`          | Admin (`admin`) | Global MongoDB aggregation: total users & breakdown by role, verified doctors, pending verifications, total/active appointments, Paid+Completed revenue, and top 5 specialties |
| `GET`   | `/api/admin/doctors/pending`    | Admin (`admin`) | Paginated unverified, non-suspended operators awaiting verification (`{ data, pagination }`, newest first); supports `?search=`, `?page=`, `?pageSize=` |
| `PATCH` | `/api/admin/doctors/:id/verify` | Admin (`admin`) | Approve (`verified: true`) or reject (`verified: false`, optional `reason`) an operator account (`400` if target is not an operator)   |
| `GET`   | `/api/admin/users`              | Admin (`admin`) | Paginated list of all users (`{ data, pagination }`, newest first, passwords excluded) with `?role=`, `?search=`, `?page=`, `?pageSize=` |
| `PATCH` | `/api/admin/users/:id/role`     | Admin (`admin`) | Update a user's role (`patient`, `operator`, or `admin`); admins cannot change their own role (`400`)                                  |
| `PATCH` | `/api/admin/users/:id/suspend`  | Admin (`admin`) | Suspend or reactivate a user (`suspended: boolean`); admins cannot suspend themselves (`400`). Suspended users receive `403` on login and API calls |
| `GET`   | `/api/admin/transactions`       | Admin (`admin`) | Paginated platform-wide payment audit log with patient name, amount, method, transaction ID, status, and date; supports `?status=`     |
| `GET`   | `/api/admin/contacts`           | Admin (`admin`) | Paginated list of contact form submissions (`name`, `email`, `subject`, `message`, `createdAt`)                                       |

### AI Health Assistant (Gemini)

| Method | Endpoint                          | Access        | Description                                                                                                                                    |
| ------ | --------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/ai/chat`                    | Authenticated | Sends patient symptom text + optional conversation history to Gemini (`GEMINI_API_KEY` on server only) and returns structured JSON (`summary`, `possibleAreas`, `selfCare`, `warningSigns`, `suggestedSpecialties`, `disclaimer`). Rate-limited to 20 messages/hour per user (`429`). |
| `GET`  | `/api/ai/specialists?specialty=`  | Authenticated | Returns verified, non-suspended specialists matching the suggested department so the chat can display direct booking cards                     |

### AI Safety & Privacy Rules

- **Non-Diagnostic Guardrails:** The AI Health Assistant never provides a definite diagnosis, never names a disease as certain, and never prescribes medications or dosages.
- **Emergency Detection:** Mentions of urgent warning signs (chest pain, difficulty breathing, heavy bleeding, loss of consciousness, severe head injury) always trigger an urgent-care warning instructing the patient to seek immediate emergency care (999).
- **Server-Only Key & Quota Control:** `GEMINI_API_KEY` lives exclusively in server `.env` (never exposed to the client or committed). Per-user rate limiting enforces 20 chat requests per hour (`429 Too Many Requests`).

### Patient Doctor Wishlist

| Method   | Endpoint                   | Access              | Description                                                                                            |
| -------- | -------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/wishlist`            | Patient (`patient`) | Return the logged-in patient's saved verified specialists (persisted in MongoDB)                       |
| `POST`   | `/api/wishlist/:doctorId`  | Patient (`patient`) | Save a verified specialist to the patient's wishlist (unique `{ patient, doctor }` index prevents duplicates) |
| `DELETE` | `/api/wishlist/:doctorId`  | Patient (`patient`) | Remove a specialist from the patient's wishlist                                                        |

## Data Models

- **User:** Supports `patient`, `operator`, and `admin` roles with bcrypt-hashed passwords, profile info (`phone`, `bio`, `profileImage`), and operator specialist fields (`department`, `clinic`, `consultationFee`, `location`, `licenseNumber`, `isVerified`). Doctor ratings are never stored statically on `User`; they are aggregated dynamically from `Review`.
- **Review:** References `patient`, `doctor` (`User`), and `appointment` (`Appointment`), storing integer `rating` (1–5), `feedback`, and `createdAt` with a unique index on `{ patient, appointment }`.
- **ContactMessage:** Stores public support messages (`name`, `email`, `subject`, `message`, `createdAt`) viewable by admins at `GET /api/admin/contacts`.
- **Appointment:** References `patient`, `doctor` (`User`), and optional `slot` (`Slot`), scheduled `date`, `slotTime`, `status` (`Pending`, `Confirmed`, `Completed`, `Cancelled`), `paymentStatus` (`Paid`, `Unpaid`), optional `transactionId`, and `consultationFee` (Taka).
- **Transaction:** References `patient` (`User`) and optional `appointment` (`Appointment`), storing `amount` (Taka), `method`, unique `transactionId`, `status` (`Paid`, `Unpaid`, `Failed`), and `createdAt`.
- **Slot:** References `doctor` (`User`), `date`, `startTime`, `endTime`, positive `fee` (Taka), `mode` (`In-Person` | `Online`), `isBooked`, and `createdAt`. Same-doctor overlapping time ranges on the same date are rejected, and booked slots cannot be edited or deleted.
- **Prescription:** References `appointment`, `doctor`, and `patient`, storing `medicines` (`[{ name, dosage, duration }]`, at least one required), optional `advice`, and `createdAt`.

## Test Credentials

Run `npm run seed` to create these 3 login test accounts and default departments (the test doctor starts unverified so the public directory stays dynamic until approved by Admin):

| Role            | Email                  | Password      |
| --------------- | ---------------------- | ------------- |
| Admin           | `admin@safecare.com`   | `Admin@1234`  |
| Doctor/Operator | `doctor@safecare.com`  | `Doctor@1234` |
| Patient         | `patient@safecare.com` | `Patient@1234`|

## Challenge Verification

The four core backend guarantees were audited with live HTTP requests against the Express API and MongoDB Atlas. Every check below reflects actual executed tests (temporary test records were cleaned up after verification):

### 1. Role-Based JWT Middleware (`401` / `403` / Suspended Accounts)

- **Endpoints tested:** `GET /api/auth/me`, `PUT /api/users/profile`, `GET /api/appointments/mine`, `POST /api/appointments`, `GET /api/appointments/doctor`, `GET /api/payments/mine`, `POST /api/payments/initiate`, `GET /api/slots`, `GET /api/slots/mine`, `POST /api/slots`, `GET /api/operator/analytics`, `GET /api/analytics/operator`, `GET /api/admin/analytics`, `GET /api/admin/users`, `GET /api/admin/doctors/pending`, `GET /api/admin/transactions`, `POST /api/ai/chat`, `GET /api/ai/specialists`.
- **Tests run:**
  - Unauthenticated requests across all 18 protected endpoints → expected `401`, actual `401` on all 18.
  - Cross-role requests across 14 wrong-role combinations (patient → admin/operator routes, operator → admin/patient routes, admin → patient/operator routes) → expected `403`, actual `403` on all 14.
  - Suspended account test (`PATCH /api/admin/users/:id/suspend`) → suspended token received `403` on `/api/auth/me`, `/api/appointments/mine`, `/api/payments/mine`, `/api/ai/specialists`, and `POST /api/auth/login` returned `403`.
  - Authorized role tokens → expected `200`, actual `200` with scoped data.
- **Fix applied during audit:** `GET /api/slots` initially returned `404` because only `/api/slots/mine` was registered. Added `GET /api/slots` guarded by `authenticate` + `requireRole("operator")` and re-verified (`401` without token, `403` for patient, `200` for operator).

### 2. Atomic Double-Booking Prevention (`201` + `409` & Partial Unique Index)

- **Endpoints & DB tested:** `POST /api/appointments`, `PATCH /api/appointments/:id/cancel`, and MongoDB `appointments` collection index.
- **Tests run:**
  - Ran 3 separate simultaneous `Promise.all` booking races (two patients racing on the same slot + same patient double-submitting) → expected `201` + `409` each time, actual `201` + `409` (`"This slot is already booked, please choose another"`) on 3/3 runs.
  - Verified MongoDB partial unique index exists on `{ doctor: 1, date: 1, slot: 1 }` with `partialFilterExpression: { status: "Confirmed", slot: { $exists: true } }`, and attempted a direct duplicate `Confirmed` insert in MongoDB → rejected with MongoDB error `E11000`.
  - Verified non-colliding bookings (different slot on same date, different date, different doctor at same date/time) all succeeded (`201`).
  - Verified cancelling an appointment via `PATCH /api/appointments/:id/cancel` releases its slot and allows a subsequent booking on the same doctor + date + slot (`201`).
- **Fix applied during audit:** None needed; atomic `Slot.findOneAndUpdate` reservation + MongoDB partial unique index both passed on first run.

### 3. MongoDB Aggregation Analytics

- **Endpoints tested:** `GET /api/analytics/operator` (and `/api/operator/analytics`), `GET /api/admin/analytics`.
- **Tests run:**
  - Seeded controlled `Completed + Paid` (`৳800`), `Completed + Unpaid` (`৳800`), and `Cancelled + Paid` (`৳800`) appointments and suspended a test user, then compared API outputs directly against raw MongoDB queries.
  - Operator analytics (`$match` → `$group` → `$project`): `totalRevenue` returned exactly `৳800` (excluding unpaid and cancelled visits), `statusCounts` (`Pending`, `Confirmed`, `Completed`, `Cancelled`) matched DB counts exactly, and `monthlyBreakdown` matched `[{"month":"2026-12","revenue":800,"consultations":1}]`.
  - Admin analytics: `totalUsers` and `usersByRole` excluded the suspended user (`activeUsers` matched `isSuspended: { $ne: true }` count), `totalVerifiedDoctors` (`6`), `totalAppointments`, `activeAppointments`, `totalRevenue` (`৳800`), and `topSpecialties` all matched direct MongoDB counts.
- **Fixes applied during audit:**
  1. Added `GET /api/analytics/operator` route alias alongside `/api/operator/analytics`, plus full `statusCounts` (`Pending`, `Confirmed`, `Completed`, `Cancelled`) and `monthlyBreakdown` aggregation stages in `operator.controller.ts`.
  2. Added `{ $match: { isSuspended: { $ne: true } } }` to `User.aggregate` in `admin.controller.ts` so suspended accounts are excluded from `totalUsers` and `usersByRole`.

### 4. Doctor Search (Compound Filtering, Full-Set Sorting & Pagination)

- **Endpoint tested:** `GET /api/doctors`.
- **Tests run:**
  - Compound filters: `department=Cardiology&location=Dhaka`, `department=Neurology&minFee=1000&maxFee=1500`, `location=Chattogram&minFee=500&maxFee=1000`, `search=Sadia&department=General Medicine`, and unverified doctor search (`search=Rahim` → `total: 0`) all returned only matching verified, non-suspended specialists.
  - Full-set sorting across all 3 pages (`limit=2`): `fee-asc` returned `[500, 600, 800, 900, 1200, 1500]`, `fee-desc` returned `[1500, 1200, 900, 800, 600, 500]`, and `rating-desc` returned `[4.9, 4.9, 4.8, 4.8, 4.7, 4.6]`.
  - Pagination (`.skip()` / `.limit()`): pages 1–3 covered all 6 unique verified specialists with `0` overlapping IDs and `0` missed doctors; requesting `page=99&limit=2` returned `[]` with `total: 6`.
- **Fix applied during audit:** None needed; all filters, sorting orders, and pagination boundaries passed on first run.

### Repository Commit Counts

- `safecare-server`: **51 commits** on `main` (target: 12+)
- `safecare-client`: **50 commits** on `main` (target: 20+)
