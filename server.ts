import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApiRouter } from "./server/api-routes.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "dist");
const port = Number(process.env.PORT ?? 3000);

const app = express();
app.set("trust proxy", true);
app.use("/api", createApiRouter());
app.use(express.static(distDir));

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`BY MONTA server listening on http://0.0.0.0:${port}`);
});
