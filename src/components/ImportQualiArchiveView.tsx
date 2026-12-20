import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileJson,
  RefreshCw,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react';
import { DEFAULT_CHECK_TYPES, SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import {
  BaseItem,
  CompanyItem,
  HandoverRecord,
  MechanicItem,
  QualiArchiveImportReceipt,
  QualiArchiveItemClassification,
  ServiceStage,
  UserProfile,
} from '../types/handover';
import {
  fetchHandoversForIdempotencyCheck,
  importQualiArchiveHandovers,
} from '../services/firestoreService';
import { extractOsNumbersFromHandover, HandoverDraft } from '../utils/handoverLogic';
import {
  QualiArchivePackageParseResult,
  QualiArchivePreparedItem,
  QUALIARCHIVE_SCHEMA_VERSION,
  revalidateEditedQualiArchiveItem,
  validateAndPrepareQualiArchivePackage,
} from '../utils/qualiArchiveParser';

interface ImportQualiArchiveViewProps {
  currentUser: UserProfile;
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  existingHandovers: HandoverRecord[];
  onImportCompleted: (receipt: QualiArchiveImportReceipt) => void;
}

type ClassificationFilter = 'ALL' | QualiArchiveItemClassification;

const CLASSIFICATION_META: Record<
  QualiArchiveItemClassification,
  { label: string; textClass: string; boxClass: string }
> = {
  NOVO: {
    label: 'NOVO',
    textClass: 'text-emerald-800',
    boxClass: 'border-emerald-200 bg-emerald-50/40',
  },
  DUPLICADO: {
    label: 'DUPLICADO',
    textClass: 'text-slate-700',
    boxClass: 'border-slate-200 bg-slate-50/70',
  },
  INCERTO: {
    label: 'INCERTO',
    textClass: 'text-amber-800',
    boxClass: 'border-amber-200 bg-amber-50/40',
  },
  ERRO: {
    label: 'ERRO',
    textClass: 'text-red-800',
    boxClass: 'border-red-200 bg-red-50/40',
  },
};

function formatReceiptText(receipt: QualiArchiveImportReceipt): string {
  const lines: string[] = [
    'RECIBO DE IMPORTAÇÃO — QUALIARCHIVE (IMPACTO MNT)',
    `Pacote ID: ${receipt.packageId}`,
    `Schema: ${receipt.schema}`,
    `Data/Hora (UTC): ${receipt.importedAtIso}`,
    `Responsável PCP: ${receipt.actorName}${receipt.actorEmail ? ` (${receipt.actorEmail})` : ''}`,
    `Resumo: Total=${receipt.totalInPackage} | Criados(PENDENTE)=${receipt.createdCount} | Duplicados=${receipt.duplicateCount} | Incertos Ignorados=${receipt.uncertainSkippedCount} | Erros=${receipt.errorCount} | Falhas=${receipt.failedCount}`,
    '',
    'ITENS PROCESSADOS:',
  ];

  receipt.entries.forEach((entry) => {
    lines.push(
      `#${entry.index + 1} | ${entry.outcome} | Key=${entry.idempotencyKey || '-'} | ${entry.data} | ${entry.matricula} | OS=${entry.workOrder}${entry.handoverId ? ` | DocID=${entry.handoverId}` : ''} | ${entry.detail}`
    );
  });

  return lines.join('\n');
}

export const ImportQualiArchiveView: React.FC<ImportQualiArchiveViewProps> = ({
  currentUser,
  bases,
  companies,
  mechanics,
  existingHandovers,
  onImportCompleted,
}) => {
  const [rawJson, setRawJson] = useState('');
  const [parseResult, setParseResult] = useState<QualiArchivePackageParseResult | null>(null);
  const [items, setItems] = useState<QualiArchivePreparedItem[]>([]);
  const [filter, setFilter] = useState<ClassificationFilter>('ALL');
  const [selectedUncertainIndex, setSelectedUncertainIndex] = useState<number | null>(null);
  const [dbSnapshotPool, setDbSnapshotPool] = useState<HandoverRecord[]>(existingHandovers);
  const [loadingDb, setLoadingDb] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<QualiArchiveImportReceipt | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [mechanicPickerValue, setMechanicPickerValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDbSnapshotPool((prev) => (prev.length >= existingHandovers.length ? prev : existingHandovers));
  }, [existingHandovers]);

  const activeBases = useMemo(() => bases.filter((b) => b.active), [bases]);
  const activeCompanies = useMemo(() => companies.filter((c) => c.active), [companies]);
  const activeMechanics = useMemo(() => mechanics.filter((m) => m.active), [mechanics]);

  const liveCounts = useMemo(() => {
    return {
      total: items.length,
      novo: items.filter((i) => i.classification === 'NOVO').length,
      duplicado: items.filter((i) => i.classification === 'DUPLICADO').length,
      incerto: items.filter((i) => i.classification === 'INCERTO').length,
      erro: items.filter((i) => i.classification === 'ERRO').length,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'ALL') return items;
    return items.filter((i) => i.classification === filter);
  }, [items, filter]);

  const selectedUncertainItem = useMemo(() => {
    if (selectedUncertainIndex === null) return null;
    return items.find((i) => i.index === selectedUncertainIndex) || null;
  }, [items, selectedUncertainIndex]);

  const selectedItemLiveCheck = useMemo(() => {
    if (!selectedUncertainItem) return null;
    return revalidateEditedQualiArchiveItem(
      selectedUncertainItem,
      selectedUncertainItem.draft,
      dbSnapshotPool,
      items
    );
  }, [selectedUncertainItem, dbSnapshotPool, items]);

  const runPackageValidation = useCallback(
    async (jsonSource: string) => {
      setImportError(null);
      setReceipt(null);
      setLoadingDb(true);
      try {
        const freshPool = await fetchHandoversForIdempotencyCheck(2000).catch(
          () => existingHandovers
        );
        setDbSnapshotPool(freshPool);
        const result = validateAndPrepareQualiArchivePackage(jsonSource, {
          existingHandovers: freshPool,
          bases,
          companies,
          mechanics,
        });
        setParseResult(result);
        setItems(result.items);
        setFilter('ALL');
        const firstUncertain = result.items.find((i) => i.classification === 'INCERTO');
        setSelectedUncertainIndex(firstUncertain ? firstUncertain.index : null);
      } finally {
        setLoadingDb(false);
      }
    },
    [bases, companies, mechanics, existingHandovers]
  );

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawJson(text);
    void runPackageValidation(text);
    e.target.value = '';
  };

  const handleUpdateUncertainDraft = (
    itemIndex: number,
    updater: (prev: HandoverDraft) => HandoverDraft
  ) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.index !== itemIndex) return item;
        const nextDraft = updater(item.draft);
        // If already promoted earlier and edited again, re-check if still valid
        if (item.classification === 'NOVO' && item.wasUncertain) {
          const check = revalidateEditedQualiArchiveItem(item, nextDraft, dbSnapshotPool, prev);
          if (!check.canPromoteToNovo) {
            return {
              ...item,
              draft: nextDraft,
              classification: 'INCERTO',
              resolvedByPcp: false,
            };
          }
        }
        return {
          ...item,
          draft: nextDraft,
        };
      })
    );
  };

  const handlePromoteUncertainToNovo = (itemIndex: number) => {
    const target = items.find((i) => i.index === itemIndex);
    if (!target) return;
    const check = revalidateEditedQualiArchiveItem(target, target.draft, dbSnapshotPool, items);
    if (!check.canPromoteToNovo) return;

    setItems((prev) => {
      const updated = prev.map((item) =>
        item.index === itemIndex
          ? {
              ...item,
              classification: 'NOVO' as const,
              resolvedByPcp: true,
              reasons: ['Validado pelo PCP para criação como PENDENTE.'],
            }
          : item
      );
      const nextUncertain = updated.find(
        (i) => i.classification === 'INCERTO' && i.index !== itemIndex
      );
      setSelectedUncertainIndex(nextUncertain ? nextUncertain.index : itemIndex);
      return updated;
    });
  };

  const handleRevertToUncertain = (itemIndex: number) => {
    setItems((prev) =>
      prev.map((item) =>
        item.index === itemIndex && item.wasUncertain
          ? {
              ...item,
              classification: 'INCERTO' as const,
              resolvedByPcp: false,
            }
          : item
      )
    );
  };

  const handleConfirmImport = async () => {
    if (!parseResult || !parseResult.isPackageValid) return;
    setImporting(true);
    setImportError(null);
    try {
      const importReceipt = await importQualiArchiveHandovers({
        schema: parseResult.schema,
        packageId: parseResult.packageId,
        items,
        actor: currentUser,
      });
      setReceipt(importReceipt);

      // Refresh DB pool & preview state so any immediate re-run shows 0 new creations
      const refreshedPool = await fetchHandoversForIdempotencyCheck(2000).catch(
        () => dbSnapshotPool
      );
      setDbSnapshotPool(refreshedPool);
      const postResult = validateAndPrepareQualiArchivePackage(rawJson, {
        existingHandovers: refreshedPool,
        bases,
        companies,
        mechanics,
      });
      setParseResult(postResult);
      setItems(postResult.items);
      setSelectedUncertainIndex(null);

      onImportCompleted(importReceipt);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Erro ao confirmar a importação do pacote QualiArchive.'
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

  const handleResetAll = () => {
    setRawJson('');
    setParseResult(null);
    setItems([]);
    setFilter('ALL');
    setSelectedUncertainIndex(null);
    setReceipt(null);
    setImportError(null);
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      {/* Header & Instructions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#0F4C81] flex items-center gap-1.5">
              <FileJson className="w-4 h-4" />
              <span>Schema {QUALIARCHIVE_SCHEMA_VERSION}</span>
            </div>
            <h1 className="text-lg font-bold text-slate-900">Importar pacote QualiArchive</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-3xl">
              Carregue o pacote JSON exportado pelo QualiArchive para validação integral antes da gravação.
              Apenas itens classificados como <strong>NOVO</strong> são gravados como <strong>PENDENTE</strong>;
              duplicidades por <code className="font-mono">idempotencyKey</code> ou{' '}
              <code className="font-mono">OS + data + matrícula</code> são bloqueadas automaticamente.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
            {(rawJson || parseResult || receipt) && (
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
          <label htmlFor="qualiarchive-json-input" className="block text-xs font-semibold text-slate-700">
            Conteúdo JSON do pacote ({QUALIARCHIVE_SCHEMA_VERSION})
          </label>
          <textarea
            id="qualiarchive-json-input"
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            rows={7}
            spellCheck={false}
            placeholder={`{\n  "schema": "${QUALIARCHIVE_SCHEMA_VERSION}",\n  "packageId": "pkg_2026_05_01_001",\n  "items": [ ... ]\n}`}
            className="w-full px-3.5 py-3 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F4C81] focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Acesso exclusivo PCP (Aprovador / Admin) · Preserva origem, packageId, idempotencyKey e texto original.
          </span>
          <button
            type="button"
            onClick={() => void runPackageValidation(rawJson)}
            disabled={loadingDb || importing}
            className="min-h-[44px] px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingDb ? 'animate-spin' : ''}`} />
            <span>{loadingDb ? 'Validando contra o banco...' : 'Validar Pacote Completo'}</span>
          </button>
        </div>
      </div>

      {/* Package-level Validation Error */}
      {parseResult && !parseResult.isPackageValid && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-red-900">
            <XCircle className="w-5 h-5 text-red-700 shrink-0" />
            <span>Pacote rejeitado na validação integral</span>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-xs text-red-800">
            {parseResult.packageErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Copyable Receipt Panel */}
      {receipt && (
        <div className="bg-white border border-emerald-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Recibo de Importação · Pacote {receipt.packageId}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {receipt.createdCount} criada(s) como PENDENTE · {receipt.duplicateCount} duplicada(s) ·{' '}
                  {receipt.uncertainSkippedCount} incerta(s) ignorada(s) · {receipt.errorCount} erro(s)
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

          <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
            {formatReceiptText(receipt)}
          </pre>
        </div>
      )}

      {importError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {importError}
        </div>
      )}

      {/* Package Preview + Summary + Side-by-Side PCP Editor */}
      {parseResult && parseResult.isPackageValid && (
        <div className="space-y-5">
          {/* Package Summary & Confirm Action */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-mono text-slate-500">
                  packageId: <strong className="text-slate-900">{parseResult.packageId}</strong>
                  {parseResult.exportedAt ? ` · exportado em ${parseResult.exportedAt}` : ''}
                </div>
                <div className="text-sm font-bold text-slate-900">
                  Prévia do Pacote ({liveCounts.total} {liveCounts.total === 1 ? 'item' : 'itens'})
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleConfirmImport()}
                disabled={importing}
                className="min-h-[46px] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 rounded-xl flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {importing
                    ? 'Gravando registros...'
                    : liveCounts.novo > 0
                    ? `Confirmar Importação (Criar ${liveCounts.novo} Novo${liveCounts.novo > 1 ? 's' : ''} como PENDENTE)`
                    : 'Confirmar Importação (0 criações · Gerar recibo)'}
                </span>
              </button>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 border border-emerald-200 bg-emerald-50/40 rounded-xl">
                <div className="text-xs font-semibold text-emerald-800">Novos (Pendente)</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
                  {liveCounts.novo}
                </div>
              </div>
              <div className="p-3 border border-slate-200 bg-slate-50 rounded-xl">
                <div className="text-xs font-semibold text-slate-700">Duplicados</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {liveCounts.duplicado}
                </div>
              </div>
              <div className="p-3 border border-amber-200 bg-amber-50/40 rounded-xl">
                <div className="text-xs font-semibold text-amber-800">Incertos (Revisão PCP)</div>
                <div className="text-xl font-bold font-mono tabular-nums text-amber-900 mt-0.5">
                  {liveCounts.incerto}
                </div>
              </div>
              <div className="p-3 border border-red-200 bg-red-50/40 rounded-xl">
                <div className="text-xs font-semibold text-red-800">Erros</div>
                <div className="text-xl font-bold font-mono tabular-nums text-red-900 mt-0.5">
                  {liveCounts.erro}
                </div>
              </div>
            </div>

            {liveCounts.incerto > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Existem {liveCounts.incerto} registro(s) <strong>INCERTO</strong>(s). Itens incertos não são
                  criados automaticamente — selecione um item incerto abaixo para conferir o texto original
                  lado a lado e liberar como Novo, se aplicável.
                </span>
              </div>
            )}

            {/* Segmented Filter Tabs */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(
                [
                  { id: 'ALL', label: `Todos (${liveCounts.total})` },
                  { id: 'NOVO', label: `Novos (${liveCounts.novo})` },
                  { id: 'INCERTO', label: `Incertos (${liveCounts.incerto})` },
                  { id: 'DUPLICADO', label: `Duplicados (${liveCounts.duplicado})` },
                  { id: 'ERRO', label: `Erros (${liveCounts.erro})` },
                ] as { id: ClassificationFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    filter === tab.id
                      ? 'bg-[#0F4C81] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Side-by-side PCP Editor for selected INCERTO (or PCP-resolved) item */}
          {selectedUncertainItem && (
            <div className="bg-white border border-amber-300 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <div className="text-xs font-semibold text-amber-800">
                    Revisão lado a lado pelo PCP · Item #{selectedUncertainItem.index + 1} ·{' '}
                    {selectedUncertainItem.classification}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 mt-0.5">
                    {selectedUncertainItem.draft.matricula || 'Sem matrícula'} ·{' '}
                    {selectedUncertainItem.draft.data || 'Sem data'} ·{' '}
                    {selectedUncertainItem.draft.empresa || 'Empresa não definida'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedUncertainIndex(null)}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg self-start cursor-pointer"
                >
                  Fechar editor
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* LEFT COLUMN: Original Text + Reasons */}
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-700">
                    Texto Original do Pacote (somente leitura)
                  </div>
                  <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[260px] max-h-[520px] overflow-y-auto">
                    {selectedUncertainItem.originalText || '(vazio)'}
                  </pre>

                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
                    <div className="text-xs font-semibold text-amber-900">
                      Motivos de incerteza / observações
                    </div>
                    <ul className="list-disc pl-4 text-xs text-amber-900 space-y-0.5">
                      {selectedUncertainItem.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                    <div className="text-[11px] font-mono text-amber-800 pt-1 break-all">
                      idempotencyKey: {selectedUncertainItem.idempotencyKey}
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN: PCP Editable Fields */}
                <div className="space-y-3.5">
                  <div className="text-xs font-semibold text-slate-700">
                    Campos Estruturados Editáveis (PCP)
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Base Operacional *
                      </label>
                      <select
                        value={selectedUncertainItem.draft.base}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            base: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">Selecione a base...</option>
                        {!activeBases.some((b) => b.code === selectedUncertainItem.draft.base) &&
                          selectedUncertainItem.draft.base && (
                            <option value={selectedUncertainItem.draft.base}>
                              {selectedUncertainItem.draft.base} (fora do catálogo)
                            </option>
                          )}
                        {activeBases.map((b) => (
                          <option key={b.id} value={b.code}>
                            {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Empresa / Companhia *
                      </label>
                      <select
                        value={selectedUncertainItem.draft.empresa}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            empresa: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">Selecione a empresa...</option>
                        {!activeCompanies.some(
                          (c) => c.name === selectedUncertainItem.draft.empresa
                        ) &&
                          selectedUncertainItem.draft.empresa && (
                            <option value={selectedUncertainItem.draft.empresa}>
                              {selectedUncertainItem.draft.empresa} (não catalogada)
                            </option>
                          )}
                        {activeCompanies.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name} ({c.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Matrícula *
                      </label>
                      <input
                        type="text"
                        value={selectedUncertainItem.draft.matricula}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            matricula: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Data *
                      </label>
                      <input
                        type="date"
                        value={selectedUncertainItem.draft.data}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            data: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Entrada Real (HH:MM) *
                      </label>
                      <input
                        type="time"
                        value={selectedUncertainItem.draft.entradaReal}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            entradaReal: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Saída Real (HH:MM) *
                      </label>
                      <input
                        type="time"
                        value={selectedUncertainItem.draft.saidaReal}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            saidaReal: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Voo
                      </label>
                      <input
                        type="text"
                        value={selectedUncertainItem.draft.voo}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            voo: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tipo Check
                      </label>
                      <select
                        value={selectedUncertainItem.draft.tipoCheck}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            tipoCheck: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        {!DEFAULT_CHECK_TYPES.includes(selectedUncertainItem.draft.tipoCheck) &&
                          selectedUncertainItem.draft.tipoCheck && (
                            <option value={selectedUncertainItem.draft.tipoCheck}>
                              {selectedUncertainItem.draft.tipoCheck}
                            </option>
                          )}
                        {DEFAULT_CHECK_TYPES.map((ct) => (
                          <option key={ct} value={ct}>
                            {ct}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        WO / OS 1
                      </label>
                      <input
                        type="text"
                        value={selectedUncertainItem.draft.wo1}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            wo1: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Obs WO 1
                      </label>
                      <input
                        type="text"
                        value={selectedUncertainItem.draft.wo1Obs}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            wo1Obs: e.target.value,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Situação do Serviço
                      </label>
                      <select
                        value={selectedUncertainItem.draft.serviceStage}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            serviceStage: e.target.value as ServiceStage,
                          }))
                        }
                        className="w-full min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        {(Object.keys(SERVICE_STAGE_LABELS) as ServiceStage[]).map((st) => (
                          <option key={st} value={st}>
                            {SERVICE_STAGE_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Hora Extra Geral (HH:MM)
                      </label>
                      <input
                        type="text"
                        value={selectedUncertainItem.draft.horaExtra}
                        onChange={(e) =>
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                            ...d,
                            horaExtra: e.target.value,
                          }))
                        }
                        placeholder="00:00"
                        className="w-full min-h-[40px] px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Team Catalog Selector */}
                  <div className="space-y-2 pt-1">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Equipe (somente mecânicos cadastrados no sistema) *
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={mechanicPickerValue}
                        onChange={(e) => setMechanicPickerValue(e.target.value)}
                        className="flex-1 min-h-[40px] px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">Adicionar mecânico do catálogo...</option>
                        {activeMechanics.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} (IMP {m.codImp} · {m.base})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const mec = activeMechanics.find((m) => m.id === mechanicPickerValue);
                          if (!mec) return;
                          handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => {
                            if (d.teamCodes.includes(mec.codImp)) return d;
                            return {
                              ...d,
                              teamNames: [...d.teamNames, mec.name],
                              teamCodes: [...d.teamCodes, mec.codImp],
                              teamOvertimeMinutes: [...(d.teamOvertimeMinutes || []), 0],
                            };
                          });
                          setMechanicPickerValue('');
                        }}
                        className="min-h-[40px] px-3.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        Adicionar
                      </button>
                    </div>

                    {selectedUncertainItem.draft.teamNames.length > 0 ? (
                      <div className="space-y-1">
                        {selectedUncertainItem.draft.teamNames.map((name, mIdx) => (
                          <div
                            key={`${name}-${mIdx}`}
                            className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                          >
                            <span className="font-medium text-slate-800">
                              {name} · IMP {selectedUncertainItem.draft.teamCodes[mIdx] || '-'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                                  ...d,
                                  teamNames: d.teamNames.filter((_, idx) => idx !== mIdx),
                                  teamCodes: d.teamCodes.filter((_, idx) => idx !== mIdx),
                                  teamOvertimeMinutes: (d.teamOvertimeMinutes || []).filter(
                                    (_, idx) => idx !== mIdx
                                  ),
                                }))
                              }
                              className="text-xs text-red-700 hover:underline cursor-pointer"
                            >
                              Remover
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-amber-800">
                        Nenhum mecânico selecionado na equipe.
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Pendências / Serviços Executados / Onde Parou
                    </label>
                    <textarea
                      rows={2}
                      value={selectedUncertainItem.draft.pendenciasProximoTurno}
                      onChange={(e) =>
                        handleUpdateUncertainDraft(selectedUncertainItem.index, (d) => ({
                          ...d,
                          pendenciasProximoTurno: e.target.value,
                        }))
                      }
                      placeholder="Pendências para o próximo turno..."
                      className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  {/* Live Validation Feedback */}
                  {selectedItemLiveCheck && (
                    <div className="space-y-2 pt-1">
                      {selectedItemLiveCheck.duplicateInfo && (
                        <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                          Duplicidade detectada após edição ({selectedItemLiveCheck.duplicateInfo.matchedTarget}).
                          Este item não pode ser liberado como Novo.
                        </div>
                      )}
                      {selectedItemLiveCheck.validationErrors.length > 0 && (
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                          {selectedItemLiveCheck.validationErrors.join(' ')}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        {selectedUncertainItem.classification === 'INCERTO' ? (
                          <button
                            type="button"
                            disabled={!selectedItemLiveCheck.canPromoteToNovo}
                            onClick={() => handlePromoteUncertainToNovo(selectedUncertainItem.index)}
                            className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl cursor-pointer"
                          >
                            Validar e mover para Novos (PENDENTE)
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRevertToUncertain(selectedUncertainItem.index)}
                            className="min-h-[42px] px-4 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-xl cursor-pointer"
                          >
                            Voltar para Incerto (não criar)
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Items Preview Table / List */}
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const meta = CLASSIFICATION_META[item.classification];
              const osSummary = extractOsNumbersFromHandover(item.draft);
              const isSelected = selectedUncertainIndex === item.index;
              const isEditableUncertain =
                item.classification === 'INCERTO' || (item.wasUncertain && item.resolvedByPcp);

              return (
                <div
                  key={`${item.index}-${item.idempotencyKey}`}
                  className={`bg-white border rounded-2xl p-4 space-y-2 ${
                    isSelected ? 'border-amber-400 ring-1 ring-amber-300' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-slate-500">#{item.index + 1}</span>
                      <span className={`font-bold ${meta.textClass}`}>
                        {meta.label}
                        {item.resolvedByPcp ? ' (revisado PCP)' : ''}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {item.draft.matricula || 'SEM MATRÍCULA'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-700">{item.draft.data || 'SEM DATA'}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-700">
                        Base {item.draft.base || '-'} · {item.draft.empresa || '-'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600">OS: {osSummary}</span>
                    </div>

                    {isEditableUncertain && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedUncertainIndex(isSelected ? null : item.index)
                        }
                        className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg self-start sm:self-auto cursor-pointer"
                      >
                        {isSelected ? 'Ocultar revisão' : 'Revisar lado a lado'}
                      </button>
                    )}
                  </div>

                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      Turno: <strong className="font-mono">{item.draft.entradaReal || '--:--'}</strong> –{' '}
                      <strong className="font-mono">{item.draft.saidaReal || '--:--'}</strong>
                    </span>
                    <span>
                      Equipe:{' '}
                      {item.draft.teamNames.length > 0
                        ? item.draft.teamNames
                            .map((n, idx) => `${n} (${item.draft.teamCodes[idx] || '-'})`)
                            .join(', ')
                        : 'Não definida'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 break-all">
                      Key: {item.idempotencyKey || '(ausente)'}
                    </span>
                  </div>

                  {item.reasons.length > 0 && (
                    <div className={`p-2.5 border rounded-xl text-xs ${meta.boxClass} ${meta.textClass}`}>
                      {item.reasons.join(' | ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
