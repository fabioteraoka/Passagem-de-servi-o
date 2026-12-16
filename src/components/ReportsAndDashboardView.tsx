import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Save,
} from 'lucide-react';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import {
  BaseItem,
  BillableStatus,
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  UserProfile,
} from '../types/handover';
import {
  buildCompanyBillingSummaries,
  buildMechanicDailyRows,
  buildMechanicDailySubtotals,
  buildMechanicSummaries,
  buildUnifiedMonthlyBillingData,
  exportHandoversToExcel,
  exportHandoversToPdf,
  exportUnifiedBillingToExcel,
  ReportLayoutPreference,
  ReportModelType,
  UnifiedBillingRow,
} from '../utils/exporters';
import {
  formatMonthUpperPt,
  getImpactoLogoPngDataUrl,
  resolveCompanyBrandProfile,
} from '../utils/companyBranding';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  getTotalOvertimeMinutesFromRecord,
  parseFlexibleDurationHHMM,
} from '../utils/handoverLogic';
import {
  HandoverReportControlsPatch,
  updateHandoverReportControls,
} from '../services/firestoreService';
import { ReportBrandHeader } from './ReportBrandHeader';

interface ReportsAndDashboardViewProps {
  currentUser: UserProfile;
  handovers: HandoverRecord[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  bases: BaseItem[];
  onGoToApproval: () => void;
  onNotify?: (msg: string) => void;
}

interface InlineEditDraft {
  arrInfo: string;
  depInfo: string;
  billable: BillableStatus;
  osReceived: boolean;
  maskReceived: boolean;
  pcpObs: string;
  reportSummaryOverride: string;
  additionalServices: string;
  scheduleText: string;
  maintenanceText: string;
}

function getCurrentMonthString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function createDraftFromRow(row: UnifiedBillingRow): InlineEditDraft {
  return {
    arrInfo: row.record.arrInfo || '',
    depInfo: row.record.depInfo || '',
    billable: row.record.billable || 'SIM',
    osReceived: Boolean(row.record.osReceived),
    maskReceived: Boolean(row.record.maskReceived),
    pcpObs: row.record.pcpObs || '',
    reportSummaryOverride: row.record.reportSummaryOverride || '',
    additionalServices: row.record.additionalServices || '',
    scheduleText:
      row.overtimeScheduleMinutes > 0
        ? formatMinutesToHHMM(row.overtimeScheduleMinutes)
        : '',
    maintenanceText:
      row.overtimeMaintenanceMinutes > 0
        ? formatMinutesToHHMM(row.overtimeMaintenanceMinutes)
        : '',
  };
}

function parseDurationTextToMinutes(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d{1,3}$/.test(trimmed)) return Math.min(10000, Number(trimmed) * 60);
  return Math.min(10000, parseFlexibleDurationHHMM(trimmed));
}

export function ReportsAndDashboardView({
  currentUser,
  handovers,
  companies,
  mechanics,
  bases,
  onGoToApproval,
  onNotify,
}: ReportsAndDashboardViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [baseFilter, setBaseFilter] = useState('TODAS');
  const [companyFilter, setCompanyFilter] = useState('TODAS');
  const [scopeFilter, setScopeFilter] = useState<'APROVADOS' | 'VALIDOS'>('APROVADOS');
  const [activeModel, setActiveModel] = useState<ReportModelType>('MENSAL_COBRANCA_UNIFICADO');
  const [monthFilter, setMonthFilter] = useState(getCurrentMonthString());
  const [mechanicFilterKey, setMechanicFilterKey] = useState('TODOS');
  const [layoutPreference, setLayoutPreference] =
    useState<ReportLayoutPreference>('AUTO_EMPRESA');
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  const [rowDrafts, setRowDrafts] = useState<Record<string, InlineEditDraft>>({});
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    void getImpactoLogoPngDataUrl();
  }, []);

  const uniqueBases = useMemo(
    () =>
      Array.from(
        new Set([
          ...bases.filter((b) => b.active).map((b) => b.code),
          ...handovers.map((h) => h.base).filter(Boolean),
        ])
      ).sort(),
    [bases, handovers]
  );

  const periodRecords = useMemo(() => {
    return handovers.filter((h) => {
      if (dateFrom && h.data < dateFrom) return false;
      if (dateTo && h.data > dateTo) return false;
      if (baseFilter !== 'TODAS' && h.base !== baseFilter) return false;
      if (companyFilter !== 'TODAS' && h.empresa !== companyFilter) return false;
      return true;
    });
  }, [handovers, dateFrom, dateTo, baseFilter, companyFilter]);

  const unapprovedInPeriod = useMemo(
    () => periodRecords.filter((h) => h.approvalStatus === 'PENDENTE').length,
    [periodRecords]
  );

  const flaggedInPeriod = useMemo(
    () =>
      periodRecords.filter((h) => h.approvalStatus === 'PENDENTE' && h.auditFlagsCount > 0)
        .length,
    [periodRecords]
  );

  const reportRecords = useMemo(() => {
    if (scopeFilter === 'APROVADOS') {
      return periodRecords.filter((h) => h.approvalStatus === 'APROVADO');
    }
    return periodRecords.filter((h) => h.approvalStatus !== 'REJEITADO');
  }, [periodRecords, scopeFilter]);

  const unifiedReport = useMemo(
    () =>
      buildUnifiedMonthlyBillingData(reportRecords, mechanics, {
        monthFilter,
        baseFilter,
        variant: 'COMPLETO_PCP',
      }),
    [reportRecords, mechanics, monthFilter, baseFilter]
  );

  const mechanicOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    for (const r of reportRecords) {
      r.teamCodes.forEach((code, idx) => {
        const name = r.teamNames[idx] || `Mecânico ${code}`;
        const key = `${code}::${name}`;
        if (!map.has(key)) {
          map.set(key, { key, label: `${name} (IMP ${code})` });
        }
      });
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [reportRecords]);

  const mechanicRows = useMemo(
    () => buildMechanicSummaries(reportRecords),
    [reportRecords]
  );

  const dailyMechanicRows = useMemo(
    () => buildMechanicDailyRows(reportRecords, monthFilter, mechanicFilterKey),
    [reportRecords, monthFilter, mechanicFilterKey]
  );

  const dailySubtotals = useMemo(
    () => buildMechanicDailySubtotals(dailyMechanicRows),
    [dailyMechanicRows]
  );

  const dailyTotals = useMemo(() => {
    const regularMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.regularMinutes, 0);
    const overtimeMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.overtimeMinutes, 0);
    const totalMinutes = dailyMechanicRows.reduce((acc, d) => acc + d.totalMinutes, 0);
    return { regularMinutes, overtimeMinutes, totalMinutes };
  }, [dailyMechanicRows]);

  const companyRows = useMemo(
    () => buildCompanyBillingSummaries(reportRecords, companies),
    [reportRecords, companies]
  );

  const totals = useMemo(() => {
    const durationMin = reportRecords.reduce((acc, r) => acc + r.durationMinutes, 0);
    const manHoursMin = reportRecords.reduce((acc, r) => acc + r.totalManHoursMinutes, 0);
    const overtimeMin = reportRecords.reduce(
      (acc, r) => acc + getTotalOvertimeMinutesFromRecord(r),
      0
    );
    return { durationMin, manHoursMin, overtimeMin };
  }, [reportRecords]);

  const maxCompanyMinutes = useMemo(
    () => Math.max(1, ...companyRows.map((c) => c.manHoursMinutes)),
    [companyRows]
  );

  const maxMechMinutes = useMemo(
    () => Math.max(1, ...mechanicRows.map((m) => m.totalMinutes)),
    [mechanicRows]
  );

  const selectedMechanicLabel =
    mechanicFilterKey === 'TODOS'
      ? 'Todos os Mecânicos'
      : mechanicOptions.find((m) => m.key === mechanicFilterKey)?.label || mechanicFilterKey;

  const isMonthlyModel =
    activeModel === 'MENSAL_COBRANCA_UNIFICADO' ||
    activeModel === 'MENSAL_MECANICO_DIARIO';

  const periodLabel =
    isMonthlyModel && monthFilter
      ? monthFilter
      : `${dateFrom || 'Inicio'}_a_${dateTo || 'Atual'}`;
  const filterSummary = `Base: ${baseFilter} · Empresa: ${companyFilter} · Escopo: ${
    scopeFilter === 'APROVADOS' ? 'Somente Aprovados' : 'Aprovados + Pendentes'
  }`;

  const effectiveBrandProfile = useMemo(() => {
    let targetName = companyFilter;
    if (targetName === 'TODAS') {
      const distinct = Array.from(
        new Set(reportRecords.map((r) => r.empresa).filter(Boolean))
      );
      if (distinct.length === 1) {
        targetName = distinct[0];
      }
    }
    const match = companies.find(
      (c) => c.name.toLowerCase() === targetName.toLowerCase()
    );
    return resolveCompanyBrandProfile(targetName, match?.code);
  }, [companyFilter, reportRecords, companies]);

  const effectiveLayoutKey =
    layoutPreference === 'UNIFICADO'
      ? 'UNIFICADO'
      : effectiveBrandProfile.layoutKey;

  const brandedReportTitle = effectiveBrandProfile.buildReportTitle(
    baseFilter,
    companyFilter === 'TODAS' && effectiveBrandProfile.key === 'TODAS'
  );
  const brandedMonthLabel = formatMonthUpperPt(monthFilter, periodLabel);

  const canValidate = currentUser.role === 'aprovador' || currentUser.role === 'admin';

  const runExport = async (kind: string, fn: () => Promise<void>) => {
    setExportingKind(kind);
    setInlineError(null);
    try {
      await fn();
    } catch (err) {
      setInlineError(
        err instanceof Error ? err.message : 'Erro ao gerar arquivo de exportação.'
      );
    } finally {
      setExportingKind(null);
    }
  };

  const getRowDraft = (row: UnifiedBillingRow): InlineEditDraft =>
    rowDrafts[row.handoverId] || createDraftFromRow(row);

  const updateRowDraft = (
    row: UnifiedBillingRow,
    patch: Partial<InlineEditDraft>
  ) => {
    setInlineError(null);
    setRowDrafts((prev) => ({
      ...prev,
      [row.handoverId]: {
        ...(prev[row.handoverId] || createDraftFromRow(row)),
        ...patch,
      },
    }));
  };

  const isRowDirty = (row: UnifiedBillingRow): boolean => {
    const edited = rowDrafts[row.handoverId];
    if (!edited) return false;
    const baseline = createDraftFromRow(row);
    return (
      edited.arrInfo !== baseline.arrInfo ||
      edited.depInfo !== baseline.depInfo ||
      edited.billable !== baseline.billable ||
      edited.osReceived !== baseline.osReceived ||
      edited.maskReceived !== baseline.maskReceived ||
      edited.pcpObs !== baseline.pcpObs ||
      edited.reportSummaryOverride !== baseline.reportSummaryOverride ||
      edited.additionalServices !== baseline.additionalServices ||
      edited.scheduleText !== baseline.scheduleText ||
      edited.maintenanceText !== baseline.maintenanceText
    );
  };

  const handleSaveRow = async (row: UnifiedBillingRow) => {
    const draft = getRowDraft(row);
    const controls: HandoverReportControlsPatch = {
      arrInfo: draft.arrInfo,
      depInfo: draft.depInfo,
      billable: draft.billable,
      osReceived: draft.osReceived,
      maskReceived: draft.maskReceived,
      pcpObs: draft.pcpObs,
      reportSummaryOverride: draft.reportSummaryOverride,
      additionalServices: draft.additionalServices,
      overtimeScheduleMinutes: parseDurationTextToMinutes(draft.scheduleText),
      overtimeMaintenanceMinutes: parseDurationTextToMinutes(draft.maintenanceText),
    };

    setSavingRowId(row.handoverId);
    setInlineError(null);
    try {
      await updateHandoverReportControls(row.handoverId, controls, currentUser);
      setRowDrafts((prev) => {
        const next = { ...prev };
        delete next[row.handoverId];
        return next;
      });
      onNotify?.(`Controles PCP salvos para ${row.matricula} (${row.dataFormatted}).`);
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao atualizar controles PCP.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // keep original
      }
      setInlineError(`Não foi possível salvar ${row.matricula}: ${msg}`);
    } finally {
      setSavingRowId(null);
    }
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      {/* Filter & Export Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Painel Gerencial e Relatório Mensal de Cobrança
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Emissão unificada para faturamento (EuroAtlantic, Atlas, Kalitta, Wamos, Korean), conferência PCP e produtividade por mecânico.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={reportRecords.length === 0 || exportingKind !== null}
              onClick={() =>
                void runExport('PDF', () =>
                  exportHandoversToPdf(
                    activeModel,
                    reportRecords,
                    companies,
                    periodLabel,
                    filterSummary,
                    {
                      monthFilter,
                      mechanicFilterKey,
                      mechanicLabel: selectedMechanicLabel,
                      mechanicsCatalog: mechanics,
                      baseFilter,
                      companyFilter,
                      layoutPreference,
                    }
                  )
                )
              }
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: effectiveBrandProfile.primaryHex }}
            >
              <FileText className="w-4 h-4" />
              <span>{exportingKind === 'PDF' ? 'Gerando PDF...' : 'Exportar PDF'}</span>
            </button>
            <button
              type="button"
              disabled={
                exportingKind !== null ||
                (activeModel === 'MENSAL_COBRANCA_UNIFICADO'
                  ? unifiedReport.rows.length === 0
                  : reportRecords.length === 0)
              }
              onClick={() => {
                if (activeModel === 'MENSAL_COBRANCA_UNIFICADO') {
                  void runExport('EXCEL_PCP', () =>
                    exportUnifiedBillingToExcel(
                      reportRecords,
                      mechanics,
                      {
                        monthFilter,
                        baseFilter,
                        companyFilter,
                        periodLabel,
                        companiesCatalog: companies,
                        layoutPreference,
                      },
                      'COMPLETO_PCP'
                    )
                  );
                } else {
                  void runExport('EXCEL_PCP', () =>
                    exportHandoversToExcel(reportRecords, companies, periodLabel, {
                      monthFilter,
                      mechanicFilterKey,
                      companyFilter,
                    })
                  );
                }
              }}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>
                {exportingKind === 'EXCEL_PCP'
                  ? 'Gerando Excel...'
                  : activeModel === 'MENSAL_COBRANCA_UNIFICADO'
                  ? 'Excel Completo (PCP)'
                  : 'Exportar Excel (.xlsx)'}
              </span>
            </button>
            {activeModel === 'MENSAL_COBRANCA_UNIFICADO' && (
              <button
                type="button"
                disabled={unifiedReport.rows.length === 0 || exportingKind !== null}
                onClick={() =>
                  void runExport('EXCEL_CLIENTE', () =>
                    exportUnifiedBillingToExcel(
                      reportRecords,
                      mechanics,
                      {
                        monthFilter,
                        baseFilter,
                        companyFilter,
                        periodLabel,
                        companiesCatalog: companies,
                        layoutPreference,
                      },
                      'CLIENTE'
                    )
                  )
                }
                className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>
                  {exportingKind === 'EXCEL_CLIENTE'
                    ? 'Gerando Excel...'
                    : 'Excel Cliente (Limpo)'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Data Inicial</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Data Final</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Base</label>
            <select
              value={baseFilter}
              onChange={(e) => setBaseFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas Bases</option>
              {uniqueBases.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Empresa</label>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas Empresas</option>
              {companies.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Validação</label>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as 'APROVADOS' | 'VALIDOS')}
              className="w-full min-h-[42px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="APROVADOS">Somente Aprovados</option>
              <option value="VALIDOS">Incluir Pendentes</option>
            </select>
          </div>
        </div>

        {unapprovedInPeriod > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                Existem <strong>{unapprovedInPeriod}</strong> registro(s) pendente(s) de validação neste período
                {flaggedInPeriod > 0 ? ` (${flaggedInPeriod} com alertas de duplicidade/divergência)` : ''}.
              </span>
            </div>
            {canValidate && (
              <button
                type="button"
                onClick={onGoToApproval}
                className="self-start sm:self-auto px-3 py-1.5 font-semibold text-amber-950 bg-amber-200/80 hover:bg-amber-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Revisar na Auditoria
              </button>
            )}
          </div>
        )}
      </section>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Atendimentos no Relatório</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {reportRecords.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {scopeFilter === 'APROVADOS' ? 'Apenas validados' : 'Aprovados + pendentes'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Horas de Aeronave</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {formatMinutesToDecimalHours(totals.durationMin)}h
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {formatMinutesToHHMM(totals.durationMin)} acumulados
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Total Homem-Hora (HH)</div>
          <div className="text-2xl font-bold text-[#0F4C81] tabular-nums mt-1">
            {formatMinutesToDecimalHours(totals.manHoursMin)}h
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            HE Geral: {formatMinutesToHHMM(totals.overtimeMin)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Empresas Atendidas</div>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {companyRows.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Companhias com registro no filtro</div>
        </div>
      </div>

      {/* Visual Breakdown Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Homem-Hora por Empresa (Top 8)
          </h3>
          {companyRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Sem registros válidos no filtro atual.
            </p>
          ) : (
            <div className="space-y-3">
              {companyRows.slice(0, 8).map((c) => {
                const pct = Math.round((c.manHoursMinutes / maxCompanyMinutes) * 100);
                return (
                  <div key={c.empresa} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 truncate pr-2">
                        {c.empresa}
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        {formatMinutesToDecimalHours(c.manHoursMinutes)}h ({c.handoversCount} atend.)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0F4C81] rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Horas Trabalhadas por Mecânico (Top 8)
          </h3>
          {mechanicRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Sem registros válidos no filtro atual.
            </p>
          ) : (
            <div className="space-y-3">
              {mechanicRows.slice(0, 8).map((m) => {
                const pct = Math.round((m.totalMinutes / maxMechMinutes) * 100);
                return (
                  <div key={`${m.codImp}-${m.name}`} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 truncate pr-2">
                        {m.name} <span className="font-mono text-slate-500">(IMP {m.codImp})</span>
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        {formatMinutesToHHMM(m.totalMinutes)} ({formatMinutesToDecimalHours(m.totalMinutes)}h)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-700 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Report Model Selector & Data Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
            {(
              [
                { id: 'MENSAL_COBRANCA_UNIFICADO', label: 'Relatório Mensal de Cobrança' },
                { id: 'MENSAL_MECANICO_DIARIO', label: 'Mensal por Mecânico (Dia a Dia)' },
                { id: 'PRODUTIVIDADE_MECANICO', label: 'Consolidado por Mecânico' },
                { id: 'FATURAMENTO_EMPRESA', label: 'Homem-Hora por Empresa' },
                { id: 'PASSAGEM_OPERACIONAL', label: 'Passagem Operacional' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveModel(m.id)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeModel === m.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={reportRecords.length === 0 || exportingKind !== null}
            onClick={() =>
              void runExport('PDF_MODEL', () =>
                exportHandoversToPdf(
                  activeModel,
                  reportRecords,
                  companies,
                  periodLabel,
                  filterSummary,
                  {
                    monthFilter,
                    mechanicFilterKey,
                    mechanicLabel: selectedMechanicLabel,
                    mechanicsCatalog: mechanics,
                    baseFilter,
                    companyFilter,
                    layoutPreference,
                  }
                )
              )
            }
            className="self-start sm:self-auto min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exportingKind === 'PDF_MODEL' ? 'Gerando...' : 'Baixar PDF deste modelo'}</span>
          </button>
        </div>

        {/* Visual Corporate Header: IMPACTO MNT + Selected Client Airline */}
        <ReportBrandHeader
          profile={effectiveBrandProfile}
          reportTitle={brandedReportTitle}
          monthLabel={brandedMonthLabel}
          baseLabel={baseFilter === 'TODAS' ? 'TODAS BASES' : baseFilter}
          activeLayoutLabel={
            effectiveLayoutKey === 'UNIFICADO'
              ? 'Modelo Unificado (Todos Operadores)'
              : effectiveBrandProfile.layoutLabel
          }
          metrics={
            activeModel === 'MENSAL_COBRANCA_UNIFICADO'
              ? [
                  { label: 'TOTAL DE ITENS', value: String(unifiedReport.totals.count), highlight: true },
                  { label: 'FATURÁVEIS', value: String(unifiedReport.totals.billableCount) },
                  {
                    label: 'DURAÇÃO',
                    value: formatMinutesToHHMM(unifiedReport.totals.durationMinutes),
                  },
                  {
                    label: 'HE ATRASO / GT',
                    value: formatMinutesToHHMM(unifiedReport.totals.overtimeScheduleMinutes),
                  },
                  {
                    label: 'HE MANUTENÇÃO',
                    value: formatMinutesToHHMM(unifiedReport.totals.overtimeMaintenanceMinutes),
                  },
                  {
                    label: 'HE GERAL',
                    value: formatMinutesToHHMM(unifiedReport.totals.heGeralMinutes),
                    highlight: true,
                  },
                ]
              : [
                  { label: 'ATENDIMENTOS', value: String(reportRecords.length), highlight: true },
                  {
                    label: 'HORAS AERONAVE',
                    value: `${formatMinutesToDecimalHours(totals.durationMin)}h`,
                  },
                  {
                    label: 'HOMEM-HORA (HH)',
                    value: `${formatMinutesToDecimalHours(totals.manHoursMin)}h`,
                    highlight: true,
                  },
                  { label: 'HE GERAL', value: formatMinutesToHHMM(totals.overtimeMin) },
                  { label: 'OPERADORES', value: String(companyRows.length) },
                  { label: 'ESCOPO', value: scopeFilter === 'APROVADOS' ? 'APROVADOS' : 'GERAL' },
                ]
          }
        />

        {/* Model: Unified Monthly Billing Report */}
        {activeModel === 'MENSAL_COBRANCA_UNIFICADO' && (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Mês de Referência
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="month"
                      value={monthFilter}
                      onChange={(e) => setMonthFilter(e.target.value)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                    {monthFilter && (
                      <button
                        type="button"
                        onClick={() => setMonthFilter('')}
                        className="min-h-[40px] px-2.5 text-xs text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
                      >
                        Todos
                      </button>
                    )}
                  </div>
                </div>

                {effectiveBrandProfile.layoutKey !== 'UNIFICADO' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Formato das Colunas
                    </label>
                    <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setLayoutPreference('AUTO_EMPRESA')}
                        className={`min-h-[30px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          layoutPreference === 'AUTO_EMPRESA'
                            ? 'text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                        style={
                          layoutPreference === 'AUTO_EMPRESA'
                            ? { backgroundColor: effectiveBrandProfile.primaryHex }
                            : undefined
                        }
                      >
                        Padrão {effectiveBrandProfile.shortCode}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutPreference('UNIFICADO')}
                        className={`min-h-[30px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          layoutPreference === 'UNIFICADO'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Unificado
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={unifiedReport.rows.length === 0 || exportingKind !== null}
                  onClick={() =>
                    void runExport('EXCEL_PCP_INLINE', () =>
                      exportUnifiedBillingToExcel(
                        reportRecords,
                        mechanics,
                        {
                          monthFilter,
                          baseFilter,
                          companyFilter,
                          periodLabel,
                          companiesCatalog: companies,
                          layoutPreference,
                        },
                        'COMPLETO_PCP'
                      )
                    )
                  }
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-emerald-950 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>
                    {exportingKind === 'EXCEL_PCP_INLINE'
                      ? 'Gerando...'
                      : 'Excel Completo (PCP)'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={unifiedReport.rows.length === 0 || exportingKind !== null}
                  onClick={() =>
                    void runExport('EXCEL_CLIENT_INLINE', () =>
                      exportUnifiedBillingToExcel(
                        reportRecords,
                        mechanics,
                        {
                          monthFilter,
                          baseFilter,
                          companyFilter,
                          periodLabel,
                          companiesCatalog: companies,
                          layoutPreference,
                        },
                        'CLIENTE'
                      )
                    )
                  }
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {exportingKind === 'EXCEL_CLIENT_INLINE'
                      ? 'Gerando...'
                      : 'Excel Cliente (Limpo)'}
                  </span>
                </button>
              </div>
            </div>

            {inlineError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {inlineError}
              </div>
            )}

            {unifiedReport.rows.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Nenhum atendimento encontrado para os filtros e mês selecionados.
              </p>
            ) : (
              <div
                className="overflow-x-auto border rounded-xl"
                style={{ borderColor: effectiveBrandProfile.borderHex }}
              >
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr
                      className="text-[11px] font-semibold text-white"
                      style={{ backgroundColor: effectiveBrandProfile.primaryHex }}
                    >
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        {effectiveLayoutKey === 'UNIFICADO'
                          ? 'DATA / BASE / CIA'
                          : 'DATA'}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        {effectiveLayoutKey === 'UNIFICADO'
                          ? "Nº O'S / MATRÍCULA"
                          : "Nº O'S / AERONAVE"}
                      </th>
                      {effectiveLayoutKey !== 'KALITTA' &&
                        effectiveLayoutKey !== 'ORBITAL_WAMOS' && (
                          <th className="py-2.5 px-3 whitespace-nowrap">
                            {effectiveLayoutKey === 'ATLAS' ||
                            effectiveLayoutKey === 'KOREAN_AVION'
                              ? 'VOO CHEGADA / SAÍDA'
                              : 'ARR / DEP'}
                          </th>
                        )}
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        {effectiveLayoutKey === 'EUROATLANTIC' ||
                        effectiveLayoutKey === 'ORBITAL_WAMOS'
                          ? 'CHECK / EQUIPE'
                          : 'SERVIÇO EXEC. / EQUIPE'}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        {effectiveLayoutKey === 'ATLAS'
                          ? 'INICIO / TÉRMINO / DUR.'
                          : 'INICIO / TÉRMINO'}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">
                        {effectiveLayoutKey === 'ORBITAL_WAMOS'
                          ? 'OVERTIME'
                          : effectiveLayoutKey === 'KOREAN_AVION'
                          ? 'HH 2 EXTRA'
                          : effectiveLayoutKey === 'ATLAS' ||
                            effectiveLayoutKey === 'KALITTA'
                          ? 'HE SCHED / MANUT.'
                          : 'HE GERAL'}
                      </th>
                      <th className="py-2.5 px-3 min-w-[220px]">
                        {effectiveLayoutKey === 'ATLAS' ||
                        effectiveLayoutKey === 'KOREAN_AVION'
                          ? 'ADICIONAIS / OBSERVAÇÃO'
                          : effectiveLayoutKey === 'ORBITAL_WAMOS'
                          ? "TAREFAS O'S / RESUMO"
                          : 'ADICIONAIS / RESUMO'}
                      </th>
                      {canValidate && (
                        <>
                          <th className="py-2.5 px-3 whitespace-nowrap">COBRAR?</th>
                          <th className="py-2.5 px-3 whitespace-nowrap text-center">
                            O&apos;S / MÁSC.
                          </th>
                          <th className="py-2.5 px-3 min-w-[150px]">OBS PCP</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">AÇÕES</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {unifiedReport.rows.map((row) => {
                      const d = getRowDraft(row);
                      const dirty = isRowDirty(row);
                      const expanded = Boolean(expandedRows[row.handoverId]);
                      const savingThis = savingRowId === row.handoverId;

                      return (
                        <React.Fragment key={row.handoverId}>
                          <tr
                            className={`align-top ${
                              row.billable === 'NAO'
                                ? 'bg-slate-50/70 opacity-75'
                                : 'hover:bg-slate-50/60'
                            }`}
                          >
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                                {row.dataFormatted}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                <span className="font-mono font-semibold">{row.base}</span> ·{' '}
                                {row.empresa}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-900">
                                {row.matricula}
                              </div>
                              <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                                OS: {row.osNumbers}
                              </div>
                            </td>

                            {(effectiveLayoutKey !== 'KALITTA' &&
                              effectiveLayoutKey !== 'ORBITAL_WAMOS') && (
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {canValidate ? (
                                  <div className="space-y-1 w-24">
                                    <input
                                      type="text"
                                      value={d.arrInfo}
                                      onChange={(e) =>
                                        updateRowDraft(row, { arrInfo: e.target.value })
                                      }
                                      placeholder={row.arrInfo}
                                      maxLength={FIELD_LIMITS.arrDepInfoMax}
                                      aria-label={`ARR ${row.matricula}`}
                                      className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                                    />
                                    <input
                                      type="text"
                                      value={d.depInfo}
                                      onChange={(e) =>
                                        updateRowDraft(row, { depInfo: e.target.value })
                                      }
                                      placeholder={row.depInfo}
                                      maxLength={FIELD_LIMITS.arrDepInfoMax}
                                      aria-label={`DEP ${row.matricula}`}
                                      className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                                    />
                                  </div>
                                ) : (
                                  <div className="font-mono text-[11px] text-slate-700">
                                    <div>ARR: {row.arrInfo}</div>
                                    <div>DEP: {row.depInfo}</div>
                                  </div>
                                )}
                              </td>
                            )}

                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">{row.tipoCheck}</div>
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                {row.mechanics.filter((m) => m !== 'N/A').join(', ')} (
                                <span className="font-mono tabular-nums">{row.quantMec}</span>)
                              </div>
                            </td>

                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                              <div className="text-slate-900">
                                {row.inicio}–{row.termino}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Dur: {formatMinutesToHHMM(row.durationMinutes)}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-bold text-[#0F4C81]">
                                {formatMinutesToHHMM(row.heGeralMinutes)}
                              </div>
                              {(row.overtimeScheduleMinutes > 0 ||
                                row.overtimeMaintenanceMinutes > 0) && (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  A:{formatMinutesToHHMM(row.overtimeScheduleMinutes)} M:
                                  {formatMinutesToHHMM(row.overtimeMaintenanceMinutes)}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 max-w-xs">
                              {row.additionalServices !== 'N/A' && (
                                <div className="text-[11px] font-semibold text-slate-800 mb-0.5">
                                  Adic: {row.additionalServices}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-600 line-clamp-2">
                                {row.resumo}
                              </div>
                            </td>

                            {canValidate && (
                              <>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <select
                                    value={d.billable}
                                    onChange={(e) =>
                                      updateRowDraft(row, {
                                        billable: e.target.value as BillableStatus,
                                      })
                                    }
                                    aria-label={`Cobrar ${row.matricula}`}
                                    className="px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white"
                                  >
                                    <option value="SIM">SIM</option>
                                    <option value="NAO">NÃO</option>
                                    <option value="N/A">N/A</option>
                                  </select>
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <div className="flex flex-col gap-1 items-start">
                                    <label className="flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={d.osReceived}
                                        onChange={(e) =>
                                          updateRowDraft(row, { osReceived: e.target.checked })
                                        }
                                        className="w-3.5 h-3.5 accent-[#0F4C81]"
                                      />
                                      <span>O&apos;S</span>
                                    </label>
                                    <label className="flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={d.maskReceived}
                                        onChange={(e) =>
                                          updateRowDraft(row, { maskReceived: e.target.checked })
                                        }
                                        className="w-3.5 h-3.5 accent-[#0F4C81]"
                                      />
                                      <span>Másc.</span>
                                    </label>
                                  </div>
                                </td>

                                <td className="py-2.5 px-3">
                                  <input
                                    type="text"
                                    value={d.pcpObs}
                                    onChange={(e) =>
                                      updateRowDraft(row, { pcpObs: e.target.value })
                                    }
                                    maxLength={FIELD_LIMITS.pcpObsMax}
                                    placeholder="OBS PCP..."
                                    aria-label={`OBS PCP ${row.matricula}`}
                                    className="w-full min-w-[130px] px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
                                  />
                                </td>

                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedRows((prev) => ({
                                          ...prev,
                                          [row.handoverId]: !prev[row.handoverId],
                                        }))
                                      }
                                      title="Editar resumo, adicionais e quebras de HE"
                                      className="min-h-[32px] px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded flex items-center gap-1 cursor-pointer"
                                    >
                                      {expanded ? (
                                        <ChevronUp className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      )}
                                      <span>Detalhes</span>
                                    </button>
                                    {dirty && (
                                      <button
                                        type="button"
                                        disabled={savingThis}
                                        onClick={() => handleSaveRow(row)}
                                        className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded flex items-center gap-1 cursor-pointer"
                                      >
                                        <Save className="w-3 h-3" />
                                        <span>{savingThis ? '...' : 'Salvar'}</span>
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </>
                            )}
                          </tr>

                          {canValidate && expanded && (
                            <tr className="bg-slate-50/90">
                              <td
                                colSpan={
                                  effectiveLayoutKey === 'KALITTA' ||
                                  effectiveLayoutKey === 'ORBITAL_WAMOS'
                                    ? 10
                                    : 11
                                }
                                className="p-3 border-t border-slate-200"
                              >
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                      HE Atraso / GT (hh:mm)
                                    </label>
                                    <input
                                      type="text"
                                      value={d.scheduleText}
                                      onChange={(e) =>
                                        updateRowDraft(row, { scheduleText: e.target.value })
                                      }
                                      placeholder="00:00"
                                      className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                      HE Manutenção (hh:mm)
                                    </label>
                                    <input
                                      type="text"
                                      value={d.maintenanceText}
                                      onChange={(e) =>
                                        updateRowDraft(row, { maintenanceText: e.target.value })
                                      }
                                      placeholder="00:00"
                                      className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                                    />
                                  </div>
                                  <div className="md:col-span-2">
                                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                      Serviços Adicionais (N2, Lift, DDT, Pino/Fone)
                                    </label>
                                    <input
                                      type="text"
                                      value={d.additionalServices}
                                      onChange={(e) =>
                                        updateRowDraft(row, { additionalServices: e.target.value })
                                      }
                                      maxLength={FIELD_LIMITS.additionalServicesMax}
                                      placeholder="Ex: 1x Garrafa de Nitrogênio..."
                                      className="w-full min-h-[36px] px-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white"
                                    />
                                  </div>
                                  <div className="md:col-span-4 flex flex-col sm:flex-row sm:items-end gap-2">
                                    <div className="flex-1">
                                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                        RESUMO p/ Relatório (deixe vazio para usar resumo consolidado automático)
                                      </label>
                                      <textarea
                                        rows={2}
                                        value={d.reportSummaryOverride}
                                        onChange={(e) =>
                                          updateRowDraft(row, {
                                            reportSummaryOverride: e.target.value,
                                          })
                                        }
                                        maxLength={FIELD_LIMITS.reportSummaryMax}
                                        placeholder={row.resumo}
                                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      disabled={!dirty || savingThis}
                                      onClick={() => handleSaveRow(row)}
                                      className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer shrink-0"
                                    >
                                      <Save className="w-3.5 h-3.5" />
                                      <span>{savingThis ? 'Salvando...' : 'Salvar Alterações'}</span>
                                    </button>
                                  </div>
                                </div>

                                {unifiedReport.mechanicColumns.some(
                                  (m) => (row.perMechanicMinutes[m.key] || 0) > 0
                                ) && (
                                  <div className="mt-2.5 pt-2 border-t border-slate-200 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700">
                                    <strong className="text-slate-900">HE por Mecânico:</strong>
                                    {unifiedReport.mechanicColumns.map((m) => {
                                      const mins = row.perMechanicMinutes[m.key] || 0;
                                      if (!mins) return null;
                                      return (
                                        <span key={m.key} className="font-mono">
                                          {m.name}: {formatMinutesToHHMM(mins)}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr
                      className="border-t-2 text-xs font-bold text-slate-900"
                      style={{
                        backgroundColor: effectiveBrandProfile.tintHex,
                        borderColor: effectiveBrandProfile.primaryHex,
                      }}
                    >
                      <td className="py-3 px-3">TOTAIS</td>
                      <td
                        className="py-3 px-3"
                        colSpan={
                          effectiveLayoutKey === 'KALITTA' ||
                          effectiveLayoutKey === 'ORBITAL_WAMOS'
                            ? 2
                            : 3
                        }
                      >
                        {unifiedReport.totals.count} atendimento(s) ·{' '}
                        {unifiedReport.totals.billableCount} faturável(is)
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums">
                        {formatMinutesToHHMM(unifiedReport.totals.durationMinutes)}
                      </td>
                      <td
                        className="py-3 px-3 text-right font-mono tabular-nums"
                        style={{ color: effectiveBrandProfile.primaryHex }}
                      >
                        {formatMinutesToHHMM(unifiedReport.totals.heGeralMinutes)}
                      </td>
                      <td className="py-3 px-3" colSpan={canValidate ? 5 : 1} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Model: Mensal por Mecânico (Dia a Dia / Passagem a Passagem) */}
        {activeModel === 'MENSAL_MECANICO_DIARIO' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Mês de Referência
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="flex-1 min-h-[40px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                  {monthFilter && (
                    <button
                      type="button"
                      onClick={() => setMonthFilter('')}
                      className="min-h-[40px] px-2.5 text-xs text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
                    >
                      Todos
                    </button>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Mecânico (Cód. IMP)
                </label>
                <select
                  value={mechanicFilterKey}
                  onChange={(e) => setMechanicFilterKey(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TODOS">Todos os Mecânicos</option>
                  {mechanicOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Daily Subtotals Summary Strip */}
            {dailySubtotals.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Resumo Dia a Dia ({dailySubtotals.length} dia(s) com lançamento)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {dailySubtotals.map((day) => (
                    <div
                      key={day.data}
                      className="border border-slate-200 rounded-lg p-2.5 bg-slate-50/70"
                    >
                      <div className="text-[11px] font-mono font-semibold text-slate-900 tabular-nums">
                        {day.data.split('-').reverse().join('/')}
                      </div>
                      <div className="text-xs font-mono font-bold text-[#0F4C81] tabular-nums mt-0.5">
                        {formatMinutesToHHMM(day.totalMinutes)} ({formatMinutesToDecimalHours(day.totalMinutes)}h)
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        {day.passagensCount} passagem(ns)
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Chronological Handover-by-Handover Table with Monthly Sum */}
            {dailyMechanicRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Nenhuma passagem encontrada para {selectedMechanicLabel} no período selecionado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 pr-3">Data</th>
                      <th className="py-3 pr-3">Mecânico / IMP</th>
                      <th className="py-3 pr-3">Base / Empresa</th>
                      <th className="py-3 pr-3">Matrícula / Voo</th>
                      <th className="py-3 pr-3">Horário</th>
                      <th className="py-3 pr-3 text-right">H. Normais</th>
                      <th className="py-3 pr-3 text-right">H. Extra</th>
                      <th className="py-3 pr-3 text-right">Total Passagem</th>
                      <th className="py-3 text-right">Decimal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {dailyMechanicRows.map((d) => (
                      <tr key={`${d.handoverId}-${d.codImp}-${d.mechanicName}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {d.data.split('-').reverse().join('/')}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-800">
                          {d.mechanicName}{' '}
                          <span className="font-mono text-slate-500">(IMP {d.codImp})</span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          <span className="font-mono">{d.base}</span> · {d.empresa}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-900 whitespace-nowrap">
                          {d.matricula}
                          {d.voo ? ` · ${d.voo}` : ''}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {d.entradaReal}–{d.saidaReal}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-800">
                          {formatMinutesToHHMM(d.regularMinutes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                          {formatMinutesToHHMM(d.overtimeMinutes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                          {formatMinutesToHHMM(d.totalMinutes)}
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMinutesToDecimalHours(d.totalMinutes)}h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-bold text-slate-900">
                      <td className="py-3 pr-3">SOMATÓRIA DO MÊS</td>
                      <td className="py-3 pr-3" colSpan={4}>
                        {dailyMechanicRows.length} passagem(ns) · {dailySubtotals.length} dia(s)
                      </td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.regularMinutes)}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.overtimeMinutes)}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono text-[#0F4C81] tabular-nums">
                        {formatMinutesToHHMM(dailyTotals.totalMinutes)}
                      </td>
                      <td className="py-3 text-right font-mono text-emerald-700 tabular-nums">
                        {formatMinutesToDecimalHours(dailyTotals.totalMinutes)}h
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {activeModel === 'PRODUTIVIDADE_MECANICO' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Cód. IMP</th>
                  <th className="py-3 pr-4">Mecânico</th>
                  <th className="py-3 pr-4 text-right">Atend.</th>
                  <th className="py-3 pr-4 text-right">Horas Normais</th>
                  <th className="py-3 pr-4 text-right">Hora Extra</th>
                  <th className="py-3 pr-4 text-right">Total (Decimal)</th>
                  <th className="py-3">Empresas Atendidas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mechanicRows.map((m) => (
                  <tr key={`${m.codImp}-${m.name}`} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-900">
                      {m.codImp}
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-900">{m.name}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {m.handoversCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToHHMM(m.regularMinutes)}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToHHMM(m.overtimeMinutes)}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                      {formatMinutesToDecimalHours(m.totalMinutes)}h
                    </td>
                    <td className="py-3 text-xs text-slate-600">{m.companies.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeModel === 'FATURAMENTO_EMPRESA' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Empresa</th>
                  <th className="py-3 pr-4">Cód.</th>
                  <th className="py-3 pr-4 text-right">Atend.</th>
                  <th className="py-3 pr-4 text-right">Horas Aeronave</th>
                  <th className="py-3 pr-4 text-right">Homem-Hora (HH)</th>
                  <th className="py-3 text-right">Hora Extra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companyRows.map((c) => (
                  <tr key={c.empresa} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-medium text-slate-900">{c.empresa}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-600">{c.code}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {c.handoversCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {formatMinutesToDecimalHours(c.serviceDurationMinutes)}h
                    </td>
                    <td className="py-3 pr-4 text-right font-mono font-semibold text-[#0F4C81] tabular-nums">
                      {formatMinutesToDecimalHours(c.manHoursMinutes)}h
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-slate-700">
                      {formatMinutesToDecimalHours(c.overtimeMinutes)}h
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeModel === 'PASSAGEM_OPERACIONAL' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-4">Data / Base</th>
                  <th className="py-3 pr-4">Matrícula / Empresa</th>
                  <th className="py-3 pr-4">Horário / HH</th>
                  <th className="py-3 pr-4">Situação / Onde Parou</th>
                  <th className="py-3 pr-4">Resp. Continuação</th>
                  <th className="py-3">Release</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportRecords.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                      {r.data} · {r.base}
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      <strong className="font-mono text-slate-900">{r.matricula}</strong> · {r.empresa}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                      {r.entradaReal}–{r.saidaReal} ({formatMinutesToDecimalHours(r.totalManHoursMinutes)}h)
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {SERVICE_STAGE_LABELS[r.serviceStage]}
                      {r.whereStopped ? ` — ${r.whereStopped}` : ''}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {r.nextResponsibleName || '-'}
                    </td>
                    <td className="py-3 font-mono text-xs text-slate-700">
                      {r.releaseNum || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
