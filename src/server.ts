import app from "./app";
import { connectDatabase } from "./config/db";
import { env } from "./config/env";
import { releaseExpiredHolds } from "./services/hold-expiry.service";

const HOLD_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

const runHoldSweep = async (): Promise<void> => {
  try {
    const { releasedAppointments, releasedSlots } = await releaseExpiredHolds();
    if (releasedAppointments > 0 || releasedSlots > 0) {
      console.log(
        `[SafeCare] Released ${releasedAppointments} expired pending hold(s) and freed ${releasedSlots} slot(s).`
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[SafeCare] Expired hold sweep failed: ${message}`);
  }
};

const startServer = async (): Promise<void> => {
  await connectDatabase();
  await runHoldSweep();

  setInterval(() => {
    void runHoldSweep();
  }, HOLD_CLEANUP_INTERVAL_MS).unref();

  app.listen(env.port, () => {
    console.log(
      `[SafeCare] Server running on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });
};

void startServer();
