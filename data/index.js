// Generic key/value data API backed by Azure Cosmos DB.
// One backend, many apps: every app gets its own partition (the {app} in the URL).
//
//   GET    /api/data/{app}          -> { items: [{ key, value, updatedAt }] }  (everything for that app)
//   GET    /api/data/{app}/{key}    -> { key, value, updatedAt }  or 404
//   PUT    /api/data/{app}/{key}    body { value, updatedAt }  -> saved record
//   DELETE /api/data/{app}/{key}    -> 204
//
// Every request must send the header  x-api-key: <APP_SECRET>.
//
// App settings (Azure portal -> Function App -> Environment variables):
//   COSMOS_URI        Cosmos DB account URI   (already used by budget-api)
//   COSMOS_KEY        Cosmos DB primary key   (already used by budget-api)
//   APP_SECRET        any long random string; the same value goes into the app's Settings -> Cloud sync
//   COSMOS_DATABASE   optional, default "my-apps-db"
//   COSMOS_CONTAINER  optional, default "appdata" (created automatically, partition key /app)
//   ALLOWED_ORIGINS   optional, comma-separated list of web origins allowed to call the API (default "*")

const crypto = require("crypto");

const DATABASE_ID = process.env.COSMOS_DATABASE || "my-apps-db";
const CONTAINER_ID = process.env.COSMOS_CONTAINER || "appdata";
const APP_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MAX_BODY_BYTES = 1900 * 1024; // Cosmos items are limited to 2 MB

let containerPromise = null;

function getContainer() {
  if (!containerPromise) {
    containerPromise = (async () => {
      const { CosmosClient } = require("@azure/cosmos");
      const client = new CosmosClient({ endpoint: process.env.COSMOS_URI, key: process.env.COSMOS_KEY });
      const { database } = await client.databases.createIfNotExists({ id: DATABASE_ID });
      const { container } = await database.containers.createIfNotExists({
        id: CONTAINER_ID,
        partitionKey: { paths: ["/app"] },
      });
      return container;
    })().catch((err) => {
      containerPromise = null; // retry on the next request
      throw err;
    });
  }
  return containerPromise;
}

function corsHeaders(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = (req.headers && req.headers.origin) || "";
  let allowOrigin = "*";
  if (!allowed.includes("*")) allowOrigin = allowed.includes(origin) ? origin : allowed[0] || "null";
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-api-key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function secretMatches(given) {
  const expected = process.env.APP_SECRET || "";
  if (!expected || typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

const toRecord = (doc) => ({ key: doc.id, value: doc.value, updatedAt: doc.updatedAt });

async function handler(context, req) {
  const headers = corsHeaders(req);
  const send = (status, body) => {
    context.res = { status, headers, body: body === undefined ? "" : JSON.stringify(body) };
  };

  const method = (req.method || "").toUpperCase();
  if (method === "OPTIONS") return send(204);

  if (!process.env.APP_SECRET) return send(500, { error: "APP_SECRET is not configured on the server" });
  if (!secretMatches(req.headers && req.headers["x-api-key"])) return send(401, { error: "Wrong or missing access key" });

  const app = String((req.params && req.params.app) || "");
  const key = (req.params && req.params.key) || "";
  if (!APP_RE.test(app)) return send(400, { error: "Invalid app name" });
  if (key && !KEY_RE.test(key)) return send(400, { error: "Invalid key" });

  try {
    const container = await getContainer();

    if (method === "GET" && !key) {
      const { resources } = await container.items
        .query({ query: "SELECT * FROM c WHERE c.app = @app", parameters: [{ name: "@app", value: app }] }, { partitionKey: app })
        .fetchAll();
      return send(200, { items: resources.map(toRecord) });
    }

    if (method === "GET") {
      const { resource } = await container.item(key, app).read();
      if (!resource) return send(404, { error: "Not found" });
      return send(200, toRecord(resource));
    }

    if (method === "PUT" && key) {
      let body = req.body;
      if (typeof body === "string") {
        try { body = JSON.parse(body); } catch (e) { return send(400, { error: "Body must be JSON" }); }
      }
      if (!body || typeof body !== "object" || !("value" in body)) return send(400, { error: "Body must be { value, updatedAt }" });
      const doc = {
        id: key,
        app,
        value: body.value,
        updatedAt: Number.isFinite(body.updatedAt) ? body.updatedAt : Date.now(),
      };
      if (Buffer.byteLength(JSON.stringify(doc)) > MAX_BODY_BYTES) return send(413, { error: "Record too large" });
      const { resource } = await container.items.upsert(doc);
      return send(200, toRecord(resource || doc));
    }

    if (method === "DELETE" && key) {
      try {
        await container.item(key, app).delete();
      } catch (err) {
        if (err.code !== 404) throw err;
      }
      return send(204);
    }

    return send(405, { error: "Method not allowed" });
  } catch (err) {
    if (err && err.code === 404) return send(404, { error: "Not found" });
    context.log && context.log.error && context.log.error(err);
    return send(500, { error: "Server error" });
  }
}

module.exports = handler;
// For tests only: swap in a fake container.
module.exports._setContainer = (c) => { containerPromise = Promise.resolve(c); };
