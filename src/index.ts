import { env } from "./config/env.js";
import { initializeSchema } from "./db/schema.js";
import { createApp } from "./app.js";
import { WorkerService } from "./services/worker-service.js";

initializeSchema();

const app = createApp();
const worker = new WorkerService();

const server = app.listen(env.PORT, env.HOST, () => {
  worker.start();
  console.log(`${env.APP_NAME} listening on http://${env.HOST}:${env.PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    worker.stop();
    server.close(() => {
      process.exit(0);
    });
  });
}
