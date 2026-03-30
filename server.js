const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
let nodemailer = null;
try {
  nodemailer = require("nodemailer");
} catch {
  nodemailer = null;
}

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PORT = process.env.PORT || 3000;
const SESSION_COOKIE = "docgate_session";
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7;
const MAIL_FROM = process.env.SMTP_FROM || process.env.SMTP_USER || "";

const mailTransport = createMailTransport();

ensureDataStore();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const db = getDb();
  const session = getSessionFromRequest(req, db);
  const currentUser = session ? db.users.find((user) => user.id === session.userId) : null;

  if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/public/"))) {
    return serveStatic(url.pathname === "/" ? "/index.html" : url.pathname.replace("/public", ""), res);
  }

  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    return sendJson(res, 200, { user: currentUser ? toSafeUser(currentUser) : null });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/signup") {
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const role = body.role === "owner" ? "owner" : "visitor";
    const name = (body.name || "").trim();
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!name || !email || !password) {
      return sendJson(res, 400, { error: "Name, email, and password are required." });
    }

    if (!isValidEmail(email)) {
      return sendJson(res, 400, { error: "Enter a valid email address." });
    }

    if (password.length < 6) {
      return sendJson(res, 400, { error: "Password must be at least 6 characters." });
    }

    if (db.users.some((user) => user.email === email)) {
      return sendJson(res, 409, { error: "An account already exists for this email." });
    }

    const user = {
      id: crypto.randomUUID(),
      role,
      name,
      email,
      passwordHash: hashValue(password),
      createdAt: new Date().toISOString()
    };

    db.users.unshift(user);
    const newSession = createSession(db, user.id);
    saveDb(db);
    setSessionCookie(res, newSession.id);
    return sendJson(res, 201, { user: toSafeUser(user) });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";
    const user = db.users.find((item) => item.email === email);

    if (!user || user.passwordHash !== hashValue(password)) {
      return sendJson(res, 401, { error: "Invalid login credentials." });
    }

    const newSession = createSession(db, user.id);
    saveDb(db);
    setSessionCookie(res, newSession.id);
    return sendJson(res, 200, { user: toSafeUser(user) });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    if (session) {
      db.sessions = db.sessions.filter((item) => item.id !== session.id);
      saveDb(db);
    }

    clearSessionCookie(res);
    return sendJson(res, 200, { success: true });
  }

  if (req.method === "GET" && url.pathname === "/api/documents") {
    requireUser(currentUser, res);
    if (!currentUser) {
      return;
    }

    if (currentUser.role !== "owner") {
      return sendJson(res, 200, {
        documents: [],
        requests: []
      });
    }

    const ownerDocuments = db.documents.filter((document) => document.ownerId === currentUser.id);
    const ownerDocumentIds = new Set(ownerDocuments.map((document) => document.id));
    const ownerRequests = db.requests.filter((request) => ownerDocumentIds.has(request.documentId));

    return sendJson(res, 200, {
      documents: ownerDocuments.map(toSafeDocument),
      requests: ownerRequests
    });
  }

  if (req.method === "GET" && url.pathname === "/api/access-status") {
    requireUser(currentUser, res);
    if (!currentUser) {
      return;
    }

    const documentId = url.searchParams.get("documentId");
    const request = db.requests.find(
      (item) => item.documentId === documentId && item.email === currentUser.email
    );
    return sendJson(res, 200, { status: request?.status || "none" });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/documents/")) {
    const id = url.pathname.split("/")[3];
    const action = url.pathname.split("/")[4];
    const doc = db.documents.find((item) => item.id === id);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    if (action === "content") {
      if (!canAccessDocument(db, doc, currentUser)) {
        return sendJson(res, 403, { error: "Login with the correct account and get approval to view this document." });
      }

      return sendJson(res, 200, {
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        preview: buildPreview(doc)
      });
    }

    return sendJson(res, 200, {
      ...toSafeDocument(doc),
      ownerName: doc.ownerName || "Owner"
    });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/download/")) {
    const id = url.pathname.split("/")[3];
    const password = url.searchParams.get("password") || "";
    const doc = db.documents.find((item) => item.id === id);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    if (!canAccessDocument(db, doc, currentUser)) {
      return sendJson(res, 403, { error: "Login with an approved account before downloading." });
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
    requireRole(currentUser, "owner", res);
    if (!currentUser || currentUser.role !== "owner") {
      return;
    }

    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const id = crypto.randomUUID();
    const document = {
      id,
      ownerId: currentUser.id,
      ownerName: currentUser.name,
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

    db.documents.unshift(document);
    saveDb(db);

    return sendJson(res, 201, {
      id,
      shareLink: `${getBaseUrl(req)}/?doc=${id}`,
      document: toSafeDocument(document)
    });
  }

  if (req.method === "POST" && url.pathname === "/api/requests") {
    requireRole(currentUser, "visitor", res);
    if (!currentUser || currentUser.role !== "visitor") {
      return;
    }

    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    if (!body.documentId) {
      return sendJson(res, 400, { error: "Document id is required" });
    }

    const doc = db.documents.find((item) => item.id === body.documentId);
    if (!doc) {
      return sendJson(res, 404, { error: "Document not found" });
    }

    if (doc.ownerId === currentUser.id) {
      return sendJson(res, 400, { error: "Owners do not need to request access to their own document." });
    }

    const normalizedEmail = currentUser.email;
    const existingRequest = db.requests.find(
      (item) => item.documentId === body.documentId && item.email === normalizedEmail
    );

    if (existingRequest) {
      if (existingRequest.status === "approved") {
        return sendJson(res, 200, { message: "Access already approved for your account." });
      }

      if (existingRequest.status === "pending") {
        return sendJson(res, 200, { message: "Access request is already pending owner approval." });
      }

      existingRequest.status = "pending";
      existingRequest.createdAt = new Date().toISOString();
      saveDb(db);
      return sendJson(res, 200, { message: "Access request resubmitted to owner." });
    }

    db.requests.unshift({
      id: crypto.randomUUID(),
      documentId: body.documentId,
      documentTitle: doc.title,
      ownerId: doc.ownerId,
      email: normalizedEmail,
      requesterName: currentUser.name,
      status: "pending",
      createdAt: new Date().toISOString()
    });
    saveDb(db);
    const ownerUser = db.users.find((user) => user.id === doc.ownerId) || null;
    const emailSent = await notifyOwnerAboutAccessRequest({
      ownerUser,
      doc,
      requester: currentUser,
      requestUrl: `${getBaseUrl(req)}/?doc=${doc.id}`
    });

    return sendJson(res, 201, {
      message: emailSent
        ? "Access request submitted to owner and email notification sent."
        : "Access request submitted to owner."
    });
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/requests/")) {
    requireRole(currentUser, "owner", res);
    if (!currentUser || currentUser.role !== "owner") {
      return;
    }

    const id = url.pathname.split("/")[3];
    const body = await readBody(req, res);
    if (!body) {
      return;
    }

    const requestItem = db.requests.find((item) => item.id === id);
    if (!requestItem) {
      return sendJson(res, 404, { error: "Request not found" });
    }

    const doc = db.documents.find((item) => item.id === requestItem.documentId);
    if (!doc || doc.ownerId !== currentUser.id) {
      return sendJson(res, 403, { error: "You can only manage requests for your own documents." });
    }

    requestItem.status = body.status === "approved" ? "approved" : "rejected";
    saveDb(db);
    return sendJson(res, 200, { message: "Request updated", request: requestItem });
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

  if (!fs.existsSync(PUBLIC_DIR)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  }

  if (!fs.existsSync(DB_PATH)) {
    saveDb({ users: [], sessions: [], documents: [], requests: [] });
    return;
  }

  const db = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  let changed = false;

  if (!Array.isArray(db.users)) {
    db.users = [];
    changed = true;
  }

  if (!Array.isArray(db.sessions)) {
    db.sessions = [];
    changed = true;
  }

  if (!Array.isArray(db.documents)) {
    db.documents = [];
    changed = true;
  }

  if (!Array.isArray(db.requests)) {
    db.requests = [];
    changed = true;
  }

  db.documents = db.documents.map((document) => {
    const nextDocument = {
      ownerId: document.ownerId || "",
      ownerName: document.ownerName || "Owner",
      ...document
    };

    if (!document.ownerId || !document.ownerName) {
      changed = true;
    }

    return nextDocument;
  });

  db.requests = db.requests.map((requestItem) => {
    const nextRequest = {
      ownerId: requestItem.ownerId || "",
      requesterName: requestItem.requesterName || "",
      ...requestItem
    };

    if (!requestItem.ownerId || !requestItem.requesterName) {
      changed = true;
    }

    return nextRequest;
  });

  if (changed) {
    saveDb(db);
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
    ownerId: doc.ownerId,
    ownerName: doc.ownerName,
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

function toSafeUser(user) {
  return {
    id: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt
  };
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  return header.split(";").reduce((cookies, item) => {
    const [rawKey, ...rest] = item.trim().split("=");
    if (!rawKey) {
      return cookies;
    }

    cookies[rawKey] = decodeURIComponent(rest.join("="));
    return cookies;
  }, {});
}

function getSessionFromRequest(req, db) {
  const cookies = parseCookies(req);
  const sessionId = cookies[SESSION_COOKIE];
  if (!sessionId) {
    return null;
  }

  const now = Date.now();
  const activeSessions = db.sessions.filter((item) => new Date(item.expiresAt).getTime() > now);
  if (activeSessions.length !== db.sessions.length) {
    db.sessions = activeSessions;
    saveDb(db);
  }

  return activeSessions.find((item) => item.id === sessionId) || null;
}

function createSession(db, userId) {
  db.sessions = db.sessions.filter((item) => item.userId !== userId);
  const session = {
    id: crypto.randomUUID(),
    userId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_DURATION_MS).toISOString()
  };
  db.sessions.unshift(session);
  return session;
}

function createMailTransport() {
  if (!nodemailer || !process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function notifyOwnerAboutAccessRequest({ ownerUser, doc, requester, requestUrl }) {
  if (!mailTransport || !ownerUser?.email || !MAIL_FROM) {
    return false;
  }

  const subject = `New access request for "${doc.title}"`;
  const text = [
    `Hello ${ownerUser.name || "Owner"},`,
    "",
    `${requester.name} (${requester.email}) requested access to your document "${doc.title}".`,
    "",
    `Open your dashboard or use this link: ${requestUrl}`,
    "",
    "Approve or reject the request from your owner dashboard."
  ].join("\n");

  try {
    await mailTransport.sendMail({
      from: MAIL_FROM,
      to: ownerUser.email,
      subject,
      text
    });
    return true;
  } catch (error) {
    console.error("Failed to send owner notification email:", error.message);
    return false;
  }
}

function setSessionCookie(res, sessionId) {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function requireUser(user, res) {
  if (!user) {
    sendJson(res, 401, { error: "Please sign up or log in to continue." });
  }
}

function requireRole(user, role, res) {
  if (!user) {
    sendJson(res, 401, { error: "Please sign up or log in to continue." });
    return;
  }

  if (user.role !== role) {
    sendJson(res, 403, { error: `This action is only available for ${role} accounts.` });
  }
}

function canAccessDocument(db, doc, currentUser) {
  if (!currentUser) {
    return false;
  }

  if (doc.ownerId === currentUser.id) {
    return true;
  }

  if (doc.accessType === "anyone") {
    return currentUser.role === "visitor" || currentUser.role === "owner";
  }

  return hasApprovedAccess(db, doc.id, currentUser.email);
}

function hasApprovedAccess(db, documentId, email) {
  if (!email) {
    return false;
  }

  return db.requests.some(
    (item) => item.documentId === documentId && item.email === email && item.status === "approved"
  );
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
  if (!res.getHeader("Content-Type")) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
  }
  res.writeHead(status);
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
