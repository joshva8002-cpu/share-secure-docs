const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PORT = process.env.PORT || 3000;

ensureDataStore();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/public/"))) {
    return serveStatic(url.pathname === "/" ? "/index.html" : url.pathname.replace("/public", ""), res);
  }

  if (req.method === "GET" && url.pathname === "/api/documents") {
    const db = getDb();
    return sendJson(res, 200, {
      documents: db.documents.map(toSafeDocument),
      requests: db.requests
    });
  }

  if (req.method === "GET" && url.pathname === "/api/access-status") {
    const documentId = url.searchParams.get("documentId");
    const email = (url.searchParams.get("email") || "").trim().toLowerCase();
    const db = getDb();
    const request = db.requests.find(
      (item) => item.documentId === documentId && item.email.toLowerCase() === email
    );
    return sendJson(res, 200, { status: request?.status || "none" });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/documents/")) {
    const id = url.pathname.split("/")[3];
    const action = url.pathname.split("/")[4];
    const doc = getDb().documents.find((item) => item.id === id);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    if (action === "content") {
      const email = (url.searchParams.get("email") || "").trim().toLowerCase();
      if (doc.accessType === "restricted" && !hasApprovedAccess(getDb(), id, email)) {
        return sendJson(res, 403, { error: "Approved access is required to view this document" });
      }

      return sendJson(res, 200, {
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        preview: buildPreview(doc)
      });
    }

    return sendJson(res, 200, toSafeDocument(doc));
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/download/")) {
    const id = url.pathname.split("/")[3];
    const password = url.searchParams.get("password") || "";
    const email = (url.searchParams.get("email") || "").trim().toLowerCase();
    const doc = getDb().documents.find((item) => item.id === id);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    if (doc.accessType === "restricted" && !hasApprovedAccess(getDb(), id, email)) {
      return sendJson(res, 403, { error: "Approved access is required before downloading" });
    }

    if (doc.passwordHash && hashValue(password) !== doc.passwordHash) {
      return sendJson(res, 403, { error: "Invalid download password" });
    }

    const buffer = Buffer.from(doc.fileContent, "base64");
    res.writeHead(200, {
      "Content-Type": doc.mimeType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${sanitizeFileName(doc.fileName || `${doc.title}.txt`)}"`
    });
    return res.end(buffer);
  }

  if (req.method === "POST" && url.pathname === "/api/documents") {
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const id = crypto.randomUUID();
    const document = {
      id,
      title: body.title?.trim() || "Untitled Document",
      description: body.description?.trim() || "",
      accessType: body.accessType === "restricted" ? "restricted" : "anyone",
      downloadMode: body.downloadMode === "with-password" ? "with-password" : "without-password",
      fileName: body.fileName?.trim() || "document.txt",
      mimeType: body.mimeType?.trim() || "text/plain",
      fileContent: body.fileContent || "",
      createdAt: new Date().toISOString(),
      passwordHash: body.downloadMode === "with-password" && body.password ? hashValue(body.password) : ""
    };

    if (!document.fileContent) {
      return sendJson(res, 400, { error: "Document content is required" });
    }

    const db = getDb();
    db.documents.unshift(document);
    saveDb(db);

    return sendJson(res, 201, {
      id,
      shareLink: `${getBaseUrl(req)}/?doc=${id}`,
      document
    });
  }

  if (req.method === "POST" && url.pathname === "/api/requests") {
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    if (!body.documentId || !body.email) {
      return sendJson(res, 400, { error: "Document id and email are required" });
    }

    const db = getDb();
    const doc = db.documents.find((item) => item.id === body.documentId);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    const normalizedEmail = body.email.trim().toLowerCase();
    const existingRequest = db.requests.find(
      (item) => item.documentId === body.documentId && item.email.toLowerCase() === normalizedEmail
    );

    if (existingRequest) {
      if (existingRequest.status === "approved") {
        return sendJson(res, 200, { message: "Access already approved for this email" });
      }

      if (existingRequest.status === "pending") {
        return sendJson(res, 200, { message: "Access request is already pending owner approval" });
      }

      existingRequest.status = "pending";
      existingRequest.createdAt = new Date().toISOString();
      saveDb(db);
      return sendJson(res, 200, { message: "Access request resubmitted to owner" });
    }

    db.requests.unshift({
      id: crypto.randomUUID(),
      documentId: body.documentId,
      documentTitle: doc.title,
      email: normalizedEmail,
      status: "pending",
      createdAt: new Date().toISOString()
    });
    saveDb(db);

    return sendJson(res, 201, { message: "Access request submitted to owner" });
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/requests/")) {
    const id = url.pathname.split("/")[3];
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const db = getDb();
    const request = db.requests.find((item) => item.id === id);
    if (!request) {
      return sendJson(res, 404, { error: "Request not found" });
    }

    request.status = body.status === "approved" ? "approved" : "rejected";
    saveDb(db);
    return sendJson(res, 200, { message: "Request updated", request });
  }

  sendJson(res, 404, { error: "Route not found" });
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});

function ensureDataStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DB_PATH)) {
    saveDb({ documents: [], requests: [] });
  }

  if (!fs.existsSync(PUBLIC_DIR)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  }
}

function getDb() {
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
}

function saveDb(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

function hashValue(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sanitizeFileName(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function hasApprovedAccess(db, documentId, email) {
  if (!email) {
    return false;
  }

  return db.requests.some(
    (item) =>
      item.documentId === documentId &&
      item.email.toLowerCase() === email &&
      item.status === "approved"
  );
}

function buildPreview(doc) {
  const mimeType = doc.mimeType || "application/octet-stream";

  if (mimeType.startsWith("text/") || mimeType === "application/json") {
    return {
      kind: "text",
      content: Buffer.from(doc.fileContent, "base64").toString("utf8")
    };
  }

  if (mimeType.startsWith("image/")) {
    return {
      kind: "image",
      dataUrl: `data:${mimeType};base64,${doc.fileContent}`
    };
  }

  if (mimeType === "application/pdf") {
    return {
      kind: "pdf",
      dataUrl: `data:${mimeType};base64,${doc.fileContent}`
    };
  }

  return {
    kind: "unsupported",
    message: "Preview is not available for this file type, but download is supported."
  };
}

function toSafeDocument(doc) {
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    accessType: doc.accessType,
    downloadMode: doc.downloadMode,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    createdAt: doc.createdAt,
    hasPassword: Boolean(doc.passwordHash)
  };
}

function serveStatic(filePath, res) {
  const cleanPath = filePath === "/" ? "/index.html" : filePath;
  const fullPath = path.join(PUBLIC_DIR, cleanPath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    return sendJson(res, 404, { error: "File not found" });
  }

  const ext = path.extname(fullPath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8"
  };

  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  res.end(fs.readFileSync(fullPath));
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function getBaseUrl(req) {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const protocol = forwardedProto || (req.socket.encrypted ? "https" : "http");
  return `${protocol}://${req.headers.host}`;
}

function readBody(req, res) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 10 * 1024 * 1024) {
        sendJson(res, 413, { error: "Payload too large" });
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        sendJson(res, 400, { error: "Invalid JSON body" });
        resolve(null);
      }
    });
  });
}
