// server.ts
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var app = express();
var PORT = Number(process.env.PORT) || 3e3;
app.use(express.json());
var staticDir = path.resolve(__dirname, "dist");
if (!fs.existsSync(staticDir) && fs.existsSync(path.resolve(__dirname, "build"))) {
  staticDir = path.resolve(__dirname, "build");
}
app.use(express.static(staticDir));
app.get("/healthz", (req, res) => {
  res.status(200).send("OK");
});
app.get("*", (req, res) => {
  const indexPath = path.join(staticDir, "index.html");
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send("Not Found");
  }
});
app.listen(PORT, "0.0.0.0", () => {
  console.log(`\u2713 Production server listening on http://0.0.0.0:${PORT}`);
});
