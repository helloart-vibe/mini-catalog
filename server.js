import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scrapeTerem } from "./src/parser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const dataDir = path.join(__dirname, "data");
const dataFile = path.join(dataDir, "houses.json");
const port = Number(process.env.PORT || 3000);
const intervalHours = Number(process.env.SCRAPE_INTERVAL_HOURS || 24);

let refreshState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  error: null,
};

await mkdir(dataDir, { recursive: true });

async function readCache() {
  if (!existsSync(dataFile)) {
    return {
      updatedAt: null,
      source: "https://www.terem-pro.ru/catalog/",
      count: 0,
      houses: [],
    };
  }

  return JSON.parse(await readFile(dataFile, "utf8"));
}

async function refreshData() {
  if (refreshState.running) return refreshState;

  refreshState = {
    running: true,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };

  try {
    const result = await scrapeTerem({ dataFile });
    refreshState = {
      running: false,
      startedAt: refreshState.startedAt,
      finishedAt: new Date().toISOString(),
      error: null,
      count: result.count,
    };
  } catch (error) {
    refreshState = {
      running: false,
      startedAt: refreshState.startedAt,
      finishedAt: new Date().toISOString(),
      error: error.message,
    };
    console.error("[scrape]", error);
  }

  return refreshState;
}

async function sendJson(res, body, status = 200) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function sendStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(publicDir, requested));

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) throw new Error("Not a file");

    const ext = path.extname(filePath);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".svg": "image/svg+xml",
    };

    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream",
    });
    createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/houses") {
      const cache = await readCache();
      await sendJson(res, {
        ...cache,
        refresh: refreshState,
      });
      return;
    }

    if (url.pathname === "/api/refresh" && req.method === "POST") {
      refreshData();
      await sendJson(res, refreshState, 202);
      return;
    }

    if (url.pathname === "/api/status") {
      await sendJson(res, refreshState);
      return;
    }

    await sendStatic(req, res);
  } catch (error) {
    await sendJson(res, { error: error.message }, 500);
  }
});

server.listen(port, () => {
  console.log(`Terem service: http://localhost:${port}`);
});

if (!existsSync(dataFile)) {
  refreshData();
}

setInterval(refreshData, Math.max(intervalHours, 1) * 60 * 60 * 1000);
