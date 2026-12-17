import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import {
  BaseItem,
  BillableStatus,
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  TimeSheetAdjustment,
  UserProfile,
} from '../types/handover';
import {
  buildAllMechanicTimeSheets,
  buildCompanyBillingSummaries,
  buildMechanicSummaries,
  buildMechanicTimeSheet,
  buildUnifiedMonthlyBillingData,
  exportHandoversToExcel,
  exportHandoversToPdf,
  exportMechanicTimeSheetExcel,
  exportMechanicTimeSheetPdf,
  exportUnifiedBillingToExcel,
  finalizeMechanicTimeSheetDocument,
  formatIsoDatePtShort,
  listMechanicTimeSheetOptions,
  MechanicTimeSheetDocument,
  MechanicTimeSheetRow,
  ReportLayoutPreference,
  ReportModelType,
  UnifiedBillingRow,
} from '../utils/exporters';
import {
  formatMonthUpperPt,
  getImpactoLogoPngDataUrl,
  IMPACTO_BRAND,
  resolveCompanyBrandProfile,
} from '../utils/companyBranding';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  getTotalOvertimeMinutesFromRecord,
  parseFlexibleDurationHHMM,
} from '../utils/handoverLogic';
import {
  fetchTimeSheetAdjustments,
  HandoverReportControlsPatch,
  makeTimeSheetAdjustmentId,
  saveTimeSheetAdjustmentsBatch,
  TimeSheetAdjustmentUpsertInput,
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

  // Per-mechanic Time Sheet cloud persistence + local draft edits (approver/admin only)
  interface TsRowDraftPatch {
    isoDate?: string;
    prefix?: string;
    workOrder?: string;
    empresa?: string;
    startTime?: string;
    endTime?: string;
    isTransit?: boolean;
    overtimeText?: string;
    tasks?: string;
    remarks?: string;
  }

  interface TsMetaDraftPatch {
    attendanceOverride?: number | null;
    employeeCodeOverride?: string;
    mechanicNameOverride?: string;
  }

  const [savedTimeSheetAdjustments, setSavedTimeSheetAdjustments] = useState<
    TimeSheetAdjustment[]
  >([]);
  const [loadingTsAdjustments, setLoadingTsAdjustments] = useState(false);
  const [savingTimeSheet, setSavingTimeSheet] = useState(false);
  const [showHiddenRowsPanel, setShowHiddenRowsPanel] = useState(false);

  const [tsRowEdits, setTsRowEdits] = useState<Record<string, TsRowDraftPatch>>({});
  const [tsHiddenOverrides, setTsHiddenOverrides] = useState<Record<string, boolean>>({});
  const [tsManualAddedByScope, setTsManualAddedByScope] = useState<
    Record<string, MechanicTimeSheetRow[]>
  >({});
  const [tsManualDeletedByScope, setTsManualDeletedByScope] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [tsMetaEdits, setTsMetaEdits] = useState<Record<string, TsMetaDraftPatch>>({});
  const [showAddManualModal, setShowAddManualModal] = useState(false);
  const [manualDraft, setManualDraft] = useState({
    isoDate: `${getCurrentMonthString()}-01`,
    prefix: '',
    workOrder: '',
    empresa: '',
    startTime: '08:00',
    endTime: '12:00',
    isTransit: false,
    overtimeText: '00:00',
    tasks: '',
    remarks: '',
  });

  const activeTsMonthKey = (monthFilter || '').trim() || 'ALL';

  const loadTimeSheetAdjustments = useCallback(async (targetMonth: string) => {
    setLoadingTsAdjustments(true);
    try {
      const items = await fetchTimeSheetAdjustments((targetMonth || '').trim() || 'ALL');
      setSavedTimeSheetAdjustments(items);
    } catch (err) {
      console.warn('Erro ao carregar correções do Time Sheet:', err);
    } finally {
      setLoadingTsAdjustments(false);
    }
  }, []);

  useEffect(() => {
    void getImpactoLogoPngDataUrl();
  }, []);

  useEffect(() => {
    void loadTimeSheetAdjustments(monthFilter);
  }, [monthFilter, loadTimeSheetAdjustments]);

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

  // Payroll / Time Sheet records ALWAYS aggregate across ALL airlines attended by a mechanic
  const payrollScopeRecords = useMemo(() => {
    return handovers.filter((h) => {
      if (dateFrom && h.data < dateFrom) return false;
      if (dateTo && h.data > dateTo) return false;
      if (baseFilter !== 'TODAS' && h.base !== baseFilter) return false;
      if (scopeFilter === 'APROVADOS') return h.approvalStatus === 'APROVADO';
      return h.approvalStatus !== 'REJEITADO';
    });
  }, [handovers, dateFrom, dateTo, baseFilter, scopeFilter]);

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

  const mechanicOptions = useMemo(
    () =>
      listMechanicTimeSheetOptions(
        payrollScopeRecords,
        mechanics,
        monthFilter,
        savedTimeSheetAdjustments
      ),
    [payrollScopeRecords, mechanics, monthFilter, savedTimeSheetAdjustments]
  );

  const applyTimeSheetDrafts = useCallback(
    (savedDoc: MechanicTimeSheetDocument): MechanicTimeSheetDocument => {
      const scopeKey = `${activeTsMonthKey}::${savedDoc.mechanicKey}`;
      const deletedManualMap = tsManualDeletedByScope[scopeKey] || {};
      const draftManualRows = tsManualAddedByScope[scopeKey] || [];
      const metaPatch = tsMetaEdits[scopeKey];

      const applyPatchToRow = (row: MechanicTimeSheetRow): MechanicTimeSheetRow => {
        const editKey = `${scopeKey}::${row.rowId}`;
        const edit = tsRowEdits[editKey];
        if (!edit) return row;
        const nextIso = edit.isoDate !== undefined ? edit.isoDate : row.isoDate;
        return {
          ...row,
          isoDate: nextIso,
          dateFormatted: formatIsoDatePtShort(nextIso),
          prefix: edit.prefix !== undefined ? edit.prefix : row.prefix,
          workOrder: edit.workOrder !== undefined ? edit.workOrder : row.workOrder,
          empresa: edit.empresa !== undefined ? edit.empresa : row.empresa,
          startTime: edit.startTime !== undefined ? edit.startTime : row.startTime,
          endTime: edit.endTime !== undefined ? edit.endTime : row.endTime,
          isTransit: edit.isTransit !== undefined ? edit.isTransit : row.isTransit,
          overtimeMinutes:
            edit.overtimeText !== undefined
              ? parseDurationTextToMinutes(edit.overtimeText)
              : row.overtimeMinutes,
          tasks: edit.tasks !== undefined ? edit.tasks : row.tasks,
          remarks: edit.remarks !== undefined ? edit.remarks : row.remarks,
        };
      };

      const visibleRows: MechanicTimeSheetRow[] = [];
      const hiddenRows: MechanicTimeSheetRow[] = [];

      for (const row of savedDoc.rows) {
        if (row.isManual && deletedManualMap[row.rowId]) {
          continue;
        }
        const hideOverride = tsHiddenOverrides[`${scopeKey}::${row.rowId}`];
        if (!row.isManual && hideOverride === true) {
          hiddenRows.push(row);
          continue;
        }
        visibleRows.push(applyPatchToRow(row));
      }

      for (const hRow of savedDoc.hiddenRows) {
        const hideOverride = tsHiddenOverrides[`${scopeKey}::${hRow.rowId}`];
        if (hideOverride === false) {
          visibleRows.push(applyPatchToRow(hRow));
        } else {
          hiddenRows.push(hRow);
        }
      }

      for (const mRow of draftManualRows) {
        visibleRows.push(applyPatchToRow(mRow));
      }

      visibleRows.sort((a, b) => {
        const dCmp = a.isoDate.localeCompare(b.isoDate);
        if (dCmp !== 0) return dCmp;
        return a.startTime.localeCompare(b.startTime);
      });

      const attendanceOverride =
        metaPatch?.attendanceOverride !== undefined
          ? metaPatch.attendanceOverride
          : savedDoc.attendanceOverride;
      const employeeCodeOverride =
        metaPatch?.employeeCodeOverride !== undefined
          ? metaPatch.employeeCodeOverride
          : savedDoc.employeeCodeOverride;
      const mechanicNameOverride =
        metaPatch?.mechanicNameOverride !== undefined
          ? metaPatch.mechanicNameOverride
          : savedDoc.mechanicNameOverride;

      return finalizeMechanicTimeSheetDocument({
        mechanicKey: savedDoc.mechanicKey,
        codImp: savedDoc.codImp,
        mechanicName: savedDoc.mechanicName,
        monthFilter: savedDoc.monthFilter,
        rows: visibleRows,
        hiddenRows,
        attendanceOverride,
        employeeCodeOverride,
        mechanicNameOverride,
        lastCorrectedByName: savedDoc.lastCorrectedByName,
      });
    },
    [
      activeTsMonthKey,
      tsRowEdits,
      tsHiddenOverrides,
      tsManualAddedByScope,
      tsManualDeletedByScope,
      tsMetaEdits,
    ]
  );

  const allTimeSheets = useMemo(() => {
    const rawDocs = buildAllMechanicTimeSheets(
      payrollScopeRecords,
      mechanics,
      monthFilter,
      savedTimeSheetAdjustments
    );
    return rawDocs.map(applyTimeSheetDrafts);
  }, [
    payrollScopeRecords,
    mechanics,
    monthFilter,
    savedTimeSheetAdjustments,
    applyTimeSheetDrafts,
  ]);

  const selectedTimeSheet: MechanicTimeSheetDocument | null = useMemo(() => {
    if (mechanicFilterKey === 'TODOS') return null;
    const baseDoc = buildMechanicTimeSheet(
      payrollScopeRecords,
      mechanics,
      mechanicFilterKey,
      monthFilter,
      savedTimeSheetAdjustments
    );
    return applyTimeSheetDrafts(baseDoc);
  }, [
    mechanicFilterKey,
    payrollScopeRecords,
    mechanics,
    monthFilter,
    savedTimeSheetAdjustments,
    applyTimeSheetDrafts,
  ]);

  const activeScopeKey = selectedTimeSheet
    ? `${activeTsMonthKey}::${selectedTimeSheet.mechanicKey}`
    : '';

  const pendingTsChangesCount = useMemo(() => {
    if (!activeScopeKey) return 0;
    const prefix = `${activeScopeKey}::`;
    let count = 0;
    count += Object.keys(tsRowEdits).filter((k) => k.startsWith(prefix)).length;
    count += Object.keys(tsHiddenOverrides).filter((k) => k.startsWith(prefix)).length;
    count += (tsManualAddedByScope[activeScopeKey] || []).length;
    count += Object.values(tsManualDeletedByScope[activeScopeKey] || {}).filter(Boolean).length;
    if (tsMetaEdits[activeScopeKey]) count += 1;
    return count;
  }, [
    activeScopeKey,
    tsRowEdits,
    tsHiddenOverrides,
    tsManualAddedByScope,
    tsManualDeletedByScope,
    tsMetaEdits,
  ]);

  const mechanicRows = useMemo(
    () => buildMechanicSummaries(reportRecords),
    [reportRecords]
  );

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

  const activeTimeSheetsToExport = useMemo(() => {
    if (mechanicFilterKey !== 'TODOS' && selectedTimeSheet) {
      return selectedTimeSheet.rows.length > 0 ? [selectedTimeSheet] : [];
    }
    return allTimeSheets;
  }, [mechanicFilterKey, selectedTimeSheet, allTimeSheets]);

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

  const discardActiveTimeSheetDraft = () => {
    if (!activeScopeKey) return;
    const prefix = `${activeScopeKey}::`;
    setTsRowEdits((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(prefix)) delete next[k];
      });
      return next;
    });
    setTsHiddenOverrides((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(prefix)) delete next[k];
      });
      return next;
    });
    setTsManualAddedByScope((prev) => {
      const next = { ...prev };
      delete next[activeScopeKey];
      return next;
    });
    setTsManualDeletedByScope((prev) => {
      const next = { ...prev };
      delete next[activeScopeKey];
      return next;
    });
    setTsMetaEdits((prev) => {
      const next = { ...prev };
      delete next[activeScopeKey];
      return next;
    });
    setInlineError(null);
  };

  const handleSaveTimeSheetChanges = async () => {
    if (!canValidate || !selectedTimeSheet || !activeScopeKey) return;
    setSavingTimeSheet(true);
    setInlineError(null);

    try {
      const mechKey = selectedTimeSheet.mechanicKey;
      const scopePrefix = `${activeScopeKey}::`;
      const savedForScope = savedTimeSheetAdjustments.filter(
        (a) => a.monthFilter === activeTsMonthKey && a.mechanicKey === mechKey
      );
      const savedByRowId = new Map(savedForScope.map((a) => [a.rowId, a]));

      const upserts: TimeSheetAdjustmentUpsertInput[] = [];
      const deleteIds = new Set<string>();
      const rowById = new Map(selectedTimeSheet.rows.map((r) => [r.rowId, r]));
      const addedManualSet = new Set(
        (tsManualAddedByScope[activeScopeKey] || []).map((r) => r.rowId)
      );
      const deletedManualMap = tsManualDeletedByScope[activeScopeKey] || {};

      // 1. Header / Attendance metadata override
      const metaPatch = tsMetaEdits[activeScopeKey];
      if (metaPatch) {
        const savedMeta = savedByRowId.get('meta');
        const nextAtt =
          metaPatch.attendanceOverride !== undefined
            ? metaPatch.attendanceOverride === null
              ? -1
              : Math.max(0, Math.round(metaPatch.attendanceOverride))
            : savedMeta?.attendanceOverride ?? -1;
        const nextEmp = (
          metaPatch.employeeCodeOverride !== undefined
            ? metaPatch.employeeCodeOverride
            : savedMeta?.employeeCodeOverride ?? ''
        ).trim();
        const nextName = (
          metaPatch.mechanicNameOverride !== undefined
            ? metaPatch.mechanicNameOverride
            : savedMeta?.mechanicNameOverride ?? ''
        ).trim();

        const metaDocId = makeTimeSheetAdjustmentId(activeTsMonthKey, mechKey, 'meta');
        if (nextAtt < 0 && !nextEmp && !nextName) {
          if (savedMeta) deleteIds.add(savedMeta.id || metaDocId);
        } else {
          upserts.push({
            id: metaDocId,
            monthFilter: activeTsMonthKey,
            mechanicKey: mechKey,
            rowId: 'meta',
            kind: 'SHEET_META',
            isoDate: '',
            prefix: '',
            workOrder: '',
            empresa: '',
            base: '',
            startTime: '',
            endTime: '',
            isTransit: false,
            overtimeMinutes: 0,
            regularMinutes: 0,
            tasks: '',
            remarks: '',
            attendanceOverride: nextAtt,
            employeeCodeOverride: nextEmp,
            mechanicNameOverride: nextName,
          });
        }
      }

      // 2. Hidden / Restored handover rows
      Object.entries(tsHiddenOverrides).forEach(([fullKey, hideFlag]) => {
        if (!fullKey.startsWith(scopePrefix)) return;
        const rowId = fullKey.slice(scopePrefix.length);
        const docId = makeTimeSheetAdjustmentId(activeTsMonthKey, mechKey, rowId);
        if (hideFlag) {
          upserts.push({
            id: docId,
            monthFilter: activeTsMonthKey,
            mechanicKey: mechKey,
            rowId,
            kind: 'HIDDEN_ROW',
            isoDate: '',
            prefix: '',
            workOrder: '',
            empresa: '',
            base: '',
            startTime: '',
            endTime: '',
            isTransit: false,
            overtimeMinutes: 0,
            regularMinutes: 0,
            tasks: '',
            remarks: '',
            attendanceOverride: -1,
            employeeCodeOverride: '',
            mechanicNameOverride: '',
          });
        } else if (
          savedByRowId.get(rowId)?.kind === 'HIDDEN_ROW' &&
          !tsRowEdits[`${scopePrefix}${rowId}`]
        ) {
          deleteIds.add(savedByRowId.get(rowId)?.id || docId);
        }
      });

      // 3. Inline row edits (existing handover rows OR already-saved manual rows)
      Object.keys(tsRowEdits).forEach((fullKey) => {
        if (!fullKey.startsWith(scopePrefix)) return;
        const rowId = fullKey.slice(scopePrefix.length);
        if (tsHiddenOverrides[fullKey] === true) return;
        if (deletedManualMap[rowId]) return;
        if (addedManualSet.has(rowId)) return;
        const finalRow = rowById.get(rowId);
        if (!finalRow) return;

        const docId = makeTimeSheetAdjustmentId(activeTsMonthKey, mechKey, rowId);
        upserts.push({
          id: docId,
          monthFilter: activeTsMonthKey,
          mechanicKey: mechKey,
          rowId,
          kind: finalRow.isManual ? 'MANUAL_ROW' : 'ROW_EDIT',
          isoDate: finalRow.isoDate,
          prefix: finalRow.prefix,
          workOrder: finalRow.workOrder,
          empresa: finalRow.empresa,
          base: finalRow.base,
          startTime: finalRow.startTime,
          endTime: finalRow.endTime,
          isTransit: finalRow.isTransit,
          overtimeMinutes: finalRow.overtimeMinutes,
          regularMinutes: finalRow.regularMinutes,
          tasks: finalRow.tasks,
          remarks: finalRow.remarks,
          attendanceOverride: -1,
          employeeCodeOverride: '',
          mechanicNameOverride: '',
        });
      });

      // 4. Newly added manual rows in this draft
      (tsManualAddedByScope[activeScopeKey] || []).forEach((mRow) => {
        const finalRow = rowById.get(mRow.rowId) || mRow;
        const docId = makeTimeSheetAdjustmentId(activeTsMonthKey, mechKey, finalRow.rowId);
        upserts.push({
          id: docId,
          monthFilter: activeTsMonthKey,
          mechanicKey: mechKey,
          rowId: finalRow.rowId,
          kind: 'MANUAL_ROW',
          isoDate: finalRow.isoDate,
          prefix: finalRow.prefix,
          workOrder: finalRow.workOrder,
          empresa: finalRow.empresa,
          base: finalRow.base,
          startTime: finalRow.startTime,
          endTime: finalRow.endTime,
          isTransit: finalRow.isTransit,
          overtimeMinutes: finalRow.overtimeMinutes,
          regularMinutes: finalRow.regularMinutes,
          tasks: finalRow.tasks,
          remarks: finalRow.remarks,
          attendanceOverride: -1,
          employeeCodeOverride: '',
          mechanicNameOverride: '',
        });
      });

      // 5. Deleted saved manual rows
      Object.entries(deletedManualMap).forEach(([rowId, isDel]) => {
        if (!isDel) return;
        const saved = savedByRowId.get(rowId);
        if (saved) {
          deleteIds.add(saved.id || makeTimeSheetAdjustmentId(activeTsMonthKey, mechKey, rowId));
        }
      });

      await saveTimeSheetAdjustmentsBatch(upserts, Array.from(deleteIds), currentUser);
      discardActiveTimeSheetDraft();
      await loadTimeSheetAdjustments(monthFilter);
      onNotify?.(
        `Correções do Time Sheet salvas na nuvem para ${selectedTimeSheet.mechanicName}.`
      );
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao salvar correções do Time Sheet.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // keep original
      }
      setInlineError(`Não foi possível salvar o Time Sheet: ${msg}`);
    } finally {
      setSavingTimeSheet(false);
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
              disabled={
                exportingKind !== null ||
                (activeModel === 'MENSAL_MECANICO_DIARIO'
                  ? activeTimeSheetsToExport.length === 0
                  : reportRecords.length === 0)
              }
              onClick={() => {
                if (activeModel === 'MENSAL_MECANICO_DIARIO') {
                  void runExport('PDF', () =>
                    exportMechanicTimeSheetPdf(activeTimeSheetsToExport)
                  );
                } else {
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
                  );
                }
              }}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40 rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: effectiveBrandProfile.primaryHex }}
            >
              <FileText className="w-4 h-4" />
              <span>
                {exportingKind === 'PDF'
                  ? 'Gerando PDF...'
                  : activeModel === 'MENSAL_MECANICO_DIARIO'
                  ? mechanicFilterKey === 'TODOS'
                    ? 'Time Sheets (PDF)'
                    : 'Time Sheet (PDF)'
                  : 'Exportar PDF'}
              </span>
            </button>
            <button
              type="button"
              disabled={
                exportingKind !== null ||
                (activeModel === 'MENSAL_COBRANCA_UNIFICADO'
                  ? unifiedReport.rows.length === 0
                  : activeModel === 'MENSAL_MECANICO_DIARIO'
                  ? activeTimeSheetsToExport.length === 0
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
                } else if (activeModel === 'MENSAL_MECANICO_DIARIO') {
                  void runExport('EXCEL_PCP', () =>
                    exportMechanicTimeSheetExcel(activeTimeSheetsToExport)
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
                  : activeModel === 'MENSAL_MECANICO_DIARIO'
                  ? mechanicFilterKey === 'TODOS'
                    ? 'Time Sheets (Excel)'
                    : 'Time Sheet (Excel)'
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
                { id: 'MENSAL_MECANICO_DIARIO', label: 'Time Sheet Individual (Mecânico)' },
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
            disabled={
              exportingKind !== null ||
              (activeModel === 'MENSAL_MECANICO_DIARIO'
                ? activeTimeSheetsToExport.length === 0
                : reportRecords.length === 0)
            }
            onClick={() => {
              if (activeModel === 'MENSAL_MECANICO_DIARIO') {
                void runExport('PDF_MODEL', () =>
                  exportMechanicTimeSheetPdf(activeTimeSheetsToExport)
                );
              } else {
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
                );
              }
            }}
            className="self-start sm:self-auto min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {exportingKind === 'PDF_MODEL' ? 'Gerando...' : 'Baixar PDF deste modelo'}
            </span>
          </button>
        </div>

        {/* Visual Corporate Header: Hide when in Individual Time Sheet mode (it renders its own authentic IMPACTO TIME SHEET form header) */}
        {activeModel !== 'MENSAL_MECANICO_DIARIO' && (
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
        )}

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

        {/* Model: Individual Mechanic Monthly Time Sheet (Payroll / Multi-Company) */}
        {activeModel === 'MENSAL_MECANICO_DIARIO' && (
          <div className="space-y-4">
            {/* Controls Bar */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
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
                        className="min-h-[40px] px-2.5 text-xs text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Todos
                      </button>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Mecânico (Cód. IMP) — Folha Individual
                  </label>
                  <select
                    value={mechanicFilterKey}
                    onChange={(e) => {
                      setMechanicFilterKey(e.target.value);
                      setShowAddManualModal(false);
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="TODOS">
                      Todos os Mecânicos ({allTimeSheets.length} com atendimento no mês)
                    </option>
                    {mechanicOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                        {opt.companies.length > 0 ? ` — ${opt.companies.join(' / ')}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedTimeSheet && (
                  <>
                    <button
                      type="button"
                      disabled={selectedTimeSheet.rows.length === 0 || exportingKind !== null}
                      onClick={() =>
                        void runExport('TS_PDF_ONE', () =>
                          exportMechanicTimeSheetPdf([selectedTimeSheet])
                        )
                      }
                      className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Baixar PDF Individual</span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedTimeSheet.rows.length === 0 || exportingKind !== null}
                      onClick={() =>
                        void runExport('TS_XLS_ONE', () =>
                          exportMechanicTimeSheetExcel([selectedTimeSheet])
                        )
                      }
                      className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Baixar Excel Individual</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  disabled={allTimeSheets.length === 0 || exportingKind !== null}
                  onClick={() =>
                    void runExport('TS_PDF_ALL', () => exportMechanicTimeSheetPdf(allTimeSheets))
                  }
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Todos Mecânicos (PDF)</span>
                </button>
                <button
                  type="button"
                  disabled={allTimeSheets.length === 0 || exportingKind !== null}
                  onClick={() =>
                    void runExport('TS_XLS_ALL', () =>
                      exportMechanicTimeSheetExcel(allTimeSheets)
                    )
                  }
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Todos Mecânicos (Excel)</span>
                </button>
              </div>
            </div>

            {companyFilter !== 'TODAS' && (
              <div className="px-3.5 py-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900">
                Consolidação para pagamento: o <strong>Time Sheet</strong> reúne automaticamente{' '}
                <strong>todas as empresas</strong> atendidas pelo mecânico no mês (mesmo com o filtro{' '}
                <strong>{companyFilter}</strong> ativo no topo).
              </div>
            )}

            {/* Mode A: All Mechanics Payroll Overview */}
            {mechanicFilterKey === 'TODOS' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600">
                  Selecione um mecânico para abrir, revisar ou ajustar a folha individual de{' '}
                  <strong>{brandedMonthLabel}</strong>, ou exporte todos em lote (1 página/aba por
                  mecânico + Resumo de Pagamento).
                </div>

                {allTimeSheets.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Nenhum atendimento encontrado para os mecânicos no período selecionado.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-semibold">
                          <th className="py-2.5 px-3">Cód. IMP</th>
                          <th className="py-2.5 px-3">Mecânico</th>
                          <th className="py-2.5 px-3">Empresas Atendidas (Todas)</th>
                          <th className="py-2.5 px-3 text-right">Attendance (Dias)</th>
                          <th className="py-2.5 px-3 text-right">Atendimentos</th>
                          <th className="py-2.5 px-3 text-right">Overtime HE</th>
                          <th className="py-2.5 px-3 text-right">HE (Decimal)</th>
                          <th className="py-2.5 px-3 text-right">Folha Individual</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {allTimeSheets.map((ts) => (
                          <tr key={ts.mechanicKey} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {ts.employeeCodeDisplay}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              {ts.mechanicName}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              {ts.byCompany
                                .map(
                                  (c) =>
                                    `${c.empresa} (${c.attendances}x · HE ${formatMinutesToHHMM(
                                      c.overtimeMinutes
                                    )})`
                                )
                                .join(' · ')}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {ts.attendanceCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {ts.rows.length}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0F4C81]">
                              {formatMinutesToHHMM(ts.totalOvertimeMinutes)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {formatMinutesToDecimalHours(ts.totalOvertimeMinutes)}h
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setMechanicFilterKey(ts.mechanicKey)}
                                className="min-h-[36px] px-3 py-1 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 rounded-md cursor-pointer whitespace-nowrap"
                              >
                                Abrir Time Sheet
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Mode B: Authentic Single-Mechanic TIME SHEET Document */}
            {mechanicFilterKey !== 'TODOS' && selectedTimeSheet && (
              <div className="space-y-4">
                {/* Multi-Company Breakdown & Editor Toolbar */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <div className="text-slate-700">
                    <strong className="text-slate-900">Empresas consolidadas:</strong>{' '}
                    {selectedTimeSheet.byCompany.length === 0 ? (
                      <span>Nenhum atendimento no período</span>
                    ) : (
                      selectedTimeSheet.byCompany
                        .map(
                          (c) =>
                            `${c.empresa} (${c.attendances} atend. · HE ${formatMinutesToHHMM(
                              c.overtimeMinutes
                            )})`
                        )
                        .join(' · ')
                    )}
                    {loadingTsAdjustments && (
                      <span className="ml-2 text-[11px] text-slate-500">
                        · Sincronizando correções...
                      </span>
                    )}
                  </div>

                  {canValidate ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setManualDraft((prev) => ({
                            ...prev,
                            isoDate: monthFilter ? `${monthFilter}-01` : prev.isoDate,
                          }));
                          setShowAddManualModal((v) => !v);
                        }}
                        className="min-h-[38px] px-3 py-1 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Adicionar Linha Manual</span>
                      </button>

                      {pendingTsChangesCount > 0 && (
                        <>
                          <button
                            type="button"
                            disabled={savingTimeSheet}
                            onClick={discardActiveTimeSheetDraft}
                            className="min-h-[38px] px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Descartar Rascunho</span>
                          </button>
                          <button
                            type="button"
                            disabled={savingTimeSheet}
                            onClick={() => void handleSaveTimeSheetChanges()}
                            className="min-h-[38px] px-3.5 py-1 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>
                              {savingTimeSheet
                                ? 'Salvando...'
                                : `Salvar Correções (${pendingTsChangesCount})`}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700">
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>Somente leitura (edição restrita a Aprovadores/Admin)</span>
                    </div>
                  )}
                </div>

                {/* Inline Add Manual Row Panel (Approver/Admin only) */}
                {canValidate && showAddManualModal && (
                  <div className="p-3.5 rounded-lg border border-slate-300 bg-slate-50 space-y-3">
                    <div className="text-xs font-semibold text-slate-900">
                      Novo Lançamento Manual (Hangar / Treinamento / Apoio Extra)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Data</label>
                        <input
                          type="date"
                          value={manualDraft.isoDate}
                          onChange={(e) =>
                            setManualDraft((p) => ({ ...p, isoDate: e.target.value }))
                          }
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Prefixo</label>
                        <input
                          type="text"
                          value={manualDraft.prefix}
                          maxLength={FIELD_LIMITS.matriculaMax}
                          onChange={(e) =>
                            setManualDraft((p) => ({
                              ...p,
                              prefix: e.target.value.toUpperCase(),
                            }))
                          }
                          placeholder="CS-TSW"
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Work Order</label>
                        <input
                          type="text"
                          value={manualDraft.workOrder}
                          maxLength={FIELD_LIMITS.tsWorkOrderMax}
                          onChange={(e) =>
                            setManualDraft((p) => ({
                              ...p,
                              workOrder: e.target.value.toUpperCase(),
                            }))
                          }
                          placeholder="Opcional"
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Empresa</label>
                        <input
                          type="text"
                          value={manualDraft.empresa}
                          maxLength={FIELD_LIMITS.empresaMax}
                          onChange={(e) =>
                            setManualDraft((p) => ({ ...p, empresa: e.target.value }))
                          }
                          placeholder="Ex: EuroAtlantic"
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Start Time</label>
                        <input
                          type="time"
                          value={manualDraft.startTime}
                          onChange={(e) =>
                            setManualDraft((p) => ({ ...p, startTime: e.target.value }))
                          }
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">End Time</label>
                        <input
                          type="time"
                          value={manualDraft.endTime}
                          onChange={(e) =>
                            setManualDraft((p) => ({ ...p, endTime: e.target.value }))
                          }
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Overtime HE</label>
                        <input
                          type="text"
                          value={manualDraft.overtimeText}
                          onChange={(e) =>
                            setManualDraft((p) => ({ ...p, overtimeText: e.target.value }))
                          }
                          placeholder="03:00"
                          className="w-full min-h-[36px] px-2 border border-slate-300 rounded bg-white font-mono"
                        />
                      </div>
                      <div className="flex items-end pb-1">
                        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={manualDraft.isTransit}
                            onChange={(e) =>
                              setManualDraft((p) => ({ ...p, isTransit: e.target.checked }))
                            }
                            className="w-4 h-4 accent-amber-500"
                          />
                          <span>TRANSIT</span>
                        </label>
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={manualDraft.tasks}
                        maxLength={FIELD_LIMITS.tsTasksMax}
                        onChange={(e) =>
                          setManualDraft((p) => ({ ...p, tasks: e.target.value }))
                        }
                        placeholder="Tasks (opcional)"
                        className="sm:w-48 min-h-[36px] px-2.5 text-xs border border-slate-300 rounded bg-white"
                      />
                      <input
                        type="text"
                        value={manualDraft.remarks}
                        maxLength={FIELD_LIMITS.tsRemarksMax}
                        onChange={(e) =>
                          setManualDraft((p) => ({ ...p, remarks: e.target.value }))
                        }
                        placeholder="Remarks (ex: acompanhamento aeronave hangar Azul / troca adesivos)"
                        className="flex-1 min-h-[36px] px-2.5 text-xs border border-slate-300 rounded bg-white"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (!manualDraft.isoDate || !activeScopeKey) return;
                            const newRow: MechanicTimeSheetRow = {
                              rowId: `manual_${Date.now()}_${Math.random()
                                .toString(36)
                                .slice(2, 6)}`,
                              isoDate: manualDraft.isoDate,
                              dateFormatted: formatIsoDatePtShort(manualDraft.isoDate),
                              prefix: manualDraft.prefix.trim() || '-',
                              workOrder: manualDraft.workOrder.trim(),
                              empresa: manualDraft.empresa.trim() || 'Manual / Extra',
                              base: baseFilter === 'TODAS' ? '-' : baseFilter,
                              startTime: manualDraft.startTime,
                              endTime: manualDraft.endTime,
                              isTransit: manualDraft.isTransit,
                              overtimeMinutes: parseDurationTextToMinutes(manualDraft.overtimeText),
                              regularMinutes: 0,
                              tasks: manualDraft.tasks.trim(),
                              remarks: manualDraft.remarks.trim(),
                              isManual: true,
                            };
                            setTsManualAddedByScope((prev) => ({
                              ...prev,
                              [activeScopeKey]: [...(prev[activeScopeKey] || []), newRow],
                            }));
                            setShowAddManualModal(false);
                          }}
                          className="min-h-[36px] px-3.5 py-1 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded cursor-pointer whitespace-nowrap"
                        >
                          Inserir na Folha
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddManualModal(false)}
                          className="min-h-[36px] px-3 py-1 text-xs text-slate-600 bg-white border border-slate-300 rounded cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Authentic Printable Paper-Style TIME SHEET Preview */}
                <div className="border-2 border-slate-800 bg-white overflow-x-auto">
                  {/* Top Header Box: IMPACTO logo + TIME SHEET */}
                  <div className="grid grid-cols-12 border-b-2 border-slate-800">
                    <div className="col-span-12 sm:col-span-4 p-3 flex items-center justify-center sm:border-r-2 border-slate-800 bg-white">
                      <img
                        src={IMPACTO_BRAND.emblemUrl}
                        alt={IMPACTO_BRAND.name}
                        referrerPolicy="no-referrer"
                        className="h-10 w-auto object-contain"
                      />
                    </div>
                    <div className="col-span-12 sm:col-span-8 p-3 flex items-center justify-center">
                      <span className="text-xl sm:text-2xl font-extrabold tracking-wide text-slate-900">
                        TIME SHEET
                      </span>
                    </div>
                  </div>

                  {/* Metadata Grid */}
                  <div className="border-b-2 border-slate-800 text-xs">
                    <div className="grid grid-cols-12 border-b border-slate-800">
                      <div className="col-span-3 sm:col-span-2 px-2 py-1.5 font-bold text-slate-900 border-r border-slate-800 bg-slate-50 text-center">
                        COMPANY
                      </div>
                      <div className="col-span-9 sm:col-span-5 px-2 py-1.5 text-slate-900 sm:border-r border-slate-800 text-center font-medium">
                        {IMPACTO_BRAND.name}
                      </div>
                      <div className="col-span-4 sm:col-span-2 px-2 py-1.5 font-bold text-slate-900 border-t sm:border-t-0 border-r border-slate-800 bg-slate-50 text-center">
                        MO/YEAR:
                      </div>
                      <div className="col-span-8 sm:col-span-3 px-2 py-1.5 font-bold text-slate-900 border-t sm:border-t-0 text-center font-mono">
                        {selectedTimeSheet.moYearLabel}
                      </div>
                    </div>
                    <div className="grid grid-cols-12">
                      <div className="col-span-3 sm:col-span-2 px-2 py-1.5 font-bold text-slate-900 border-r border-slate-800 bg-slate-50 text-center flex items-center justify-center">
                        EMPLOYEE
                      </div>
                      <div className="col-span-3 sm:col-span-2 p-1 font-mono text-slate-900 border-r border-slate-800 text-center flex items-center justify-center">
                        {canValidate ? (
                          <input
                            type="text"
                            aria-label="Código EMPLOYEE"
                            maxLength={FIELD_LIMITS.tsEmployeeCodeMax}
                            value={
                              activeScopeKey &&
                              tsMetaEdits[activeScopeKey]?.employeeCodeOverride !== undefined
                                ? tsMetaEdits[activeScopeKey].employeeCodeOverride
                                : selectedTimeSheet.employeeCodeDisplay
                            }
                            onChange={(e) => {
                              if (!activeScopeKey) return;
                              const val = e.target.value.toUpperCase();
                              setTsMetaEdits((prev) => ({
                                ...prev,
                                [activeScopeKey]: {
                                  ...(prev[activeScopeKey] || {}),
                                  employeeCodeOverride: val,
                                },
                              }));
                            }}
                            className="w-full min-h-[28px] px-1.5 text-center font-mono font-semibold text-xs bg-transparent focus:bg-sky-50 rounded outline-none border border-transparent focus:border-sky-300"
                          />
                        ) : (
                          <span>{selectedTimeSheet.employeeCodeDisplay}</span>
                        )}
                      </div>
                      <div className="col-span-6 sm:col-span-8 p-1 font-bold text-slate-900 flex items-center">
                        {canValidate ? (
                          <input
                            type="text"
                            aria-label="Nome do Mecânico"
                            maxLength={FIELD_LIMITS.personNameMax}
                            value={
                              activeScopeKey &&
                              tsMetaEdits[activeScopeKey]?.mechanicNameOverride !== undefined
                                ? tsMetaEdits[activeScopeKey].mechanicNameOverride
                                : selectedTimeSheet.mechanicName
                            }
                            onChange={(e) => {
                              if (!activeScopeKey) return;
                              const val = e.target.value;
                              setTsMetaEdits((prev) => ({
                                ...prev,
                                [activeScopeKey]: {
                                  ...(prev[activeScopeKey] || {}),
                                  mechanicNameOverride: val,
                                },
                              }));
                            }}
                            className="w-full min-h-[28px] px-2 font-bold text-xs text-slate-900 bg-transparent focus:bg-sky-50 rounded outline-none border border-transparent focus:border-sky-300"
                          />
                        ) : (
                          <span className="px-2">{selectedTimeSheet.mechanicName}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 9-Column Time Sheet Table (+ Actions column for Approver/Admin) */}
                  <table className="w-full border-collapse text-xs min-w-[920px]">
                    <thead>
                      <tr className="border-b-2 border-slate-800 bg-slate-50 text-[11px] font-bold text-slate-900 text-center">
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[114px]">DATE</th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[92px]">PREFIX</th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[110px]">
                          WORK ORDER
                        </th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[86px]">
                          START TIME
                        </th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[86px]">
                          END TIME
                        </th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[76px]">TRANSIT</th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[86px]">
                          OVERTIME HE
                        </th>
                        <th className="py-2 px-1.5 border-r border-slate-800 w-[86px]">TASKS</th>
                        <th className="py-2 px-2 text-left">REMARKS (Empresa · Serviço)</th>
                        {canValidate && (
                          <th className="py-2 px-1.5 border-l border-slate-800 w-[44px]">AÇÕES</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {selectedTimeSheet.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={canValidate ? 10 : 9}
                            className="py-8 px-4 text-center text-xs text-slate-500 border-b border-slate-800"
                          >
                            Nenhum registro para {selectedTimeSheet.mechanicName} no mês{' '}
                            {selectedTimeSheet.moYearLabel}.
                            {canValidate
                              ? ' Use "Adicionar Linha Manual" ou selecione outro período.'
                              : ''}
                          </td>
                        </tr>
                      ) : (
                        selectedTimeSheet.rows.map((row) => {
                          const editKey = `${activeScopeKey}::${row.rowId}`;
                          const edit = tsRowEdits[editKey];
                          const otStr =
                            edit?.overtimeText !== undefined
                              ? edit.overtimeText
                              : row.overtimeMinutes > 0
                              ? formatMinutesToHHMM(row.overtimeMinutes)
                              : '';

                          return (
                            <tr
                              key={row.rowId}
                              className="border-b border-slate-800 hover:bg-slate-50/70 text-slate-900"
                            >
                              {/* DATE */}
                              <td className="p-1 border-r border-slate-800 text-center font-mono tabular-nums whitespace-nowrap">
                                {canValidate ? (
                                  <input
                                    type="date"
                                    aria-label="Data"
                                    value={row.isoDate}
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          isoDate: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1 text-center font-mono tabular-nums text-[11px] bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.dateFormatted}</span>
                                )}
                              </td>

                              {/* PREFIX */}
                              <td className="p-1 border-r border-slate-800 text-center font-mono font-bold whitespace-nowrap">
                                {canValidate ? (
                                  <input
                                    type="text"
                                    aria-label="Prefixo"
                                    maxLength={FIELD_LIMITS.matriculaMax}
                                    value={edit?.prefix !== undefined ? edit.prefix : row.prefix}
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          prefix: e.target.value.toUpperCase(),
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1 text-center font-mono font-bold uppercase text-xs bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.prefix}</span>
                                )}
                              </td>

                              {/* WORK ORDER */}
                              <td className="p-1 border-r border-slate-800 text-center font-mono font-semibold whitespace-nowrap">
                                {canValidate ? (
                                  <input
                                    type="text"
                                    aria-label="Work Order"
                                    maxLength={FIELD_LIMITS.tsWorkOrderMax}
                                    value={
                                      edit?.workOrder !== undefined ? edit.workOrder : row.workOrder
                                    }
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          workOrder: e.target.value.toUpperCase(),
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1 text-center font-mono font-semibold uppercase text-xs bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.workOrder}</span>
                                )}
                              </td>

                              {/* START TIME */}
                              <td className="p-1 border-r border-slate-800 text-center font-mono tabular-nums whitespace-nowrap">
                                {canValidate ? (
                                  <input
                                    type="time"
                                    aria-label="Start Time"
                                    value={
                                      edit?.startTime !== undefined ? edit.startTime : row.startTime
                                    }
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          startTime: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-0.5 text-center font-mono tabular-nums text-[11px] bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.startTime}</span>
                                )}
                              </td>

                              {/* END TIME */}
                              <td className="p-1 border-r border-slate-800 text-center font-mono tabular-nums whitespace-nowrap">
                                {canValidate ? (
                                  <input
                                    type="time"
                                    aria-label="End Time"
                                    value={edit?.endTime !== undefined ? edit.endTime : row.endTime}
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          endTime: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-0.5 text-center font-mono tabular-nums text-[11px] bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.endTime}</span>
                                )}
                              </td>

                              {/* TRANSIT */}
                              <td
                                className={`p-0 border-r border-slate-800 text-center ${
                                  row.isTransit ? 'bg-[#FFF500]' : 'bg-white'
                                }`}
                              >
                                {canValidate ? (
                                  <button
                                    type="button"
                                    title="Clique para alternar marcação TRANSIT"
                                    onClick={() =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          isTransit: !row.isTransit,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[34px] px-1 text-[10px] font-bold tracking-wide text-slate-900 cursor-pointer"
                                  >
                                    {row.isTransit ? 'TRANSIT' : '—'}
                                  </button>
                                ) : (
                                  <div className="min-h-[34px] px-1 flex items-center justify-center text-[10px] font-bold tracking-wide text-slate-900">
                                    {row.isTransit ? 'TRANSIT' : '—'}
                                  </div>
                                )}
                              </td>

                              {/* OVERTIME HE */}
                              <td className="p-1 border-r border-slate-800 text-center">
                                {canValidate ? (
                                  <input
                                    type="text"
                                    aria-label="Overtime HE"
                                    value={otStr}
                                    placeholder="00:00"
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          overtimeText: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1 text-center font-mono tabular-nums text-xs bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span className="font-mono tabular-nums">{otStr || '—'}</span>
                                )}
                              </td>

                              {/* TASKS */}
                              <td className="p-1 border-r border-slate-800 text-center">
                                {canValidate ? (
                                  <input
                                    type="text"
                                    aria-label="Tasks"
                                    maxLength={FIELD_LIMITS.tsTasksMax}
                                    value={edit?.tasks !== undefined ? edit.tasks : row.tasks}
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          tasks: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1 text-center text-xs bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span>{row.tasks}</span>
                                )}
                              </td>

                              {/* REMARKS */}
                              <td className="p-1 text-left">
                                {canValidate ? (
                                  <input
                                    type="text"
                                    aria-label="Remarks"
                                    maxLength={FIELD_LIMITS.tsRemarksMax}
                                    value={edit?.remarks !== undefined ? edit.remarks : row.remarks}
                                    onChange={(e) =>
                                      setTsRowEdits((prev) => ({
                                        ...prev,
                                        [editKey]: {
                                          ...(prev[editKey] || {}),
                                          remarks: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full min-h-[30px] px-1.5 text-xs bg-transparent focus:bg-sky-50 rounded outline-none"
                                  />
                                ) : (
                                  <span className="px-1.5">{row.remarks}</span>
                                )}
                              </td>

                              {/* ACTIONS (Approver/Admin only) */}
                              {canValidate && (
                                <td className="p-1 border-l border-slate-800 text-center">
                                  <button
                                    type="button"
                                    title={
                                      row.isManual
                                        ? 'Remover linha manual'
                                        : 'Ocultar / remover linha desta folha'
                                    }
                                    onClick={() => {
                                      if (!activeScopeKey) return;
                                      if (row.isManual) {
                                        const isInDraft = (
                                          tsManualAddedByScope[activeScopeKey] || []
                                        ).some((m) => m.rowId === row.rowId);
                                        if (isInDraft) {
                                          setTsManualAddedByScope((prev) => ({
                                            ...prev,
                                            [activeScopeKey]: (prev[activeScopeKey] || []).filter(
                                              (m) => m.rowId !== row.rowId
                                            ),
                                          }));
                                        } else {
                                          setTsManualDeletedByScope((prev) => ({
                                            ...prev,
                                            [activeScopeKey]: {
                                              ...(prev[activeScopeKey] || {}),
                                              [row.rowId]: true,
                                            },
                                          }));
                                        }
                                      } else {
                                        setTsHiddenOverrides((prev) => ({
                                          ...prev,
                                          [editKey]: true,
                                        }));
                                      }
                                    }}
                                    className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>

                  {/* Footer Summary & Approved Sign-Off */}
                  <div className="p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4 bg-white">
                    <div className="space-y-1.5">
                      <table className="border-collapse border-2 border-slate-800 text-xs">
                        <tbody>
                          <tr className="border-b border-slate-800">
                            <td className="px-3 py-1.5 font-bold text-slate-900 border-r border-slate-800 bg-slate-50">
                              ATTENDANCE
                            </td>
                            <td className="px-2 py-1 text-center font-mono font-bold text-slate-900">
                              {canValidate ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={366}
                                  value={selectedTimeSheet.attendanceCount}
                                  onChange={(e) => {
                                    if (!activeScopeKey) return;
                                    const val = Number(e.target.value);
                                    setTsMetaEdits((prev) => ({
                                      ...prev,
                                      [activeScopeKey]: {
                                        ...(prev[activeScopeKey] || {}),
                                        attendanceOverride: Number.isNaN(val)
                                          ? 0
                                          : Math.max(0, Math.min(366, val)),
                                      },
                                    }));
                                  }}
                                  className="w-16 text-center font-mono font-bold tabular-nums border border-slate-300 rounded px-1 py-0.5"
                                />
                              ) : (
                                <span className="font-mono font-bold tabular-nums px-2">
                                  {selectedTimeSheet.attendanceCount}
                                </span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-3 py-1.5 font-bold text-slate-900 border-r border-slate-800 bg-slate-50">
                              OVERTIME
                            </td>
                            <td className="px-3 py-1.5 text-center font-mono font-bold tabular-nums text-[#0F4C81]">
                              {formatMinutesToHHMM(selectedTimeSheet.totalOvertimeMinutes)}
                            </td>
                          </tr>
                        </tbody>
                      </table>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                        <span>
                          Dias distintos: {selectedTimeSheet.distinctDatesCount} · Atendimentos:{' '}
                          {selectedTimeSheet.rows.length}
                        </span>
                        {canValidate &&
                          typeof selectedTimeSheet.attendanceOverride === 'number' &&
                          selectedTimeSheet.attendanceOverride >= 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!activeScopeKey) return;
                                setTsMetaEdits((prev) => ({
                                  ...prev,
                                  [activeScopeKey]: {
                                    ...(prev[activeScopeKey] || {}),
                                    attendanceOverride: null,
                                  },
                                }));
                              }}
                              className="inline-flex items-center gap-1 text-[#0F4C81] hover:underline cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restaurar dias</span>
                            </button>
                          )}
                        {selectedTimeSheet.lastCorrectedByName && (
                          <span className="text-slate-600">
                            · Última correção por:{' '}
                            <strong className="text-slate-800">
                              {selectedTimeSheet.lastCorrectedByName}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="sm:w-64 pt-4 text-center">
                      <div className="border-t-2 border-slate-800 pt-1 text-xs font-bold tracking-wide text-slate-900">
                        APPROVED
                      </div>
                    </div>
                  </div>
                </div>

                {/* Hidden / Omitted Rows Restore Tray (Approver/Admin only) */}
                {canValidate && selectedTimeSheet.hiddenRows.length > 0 && (
                  <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-amber-950">
                        {selectedTimeSheet.hiddenRows.length} linha(s) removida(s) desta folha de
                        pagamento
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowHiddenRowsPanel((v) => !v)}
                        className="text-xs font-semibold text-[#0F4C81] hover:underline cursor-pointer"
                      >
                        {showHiddenRowsPanel ? 'Ocultar lista' : 'Ver / Restaurar linhas'}
                      </button>
                    </div>
                    {showHiddenRowsPanel && (
                      <div className="space-y-1.5 pt-1 border-t border-amber-200">
                        {selectedTimeSheet.hiddenRows.map((hRow) => (
                          <div
                            key={hRow.rowId}
                            className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded border border-amber-200"
                          >
                            <span className="font-mono text-[11px] text-slate-800">
                              {hRow.dateFormatted} · {hRow.prefix} · {hRow.startTime}–{hRow.endTime}{' '}
                              · HE {formatMinutesToHHMM(hRow.overtimeMinutes)}
                              {hRow.remarks ? ` · ${hRow.remarks}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                if (!activeScopeKey) return;
                                setTsHiddenOverrides((prev) => ({
                                  ...prev,
                                  [`${activeScopeKey}::${hRow.rowId}`]: false,
                                }));
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F4C81] hover:underline cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restaurar</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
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
