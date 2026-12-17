# SafeCare Server

SafeCare Server is the backend API for SafeCare, a telehealth and specialist care booking platform connecting patients, doctors, and administrators. It provides a modular Express.js and TypeScript architecture backed by MongoDB Atlas, featuring JWT authentication, Google OAuth verification, and role-based access control.

## Live URL

- **Production API:** `TBD (Deployment pending)`
- **Production Client:** `TBD (Deployment pending)`

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express.js
- **Language:** TypeScript (strict mode)
- **Database:** MongoDB Atlas with Mongoose
- **Authentication:** JSON Web Tokens (`jsonwebtoken`), `bcryptjs`, `google-auth-library`
- **Middleware:** CORS, dotenv, JWT auth & role-based access control

## Project Structure

```text
src/
├── config/         # Environment configuration and database connection
├── controllers/    # Route handler logic (health, auth)
├── middleware/     # JWT authentication and role-based access middleware
├── models/         # Mongoose schemas and models (User)
├── routes/         # API route definitions
├── scripts/        # Database seed scripts
├── types/          # Express TypeScript type extensions
├── utils/          # JWT signing/verification and input validation helpers
├── app.ts          # Express app setup and middleware wiring
└── server.ts       # Server bootstrap and startup entry point
```

## Authentication & Role Middleware

- **JWT Authentication (`authenticate`):** Reads the `Authorization: Bearer <token>` header, verifies the 7-day JWT signed with `JWT_SECRET`, loads the corresponding user from MongoDB (excluding the password hash), and attaches it to `req.user`. Missing or invalid tokens return `401 Unauthorized`.
- **Role-Based Access Control (`requireRole(...roles)`):** Runs after `authenticate` and restricts access to the specified roles (`patient`, `operator`, `admin`). Unauthorized roles receive `403 Forbidden`.
- **Self-Registration Policy:** Public registration only allows `patient` and `operator` (Doctor/Clinic) roles; requests attempting to register as `admin` are rejected with `400 Bad Request`.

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

2. Create a local `.env` file based on `.env.example` and configure `MONGODB_URI`, `JWT_SECRET`, and (optionally) `GOOGLE_CLIENT_ID`:

   ```bash
   cp .env.example .env
   ```

3. Seed the default test accounts (creates accounts only if they do not already exist):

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

## Test Credentials

Run `npm run seed` to create these default accounts in MongoDB Atlas:

| Role            | Email                  | Password      |
| --------------- | ---------------------- | ------------- |
| Admin           | `admin@safecare.com`   | `Admin@1234`  |
| Doctor/Operator | `doctor@safecare.com`  | `Doctor@1234` |
| Patient         | `patient@safecare.com` | `Patient@1234`|
