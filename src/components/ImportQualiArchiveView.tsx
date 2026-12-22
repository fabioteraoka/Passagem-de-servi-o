import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileJson,
  RotateCcw,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  BaseItem,
  CompanyItem,
  HandoverRecord,
  MechanicItem,
  QualiArchiveImportReceipt,
  QualiArchiveRollbackPreview,
  QualiArchiveRollbackReceipt,
  UserProfile,
} from '../types/handover';
import {
  deleteLastQualiArchiveImport,
  getLastQualiArchiveImportPreview,
  importQualiArchiveHandovers,
} from '../services/firestoreService';
import { QUALIARCHIVE_SCHEMA_VERSION } from '../utils/qualiArchiveParser';
import { QualiArchiveDrivePanel } from './QualiArchiveDrivePanel';

interface ImportQualiArchiveViewProps {
  currentUser: UserProfile;
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  existingHandovers?: HandoverRecord[];
  onImportCompleted: (receipt: QualiArchiveImportReceipt) => void;
}

function formatReceiptText(receipt: QualiArchiveImportReceipt): string {
  const lines: string[] = [
    'RECIBO DE IMPORTAÇÃO — QUALIARCHIVE (IMPACTO MNT)',
    `Pacote ID: ${receipt.packageId}`,
    `Schema: ${receipt.schema}`,
    `Data/Hora (UTC): ${receipt.importedAtIso}`,
    `Importado por (PCP): ${receipt.actorName}${receipt.actorEmail ? ` (${receipt.actorEmail})` : ''}`,
    `Resumo: Total=${receipt.totalInPackage} | Criados(PENDENTE)=${receipt.createdCount} (com incertezas=${receipt.createdWithUncertaintiesCount}) | Duplicados=${receipt.duplicateCount} | Erros estruturais=${receipt.errorCount} | Falhas=${receipt.failedCount}`,
    '',
    'ITENS DO PACOTE:',
  ];

  receipt.entries.forEach((entry) => {
    lines.push(
      `#${entry.index + 1} | ${entry.outcome} | Key=${entry.idempotencyKey || '-'} | ${entry.data} | ${entry.matricula} | OS=${entry.workOrder}${entry.handoverId ? ` | DocID=${entry.handoverId}` : ''} | ${entry.detail}`
    );
  });

  return lines.join('\n');
}

function formatRollbackReceiptText(receipt: QualiArchiveRollbackReceipt): string {
  const lines: string[] = [
    'RECIBO DE EXCLUSÃO — ÚLTIMA IMPORTAÇÃO QUALIARCHIVE (IMPACTO MNT)',
    `Pacote ID: ${receipt.packageId}`,
    `Data da importação do pacote: ${receipt.importedAtLabel}`,
    `Exclusão realizada em (UTC): ${receipt.deletedAtIso}`,
    `Responsável PCP: ${receipt.actorName}${receipt.actorEmail ? ` (${receipt.actorEmail})` : ''}`,
    `Quantidade apagada (somente PENDENTE QUALIARCHIVE deste pacote): ${receipt.deletedCount}`,
    `Preservados do pacote (aprovados/rejeitados): ${receipt.preservedNonPendingCount}`,
  ];
  if (receipt.deletedIds.length > 0) {
    lines.push(`IDs removidos: ${receipt.deletedIds.join(', ')}`);
  }
  return lines.join('\n');
}

export const ImportQualiArchiveView: React.FC<ImportQualiArchiveViewProps> = ({
  currentUser,
  bases,
  companies,
  mechanics,
  onImportCompleted,
}) => {
  const [rawJson, setRawJson] = useState('');
  const [importing, setImporting] = useState(false);
  const [packageErrors, setPackageErrors] = useState<string[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<QualiArchiveImportReceipt | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const [loadingRollbackPreview, setLoadingRollbackPreview] = useState(false);
  const [rollbackPreview, setRollbackPreview] = useState<QualiArchiveRollbackPreview | null>(null);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
  const [deletingRollback, setDeletingRollback] = useState(false);
  const [rollbackReceipt, setRollbackReceipt] = useState<QualiArchiveRollbackReceipt | null>(null);
  const [copiedRollbackReceipt, setCopiedRollbackReceipt] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canDeleteLastImport =
    Boolean(currentUser?.uid) &&
    (currentUser.role === 'aprovador' || currentUser.role === 'admin');

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawJson(text);
    setPackageErrors([]);
    setImportError(null);
    setReceipt(null);
    setRollbackNotice(null);
    e.target.value = '';
  };

  const handleDirectImport = async () => {
    setImporting(true);
    setPackageErrors([]);
    setImportError(null);
    setReceipt(null);
    setRollbackReceipt(null);
    setRollbackNotice(null);
    try {
      const result = await importQualiArchiveHandovers({
        rawJson,
        bases,
        companies,
        mechanics,
        actor: currentUser,
      });
      if (!result.ok) {
        setPackageErrors(result.packageErrors);
        return;
      }
      setReceipt(result.receipt);
      onImportCompleted(result.receipt);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Erro ao importar o pacote QualiArchive.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleCopyReceipt = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(formatReceiptText(receipt));
      setCopiedReceipt(true);
      setTimeout(() => setCopiedReceipt(false), 2500);
    } catch {
      setCopiedReceipt(false);
    }
  };

  const handleOpenRollbackConfirmation = async () => {
    if (!canDeleteLastImport) return;
    setLoadingRollbackPreview(true);
    setImportError(null);
    setRollbackNotice(null);
    try {
      const preview = await getLastQualiArchiveImportPreview();
      if (!preview) {
        setRollbackNotice('Nenhuma importação QualiArchive encontrada no banco de dados.');
        setRollbackPreview(null);
      } else {
        setRollbackPreview(preview);
      }
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Não foi possível localizar a última importação QualiArchive.'
      );
    } finally {
      setLoadingRollbackPreview(false);
    }
  };

  const handleConfirmRollbackDelete = async () => {
    if (!rollbackPreview || !canDeleteLastImport) return;
    setDeletingRollback(true);
    setImportError(null);
    try {
      const delReceipt = await deleteLastQualiArchiveImport({
        packageId: rollbackPreview.packageId,
        actor: currentUser,
      });
      setRollbackReceipt(delReceipt);
      if (receipt && receipt.packageId === delReceipt.packageId) {
        setReceipt(null);
      }
      setRollbackPreview(null);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Falha ao apagar os registros pendentes da última importação.'
      );
      setRollbackPreview(null);
    } finally {
      setDeletingRollback(false);
    }
  };

  const handleCopyRollbackReceipt = async () => {
    if (!rollbackReceipt) return;
    try {
      await navigator.clipboard.writeText(formatRollbackReceiptText(rollbackReceipt));
      setCopiedRollbackReceipt(true);
      setTimeout(() => setCopiedRollbackReceipt(false), 2500);
    } catch {
      setCopiedRollbackReceipt(false);
    }
  };

  const handleResetAll = () => {
    setRawJson('');
    setPackageErrors([]);
    setImportError(null);
    setReceipt(null);
    setRollbackReceipt(null);
    setRollbackNotice(null);
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <QualiArchiveDrivePanel
        currentUser={currentUser}
        bases={bases}
        companies={companies}
        mechanics={mechanics}
        onSyncImported={() => {
          setRollbackNotice(null);
        }}
      />

      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#0F4C81] flex items-center gap-1.5">
              <FileJson className="w-4 h-4" />
              <span>Schema {QUALIARCHIVE_SCHEMA_VERSION}</span>
            </div>
            <h1 className="text-lg font-bold text-slate-900">Importar pacote QualiArchive</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-3xl">
              Importação direta para a fila de validação do PCP. Todo item válido e não duplicado entra
              diretamente como <strong>PENDENTE</strong> (inclusive itens incertos, mantendo campos não
              lidos vazios sem chute). Duplicidades por <code className="font-mono">idempotencyKey</code> ou{' '}
              <code className="font-mono">OS + data + matrícula</code> não são criadas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canDeleteLastImport && (
              <button
                type="button"
                onClick={() => void handleOpenRollbackConfirmation()}
                disabled={loadingRollbackPreview || importing || deletingRollback}
                className="min-h-[42px] px-3.5 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-60 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>
                  {loadingRollbackPreview
                    ? 'Verificando pacote...'
                    : 'Apagar última importação QualiArchive'}
                </span>
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Selecionar .json</span>
            </button>
            {(rawJson || packageErrors.length > 0 || receipt || rollbackReceipt) && (
              <button
                type="button"
                onClick={handleResetAll}
                className="min-h-[42px] px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar</span>
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="qualiarchive-json-input"
            className="block text-xs font-semibold text-slate-700"
          >
            Conteúdo JSON do pacote ({QUALIARCHIVE_SCHEMA_VERSION})
          </label>
          <textarea
            id="qualiarchive-json-input"
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            rows={8}
            spellCheck={false}
            placeholder={`{\n  "format": "${QUALIARCHIVE_SCHEMA_VERSION}",\n  "packageId": "pkg_2026_05_01_001",\n  "count": 1,\n  "records": [ { "idempotencyKey": "...", "status": "PENDENTE_ENVIO", "normalized": { ... }, "rawText": "..." } ]\n}`}
            className="w-full px-3.5 py-3 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F4C81] focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Preserva origemRegistro, packageId, idempotencyKey, originalText e incertezas para revisão em Auditoria &amp; Aprovação.
          </span>
          <button
            type="button"
            onClick={() => void handleDirectImport()}
            disabled={importing || deletingRollback}
            className="min-h-[46px] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{importing ? 'Importando pacote...' : 'Importar Pacote QualiArchive'}</span>
          </button>
        </div>
      </div>

      {rollbackNotice && (
        <div className="p-4 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-800">
          {rollbackNotice}
        </div>
      )}

      {/* Package-level Structural Error */}
      {packageErrors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-red-900">
            <XCircle className="w-5 h-5 text-red-700 shrink-0" />
            <span>Erro estrutural no pacote (nenhum registro criado)</span>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-xs text-red-800">
            {packageErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {importError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {importError}
        </div>
      )}

      {/* Rollback Deletion Receipt */}
      {rollbackReceipt && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Recibo de Exclusão · Pacote {rollbackReceipt.packageId}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Quantidade apagada: <strong>{rollbackReceipt.deletedCount}</strong> registro(s) pendente(s)
                  {rollbackReceipt.preservedNonPendingCount > 0
                    ? ` · ${rollbackReceipt.preservedNonPendingCount} registro(s) não pendente(s) preservado(s)`
                    : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyRollbackReceipt}
              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedRollbackReceipt ? (
                <Check className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copiedRollbackReceipt ? 'Recibo copiado' : 'Copiar recibo'}</span>
            </button>
          </div>

          <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
            {formatRollbackReceiptText(rollbackReceipt)}
          </pre>
        </div>
      )}

      {/* Copyable Import Receipt Panel */}
      {receipt && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Recibo de Importação · Pacote {receipt.packageId}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {receipt.createdCount} criada(s) como PENDENTE
                  {receipt.createdWithUncertaintiesCount > 0
                    ? ` (${receipt.createdWithUncertaintiesCount} com incertezas)`
                    : ''}{' '}
                  · {receipt.duplicateCount} duplicada(s) · {receipt.errorCount} erro(s) estrutural(is)
                  {receipt.failedCount > 0 ? ` · ${receipt.failedCount} falha(s)` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyReceipt}
              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedReceipt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedReceipt ? 'Recibo copiado' : 'Copiar recibo'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 border border-emerald-200 bg-emerald-50/40 rounded-xl">
              <div className="text-xs font-semibold text-emerald-800">Criados (Pendente)</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
                {receipt.createdCount}
              </div>
            </div>
            <div className="p-3 border border-amber-200 bg-amber-50/40 rounded-xl">
              <div className="text-xs font-semibold text-amber-800">Entraram c/ Incerteza</div>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-900 mt-0.5">
                {receipt.createdWithUncertaintiesCount}
              </div>
            </div>
            <div className="p-3 border border-slate-200 bg-slate-50 rounded-xl">
              <div className="text-xs font-semibold text-slate-700">Duplicados (Ignorados)</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {receipt.duplicateCount}
              </div>
            </div>
            <div className="p-3 border border-red-200 bg-red-50/40 rounded-xl">
              <div className="text-xs font-semibold text-red-800">Erros Estruturais</div>
              <div className="text-xl font-bold font-mono tabular-nums text-red-900 mt-0.5">
                {receipt.errorCount + receipt.failedCount}
              </div>
            </div>
          </div>

          <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed max-h-80 overflow-y-auto">
            {formatReceiptText(receipt)}
          </pre>

          {receipt.entries.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-slate-700">
                Detalhamento por item ({receipt.entries.length})
              </div>
              <div className="space-y-2">
                {receipt.entries.map((entry) => {
                  const tone =
                    entry.outcome === 'CRIADO'
                      ? entry.hadUncertainties
                        ? 'border-amber-200 bg-amber-50/30 text-amber-900'
                        : 'border-emerald-200 bg-emerald-50/30 text-emerald-900'
                      : entry.outcome === 'IGNORADO_DUPLICADO'
                      ? 'border-slate-200 bg-slate-50 text-slate-800'
                      : 'border-red-200 bg-red-50/40 text-red-900';

                  return (
                    <div
                      key={`${entry.index}-${entry.idempotencyKey}`}
                      className={`p-3 border rounded-xl text-xs space-y-1 ${tone}`}
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                        <strong>#{entry.index + 1}</strong>
                        <span>·</span>
                        <strong>{entry.outcome}</strong>
                        <span>·</span>
                        <span>{entry.matricula}</span>
                        <span>·</span>
                        <span>{entry.data}</span>
                        <span>·</span>
                        <span>OS: {entry.workOrder}</span>
                        {entry.handoverId && (
                          <>
                            <span>·</span>
                            <span>Doc: {entry.handoverId}</span>
                          </>
                        )}
                      </div>
                      <div>{entry.detail}</div>
                      {entry.uncertainties && entry.uncertainties.length > 0 && (
                        <ul className="list-disc pl-4 text-[11px] opacity-90 space-y-0.5">
                          {entry.uncertainties.map((u, idx) => (
                            <li key={idx}>{u}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal for Deleting Last QualiArchive Import */}
      {rollbackPreview && canDeleteLastImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Confirmar exclusão da última importação
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Serão apagados de uma vez somente os registros <strong>PENDENTE</strong> com{' '}
                    <code className="font-mono">origemRegistro = QUALIARCHIVE</code> deste pacote.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !deletingRollback && setRollbackPreview(null)}
                aria-label="Fechar confirmação"
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">packageId:</span>
                <strong className="font-mono text-slate-900 break-all text-right">
                  {rollbackPreview.packageId}
                </strong>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Data do pacote:</span>
                <strong className="font-mono text-slate-900">
                  {rollbackPreview.importedAtLabel}
                </strong>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Quantidade a apagar (PENDENTE):</span>
                <strong className="font-mono text-red-800">
                  {rollbackPreview.pendingCount} registro(s)
                </strong>
              </div>
              {rollbackPreview.preservedNonPendingCount > 0 && (
                <div className="flex justify-between gap-3 pt-1 border-t border-slate-200">
                  <span className="text-slate-600">Preservados (aprovados/rejeitados):</span>
                  <strong className="font-mono text-slate-700">
                    {rollbackPreview.preservedNonPendingCount} registro(s)
                  </strong>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-600">
              Registros aprovados, rejeitados, lançamentos manuais e outros pacotes não serão alterados.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingRollback}
                onClick={() => setRollbackPreview(null)}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingRollback || rollbackPreview.pendingCount === 0}
                onClick={() => void handleConfirmRollbackDelete()}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>
                  {deletingRollback
                    ? 'Apagando...'
                    : `Apagar ${rollbackPreview.pendingCount} registro(s)`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
