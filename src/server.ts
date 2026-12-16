import app from "./app";
import { connectDatabase } from "./config/db";
import { env } from "./config/env";

const startServer = async (): Promise<void> => {
  await connectDatabase();

  app.listen(env.port, () => {
    console.log(
      `[SafeCare] Server running on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });
};

void startServer();
