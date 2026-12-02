import express, { type Express } from "express";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.use(express.json({ limit: "64kb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api", (req, res, next) => {
  // Ignore validators left by a previous deployment so clients always receive
  // fresh JSON, even when an old ETag would otherwise produce a 304 response.
  delete req.headers["if-none-match"];
  delete req.headers["if-modified-since"];
  res.setHeader(
    "Cache-Control",
    "private, no-store, no-cache, max-age=0, must-revalidate",
  );
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

app.use("/api", router);

// Railway uses one Node service for both the generated API and built admin web app.
// In Replit the web artifact remains separately served through its managed workflow.
if (process.env.NODE_ENV === "production") {
  const publicDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../instashop-finance/dist/public",
  );
  const indexPath = path.join(publicDir, "index.html");
  if (existsSync(indexPath)) {
    const lockGuardApkPath = path.join(publicDir, "LockGuardAgent.apk");
    app.get("/LockGuardAgent.apk", (_req, res, next) => {
      if (!existsSync(lockGuardApkPath)) {
        res.status(404).type("text/plain").send("LockGuardAgent.apk is not available yet.");
        return;
      }

      res.setHeader("Content-Type", "application/vnd.android.package-archive");
      res.setHeader("Cache-Control", "no-store");
      res.download(lockGuardApkPath, "LockGuardAgent.apk", (error) => {
        if (error) next(error);
      });
    });
    app.use(express.static(publicDir, { index: false, maxAge: "1h" }));
    app.get("/{*splat}", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      res.sendFile(indexPath);
    });
  }
}

export default app;
