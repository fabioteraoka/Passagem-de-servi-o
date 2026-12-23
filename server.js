// server.ts
import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// server/qualiArchiveDrive.ts
import crypto from "crypto";
var DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
var SAFE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{5,120}$/;
var QUALIARCHIVE_FORMAT_VERSION = "qualiarchive-passagem-v1";
var MAX_PACKAGE_BYTES = 5 * 1024 * 1024;
var MAX_FILES_PER_SCAN = 50;
var cachedDriveToken = null;
var cachedCerts = null;
function getPollIntervalMinutes() {
  const raw = Number(process.env.QUALIARCHIVE_POLL_INTERVAL_MINUTES);
  if (!Number.isFinite(raw) || raw < 10) return 15;
  return Math.min(60, Math.round(raw));
}
var serverScanState = {
  lastScanAtIso: "",
  lastScanStatus: "NUNCA",
  lastScanError: "",
  totalFilesInFolder: 0,
  validPackagesDetected: 0,
  invalidPackagesDetected: 0,
  detectedErrors: [],
  firestoreWriteMode: "REQUIRES_PCP_LOGIN",
  pollIntervalMinutes: getPollIntervalMinutes()
};
function getDriveConfigStatus() {
  const folderId = (process.env.QUALIARCHIVE_DRIVE_FOLDER_ID || "").trim();
  const hasServiceAccount = Boolean((process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim());
  const hasOAuthRefresh = Boolean(
    (process.env.GOOGLE_DRIVE_CLIENT_ID || "").trim() && (process.env.GOOGLE_DRIVE_CLIENT_SECRET || "").trim() && (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || "").trim()
  );
  const hasSyncToken = Boolean((process.env.QUALIARCHIVE_SYNC_TOKEN || "").trim());
  const folderIdValid = Boolean(folderId && SAFE_DRIVE_ID_RE.test(folderId));
  const driveConfigured = folderIdValid && (hasServiceAccount || hasOAuthRefresh);
  return {
    driveConfigured,
    folderIdConfigured: folderIdValid,
    authMode: hasServiceAccount ? "SERVICE_ACCOUNT" : hasOAuthRefresh ? "OAUTH_REFRESH" : "NONE",
    syncTokenConfigured: hasSyncToken,
    pollIntervalMinutes: getPollIntervalMinutes()
  };
}
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlDecode(input) {
  const pad = input.length % 4;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + (pad ? "=".repeat(4 - pad) : "");
  return Buffer.from(padded, "base64");
}
async function getAccessTokenFromServiceAccount(rawJson) {
  let creds;
  try {
    creds = JSON.parse(rawJson);
  } catch {
    throw new Error("Vari\xE1vel GOOGLE_SERVICE_ACCOUNT_JSON n\xE3o cont\xE9m um JSON v\xE1lido.");
  }
  const clientEmail = (creds.client_email || "").trim();
  const privateKey = (creds.private_key || "").replace(/\\n/g, "\n").trim();
  const tokenUri = (creds.token_uri || "https://oauth2.googleapis.com/token").trim();
  if (!clientEmail || !privateKey) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON incompleto (ausente client_email ou private_key).");
  }
  if (!tokenUri.startsWith("https://oauth2.googleapis.com/")) {
    throw new Error("token_uri inesperado na credencial de servi\xE7o Google.");
  }
  const nowSec = Math.floor(Date.now() / 1e3);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: DRIVE_READONLY_SCOPE,
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600
    })
  );
  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));
  const assertion = `${signingInput}.${signature}`;
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion
  });
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  if (!res.ok) {
    throw new Error(`Falha ao autenticar Service Account no Google OAuth (HTTP ${res.status}).`);
  }
  const json = await res.json();
  if (!json.access_token) {
    throw new Error("Resposta do Google OAuth sem access_token.");
  }
  cachedDriveToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, (json.expires_in || 3600) - 60) * 1e3
  };
  return json.access_token;
}
async function getAccessTokenFromRefreshToken() {
  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || "").trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Credenciais OAuth do Google Drive incompletas nas vari\xE1veis de ambiente.");
  }
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  if (!res.ok) {
    throw new Error(`Falha ao renovar token OAuth do Google Drive (HTTP ${res.status}).`);
  }
  const json = await res.json();
  if (!json.access_token) {
    throw new Error("Resposta do Google OAuth sem access_token.");
  }
  cachedDriveToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, (json.expires_in || 3600) - 60) * 1e3
  };
  return json.access_token;
}
async function getDriveAccessToken() {
  if (cachedDriveToken && Date.now() < cachedDriveToken.expiresAtMs) {
    return cachedDriveToken.token;
  }
  const saJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim();
  if (saJson) {
    return getAccessTokenFromServiceAccount(saJson);
  }
  return getAccessTokenFromRefreshToken();
}
async function listFolderJsonFiles() {
  const folderId = (process.env.QUALIARCHIVE_DRIVE_FOLDER_ID || "").trim();
  if (!folderId || !SAFE_DRIVE_ID_RE.test(folderId)) {
    throw new Error(
      "Vari\xE1vel QUALIARCHIVE_DRIVE_FOLDER_ID ausente ou com formato inv\xE1lido."
    );
  }
  const token = await getDriveAccessToken();
  const q = `'${folderId}' in parents and trashed = false and (mimeType = 'application/json' or name contains '.json')`;
  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set("q", q);
  url.searchParams.set("fields", "files(id,name,mimeType,size,modifiedTime,createdTime)");
  url.searchParams.set("orderBy", "modifiedTime asc");
  url.searchParams.set("pageSize", String(MAX_FILES_PER_SCAN));
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 401) {
    cachedDriveToken = null;
  }
  if (!res.ok) {
    throw new Error(
      `Falha ao listar pasta do QualiArchive no Google Drive (HTTP ${res.status}). Verifique compartilhamento da pasta.`
    );
  }
  const data = await res.json();
  const files = Array.isArray(data.files) ? data.files : [];
  return files.filter((f) => Boolean(f.id && SAFE_DRIVE_ID_RE.test(f.id))).filter((f) => (f.name || "").toLowerCase().endsWith(".json")).map((f) => ({
    fileId: f.id,
    name: f.name || f.id,
    modifiedTime: f.modifiedTime || f.createdTime || "",
    createdTime: f.createdTime,
    size: f.size ? Number(f.size) : void 0
  }));
}
async function downloadDriveFileText(fileId, token) {
  if (!SAFE_DRIVE_ID_RE.test(fileId)) {
    throw new Error("ID de arquivo Drive inv\xE1lido.");
  }
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("alt", "media");
  url.searchParams.set("supportsAllDrives", "true");
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 401) {
    cachedDriveToken = null;
  }
  if (!res.ok) {
    throw new Error(`Falha ao baixar arquivo do Drive (HTTP ${res.status}).`);
  }
  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > MAX_PACKAGE_BYTES) {
    throw new Error(`Arquivo excede o limite de seguran\xE7a de ${MAX_PACKAGE_BYTES / (1024 * 1024)} MB.`);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > MAX_PACKAGE_BYTES) {
    throw new Error(`Conte\xFAdo do arquivo excede ${MAX_PACKAGE_BYTES / (1024 * 1024)} MB.`);
  }
  return text;
}
async function fetchUnprocessedDrivePackages(knownProcessedFileIds) {
  const allFiles = await listFolderJsonFiles();
  const pending = allFiles.filter((f) => !knownProcessedFileIds.has(f.fileId));
  if (pending.length === 0) {
    return { totalFilesInFolder: allFiles.length, packages: [] };
  }
  const token = await getDriveAccessToken();
  const packages = [];
  for (const file of pending) {
    try {
      const rawJson = await downloadDriveFileText(file.fileId, token);
      packages.push({ ...file, rawJson });
    } catch (err) {
      packages.push({
        ...file,
        rawJson: "",
        readError: err instanceof Error ? err.message : "Erro ao ler arquivo do Google Drive."
      });
    }
  }
  return {
    totalFilesInFolder: allFiles.length,
    packages
  };
}
function quickValidateEnvelope(rawJson) {
  try {
    const parsed = JSON.parse((rawJson || "").trim());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Raiz JSON n\xE3o \xE9 um objeto." };
    }
    const root = parsed;
    const isReal = root.format === QUALIARCHIVE_FORMAT_VERSION && typeof root.packageId === "string" && root.packageId.trim().length > 0 && Array.isArray(root.records);
    const isLegacy = root.schema === QUALIARCHIVE_FORMAT_VERSION && typeof root.packageId === "string" && root.packageId.trim().length > 0 && (Array.isArray(root.items) || Array.isArray(root.passagens));
    if (!isReal && !isLegacy) {
      return {
        ok: false,
        error: "Envelope inv\xE1lido (esperado format/records[] ou schema/items[] qualiarchive-passagem-v1)."
      };
    }
    if (isReal && typeof root.count === "number" && root.count !== root.records.length) {
      return {
        ok: false,
        error: `Diverg\xEAncia entre count (${root.count}) e records.length (${root.records.length}).`
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "JSON inv\xE1lido." };
  }
}
async function runServerDriveScan() {
  const status = getDriveConfigStatus();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  serverScanState.pollIntervalMinutes = status.pollIntervalMinutes;
  if (!status.driveConfigured) {
    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = "NAO_CONFIGURADO";
    serverScanState.lastScanError = "Configure QUALIARCHIVE_DRIVE_FOLDER_ID e GOOGLE_SERVICE_ACCOUNT_JSON (ou OAuth refresh token) nas vari\xE1veis de ambiente.";
    return { ...serverScanState };
  }
  try {
    const { totalFilesInFolder, packages } = await fetchUnprocessedDrivePackages(/* @__PURE__ */ new Set());
    let validCount = 0;
    let invalidCount = 0;
    const errors = [];
    for (const pkg of packages) {
      if (pkg.readError) {
        invalidCount += 1;
        errors.push({ fileId: pkg.fileId, fileName: pkg.name, error: pkg.readError });
        continue;
      }
      const check = quickValidateEnvelope(pkg.rawJson);
      if (check.ok) validCount += 1;
      else {
        invalidCount += 1;
        errors.push({
          fileId: pkg.fileId,
          fileName: pkg.name,
          error: check.error || "Pacote inv\xE1lido."
        });
      }
    }
    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = "OK";
    serverScanState.lastScanError = "";
    serverScanState.totalFilesInFolder = totalFilesInFolder;
    serverScanState.validPackagesDetected = validCount;
    serverScanState.invalidPackagesDetected = invalidCount;
    serverScanState.detectedErrors = errors.slice(0, 20);
  } catch (err) {
    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = "ERRO";
    serverScanState.lastScanError = err instanceof Error ? err.message : "Erro desconhecido ao acessar o Google Drive.";
  }
  return { ...serverScanState };
}
function verifySyncToken(provided) {
  const expected = (process.env.QUALIARCHIVE_SYNC_TOKEN || "").trim();
  const candidate = (provided || "").trim();
  if (!expected || !candidate) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(candidate, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
async function fetchGooglePublicCerts() {
  if (cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const res = await fetch(
    "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
  );
  if (!res.ok) {
    throw new Error("N\xE3o foi poss\xEDvel obter certificados p\xFAblicos do Firebase Auth.");
  }
  const certs = await res.json();
  const cc = res.headers.get("cache-control") || "";
  const match = cc.match(/max-age=(\d+)/i);
  const ttlSec = match ? Math.max(300, Math.min(86400, Number(match[1]))) : 3600;
  cachedCerts = { certs, expiresAtMs: Date.now() + ttlSec * 1e3 };
  return certs;
}
async function verifyFirebaseIdTokenNoIam(idToken, expectedProjectId) {
  const parts = (idToken || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Token de autentica\xE7\xE3o inv\xE1lido.");
  }
  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString("utf8"));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString("utf8"));
  } catch {
    throw new Error("Falha ao decodificar token de autentica\xE7\xE3o.");
  }
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Algoritmo ou identificador de chave do token inv\xE1lido.");
  }
  const certs = await fetchGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error("Chave de assinatura do token n\xE3o reconhecida.");
  }
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = base64UrlDecode(parts[2]);
  if (!verifier.verify(cert, sigBuf)) {
    throw new Error("Assinatura do token de autentica\xE7\xE3o inv\xE1lida.");
  }
  const nowSec = Math.floor(Date.now() / 1e3);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (payload.aud !== expectedProjectId || payload.iss !== expectedIssuer) {
    throw new Error("Token n\xE3o pertence a este projeto Firebase.");
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("Token sem identificador de usu\xE1rio.");
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error("Sess\xE3o expirada. Fa\xE7a login novamente.");
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error("Timestamp do token inv\xE1lido.");
  }
  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: Boolean(payload.email_verified)
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
function loadFirebaseProjectId() {
  try {
    const cfgPath = path.join(__dirname, "firebase-applet-config.json");
    const raw = fs.readFileSync(cfgPath, "utf8");
    const parsed = JSON.parse(raw);
    return (parsed.projectId || "").trim();
  } catch {
    return (process.env.FIREBASE_PROJECT_ID || "").trim();
  }
}
function extractBearerOrHeaderToken(req) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const syncHeader = req.headers["x-sync-token"];
  if (typeof syncHeader === "string") return syncHeader.trim();
  return "";
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));
  const firebaseProjectId = loadFirebaseProjectId();
  const isProd = process.env.NODE_ENV === "production";
  app.get("/api/qualiarchive/status", (_req, res) => {
    const cfg = getDriveConfigStatus();
    res.json({
      ok: true,
      ...cfg,
      scan: { ...serverScanState }
    });
  });
  app.post("/api/qualiarchive/sync", async (req, res) => {
    const cfg = getDriveConfigStatus();
    if (!cfg.syncTokenConfigured) {
      res.status(503).json({
        ok: false,
        error: "Endpoint protegido desabilitado: configure QUALIARCHIVE_SYNC_TOKEN nas vari\xE1veis de ambiente."
      });
      return;
    }
    const token = extractBearerOrHeaderToken(req);
    if (!verifySyncToken(token)) {
      res.status(401).json({
        ok: false,
        error: "Token de sincroniza\xE7\xE3o inv\xE1lido ou ausente."
      });
      return;
    }
    const snapshot = await runServerDriveScan();
    const rawError = snapshot.lastScanError ? snapshot.lastScanError.replace(/\s+/g, " ").trim() : snapshot.invalidPackagesDetected > 0 ? `${snapshot.invalidPackagesDetected} pacote(s) invalido(s)` : "";
    const compactError = rawError.length > 160 ? `${rawError.slice(0, 157)}...` : rawError;
    res.json({
      ok: snapshot.lastScanStatus === "OK",
      scannedAt: snapshot.lastScanAtIso,
      status: snapshot.lastScanStatus,
      totalFiles: snapshot.totalFilesInFolder,
      validPackages: snapshot.validPackagesDetected,
      invalidPackages: snapshot.invalidPackagesDetected,
      error: compactError
    });
  });
  app.post("/api/qualiarchive/drive-packages", async (req, res) => {
    const cfg = getDriveConfigStatus();
    if (!cfg.driveConfigured) {
      res.status(503).json({
        ok: false,
        configured: false,
        error: "Integra\xE7\xE3o Google Drive ainda n\xE3o configurada. Defina QUALIARCHIVE_DRIVE_FOLDER_ID e GOOGLE_SERVICE_ACCOUNT_JSON nas vari\xE1veis de ambiente da hospedagem."
      });
      return;
    }
    const rawAuth = req.headers.authorization || "";
    const idToken = rawAuth.toLowerCase().startsWith("bearer ") ? rawAuth.slice(7).trim() : "";
    if (!idToken) {
      res.status(401).json({
        ok: false,
        error: "Autentica\xE7\xE3o necess\xE1ria. Fa\xE7a login como PCP aprovador ou administrador."
      });
      return;
    }
    if (!firebaseProjectId) {
      res.status(500).json({
        ok: false,
        error: "Configura\xE7\xE3o do projeto Firebase ausente no servidor."
      });
      return;
    }
    try {
      const verified = await verifyFirebaseIdTokenNoIam(idToken, firebaseProjectId);
      if (!verified.emailVerified) {
        res.status(403).json({
          ok: false,
          error: "E-mail da conta Google precisa estar verificado."
        });
        return;
      }
      const body = req.body || {};
      const knownIds = new Set(
        Array.isArray(body.knownProcessedFileIds) ? body.knownProcessedFileIds.filter((v) => typeof v === "string") : []
      );
      const { totalFilesInFolder, packages } = await fetchUnprocessedDrivePackages(knownIds);
      serverScanState.lastScanAtIso = (/* @__PURE__ */ new Date()).toISOString();
      serverScanState.lastScanStatus = "OK";
      serverScanState.lastScanError = "";
      serverScanState.totalFilesInFolder = totalFilesInFolder;
      res.json({
        ok: true,
        configured: true,
        totalFilesInFolder,
        packages
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao consultar pacotes no Google Drive.";
      serverScanState.lastScanAtIso = (/* @__PURE__ */ new Date()).toISOString();
      serverScanState.lastScanStatus = "ERRO";
      serverScanState.lastScanError = message;
      const isAuthErr = /token|sessão|assinatura|autenticação|firebase/i.test(message);
      res.status(isAuthErr ? 401 : 502).json({
        ok: false,
        configured: true,
        error: message
      });
    }
  });
  if (isProd) {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  const port = Number(process.env.PORT) || 3e3;
  app.listen(port, "0.0.0.0", () => {
    const cfg = getDriveConfigStatus();
    if (cfg.driveConfigured) {
      const intervalMs = cfg.pollIntervalMinutes * 60 * 1e3;
      setInterval(() => {
        void runServerDriveScan();
      }, intervalMs);
    }
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}
void startServer();
