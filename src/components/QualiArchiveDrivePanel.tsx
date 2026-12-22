import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CloudDownload,
  Copy,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  BaseItem,
  CompanyItem,
  MechanicItem,
  QualiArchiveDrivePackageRecord,
  QualiArchiveSyncRunSummary,
  QualiArchiveSyncState,
  UserProfile,
} from '../types/handover';
import {
  fetchQualiArchivePackages,
  fetchQualiArchiveSyncState,
  getDefaultQualiArchiveSyncState,
  runQualiArchiveDriveSync,
} from '../services/firestoreService';

interface QualiArchiveDrivePanelProps {
  currentUser: UserProfile;
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  onSyncImported: () => void;
}

interface ServerStatusResponse {
  ok: boolean;
  driveConfigured: boolean;
  folderIdConfigured: boolean;
  authMode: 'SERVICE_ACCOUNT' | 'OAUTH_REFRESH' | 'NONE';
  syncTokenConfigured: boolean;
  pollIntervalMinutes: number;
  scan?: {
    lastScanAtIso: string;
    lastScanStatus: 'NUNCA' | 'OK' | 'ERRO' | 'NAO_CONFIGURADO';
    lastScanError: string;
    totalFilesInFolder: number;
    validPackagesDetected: number;
    invalidPackagesDetected: number;
    detectedErrors?: { fileId: string; fileName: string; error: string }[];
  };
}

function formatDateTimePt(iso: string | undefined): string {
  if (!iso) return 'Ainda não realizada';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR');
}

export const QualiArchiveDrivePanel: React.FC<QualiArchiveDrivePanelProps> = ({
  currentUser,
  bases,
  companies,
  mechanics,
  onSyncImported,
}) => {
  const [syncState, setSyncState] = useState<QualiArchiveSyncState>(
    getDefaultQualiArchiveSyncState()
  );
  const [packages, setPackages] = useState<QualiArchiveDrivePackageRecord[]>([]);
  const [serverStatus, setServerStatus] = useState<ServerStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastRun, setLastRun] = useState<QualiArchiveSyncRunSummary | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const canUseDriveSync =
    Boolean(currentUser?.uid) &&
    (currentUser.role === 'aprovador' || currentUser.role === 'admin');

  const loadStatus = useCallback(async () => {
    if (!canUseDriveSync) return;
    setLoading(true);
    try {
      const [dbState, dbPkgs, apiRes] = await Promise.all([
        fetchQualiArchiveSyncState(),
        fetchQualiArchivePackages(30),
        fetch('/api/qualiarchive/status')
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setSyncState(dbState);
      setPackages(dbPkgs);
      if (apiRes && apiRes.ok) {
        setServerStatus(apiRes as ServerStatusResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [canUseDriveSync]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!canUseDriveSync) {
    return null;
  }

  const handleReadDriveNow = async () => {
    setSyncing(true);
    setSyncError(null);
    setLastRun(null);
    try {
      const summary = await runQualiArchiveDriveSync({
        bases,
        companies,
        mechanics,
        actor: currentUser,
      });
      setLastRun(summary);
      await loadStatus();
      if (summary.recordsCreated > 0) {
        onSyncImported();
      }
    } catch (err) {
      setSyncError(
        err instanceof Error
          ? err.message
          : 'Erro ao ler pacotes do Google Drive.'
      );
      await loadStatus();
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      setCopiedKey(null);
    }
  };

  const recentErrors = packages.filter((p) => p.status === 'ERRO');
  const displayLastRead = syncState.lastReadAtIso || serverStatus?.scan?.lastScanAtIso || '';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0F4C81] flex items-center gap-1.5">
            <CloudDownload className="w-4 h-4" />
            <span>Leitura automática · Google Drive (somente pasta configurada)</span>
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Sincronização QualiArchive (Drive)
          </h2>
          <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
            Lê apenas a pasta definida em{' '}
            <code className="font-mono">QUALIARCHIVE_DRIVE_FOLDER_ID</code> (somente leitura) e
            reaproveita a mesma importação direta como <strong>PENDENTE</strong>. Como este projeto
            roda no AI Studio Starter, o agendamento externo varre o Drive e a gravação no banco
            ocorre com PCP aprovador ou administrador logado.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleReadDriveNow()}
          disabled={syncing || loading}
          className="min-h-[44px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 rounded-xl flex items-center gap-2 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          <span>{syncing ? 'Lendo Drive...' : 'Ler Drive agora'}</span>
        </button>
      </div>

      {/* Config Notice if env vars are not set yet */}
      {serverStatus && !serverStatus.driveConfigured && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">Aguardando configuração das variáveis no servidor</div>
            <div>
              Configure <code className="font-mono">QUALIARCHIVE_DRIVE_FOLDER_ID</code> e{' '}
              <code className="font-mono">GOOGLE_SERVICE_ACCOUNT_JSON</code> (ou credenciais OAuth)
              e <code className="font-mono">QUALIARCHIVE_SYNC_TOKEN</code> para ativar a leitura.
              O aplicativo continua funcionando normalmente sem elas.
            </div>
          </div>
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-3 border border-slate-200 bg-slate-50 rounded-xl col-span-2 lg:col-span-1">
          <div className="text-[11px] font-semibold text-slate-600">Última leitura</div>
          <div className="text-xs font-mono font-semibold text-slate-900 mt-1">
            {loading ? 'Carregando...' : formatDateTimePt(displayLastRead)}
          </div>
        </div>
        <div className="p-3 border border-emerald-200 bg-emerald-50/40 rounded-xl">
          <div className="text-[11px] font-semibold text-emerald-800">Pacotes importados</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
            {syncState.totalPackagesImported}
          </div>
        </div>
        <div className="p-3 border border-slate-200 bg-slate-50 rounded-xl">
          <div className="text-[11px] font-semibold text-slate-700">Novos (PENDENTE)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {syncState.totalNewRecords}
          </div>
        </div>
        <div className="p-3 border border-slate-200 bg-slate-50 rounded-xl">
          <div className="text-[11px] font-semibold text-slate-700">Duplicados</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {syncState.totalDuplicateRecords}
          </div>
        </div>
        <div className="p-3 border border-red-200 bg-red-50/40 rounded-xl">
          <div className="text-[11px] font-semibold text-red-800">Pacotes c/ erro</div>
          <div className="text-lg font-bold font-mono tabular-nums text-red-900 mt-0.5">
            {syncState.totalPackagesErrors}
          </div>
        </div>
      </div>

      {/* Baseline & Server Scan Status line */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span>
          Baseline inicial:{' '}
          <strong className="text-slate-800">
            {syncState.baselineInitialized
              ? syncState.baselineConfirmedCumulative
                ? `Confirmado cumulativo (${syncState.baselinePackageId || 'ok'})`
                : 'Inicializado (modo sequencial c/ deduplicação)'
              : 'Pendente (será confirmado na 1ª leitura)'}
          </strong>
        </span>
        <span>
          Arquivos processados: <strong className="font-mono">{syncState.processedFileIds.length}</strong>
        </span>
        {serverStatus && (
          <span>
            Polling servidor: <strong className="font-mono">{serverStatus.pollIntervalMinutes} min</strong>
          </span>
        )}
      </div>

      {syncState.lastScanStatus === 'ERRO' && syncState.lastError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>{syncState.lastError}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyText('last-err', syncState.lastError)}
            className="text-xs font-semibold text-red-900 hover:underline shrink-0 cursor-pointer flex items-center gap-1"
          >
            {copiedKey === 'last-err' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'last-err' ? 'Copiado' : 'Copiar'}</span>
          </button>
        </div>
      )}

      {serverStatus?.scan &&
        (serverStatus.scan.lastScanStatus === 'ERRO' ||
          (serverStatus.scan.detectedErrors && serverStatus.scan.detectedErrors.length > 0)) && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span>
                Última varredura do servidor ({formatDateTimePt(serverStatus.scan.lastScanAtIso)}):
                {serverStatus.scan.lastScanStatus === 'ERRO'
                  ? ` ${serverStatus.scan.lastScanError}`
                  : ` ${serverStatus.scan.invalidPackagesDetected} arquivo(s) com erro`}
              </span>
              <button
                type="button"
                onClick={() => {
                  const text = [
                    serverStatus.scan?.lastScanError || '',
                    ...(serverStatus.scan?.detectedErrors || []).map(
                      (e) => `${e.fileName} (${e.fileId}): ${e.error}`
                    ),
                  ]
                    .filter(Boolean)
                    .join('\n');
                  void handleCopyText('srv-err', text);
                }}
                className="text-xs font-semibold text-amber-900 hover:underline shrink-0 cursor-pointer flex items-center gap-1"
              >
                {copiedKey === 'srv-err' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'srv-err' ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
            {serverStatus.scan.detectedErrors && serverStatus.scan.detectedErrors.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                {serverStatus.scan.detectedErrors.map((e) => (
                  <li key={e.fileId}>
                    <span className="font-mono">{e.fileName}</span>: {e.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

      {syncError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {syncError}
        </div>
      )}

      {/* Last Run Summary */}
      {lastRun && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            <span>Resultado da leitura ({formatDateTimePt(lastRun.executedAtIso)})</span>
          </div>
          <div className="text-slate-700">
            Arquivos na pasta: <strong>{lastRun.driveFilesFound}</strong> · Baseline ignorados:{' '}
            <strong>{lastRun.baselineSkippedCount}</strong> · Pacotes importados:{' '}
            <strong>{lastRun.packagesImported}</strong> · Pacotes duplicados:{' '}
            <strong>{lastRun.packagesDuplicated}</strong> · Pacotes c/ erro:{' '}
            <strong>{lastRun.packagesErrored}</strong> · Registros criados (PENDENTE):{' '}
            <strong>{lastRun.recordsCreated}</strong>
            {lastRun.recordsCreatedWithUncertainties > 0
              ? ` (${lastRun.recordsCreatedWithUncertainties} c/ incerteza)`
              : ''}{' '}
            · Registros duplicados: <strong>{lastRun.recordsDuplicated}</strong>
          </div>
          {lastRun.messages.length > 0 && (
            <ul className="list-disc pl-5 text-slate-600 space-y-0.5">
              {lastRun.messages.map((m, idx) => (
                <li key={idx}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Recent Processed Packages & Copyable Errors */}
      {packages.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-xs font-semibold text-slate-700">
            Histórico recente de pacotes do Drive ({packages.length}
            {recentErrors.length > 0 ? ` · ${recentErrors.length} com erro` : ''})
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {packages.map((pkg) => {
              const tone =
                pkg.status === 'IMPORTADO'
                  ? 'border-emerald-200 bg-emerald-50/30 text-emerald-900'
                  : pkg.status === 'ERRO'
                  ? 'border-red-200 bg-red-50/40 text-red-900'
                  : 'border-slate-200 bg-slate-50 text-slate-800';
              const copyPayload = pkg.receiptText || pkg.errorSummary || pkg.fileName;

              return (
                <div
                  key={pkg.id}
                  className={`p-3 border rounded-xl text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${tone}`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-mono font-semibold break-all">
                      {pkg.status} · {pkg.fileName}
                      {pkg.packageId ? ` (${pkg.packageId})` : ''}
                    </div>
                    <div className="text-[11px] opacity-90">
                      {formatDateTimePt(pkg.processedAtIso)} · Novos: {pkg.newCount}
                      {pkg.uncertainCount > 0 ? ` (${pkg.uncertainCount} c/ incerteza)` : ''} ·
                      Duplicados: {pkg.duplicateCount} · Erros: {pkg.errorCount + pkg.failedCount}
                    </div>
                    {pkg.errorSummary && (
                      <div className="text-[11px] font-medium break-words">
                        Erro: {pkg.errorSummary}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyText(pkg.id, copyPayload)}
                    className="min-h-[34px] px-3 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded-lg flex items-center gap-1 shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    {copiedKey === pkg.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedKey === pkg.id
                        ? 'Copiado'
                        : pkg.status === 'ERRO'
                        ? 'Copiar erro'
                        : 'Copiar recibo'}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
