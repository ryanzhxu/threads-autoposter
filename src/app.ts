import path from "node:path";
import express from "express";
import { webRouter } from "./routes/web.js";

export function createApp() {
  const app = express();

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use((req, _res, next) => {
    const cookieHeader = req.headers.cookie ?? "";
    req.cookies = Object.fromEntries(
      cookieHeader
        .split(";")
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [key, ...valueParts] = entry.split("=");
          return [key, decodeURIComponent(valueParts.join("="))];
        })
    );
    next();
  });
  app.use("/static", express.static(path.resolve(process.cwd(), "src/public")));
  app.use(webRouter);

  return app;
}

declare global {
  namespace Express {
    interface Request {
      cookies?: Record<string, string>;
    }
  }
}
