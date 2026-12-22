import crypto from 'crypto';

const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const SAFE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{5,120}$/;
const QUALIARCHIVE_FORMAT_VERSION = 'qualiarchive-passagem-v1';
const MAX_PACKAGE_BYTES = 5 * 1024 * 1024; // 5 MB safety limit per package file
const MAX_FILES_PER_SCAN = 50;

export interface DriveFileSummary {
  fileId: string;
  name: string;
  modifiedTime: string;
  createdTime?: string;
  size?: number;
}

export interface DrivePackagePayload extends DriveFileSummary {
  rawJson: string;
  readError?: string;
}

export interface ServerScanSnapshot {
  lastScanAtIso: string;
  lastScanStatus: 'NUNCA' | 'OK' | 'ERRO' | 'NAO_CONFIGURADO';
  lastScanError: string;
  totalFilesInFolder: number;
  validPackagesDetected: number;
  invalidPackagesDetected: number;
  detectedErrors: { fileId: string; fileName: string; error: string }[];
  firestoreWriteMode: 'REQUIRES_PCP_LOGIN';
  pollIntervalMinutes: number;
}

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
}

interface CachedGoogleCerts {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedDriveToken: CachedAccessToken | null = null;
let cachedCerts: CachedGoogleCerts | null = null;

function getPollIntervalMinutes(): number {
  const raw = Number(process.env.QUALIARCHIVE_POLL_INTERVAL_MINUTES);
  if (!Number.isFinite(raw) || raw < 10) return 15;
  return Math.min(60, Math.round(raw));
}

export const serverScanState: ServerScanSnapshot = {
  lastScanAtIso: '',
  lastScanStatus: 'NUNCA',
  lastScanError: '',
  totalFilesInFolder: 0,
  validPackagesDetected: 0,
  invalidPackagesDetected: 0,
  detectedErrors: [],
  firestoreWriteMode: 'REQUIRES_PCP_LOGIN',
  pollIntervalMinutes: getPollIntervalMinutes(),
};

export function getDriveConfigStatus() {
  const folderId = (process.env.QUALIARCHIVE_DRIVE_FOLDER_ID || '').trim();
  const hasServiceAccount = Boolean((process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim());
  const hasOAuthRefresh = Boolean(
    (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim() &&
      (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim() &&
      (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim()
  );
  const hasSyncToken = Boolean((process.env.QUALIARCHIVE_SYNC_TOKEN || '').trim());
  const folderIdValid = Boolean(folderId && SAFE_DRIVE_ID_RE.test(folderId));
  const driveConfigured = folderIdValid && (hasServiceAccount || hasOAuthRefresh);

  return {
    driveConfigured,
    folderIdConfigured: folderIdValid,
    authMode: hasServiceAccount ? 'SERVICE_ACCOUNT' : hasOAuthRefresh ? 'OAUTH_REFRESH' : 'NONE',
    syncTokenConfigured: hasSyncToken,
    pollIntervalMinutes: getPollIntervalMinutes(),
  };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const pad = input.length % 4;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + (pad ? '='.repeat(4 - pad) : '');
  return Buffer.from(padded, 'base64');
}

async function getAccessTokenFromServiceAccount(rawJson: string): Promise<string> {
  let creds: { client_email?: string; private_key?: string; token_uri?: string };
  try {
    creds = JSON.parse(rawJson) as typeof creds;
  } catch {
    throw new Error('Variável GOOGLE_SERVICE_ACCOUNT_JSON não contém um JSON válido.');
  }

  const clientEmail = (creds.client_email || '').trim();
  const privateKey = (creds.private_key || '').replace(/\\n/g, '\n').trim();
  const tokenUri = (creds.token_uri || 'https://oauth2.googleapis.com/token').trim();

  if (!clientEmail || !privateKey) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON incompleto (ausente client_email ou private_key).');
  }
  if (!tokenUri.startsWith('https://oauth2.googleapis.com/')) {
    throw new Error('token_uri inesperado na credencial de serviço Google.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: DRIVE_READONLY_SCOPE,
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));
  const assertion = `${signingInput}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new Error(`Falha ao autenticar Service Account no Google OAuth (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Resposta do Google OAuth sem access_token.');
  }

  cachedDriveToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, (json.expires_in || 3600) - 60) * 1000,
  };
  return json.access_token;
}

async function getAccessTokenFromRefreshToken(): Promise<string> {
  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Credenciais OAuth do Google Drive incompletas nas variáveis de ambiente.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new Error(`Falha ao renovar token OAuth do Google Drive (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Resposta do Google OAuth sem access_token.');
  }

  cachedDriveToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, (json.expires_in || 3600) - 60) * 1000,
  };
  return json.access_token;
}

async function getDriveAccessToken(): Promise<string> {
  if (cachedDriveToken && Date.now() < cachedDriveToken.expiresAtMs) {
    return cachedDriveToken.token;
  }

  const saJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (saJson) {
    return getAccessTokenFromServiceAccount(saJson);
  }
  return getAccessTokenFromRefreshToken();
}

export async function listFolderJsonFiles(): Promise<DriveFileSummary[]> {
  const folderId = (process.env.QUALIARCHIVE_DRIVE_FOLDER_ID || '').trim();
  if (!folderId || !SAFE_DRIVE_ID_RE.test(folderId)) {
    throw new Error(
      'Variável QUALIARCHIVE_DRIVE_FOLDER_ID ausente ou com formato inválido.'
    );
  }

  const token = await getDriveAccessToken();
  const q = `'${folderId}' in parents and trashed = false and (mimeType = 'application/json' or name contains '.json')`;
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', q);
  url.searchParams.set('fields', 'files(id,name,mimeType,size,modifiedTime,createdTime)');
  url.searchParams.set('orderBy', 'modifiedTime asc');
  url.searchParams.set('pageSize', String(MAX_FILES_PER_SCAN));
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('includeItemsFromAllDrives', 'true');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedDriveToken = null;
  }
  if (!res.ok) {
    throw new Error(
      `Falha ao listar pasta do QualiArchive no Google Drive (HTTP ${res.status}). Verifique compartilhamento da pasta.`
    );
  }

  const data = (await res.json()) as {
    files?: {
      id?: string;
      name?: string;
      size?: string;
      modifiedTime?: string;
      createdTime?: string;
    }[];
  };

  const files = Array.isArray(data.files) ? data.files : [];
  return files
    .filter((f) => Boolean(f.id && SAFE_DRIVE_ID_RE.test(f.id)))
    .filter((f) => (f.name || '').toLowerCase().endsWith('.json'))
    .map((f) => ({
      fileId: f.id!,
      name: f.name || f.id!,
      modifiedTime: f.modifiedTime || f.createdTime || '',
      createdTime: f.createdTime,
      size: f.size ? Number(f.size) : undefined,
    }));
}

async function downloadDriveFileText(fileId: string, token: string): Promise<string> {
  if (!SAFE_DRIVE_ID_RE.test(fileId)) {
    throw new Error('ID de arquivo Drive inválido.');
  }

  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set('alt', 'media');
  url.searchParams.set('supportsAllDrives', 'true');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedDriveToken = null;
  }
  if (!res.ok) {
    throw new Error(`Falha ao baixar arquivo do Drive (HTTP ${res.status}).`);
  }

  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_PACKAGE_BYTES) {
    throw new Error(`Arquivo excede o limite de segurança de ${MAX_PACKAGE_BYTES / (1024 * 1024)} MB.`);
  }

  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_PACKAGE_BYTES) {
    throw new Error(`Conteúdo do arquivo excede ${MAX_PACKAGE_BYTES / (1024 * 1024)} MB.`);
  }
  return text;
}

export async function fetchUnprocessedDrivePackages(
  knownProcessedFileIds: Set<string>
): Promise<{
  totalFilesInFolder: number;
  packages: DrivePackagePayload[];
}> {
  const allFiles = await listFolderJsonFiles();
  const pending = allFiles.filter((f) => !knownProcessedFileIds.has(f.fileId));
  if (pending.length === 0) {
    return { totalFilesInFolder: allFiles.length, packages: [] };
  }

  const token = await getDriveAccessToken();
  const packages: DrivePackagePayload[] = [];

  for (const file of pending) {
    try {
      const rawJson = await downloadDriveFileText(file.fileId, token);
      packages.push({ ...file, rawJson });
    } catch (err) {
      packages.push({
        ...file,
        rawJson: '',
        readError: err instanceof Error ? err.message : 'Erro ao ler arquivo do Google Drive.',
      });
    }
  }

  return {
    totalFilesInFolder: allFiles.length,
    packages,
  };
}

function quickValidateEnvelope(rawJson: string): { ok: boolean; error?: string } {
  try {
    const parsed = JSON.parse((rawJson || '').trim());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Raiz JSON não é um objeto.' };
    }
    const root = parsed as Record<string, unknown>;
    const isReal =
      root.format === QUALIARCHIVE_FORMAT_VERSION &&
      typeof root.packageId === 'string' &&
      root.packageId.trim().length > 0 &&
      Array.isArray(root.records);
    const isLegacy =
      root.schema === QUALIARCHIVE_FORMAT_VERSION &&
      typeof root.packageId === 'string' &&
      root.packageId.trim().length > 0 &&
      (Array.isArray(root.items) || Array.isArray(root.passagens));
    if (!isReal && !isLegacy) {
      return {
        ok: false,
        error: 'Envelope inválido (esperado format/records[] ou schema/items[] qualiarchive-passagem-v1).',
      };
    }
    if (isReal && typeof root.count === 'number' && root.count !== (root.records as unknown[]).length) {
      return {
        ok: false,
        error: `Divergência entre count (${root.count}) e records.length (${(root.records as unknown[]).length}).`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON inválido.' };
  }
}

export async function runServerDriveScan(): Promise<ServerScanSnapshot> {
  const status = getDriveConfigStatus();
  const nowIso = new Date().toISOString();
  serverScanState.pollIntervalMinutes = status.pollIntervalMinutes;

  if (!status.driveConfigured) {
    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = 'NAO_CONFIGURADO';
    serverScanState.lastScanError =
      'Configure QUALIARCHIVE_DRIVE_FOLDER_ID e GOOGLE_SERVICE_ACCOUNT_JSON (ou OAuth refresh token) nas variáveis de ambiente.';
    return { ...serverScanState };
  }

  try {
    const { totalFilesInFolder, packages } = await fetchUnprocessedDrivePackages(new Set());
    let validCount = 0;
    let invalidCount = 0;
    const errors: { fileId: string; fileName: string; error: string }[] = [];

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
          error: check.error || 'Pacote inválido.',
        });
      }
    }

    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = 'OK';
    serverScanState.lastScanError = '';
    serverScanState.totalFilesInFolder = totalFilesInFolder;
    serverScanState.validPackagesDetected = validCount;
    serverScanState.invalidPackagesDetected = invalidCount;
    serverScanState.detectedErrors = errors.slice(0, 20);
  } catch (err) {
    serverScanState.lastScanAtIso = nowIso;
    serverScanState.lastScanStatus = 'ERRO';
    serverScanState.lastScanError =
      err instanceof Error ? err.message : 'Erro desconhecido ao acessar o Google Drive.';
  }

  return { ...serverScanState };
}

export function verifySyncToken(provided: string | undefined): boolean {
  const expected = (process.env.QUALIARCHIVE_SYNC_TOKEN || '').trim();
  const candidate = (provided || '').trim();
  if (!expected || !candidate) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }

  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('Não foi possível obter certificados públicos do Firebase Auth.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const ttlSec = match ? Math.max(300, Math.min(86400, Number(match[1]))) : 3600;
  cachedCerts = { certs, expiresAtMs: Date.now() + ttlSec * 1000 };
  return certs;
}

export async function verifyFirebaseIdTokenNoIam(
  idToken: string,
  expectedProjectId: string
): Promise<{ uid: string; email?: string; emailVerified: boolean }> {
  const parts = (idToken || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Token de autenticação inválido.');
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as typeof header;
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as typeof payload;
  } catch {
    throw new Error('Falha ao decodificar token de autenticação.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritmo ou identificador de chave do token inválido.');
  }

  const certs = await fetchGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Chave de assinatura do token não reconhecida.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = base64UrlDecode(parts[2]);
  if (!verifier.verify(cert, sigBuf)) {
    throw new Error('Assinatura do token de autenticação inválida.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (payload.aud !== expectedProjectId || payload.iss !== expectedIssuer) {
    throw new Error('Token não pertence a este projeto Firebase.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Token sem identificador de usuário.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Timestamp do token inválido.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: Boolean(payload.email_verified),
  };
}
