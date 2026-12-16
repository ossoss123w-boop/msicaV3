import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApiRouter } from "./server/api-routes.ts";
import {
  SECURITY_RESPONSE_HEADERS,
  buildRobotsTxt,
  buildSitemapXml,
  shouldRedirectToHttps,
} from "./server/security.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "dist");
const port = Number(process.env.PORT ?? 3000);

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");

app.use((req, res, next) => {
  const redirectTarget = shouldRedirectToHttps(
    `${req.protocol}://${req.get("host") ?? "localhost"}${req.originalUrl}`,
    {
      forwardedProto: req.get("x-forwarded-proto"),
      host: req.get("host"),
    },
  );
  if (redirectTarget) {
    res.redirect(301, redirectTarget);
    return;
  }

  for (const [k, v] of Object.entries(SECURITY_RESPONSE_HEADERS)) {
    res.setHeader(k, v);
  }
  if (req.secure || req.get("x-forwarded-proto") === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

app.get("/robots.txt", (req, res) => {
  const origin = `${req.secure || req.get("x-forwarded-proto") === "https" ? "https" : req.protocol}://${req.get("host") ?? "localhost"}`;
  res.type("text/plain; charset=utf-8").send(buildRobotsTxt(origin));
});

app.get("/sitemap.xml", (req, res) => {
  const origin = `${req.secure || req.get("x-forwarded-proto") === "https" ? "https" : req.protocol}://${req.get("host") ?? "localhost"}`;
  res.type("application/xml; charset=utf-8").send(buildSitemapXml(origin));
});

app.use("/api", createApiRouter());
app.use(express.static(distDir));

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`BY MONTA server listening on http://0.0.0.0:${port}`);
});
