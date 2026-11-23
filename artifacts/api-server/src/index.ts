import app from "./app";
import { logger } from "./lib/logger";
import { startDeviceEnforcementScheduler } from "./lib/deviceEnforcement";
import { startReminderDeliveryScheduler } from "./lib/reminderDelivery";
import { syncAndroidAgentReleaseSettings } from "./lib/androidAgentRelease";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

void syncAndroidAgentReleaseSettings()
  .then(() => {
    app.listen(port, (err) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }

      logger.info({ port }, "Server listening");
      startDeviceEnforcementScheduler();
      startReminderDeliveryScheduler();
    });
  })
  .catch((err: unknown) => {
    logger.error({ err }, "Could not synchronize Android agent release settings");
    process.exit(1);
  });
