import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  fetchUnprocessedDrivePackages,
  getDriveConfigStatus,
  runServerDriveScan,
  serverScanState,
  verifyFirebaseIdTokenNoIam,
  verifySyncToken,
} from './server/qualiArchiveDrive.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadFirebaseProjectId(): string {
  try {
    const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return (parsed.projectId || '').trim();
  } catch {
    return (process.env.FIREBASE_PROJECT_ID || '').trim();
  }
}

function extractBearerOrHeaderToken(req: express.Request): string {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const syncHeader = req.headers['x-sync-token'];
  if (typeof syncHeader === 'string') return syncHeader.trim();
  return '';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  const firebaseProjectId = loadFirebaseProjectId();
  const isProd = process.env.NODE_ENV === 'production';

  // Status endpoint (returns only safe booleans & scan metadata, never secrets or folder IDs)
  app.get('/api/qualiarchive/status', (_req, res) => {
    const cfg = getDriveConfigStatus();
    res.json({
      ok: true,
      ...cfg,
      scan: { ...serverScanState },
    });
  });

  // External cron / Render job endpoint (strictly protected by QUALIARCHIVE_SYNC_TOKEN)
  app.post('/api/qualiarchive/sync', async (req, res) => {
    const cfg = getDriveConfigStatus();
    if (!cfg.syncTokenConfigured) {
      res.status(503).json({
        ok: false,
        error: 'Endpoint protegido desabilitado: configure QUALIARCHIVE_SYNC_TOKEN nas variáveis de ambiente.',
      });
      return;
    }

    const token = extractBearerOrHeaderToken(req);
    if (!verifySyncToken(token)) {
      res.status(401).json({
        ok: false,
        error: 'Token de sincronização inválido ou ausente.',
      });
      return;
    }

    const snapshot = await runServerDriveScan();
    const rawError = snapshot.lastScanError
      ? snapshot.lastScanError.replace(/\s+/g, ' ').trim()
      : snapshot.invalidPackagesDetected > 0
      ? `${snapshot.invalidPackagesDetected} pacote(s) invalido(s)`
      : '';
    const compactError = rawError.length > 160 ? `${rawError.slice(0, 157)}...` : rawError;

    res.json({
      ok: snapshot.lastScanStatus === 'OK',
      scannedAt: snapshot.lastScanAtIso,
      status: snapshot.lastScanStatus,
      totalFiles: snapshot.totalFilesInFolder,
      validPackages: snapshot.validPackagesDetected,
      invalidPackages: snapshot.invalidPackagesDetected,
      error: compactError,
    });
  });

  // Authenticated PCP/Admin endpoint to pull unprocessed JSON packages from Drive folder
  app.post('/api/qualiarchive/drive-packages', async (req, res) => {
    const cfg = getDriveConfigStatus();
    if (!cfg.driveConfigured) {
      res.status(503).json({
        ok: false,
        configured: false,
        error:
          'Integração Google Drive ainda não configurada. Defina QUALIARCHIVE_DRIVE_FOLDER_ID e GOOGLE_SERVICE_ACCOUNT_JSON nas variáveis de ambiente da hospedagem.',
      });
      return;
    }

    const rawAuth = req.headers.authorization || '';
    const idToken = rawAuth.toLowerCase().startsWith('bearer ') ? rawAuth.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({
        ok: false,
        error: 'Autenticação necessária. Faça login como PCP aprovador ou administrador.',
      });
      return;
    }

    if (!firebaseProjectId) {
      res.status(500).json({
        ok: false,
        error: 'Configuração do projeto Firebase ausente no servidor.',
      });
      return;
    }

    try {
      const verified = await verifyFirebaseIdTokenNoIam(idToken, firebaseProjectId);
      if (!verified.emailVerified) {
        res.status(403).json({
          ok: false,
          error: 'E-mail da conta Google precisa estar verificado.',
        });
        return;
      }

      const body = (req.body || {}) as { knownProcessedFileIds?: unknown };
      const knownIds = new Set<string>(
        Array.isArray(body.knownProcessedFileIds)
          ? body.knownProcessedFileIds.filter((v): v is string => typeof v === 'string')
          : []
      );

      const { totalFilesInFolder, packages } = await fetchUnprocessedDrivePackages(knownIds);
      serverScanState.lastScanAtIso = new Date().toISOString();
      serverScanState.lastScanStatus = 'OK';
      serverScanState.lastScanError = '';
      serverScanState.totalFilesInFolder = totalFilesInFolder;

      res.json({
        ok: true,
        configured: true,
        totalFilesInFolder,
        packages,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao consultar pacotes no Google Drive.';
      serverScanState.lastScanAtIso = new Date().toISOString();
      serverScanState.lastScanStatus = 'ERRO';
      serverScanState.lastScanError = message;
      const isAuthErr =
        /token|sessão|assinatura|autenticação|firebase/i.test(message);
      res.status(isAuthErr ? 401 : 502).json({
        ok: false,
        configured: true,
        error: message,
      });
    }
  });

  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    const cfg = getDriveConfigStatus();
    if (cfg.driveConfigured) {
      const intervalMs = cfg.pollIntervalMinutes * 60 * 1000;
      setInterval(() => {
        void runServerDriveScan();
      }, intervalMs);
    }
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
