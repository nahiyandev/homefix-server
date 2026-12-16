# SafeCare Server

SafeCare Server is the backend API for SafeCare, a telehealth and specialist care booking platform connecting patients, doctors, and administrators. It provides a modular Express.js and TypeScript architecture backed by MongoDB Atlas, built for reliable appointment workflows, secure authentication, payments, and intelligent care support.

## Live URL

- **Production API:** `TBD (Deployment pending)`
- **Production Client:** `TBD (Deployment pending)`

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express.js
- **Language:** TypeScript (strict mode)
- **Database:** MongoDB Atlas with Mongoose
- **Middleware:** CORS, dotenv

## Project Structure

```text
src/
├── config/         # Environment configuration and database connection
├── controllers/    # Route handler logic
├── middleware/     # Express middleware (upcoming)
├── models/         # Mongoose schemas and models (upcoming)
├── routes/         # API route definitions
├── app.ts          # Express app setup and middleware wiring
└── server.ts       # Server bootstrap and startup entry point
```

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

2. Create a local `.env` file based on `.env.example` and fill in your `MONGODB_URI`:

   ```bash
   cp .env.example .env
   ```

3. Start the development server (watch mode):

   ```bash
   npm run dev
   ```

4. Build for production:

   ```bash
   npm run build
   ```

## API Endpoints

| Method | Endpoint      | Description                                                                 |
| ------ | ------------- | --------------------------------------------------------------------------- |
| `GET`  | `/`           | Basic service health check (`status`, `message`)                            |
| `GET`  | `/api/health` | Detailed health check including MongoDB connection state (`connected`/`disconnected`) |

## Test Credentials

Test accounts will be added once authentication is implemented:

| Role            | Email | Password |
| --------------- | ----- | -------- |
| Patient         | TBD   | TBD      |
| Doctor/Operator | TBD   | TBD      |
| Admin           | TBD   | TBD      |
