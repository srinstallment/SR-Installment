import express, { type Express } from "express";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import { existsSync } from "node:fs";
import path from "node:path";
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

app.use("/api", router);

// Railway uses one Node service for both the generated API and built admin web app.
// In Replit the web artifact remains separately served through its managed workflow.
if (process.env.NODE_ENV === "production") {
  const publicDir = path.resolve(
    process.cwd(),
    "artifacts/instashop-finance/dist/public",
  );
  const indexPath = path.join(publicDir, "index.html");
  if (existsSync(indexPath)) {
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
