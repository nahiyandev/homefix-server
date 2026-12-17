# SafeCare Server

SafeCare Server is the backend API for SafeCare, a telehealth and specialist care booking platform connecting patients, doctors, and administrators. It provides a modular Express.js and TypeScript architecture backed by MongoDB Atlas, featuring JWT authentication, Google OAuth verification, role-based access control, specialist search APIs, profile management, and ImgBB avatar uploads.

## Live URL

- **Production API:** `TBD (Deployment pending)`
- **Production Client:** `TBD (Deployment pending)`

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
├── models/         # Mongoose schemas and models (User, Appointment, Transaction, Slot, Prescription)
├── routes/         # API route definitions
├── scripts/        # Database seed scripts (test accounts + sample verified doctors)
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

3. Seed the default test accounts and sample verified doctors (idempotent — only creates missing records):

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
| `GET`  | `/api/doctors`          | Public | Verified specialists with `department`, `minFee`, `maxFee`, `location`, `search`, `sort` (`fee-asc`, `fee-desc`, `rating-desc`), and server-side `page`/`limit` pagination + `total` count |
| `GET`  | `/api/doctors/featured`  | Public | Top-rated verified specialists (limit 6) and live platform metrics (`verifiedDoctors`, `departmentsCount`, `totalReviews`) |
| `GET`  | `/api/doctors/:id/slots` | Public | Verified specialist's available/booked consultation slots (`?date=YYYY-MM-DD`) plus `availableDates` list                  |
| `GET`  | `/api/doctors/:id`       | Public | Public profile of one verified specialist (excludes password and email)                                                    |

### Profile & Uploads

| Method | Endpoint             | Access        | Description                                                                                               |
| ------ | -------------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| `PUT`  | `/api/users/profile` | Authenticated | Update name, bio, phone, and profileImage URL (operators can also update department, clinic, fee, location, licenseNumber) |
| `POST` | `/api/upload/avatar` | Authenticated | Upload an avatar image (max 2 MB, image files only) to ImgBB and return the hosted URL                    |

### Patient Appointments, Booking & SSLCommerz Payments

| Method  | Endpoint                        | Access              | Description                                                                                                                          |
| ------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`  | `/api/appointments`             | Patient (`patient`) | Atomically reserve a verified doctor's slot and create a `Pending` / `Unpaid` appointment (`409` if slot is already booked)          |
| `GET`   | `/api/appointments/mine`        | Patient (`patient`) | List the logged-in patient's own appointments (newest first) with public doctor details; supports `?status=upcoming|completed|cancelled` |
| `GET`   | `/api/appointments/:id`         | Authenticated       | Read one appointment's live status and doctor details (owner patient, assigned doctor, or admin only)                                |
| `PATCH` | `/api/appointments/:id/cancel`  | Patient (`patient`) | Cancel own `Pending` or `Confirmed` appointment and release its slot (`403` for another user's appointment, `400` if Completed/Cancelled) |
| `GET`   | `/api/payments/mine`            | Patient (`patient`) | List the logged-in patient's own payment transactions (newest first) with amount, method, transaction ID, status, and date           |
| `POST`  | `/api/payments/initiate`        | Patient (`patient`) | Start an SSLCommerz sandbox session for an unpaid appointment, persist `tran_id`, and return `GatewayPageURL` (`400` if already Paid) |
| `POST`  | `/api/payments/success`         | SSLCommerz Gateway  | Validates payment with SSLCommerz Validation API, sets appointment `Confirmed` + `Paid`, creates `Transaction`, redirects to client  |
| `POST`  | `/api/payments/fail`            | SSLCommerz Gateway  | Marks appointment `paymentStatus: Failed` (keeps `Pending`), releases slot, creates no Transaction, redirects to client              |
| `POST`  | `/api/payments/cancel`          | SSLCommerz Gateway  | Marks appointment `paymentStatus: Cancelled` (keeps `Pending`), releases slot, creates no Transaction, redirects to client           |
| `POST`  | `/api/payments/ipn`             | SSLCommerz IPN      | Idempotent server-to-server validation callback — validates via SSLCommerz API and confirms payment once (no-op if already Paid)     |

## Atomic Double-Booking Prevention & SSLCommerz Sandbox Setup

- **Atomic Slot Guard:** `POST /api/appointments` atomically claims the slot via `Slot.findOneAndUpdate({ _id, doctor, isBooked: false }, { $set: { isBooked: true } })`, and the `Appointment` collection enforces a **partial unique index** on `{ doctor: 1, date: 1, slot: 1 }` where `status: "Confirmed"`. Even under concurrent requests, a second booking for the same slot is rejected with `409 Conflict`.
- **SSLCommerz Sandbox Flow:** Configure `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SERVER_URL`, and `CLIENT_URL` in your local `.env` (never commit secrets). Callbacks never trust gateway POST payloads alone — every confirmation validates `val_id` against the SSLCommerz Validation API before marking an appointment `Confirmed` + `Paid` and recording the `Transaction`.

### Operator (Doctor) Slots, Appointments, Prescriptions & Analytics

| Method   | Endpoint                              | Access               | Description                                                                                                                          |
| -------- | ------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/slots/mine`                     | Operator (`operator`) | List the logged-in doctor's own slots sorted by date and start time                                                                  |
| `POST`   | `/api/slots`                          | Operator (`operator`) | Create a slot (`date`, `startTime`, `endTime`, `fee`, `mode`); validates future date, `endTime > startTime`, positive fee, and rejects overlapping slots on the same date (`400`) |
| `PATCH`  | `/api/slots/:id`                      | Operator (`operator`) | Edit an unbooked slot owned by the doctor (`403` if another doctor's slot, `400` if booked or overlapping)                           |
| `DELETE` | `/api/slots/:id`                      | Operator (`operator`) | Delete an unbooked slot owned by the doctor (`403` if another doctor's slot, `400` if booked)                                        |
| `GET`    | `/api/appointments/doctor`            | Operator (`operator`) | List the logged-in doctor's incoming appointments with patient name, phone, and saved prescription; supports `?status=` and `?date=` |
| `PATCH`  | `/api/appointments/:id/status`        | Operator (`operator`) | Update own appointment status to `Confirmed` or `Completed` (`403` if not owner, `400` if already `Cancelled`)                       |
| `POST`   | `/api/appointments/:id/prescription`  | Operator (`operator`) | Create a digital prescription (`medicines[]`, optional `advice`) for own `Completed` appointment (`400` if not Completed)            |
| `GET`    | `/api/operator/analytics`             | Operator (`operator`) | MongoDB aggregation over the doctor's appointments: total/confirmed/completed counts, total & monthly Paid+Completed revenue, distinct patients, average rating, and daily revenue breakdown |

### Admin Platform Management

All admin endpoints require `authenticate` + `requireRole("admin")` (missing token returns `401`, non-admin returns `403`):

| Method  | Endpoint                        | Access          | Description                                                                                                                            |
| ------- | ------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/api/admin/analytics`          | Admin (`admin`) | Global MongoDB aggregation: total users & breakdown by role, verified doctors, pending verifications, total/active appointments, Paid+Completed revenue, and top 5 specialties |
| `GET`   | `/api/admin/doctors/pending`    | Admin (`admin`) | Unverified, non-suspended operators awaiting verification (newest first); supports `?search=` (name or department)                     |
| `PATCH` | `/api/admin/doctors/:id/verify` | Admin (`admin`) | Approve (`verified: true`) or reject (`verified: false`, optional `reason`) an operator account (`400` if target is not an operator)   |
| `GET`   | `/api/admin/users`              | Admin (`admin`) | Paginated list of all users (newest first, passwords excluded) with `?role=`, `?search=`, `page`, `limit`, and `total`                 |
| `PATCH` | `/api/admin/users/:id/role`     | Admin (`admin`) | Update a user's role (`patient`, `operator`, or `admin`); admins cannot change their own role (`400`)                                  |
| `PATCH` | `/api/admin/users/:id/suspend`  | Admin (`admin`) | Suspend or reactivate a user (`suspended: boolean`); admins cannot suspend themselves (`400`). Suspended users receive `403` on login and API calls |
| `GET`   | `/api/admin/transactions`       | Admin (`admin`) | Paginated platform-wide payment audit log with patient name, amount, method, transaction ID, status, and date; supports `?status=`     |

### AI Health Assistant (Gemini)

| Method | Endpoint                          | Access        | Description                                                                                                                                    |
| ------ | --------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/ai/chat`                    | Authenticated | Sends patient symptom text + optional conversation history to Gemini (`GEMINI_API_KEY` on server only) and returns structured JSON (`summary`, `possibleAreas`, `selfCare`, `warningSigns`, `suggestedSpecialties`, `disclaimer`). Rate-limited to 20 messages/hour per user (`429`). |
| `GET`  | `/api/ai/specialists?specialty=`  | Authenticated | Returns verified, non-suspended specialists matching the suggested department so the chat can display direct booking cards                     |

### AI Safety & Privacy Rules

- **Non-Diagnostic Guardrails:** The AI Health Assistant never provides a definite diagnosis, never names a disease as certain, and never prescribes medications or dosages.
- **Emergency Detection:** Mentions of urgent warning signs (chest pain, difficulty breathing, heavy bleeding, loss of consciousness, severe head injury) always trigger an urgent-care warning instructing the patient to seek immediate emergency care (999).
- **Server-Only Key & Quota Control:** `GEMINI_API_KEY` lives exclusively in server `.env` (never exposed to the client or committed). Per-user rate limiting enforces 20 chat requests per hour (`429 Too Many Requests`).

## Data Models

- **User:** Supports `patient`, `operator`, and `admin` roles with bcrypt-hashed passwords, profile info (`phone`, `bio`, `profileImage`), and operator specialist fields (`department`, `clinic`, `consultationFee`, `location`, `licenseNumber`, `isVerified`, `rating`, `totalReviews`).
- **Appointment:** References `patient`, `doctor` (`User`), and optional `slot` (`Slot`), scheduled `date`, `slotTime`, `status` (`Pending`, `Confirmed`, `Completed`, `Cancelled`), `paymentStatus` (`Paid`, `Unpaid`), optional `transactionId`, and `consultationFee` (Taka).
- **Transaction:** References `patient` (`User`) and optional `appointment` (`Appointment`), storing `amount` (Taka), `method`, unique `transactionId`, `status` (`Paid`, `Unpaid`, `Failed`), and `createdAt`.
- **Slot:** References `doctor` (`User`), `date`, `startTime`, `endTime`, positive `fee` (Taka), `mode` (`In-Person` | `Online`), `isBooked`, and `createdAt`. Same-doctor overlapping time ranges on the same date are rejected, and booked slots cannot be edited or deleted.
- **Prescription:** References `appointment`, `doctor`, and `patient`, storing `medicines` (`[{ name, dosage, duration }]`, at least one required), optional `advice`, and `createdAt`.

## Test Credentials

Run `npm run seed` to create these default accounts (plus 5 additional verified specialist profiles):

| Role            | Email                  | Password      |
| --------------- | ---------------------- | ------------- |
| Admin           | `admin@safecare.com`   | `Admin@1234`  |
| Doctor/Operator | `doctor@safecare.com`  | `Doctor@1234` |
| Patient         | `patient@safecare.com` | `Patient@1234`|
