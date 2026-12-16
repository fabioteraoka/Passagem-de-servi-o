import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CHECK_TASKS,
  DEFAULT_CHECK_TYPES,
  SERVICE_STAGE_LABELS,
} from '../data/catalogDefaults';
import {
  BaseItem,
  BillableStatus,
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  PublicHandoverSummary,
  ServiceStage,
  TaskStatus,
  UserProfile,
} from '../types/handover';
import {
  analyzeHandoverIssues,
  computeDurationMinutes,
  ContinuityRecordLike,
  extractContinuationHintsFromText,
  findOpenAircraftServices,
  formatElapsedSinceHandover,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  generateHandoverText,
  getTeamOvertimeArray,
  getTotalOvertimeMinutesFromRecord,
  HandoverDraft,
  parseFlexibleDurationHHMM,
  parseOvertimeMinutes,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import { createHandover, updateHandoverRecord } from '../services/firestoreService';

interface HandoverFormViewProps {
  currentUser: UserProfile | null;
  isPublicMode?: boolean;
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  bases: BaseItem[];
  existingHandovers: HandoverRecord[];
  publicSummaries?: PublicHandoverSummary[];
  editingRecord: HandoverRecord | null;
  continuationTemplate: Partial<HandoverDraft> | null;
  importedNotice?: string | null;
  onCancel?: () => void;
  onSaved: (message: string, generatedText?: string) => void;
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function DurationInput({
  minutes,
  onChangeMinutes,
  ariaLabel,
  placeholder = '00:00',
  className = '',
  maxMinutes = 10000,
  readOnly = false,
}: {
  minutes: number;
  onChangeMinutes: (mins: number) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  maxMinutes?: number;
  readOnly?: boolean;
}) {
  const [text, setText] = useState(() => (minutes > 0 ? formatMinutesToHHMM(minutes) : ''));

  useEffect(() => {
    setText(minutes > 0 ? formatMinutesToHHMM(minutes) : '');
  }, [minutes]);

  const commitText = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChangeMinutes(0);
      setText('');
      return;
    }
    let parsed = 0;
    if (/^\d{1,3}$/.test(trimmed)) {
      parsed = Number(trimmed) * 60;
    } else {
      parsed = parseFlexibleDurationHHMM(trimmed);
    }
    const clamped = Math.max(0, Math.min(maxMinutes, parsed));
    onChangeMinutes(clamped);
    setText(clamped > 0 ? formatMinutesToHHMM(clamped) : '');
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      readOnly={readOnly}
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      maxLength={6}
      onChange={(e) => {
        const val = e.target.value;
        setText(val);
        if (/^\d{1,3}:\d{2}$/.test(val.trim())) {
          const parsed = Math.max(0, Math.min(maxMinutes, parseFlexibleDurationHHMM(val)));
          onChangeMinutes(parsed);
        } else if (!val.trim()) {
          onChangeMinutes(0);
        }
      }}
      onBlur={(e) => {
        if (!readOnly) commitText(e.target.value);
      }}
      className={className}
    />
  );
}

export function HandoverFormView({
  currentUser,
  isPublicMode = false,
  companies,
  mechanics,
  bases,
  existingHandovers,
  publicSummaries = [],
  editingRecord,
  continuationTemplate,
  importedNotice = null,
  onCancel,
  onSaved,
}: HandoverFormViewProps) {
  const activeCompanies = useMemo(() => companies.filter((c) => c.active), [companies]);
  const activeMechanics = useMemo(() => mechanics.filter((m) => m.active), [mechanics]);
  const activeBases = useMemo(() => bases.filter((b) => b.active), [bases]);

  const initialDraft = useMemo((): HandoverDraft => {
    if (editingRecord) {
      return {
        base: editingRecord.base,
        empresa: editingRecord.empresa,
        matricula: editingRecord.matricula,
        data: editingRecord.data,
        voo: editingRecord.voo,
        tipoAc: editingRecord.tipoAc,
        origem: editingRecord.origem,
        destino: editingRecord.destino,
        posicao: editingRecord.posicao,
        combustivelKg: editingRecord.combustivelKg,
        decolagem: editingRecord.decolagem,
        tipoCheck: editingRecord.tipoCheck,
        wo1: editingRecord.wo1,
        wo1Obs: editingRecord.wo1Obs,
        wo2: editingRecord.wo2,
        wo2Obs: editingRecord.wo2Obs,
        wo3: editingRecord.wo3,
        wo3Obs: editingRecord.wo3Obs,
        wo4: editingRecord.wo4,
        wo4Obs: editingRecord.wo4Obs,
        entradaReal: editingRecord.entradaReal,
        saidaReal: editingRecord.saidaReal,
        releaseNum: editingRecord.releaseNum,
        horaExtra: editingRecord.horaExtra,
        referencias: editingRecord.referencias,
        taskParabrisas: editingRecord.taskParabrisas,
        taskCalibragemRodas: editingRecord.taskCalibragemRodas,
        taskOleoIdg: editingRecord.taskOleoIdg,
        taskOleoMotores: editingRecord.taskOleoMotores,
        taskOleoHidraulico: editingRecord.taskOleoHidraulico,
        taskOleoApu: editingRecord.taskOleoApu,
        taskOxigenio: editingRecord.taskOxigenio,
        taskDespreservacao: editingRecord.taskDespreservacao,
        materialEmbarcado: editingRecord.materialEmbarcado,
        outrosServicos: editingRecord.outrosServicos,
        pendenciasProximoTurno: editingRecord.pendenciasProximoTurno,
        serviceStage: editingRecord.serviceStage,
        whereStopped: editingRecord.whereStopped,
        nextResponsibleName: editingRecord.nextResponsibleName,
        nextResponsibleCodImp: editingRecord.nextResponsibleCodImp,
        teamNames:
          editingRecord.teamNames.length > 0
            ? editingRecord.teamNames
            : [currentUser?.displayName || ''],
        teamCodes:
          editingRecord.teamCodes.length > 0
            ? editingRecord.teamCodes
            : [currentUser?.codImp || '-'],
        teamOvertimeMinutes: getTeamOvertimeArray(
          Math.max(1, editingRecord.teamNames.length),
          editingRecord.teamOvertimeMinutes,
          editingRecord.overtimeMinutes
        ),
        overtimeScheduleMinutes: editingRecord.overtimeScheduleMinutes || 0,
        overtimeMaintenanceMinutes: editingRecord.overtimeMaintenanceMinutes || 0,
        additionalServices: editingRecord.additionalServices || '',
        arrInfo: editingRecord.arrInfo || '',
        depInfo: editingRecord.depInfo || '',
        billable: editingRecord.billable || 'SIM',
        osReceived: Boolean(editingRecord.osReceived),
        maskReceived: Boolean(editingRecord.maskReceived),
        pcpObs: editingRecord.pcpObs || '',
        reportSummaryOverride: editingRecord.reportSummaryOverride || '',
      };
    }

    const defaultMech = currentUser
      ? activeMechanics.find(
          (m) =>
            (currentUser.codImp && m.codImp === currentUser.codImp) ||
            m.name.toLowerCase() === currentUser.displayName.toLowerCase()
        )
      : undefined;

    const preferredBase = continuationTemplate?.base || currentUser?.base;
    const defaultBase =
      (preferredBase && activeBases.some((b) => b.code === preferredBase)
        ? preferredBase
        : activeBases[0]?.code) || 'GRU';

    const resolvedTeamNames =
      continuationTemplate?.teamNames && continuationTemplate.teamNames.length > 0
        ? continuationTemplate.teamNames
        : currentUser
        ? defaultMech
          ? [defaultMech.name]
          : [activeMechanics[0]?.name || currentUser.displayName]
        : [''];
    const resolvedTeamCodes =
      continuationTemplate?.teamCodes && continuationTemplate.teamCodes.length > 0
        ? continuationTemplate.teamCodes
        : currentUser
        ? defaultMech
          ? [defaultMech.codImp]
          : [activeMechanics[0]?.codImp || currentUser.codImp || '-']
        : [''];

    return {
      base: defaultBase,
      empresa: continuationTemplate?.empresa || activeCompanies[0]?.name || '',
      matricula: continuationTemplate?.matricula || '',
      data: continuationTemplate?.data || getTodayDateString(),
      voo: continuationTemplate?.voo || '',
      tipoAc: continuationTemplate?.tipoAc || '',
      origem: continuationTemplate?.origem || '',
      destino: continuationTemplate?.destino || '',
      posicao: continuationTemplate?.posicao || '',
      combustivelKg: continuationTemplate?.combustivelKg || 0,
      decolagem: continuationTemplate?.decolagem || '',
      tipoCheck: continuationTemplate?.tipoCheck || DEFAULT_CHECK_TYPES[0],
      wo1: continuationTemplate?.wo1 || '',
      wo1Obs: continuationTemplate?.wo1Obs || '',
      wo2: continuationTemplate?.wo2 || '',
      wo2Obs: continuationTemplate?.wo2Obs || '',
      wo3: continuationTemplate?.wo3 || '',
      wo3Obs: continuationTemplate?.wo3Obs || '',
      wo4: continuationTemplate?.wo4 || '',
      wo4Obs: continuationTemplate?.wo4Obs || '',
      entradaReal: continuationTemplate?.entradaReal || '06:00',
      saidaReal: continuationTemplate?.saidaReal || '08:00',
      releaseNum: continuationTemplate?.releaseNum || '',
      horaExtra: continuationTemplate?.horaExtra || '00:00',
      referencias: continuationTemplate?.referencias || '',
      taskParabrisas: continuationTemplate?.taskParabrisas || 'N/A',
      taskCalibragemRodas: continuationTemplate?.taskCalibragemRodas || 'N/A',
      taskOleoIdg: continuationTemplate?.taskOleoIdg || 'N/A',
      taskOleoMotores: continuationTemplate?.taskOleoMotores || 'N/A',
      taskOleoHidraulico: continuationTemplate?.taskOleoHidraulico || 'N/A',
      taskOleoApu: continuationTemplate?.taskOleoApu || 'N/A',
      taskOxigenio: continuationTemplate?.taskOxigenio || 'N/A',
      taskDespreservacao: continuationTemplate?.taskDespreservacao || 'N/A',
      materialEmbarcado: continuationTemplate?.materialEmbarcado || '',
      outrosServicos: continuationTemplate?.outrosServicos || '',
      pendenciasProximoTurno: continuationTemplate?.pendenciasProximoTurno || '',
      serviceStage: continuationTemplate?.serviceStage || 'CONCLUIDO',
      whereStopped: continuationTemplate?.whereStopped || '',
      nextResponsibleName: continuationTemplate?.nextResponsibleName || '',
      nextResponsibleCodImp: continuationTemplate?.nextResponsibleCodImp || '',
      teamNames: resolvedTeamNames,
      teamCodes: resolvedTeamCodes,
      teamOvertimeMinutes: getTeamOvertimeArray(
        resolvedTeamNames.length,
        continuationTemplate?.teamOvertimeMinutes,
        parseOvertimeMinutes(continuationTemplate?.horaExtra || '00:00')
      ),
      overtimeScheduleMinutes: continuationTemplate?.overtimeScheduleMinutes || 0,
      overtimeMaintenanceMinutes: continuationTemplate?.overtimeMaintenanceMinutes || 0,
      additionalServices: continuationTemplate?.additionalServices || '',
      arrInfo: continuationTemplate?.arrInfo || '',
      depInfo: continuationTemplate?.depInfo || '',
      billable: continuationTemplate?.billable || 'SIM',
      osReceived: Boolean(continuationTemplate?.osReceived),
      maskReceived: Boolean(continuationTemplate?.maskReceived),
      pcpObs: continuationTemplate?.pcpObs || '',
      reportSummaryOverride: continuationTemplate?.reportSummaryOverride || '',
    };
  }, [editingRecord, continuationTemplate, currentUser, activeCompanies, activeMechanics, activeBases]);

  const [draft, setDraft] = useState<HandoverDraft>(initialDraft);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [dismissedNotice, setDismissedNotice] = useState(false);
  const [showAllOpenInBase, setShowAllOpenInBase] = useState(false);
  const [assumedServiceId, setAssumedServiceId] = useState<string | null>(null);
  const [pendingContinuationConfirm, setPendingContinuationConfirm] = useState(false);

  useEffect(() => {
    setDraft(initialDraft);
    setDismissedNotice(false);
    setAssumedServiceId(null);
    setPendingContinuationConfirm(false);
  }, [initialDraft]);

  const openAircraftServices = useMemo<ContinuityRecordLike[]>(() => {
    if (editingRecord) return [];
    const source: ContinuityRecordLike[] =
      existingHandovers.length > 0 ? existingHandovers : publicSummaries;
    return findOpenAircraftServices(source);
  }, [editingRecord, existingHandovers, publicSummaries]);

  const openInSelectedBase = useMemo(() => {
    const baseUpper = draft.base.trim().toUpperCase();
    if (!baseUpper) return openAircraftServices;
    return openAircraftServices.filter((s) => s.base.trim().toUpperCase() === baseUpper);
  }, [openAircraftServices, draft.base]);

  const matchedOpenAircraft = useMemo<ContinuityRecordLike | null>(() => {
    if (editingRecord) return null;
    const matUpper = draft.matricula.trim().toUpperCase();
    if (matUpper.length < 2) return null;
    const baseUpper = draft.base.trim().toUpperCase();
    const empUpper = draft.empresa.trim().toUpperCase();

    const exact = openAircraftServices.find(
      (s) =>
        s.matricula.trim().toUpperCase() === matUpper &&
        s.base.trim().toUpperCase() === baseUpper &&
        (!empUpper || s.empresa.trim().toUpperCase() === empUpper)
    );
    if (exact) return exact;

    const sameBase = openAircraftServices.find(
      (s) =>
        s.matricula.trim().toUpperCase() === matUpper &&
        s.base.trim().toUpperCase() === baseUpper
    );
    if (sameBase) return sameBase;

    return (
      openAircraftServices.find(
        (s) =>
          s.matricula.trim().toUpperCase() === matUpper &&
          (!empUpper || s.empresa.trim().toUpperCase() === empUpper)
      ) || null
    );
  }, [editingRecord, openAircraftServices, draft.matricula, draft.base, draft.empresa]);

  const durationMinutes = useMemo(
    () => computeDurationMinutes(draft.entradaReal, draft.saidaReal),
    [draft.entradaReal, draft.saidaReal]
  );

  const overtimeMinutes = useMemo(
    () =>
      getTotalOvertimeMinutesFromRecord({
        overtimeMinutes: parseOvertimeMinutes(draft.horaExtra),
        teamOvertimeMinutes: draft.teamOvertimeMinutes,
        overtimeScheduleMinutes: draft.overtimeScheduleMinutes,
        overtimeMaintenanceMinutes: draft.overtimeMaintenanceMinutes,
      }),
    [
      draft.horaExtra,
      draft.teamOvertimeMinutes,
      draft.overtimeScheduleMinutes,
      draft.overtimeMaintenanceMinutes,
    ]
  );

  const hasPerMechanicOvertime = useMemo(
    () => (draft.teamOvertimeMinutes || []).some((m) => m > 0),
    [draft.teamOvertimeMinutes]
  );

  const validTeamCount = useMemo(
    () => draft.teamNames.filter((n) => n.trim().length > 0).length || 1,
    [draft.teamNames]
  );

  const totalManHoursMinutes = durationMinutes * validTeamCount;

  const generatedText = useMemo(() => generateHandoverText(draft), [draft]);

  const auditIssues = useMemo(
    () => analyzeHandoverIssues({ ...draft, id: editingRecord?.id }, existingHandovers),
    [draft, editingRecord?.id, existingHandovers]
  );

  const criticalCount = auditIssues.filter((i) => i.severity === 'CRITICA').length;

  const updateField = <K extends keyof HandoverDraft>(key: K, value: HandoverDraft[K]) => {
    setPendingContinuationConfirm(false);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleAssumeOpenService = (item: ContinuityRecordLike) => {
    const fullRec = existingHandovers.find((h) => h.id === item.id);
    const textHints = extractContinuationHintsFromText(item.generatedText);
    const inheritedPending = [item.whereStopped, item.pendenciasProximoTurno]
      .filter((txt) => txt && txt.trim())
      .join(' | ');

    setDraft((prev) => ({
      ...prev,
      base: item.base || prev.base,
      empresa: item.empresa || prev.empresa,
      matricula: item.matricula || prev.matricula,
      voo: item.voo || prev.voo,
      tipoAc: fullRec?.tipoAc || textHints.tipoAc || prev.tipoAc,
      origem: fullRec?.origem || textHints.origem || prev.origem,
      destino: fullRec?.destino || textHints.destino || prev.destino,
      posicao: fullRec?.posicao || textHints.posicao || prev.posicao,
      tipoCheck: fullRec?.tipoCheck || textHints.tipoCheck || prev.tipoCheck,
      wo1: fullRec?.wo1 || textHints.wo1 || prev.wo1,
      wo1Obs: fullRec?.wo1Obs || textHints.wo1Obs || prev.wo1Obs,
      referencias: fullRec?.referencias || textHints.referencias || prev.referencias,
      pendenciasProximoTurno:
        prev.pendenciasProximoTurno.trim() || inheritedPending,
    }));
    setAssumedServiceId(item.id);
    setPendingContinuationConfirm(false);
  };

  const handleTeamMechanicChange = (index: number, selectedName: string) => {
    const matched = mechanics.find((m) => m.name === selectedName);
    setDraft((prev) => {
      const nextNames = [...prev.teamNames];
      const nextCodes = [...prev.teamCodes];
      nextNames[index] = selectedName;
      nextCodes[index] = matched ? matched.codImp : '';
      return { ...prev, teamNames: nextNames, teamCodes: nextCodes };
    });
  };

  const addTeamSlot = () => {
    if (draft.teamNames.length >= 8) return;
    setDraft((prev) => ({
      ...prev,
      teamNames: [...prev.teamNames, ''],
      teamCodes: [...prev.teamCodes, ''],
      teamOvertimeMinutes: [...(prev.teamOvertimeMinutes || []), 0],
    }));
  };

  const removeTeamSlot = (index: number) => {
    if (draft.teamNames.length <= 1) return;
    setDraft((prev) => {
      const nextOvertime = (prev.teamOvertimeMinutes || []).filter((_, i) => i !== index);
      const sum = nextOvertime.reduce((acc, m) => acc + Math.max(0, Number(m) || 0), 0);
      return {
        ...prev,
        teamNames: prev.teamNames.filter((_, i) => i !== index),
        teamCodes: prev.teamCodes.filter((_, i) => i !== index),
        teamOvertimeMinutes: nextOvertime,
        horaExtra: sum > 0 ? formatMinutesToHHMM(Math.min(5999, sum)) : prev.horaExtra,
      };
    });
  };

  const handleTeamOvertimeChange = (index: number, minutes: number) => {
    setPendingContinuationConfirm(false);
    setDraft((prev) => {
      const currentArr = getTeamOvertimeArray(
        prev.teamNames.length,
        prev.teamOvertimeMinutes,
        0
      );
      currentArr[index] = Math.max(0, Math.min(1440, Math.round(minutes)));
      const sum = currentArr.reduce((acc, m) => acc + m, 0);
      return {
        ...prev,
        teamOvertimeMinutes: currentArr,
        horaExtra: formatMinutesToHHMM(Math.min(5999, sum)),
      };
    });
  };

  const handleNextResponsibleChange = (selectedName: string) => {
    const matched = mechanics.find((m) => m.name === selectedName);
    setDraft((prev) => ({
      ...prev,
      nextResponsibleName: selectedName,
      nextResponsibleCodImp: matched ? matched.codImp : prev.nextResponsibleCodImp,
    }));
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(generatedText);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      setCopiedText(false);
    }
  };

  const executeSave = async (overrideDraft?: HandoverDraft) => {
    const targetDraft = overrideDraft || draft;
    const targetText = overrideDraft ? generateHandoverText(overrideDraft) : generatedText;
    const targetIssues = overrideDraft
      ? analyzeHandoverIssues({ ...overrideDraft, id: editingRecord?.id }, existingHandovers)
      : auditIssues;

    setSaving(true);
    setPendingContinuationConfirm(false);
    try {
      const summary = summarizeAuditIssues(targetIssues);
      if (editingRecord && currentUser) {
        await updateHandoverRecord(
          editingRecord.id,
          targetDraft,
          currentUser,
          targetIssues.length,
          summary,
          currentUser.role === 'admin'
        );
        onSaved('Passagem de serviço atualizada com sucesso.', targetText);
      } else {
        await createHandover(targetDraft, currentUser, targetIssues.length, summary);
        onSaved('Passagem de serviço registrada e enviada para a base.', targetText);
      }
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao salvar passagem de serviço.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // Keep original message
      }
      if (msg.toLowerCase().includes('missing or insufficient permissions')) {
        if (editingRecord && currentUser) {
          const isAuthor = editingRecord.createdByUid === currentUser.uid;
          msg = `Permissão insuficiente para alterar este registro (perfil: ${currentUser.role}, autor: ${
            isAuthor ? 'sim' : 'não'
          }, status: ${editingRecord.approvalStatus}). Apenas o autor (enquanto não aprovado) ou um Administrador pode editar passagens.`;
        } else {
          msg =
            'Permissão insuficiente para gravar esta passagem. Verifique se seu usuário está ativo ou utilize o formulário público sem login.';
        }
      }
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanMatricula = draft.matricula.trim().toUpperCase();
    if (!cleanMatricula || cleanMatricula.length < 2 || !FIELD_LIMITS.matriculaPattern.test(cleanMatricula)) {
      setFormError('Informe uma Matrícula válida com pelo menos 2 caracteres (apenas letras, números e hífen, ex: PR-XJA).');
      return;
    }
    if (!draft.empresa.trim() || draft.empresa.trim().length < 2) {
      setFormError('Selecione a Empresa / Companhia Aérea.');
      return;
    }
    if (!draft.base.trim() || draft.base.trim().length < 2) {
      setFormError('Informe a Base operacional (ex: GRU).');
      return;
    }
    if (!FIELD_LIMITS.datePattern.test(draft.data)) {
      setFormError('Informe uma Data válida.');
      return;
    }
    if (!FIELD_LIMITS.timePattern.test(draft.entradaReal) || !FIELD_LIMITS.timePattern.test(draft.saidaReal)) {
      setFormError('Preencha Entrada real e Saída real no formato HH:MM.');
      return;
    }
    const cleanTeam = draft.teamNames.filter((n) => n.trim().length > 0);
    if (cleanTeam.length === 0) {
      setFormError('Selecione pelo menos 1 técnico na equipe.');
      return;
    }

    // Anti-forgetting gate: when an open prior service exists for this aircraft,
    // ask the technician to explicitly confirm whether this handover concludes it or keeps it open.
    if (!editingRecord && matchedOpenAircraft && !pendingContinuationConfirm) {
      setPendingContinuationConfirm(true);
      return;
    }

    await executeSave();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {editingRecord
              ? `Editar Passagem · ${editingRecord.matricula}`
              : 'Nova Passagem de Serviço — IMPACTO MNT'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Preencha os campos operacionais. O código IMP, horas e texto da passagem são calculados automaticamente.
          </p>
        </div>
        {!isPublicMode && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="self-start sm:self-auto min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
            <span>Cancelar</span>
          </button>
        )}
      </div>

      {formError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-700" />
          <span>{formError}</span>
        </div>
      )}

      {importedNotice && !dismissedNotice && !editingRecord && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{importedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedNotice(true)}
            aria-label="Fechar aviso"
            className="p-1 text-emerald-700 hover:bg-emerald-100 rounded-md shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!editingRecord && openInSelectedBase.length > 0 && (
        <section className="bg-amber-50/90 border border-amber-300 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-amber-950">
                  Atenção — {openInSelectedBase.length} aeronave(s) com serviço em aberto na Base {draft.base}
                </h3>
                <p className="text-xs text-amber-900 mt-0.5">
                  Verifique antes de preencher se o seu turno é a continuação de algum atendimento pausado ou em andamento.
                </p>
              </div>
            </div>
            {openInSelectedBase.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllOpenInBase((v) => !v)}
                className="self-start sm:self-auto px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-200/70 hover:bg-amber-200 rounded-lg cursor-pointer shrink-0"
              >
                {showAllOpenInBase ? 'Mostrar menos' : `Ver todos (${openInSelectedBase.length})`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(showAllOpenInBase ? openInSelectedBase : openInSelectedBase.slice(0, 4)).map((item) => {
              const isAssumed = assumedServiceId === item.id;
              const elapsed = formatElapsedSinceHandover(item.data, item.entradaReal);
              return (
                <div
                  key={item.id}
                  className={`bg-white border rounded-xl p-3.5 flex flex-col justify-between gap-2.5 ${
                    isAssumed ? 'border-emerald-400 ring-1 ring-emerald-300' : 'border-amber-200'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {item.matricula} · {item.empresa}
                      </span>
                      <span className="text-[11px] font-semibold text-amber-800 whitespace-nowrap">
                        {SERVICE_STAGE_LABELS[item.serviceStage]}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                      <span>
                        {item.data.split('-').reverse().join('/')} ({item.entradaReal}–{item.saidaReal})
                        {elapsed ? ` · ${elapsed}` : ''}
                      </span>
                    </div>
                    {(item.whereStopped || item.pendenciasProximoTurno) && (
                      <p className="text-xs text-slate-800 leading-snug">
                        <strong>Onde parou:</strong>{' '}
                        {item.whereStopped || item.pendenciasProximoTurno}
                      </p>
                    )}
                    {item.nextResponsibleName && (
                      <p className="text-[11px] text-slate-600">
                        <strong>Continua com:</strong> {item.nextResponsibleName}
                        {item.nextResponsibleCodImp ? ` (IMP ${item.nextResponsibleCodImp})` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-end pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleAssumeOpenService(item)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isAssumed
                          ? 'bg-emerald-700 text-white'
                          : 'bg-[#0F4C81] hover:bg-[#0c3c66] text-white'
                      }`}
                    >
                      {isAssumed ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Dados Carregados no Formulário</span>
                        </>
                      ) : (
                        <>
                          <span>Assumir / Continuar Serviço</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 01. Dados da Aeronave e Voo */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-base font-semibold text-slate-900">01. Dados da Aeronave e Voo</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Base *</label>
            <select
              value={draft.base}
              onChange={(e) => updateField('base', e.target.value.toUpperCase())}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            >
              {draft.base && !activeBases.some((b) => b.code === draft.base) && (
                <option value={draft.base}>{draft.base}</option>
              )}
              {activeBases.map((b) => (
                <option key={b.id} value={b.code}>
                  {b.code}{b.name ? ` — ${b.name}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-1">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Empresa *</label>
            <select
              value={draft.empresa}
              onChange={(e) => updateField('empresa', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            >
              <option value="">Selecione a empresa...</option>
              {activeCompanies.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Matrícula *</label>
            <input
              type="text"
              value={draft.matricula}
              onChange={(e) => updateField('matricula', e.target.value.toUpperCase())}
              maxLength={FIELD_LIMITS.matriculaMax}
              placeholder="Ex: N747CK"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Data *</label>
            <input
              type="date"
              value={draft.data}
              onChange={(e) => updateField('data', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Voo</label>
            <input
              type="text"
              value={draft.voo}
              onChange={(e) => updateField('voo', e.target.value.toUpperCase())}
              maxLength={FIELD_LIMITS.vooMax}
              placeholder="Ex: CKS248"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Tipo A/C</label>
            <input
              type="text"
              value={draft.tipoAc}
              onChange={(e) => updateField('tipoAc', e.target.value.toUpperCase())}
              maxLength={FIELD_LIMITS.tipoAcMax}
              placeholder="Ex: B747-400F"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Origem</label>
              <input
                type="text"
                value={draft.origem}
                onChange={(e) => updateField('origem', e.target.value.toUpperCase())}
                maxLength={FIELD_LIMITS.iataMax}
                placeholder="MIA"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Destino</label>
              <input
                type="text"
                value={draft.destino}
                onChange={(e) => updateField('destino', e.target.value.toUpperCase())}
                maxLength={FIELD_LIMITS.iataMax}
                placeholder="SCL"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Posição</label>
            <input
              type="text"
              value={draft.posicao}
              onChange={(e) => updateField('posicao', e.target.value.toUpperCase())}
              maxLength={FIELD_LIMITS.posicaoMax}
              placeholder="Ex: 704"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white uppercase font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Combustível (kg)</label>
            <input
              type="number"
              min={0}
              max={FIELD_LIMITS.combustivelMax}
              value={draft.combustivelKg || ''}
              onChange={(e) => updateField('combustivelKg', Number(e.target.value) || 0)}
              placeholder="0"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Decolagem (hh:mm)</label>
            <input
              type="time"
              value={draft.decolagem}
              onChange={(e) => updateField('decolagem', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Tipo de Check</label>
            <input
              list="check-types-list"
              value={draft.tipoCheck}
              onChange={(e) => updateField('tipoCheck', e.target.value)}
              maxLength={FIELD_LIMITS.tipoCheckMax}
              placeholder="Transit Check / Daily / Weekly"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
            <datalist id="check-types-list">
              {DEFAULT_CHECK_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
        </div>

        {!editingRecord && matchedOpenAircraft && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-start gap-2 text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    Serviço anterior em aberto detectado para {matchedOpenAircraft.matricula} ({matchedOpenAircraft.empresa} · Base {matchedOpenAircraft.base})
                  </span>
                  <div className="text-amber-900 mt-0.5">
                    Status: <strong>{SERVICE_STAGE_LABELS[matchedOpenAircraft.serviceStage]}</strong> em{' '}
                    {matchedOpenAircraft.data.split('-').reverse().join('/')} (
                    {matchedOpenAircraft.entradaReal}–{matchedOpenAircraft.saidaReal} ·{' '}
                    {formatElapsedSinceHandover(matchedOpenAircraft.data, matchedOpenAircraft.entradaReal)})
                  </div>
                </div>
              </div>
              {assumedServiceId !== matchedOpenAircraft.id && (
                <button
                  type="button"
                  onClick={() => handleAssumeOpenService(matchedOpenAircraft)}
                  className="self-start sm:self-auto min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <span>Puxar dados da continuação</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {(matchedOpenAircraft.whereStopped || matchedOpenAircraft.pendenciasProximoTurno) && (
              <div className="text-xs text-amber-950 bg-white/80 border border-amber-200 rounded-lg p-2.5">
                <strong>Onde parou / Pendência:</strong>{' '}
                {matchedOpenAircraft.whereStopped || matchedOpenAircraft.pendenciasProximoTurno}
              </div>
            )}
            <p className="text-[11px] text-amber-900">
              Ao concluir este serviço na Seção 04 (<strong>Concluído / Liberado</strong>), este alerta será encerrado automaticamente para toda a base.
            </p>
          </div>
        )}
      </section>

      {/* 02. Ordens de Serviço (WOs), Horários e Release */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900">
            02. Ordens de Serviço (WOs), Horários e Release
          </h3>
          <div className="text-xs font-mono tabular-nums text-slate-600">
            Duração: <strong className="text-slate-900">{formatMinutesToHHMM(durationMinutes)}</strong> ·{' '}
            Homem-Hora ({validTeamCount} téc):{' '}
            <strong className="text-[#0F4C81]">{formatMinutesToDecimalHours(totalManHoursMinutes)}h</strong>
            {overtimeMinutes > 0 && ` · Extra: ${formatMinutesToHHMM(overtimeMinutes)}`}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Entrada real (hh:mm) *</label>
            <input
              type="time"
              value={draft.entradaReal}
              onChange={(e) => updateField('entradaReal', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Saída real (hh:mm) *</label>
            <input
              type="time"
              value={draft.saidaReal}
              onChange={(e) => updateField('saidaReal', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Release (nº · opcional)</label>
            <input
              type="text"
              value={draft.releaseNum}
              onChange={(e) => updateField('releaseNum', e.target.value)}
              maxLength={FIELD_LIMITS.releaseMax}
              placeholder="Ex: REL-2026-0842"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              HE Geral (hh:mm){hasPerMechanicOvertime ? ' · somada' : ''}
            </label>
            <DurationInput
              minutes={overtimeMinutes}
              readOnly={hasPerMechanicOvertime}
              onChangeMinutes={(mins) =>
                updateField('horaExtra', formatMinutesToHHMM(Math.min(5999, mins)))
              }
              ariaLabel="Hora extra geral"
              className={`w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F4C81] ${
                hasPerMechanicOvertime ? 'bg-slate-100 text-slate-800 font-semibold' : 'bg-white'
              }`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {([1, 2, 3, 4] as const).map((idx) => {
            const woKey = `wo${idx}` as 'wo1' | 'wo2' | 'wo3' | 'wo4';
            const obsKey = `wo${idx}Obs` as 'wo1Obs' | 'wo2Obs' | 'wo3Obs' | 'wo4Obs';
            return (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <div className="col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">WO {idx}</label>
                  <input
                    type="text"
                    value={draft[woKey]}
                    onChange={(e) => updateField(woKey, e.target.value)}
                    maxLength={FIELD_LIMITS.woMax}
                    placeholder={`WO ${idx}`}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
                <div className="col-span-8">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Observação WO {idx}</label>
                  <input
                    type="text"
                    value={draft[obsKey]}
                    onChange={(e) => updateField(obsKey, e.target.value)}
                    maxLength={FIELD_LIMITS.woObsMax}
                    placeholder="Descrição / andamento da WO"
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Referências (AMM / PMA / AD / compliance)
            </label>
            <input
              type="text"
              value={draft.referencias}
              onChange={(e) => updateField('referencias', e.target.value)}
              maxLength={FIELD_LIMITS.referenciasMax}
              placeholder="Ex: AMM 12-12-00, AD 2024-15-03..."
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Serviços Adicionais (N2, Lift, DDT, Pino/Fone)
            </label>
            <input
              type="text"
              value={draft.additionalServices || ''}
              onChange={(e) => updateField('additionalServices', e.target.value)}
              maxLength={FIELD_LIMITS.additionalServicesMax}
              placeholder="Ex: 1x Garrafa de Nitrogênio, Lift c/ Operador..."
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              HE Atraso / Ground Time (hh:mm · opcional)
            </label>
            <DurationInput
              minutes={draft.overtimeScheduleMinutes || 0}
              onChangeMinutes={(mins) => updateField('overtimeScheduleMinutes', mins)}
              ariaLabel="Hora extra atraso ou ground time"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              HE Manutenção / AOG (hh:mm · opcional)
            </label>
            <DurationInput
              minutes={draft.overtimeMaintenanceMinutes || 0}
              onChangeMinutes={(mins) => updateField('overtimeMaintenanceMinutes', mins)}
              ariaLabel="Hora extra manutenção"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
        </div>
      </section>

      {/* 03. Tarefas do Check */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-base font-semibold text-slate-900">
            03. Tarefas do Check
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            OK = feito · PEND = pendente · N/A = não se aplica. Tarefas OK geram a frase técnica padrão na passagem.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {CHECK_TASKS.map((task) => {
            const val = draft[task.key];
            return (
              <div
                key={task.key}
                className="border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-3 bg-slate-50/50"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-900">{task.label}</span>
                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg shrink-0">
                    {(['OK', 'PEND', 'N/A'] as TaskStatus[]).map((statusOption) => {
                      const active = val === statusOption;
                      let activeClass = 'bg-white text-slate-900 shadow-sm';
                      if (active && statusOption === 'OK') {
                        activeClass = 'bg-emerald-700 text-white';
                      } else if (active && statusOption === 'PEND') {
                        activeClass = 'bg-amber-600 text-white';
                      } else if (active && statusOption === 'N/A') {
                        activeClass = 'bg-slate-700 text-white';
                      }
                      return (
                        <button
                          key={statusOption}
                          type="button"
                          onClick={() => updateField(task.key, statusOption)}
                          className={`min-h-[36px] min-w-[48px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                            active ? activeClass : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {statusOption}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {val === 'OK' && (
                  <p className="text-[11px] font-mono text-emerald-800 leading-snug">
                    {task.okPhrase}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Material embarcado (AKE)
            </label>
            <input
              type="text"
              value={draft.materialEmbarcado}
              onChange={(e) => updateField('materialEmbarcado', e.target.value)}
              maxLength={FIELD_LIMITS.materialMax}
              placeholder="Ex: AKE 12345 — pneu MLG, macaco..."
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Outros serviços / observações
            </label>
            <textarea
              rows={2}
              value={draft.outrosServicos}
              onChange={(e) => updateField('outrosServicos', e.target.value)}
              maxLength={FIELD_LIMITS.outrosMax}
              placeholder="Descreva serviços adicionais executados..."
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
        </div>
      </section>

      {/* 04. Continuidade na Base e Equipe */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-base font-semibold text-slate-900">
            04. Continuidade do Serviço na Base e Equipe
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Indique exatamente onde o serviço parou e quem assume a continuação para toda a base visualizar.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Situação do Serviço *
            </label>
            <select
              value={draft.serviceStage}
              onChange={(e) => updateField('serviceStage', e.target.value as ServiceStage)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            >
              {(Object.keys(SERVICE_STAGE_LABELS) as ServiceStage[]).map((stage) => (
                <option key={stage} value={stage}>
                  {SERVICE_STAGE_LABELS[stage]}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Responsável pela continuação (próximo turno)
            </label>
            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-8">
                <select
                  value={draft.nextResponsibleName}
                  onChange={(e) => handleNextResponsibleChange(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                >
                  <option value="">Sem pendência / Não definido</option>
                  {activeMechanics.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name} (IMP {m.codImp})
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-4">
                <input
                  type="text"
                  value={draft.nextResponsibleCodImp}
                  onChange={(e) => updateField('nextResponsibleCodImp', e.target.value)}
                  maxLength={FIELD_LIMITS.codImpMax}
                  placeholder="Cód. IMP"
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Onde o serviço parou
            </label>
            <textarea
              rows={2}
              value={draft.whereStopped}
              onChange={(e) => updateField('whereStopped', e.target.value)}
              maxLength={FIELD_LIMITS.whereStoppedMax}
              placeholder="Ex: Remoção da válvula concluída, aguardando torque após chegada do O-ring..."
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Pendências p/ próximo turno
            </label>
            <textarea
              rows={2}
              value={draft.pendenciasProximoTurno}
              onChange={(e) => updateField('pendenciasProximoTurno', e.target.value)}
              maxLength={FIELD_LIMITS.pendenciasMax}
              placeholder="Ex: Realizar teste funcional e assinar release..."
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label className="text-xs font-semibold text-slate-800">
                Equipe Executante (Cód. IMP e HE individual) *
              </label>
              <p className="text-[11px] text-slate-500">
                Informe a hora extra de cada mecânico no campo HE (hh:mm) quando aplicável.
              </p>
            </div>
            {draft.teamNames.length < 8 && (
              <button
                type="button"
                onClick={addTeamSlot}
                className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-[#0F4C81] bg-sky-50 hover:bg-sky-100 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar técnico</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {draft.teamNames.map((name, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="text-xs font-mono text-slate-500 w-12 shrink-0">
                  Téc {idx + 1}
                </span>
                <select
                  value={name}
                  onChange={(e) => handleTeamMechanicChange(idx, e.target.value)}
                  className="flex-1 min-w-0 min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  required={idx === 0}
                >
                  <option value="">Selecione o mecânico...</option>
                  {activeMechanics.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  readOnly
                  value={draft.teamCodes[idx] || '-'}
                  aria-label={`Cód. IMP Técnico ${idx + 1}`}
                  className="w-16 min-h-[44px] px-2 py-2 text-xs text-center font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-800 shrink-0"
                />
                <DurationInput
                  minutes={draft.teamOvertimeMinutes?.[idx] || 0}
                  maxMinutes={1440}
                  onChangeMinutes={(mins) => handleTeamOvertimeChange(idx, mins)}
                  placeholder="HE 00:00"
                  ariaLabel={`HE Técnico ${idx + 1}`}
                  className="w-20 min-h-[44px] px-2 py-2 text-xs text-center font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F4C81] shrink-0"
                />
                {draft.teamNames.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeTeamSlot(idx)}
                    aria-label="Remover técnico"
                    className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-red-700 rounded-lg hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {!isPublicMode && currentUser && (currentUser.role === 'admin' || currentUser.role === 'aprovador') && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              Controle PCP &amp; Relatório Mensal (Opcional — Aprovador/Admin)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Campos auxiliares de cobrança e conferência. Podem ser deixados em branco e editados depois no Relatório Mensal ou na planilha.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                ARR TIME / PNT
              </label>
              <input
                type="text"
                value={draft.arrInfo || ''}
                onChange={(e) => updateField('arrInfo', e.target.value)}
                maxLength={FIELD_LIMITS.arrDepInfoMax}
                placeholder="Ex: PNT / 15:38"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                DEP TIME / SOLO
              </label>
              <input
                type="text"
                value={draft.depInfo || ''}
                onChange={(e) => updateField('depInfo', e.target.value)}
                maxLength={FIELD_LIMITS.arrDepInfoMax}
                placeholder="Ex: SOLO / 23:33"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Cobrar Atendimento?
              </label>
              <select
                value={draft.billable || 'SIM'}
                onChange={(e) => updateField('billable', e.target.value as BillableStatus)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              >
                <option value="SIM">SIM</option>
                <option value="NAO">NÃO</option>
                <option value="N/A">N/A</option>
              </select>
            </div>

            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.osReceived)}
                  onChange={(e) => updateField('osReceived', e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-[#0F4C81]"
                />
                <span>O.S. Recebida</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.maskReceived)}
                  onChange={(e) => updateField('maskReceived', e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-[#0F4C81]"
                />
                <span>Máscara do Atendimento</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">OBS PCP</label>
              <input
                type="text"
                value={draft.pcpObs || ''}
                onChange={(e) => updateField('pcpObs', e.target.value)}
                maxLength={FIELD_LIMITS.pcpObsMax}
                placeholder="Observação interna de faturamento / PCP..."
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Resumo Personalizado p/ Relatório (opcional)
              </label>
              <input
                type="text"
                value={draft.reportSummaryOverride || ''}
                onChange={(e) => updateField('reportSummaryOverride', e.target.value)}
                maxLength={FIELD_LIMITS.reportSummaryMax}
                placeholder="Deixe vazio para consolidar automaticamente WOs, check e pendências"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>
          </div>
        </section>
      )}

      {/* 05. Auditoria Automática e Texto da Passagem */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900">
            05. Verificação de Duplicidade / Divergências e Texto da Passagem
          </h3>
          <button
            type="button"
            onClick={handleCopyText}
            className="self-start sm:self-auto min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedText ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
            <span>{copiedText ? 'Texto copiado' : 'Copiar texto da passagem'}</span>
          </button>
        </div>

        {auditIssues.length > 0 ? (
          <div
            className={`p-4 rounded-xl border space-y-2.5 ${
              criticalCount > 0
                ? 'bg-red-50/70 border-red-200 text-red-900'
                : 'bg-amber-50/70 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {auditIssues.length} alerta(s) detectado(s) antes do envio ({criticalCount} crítico(s))
              </span>
            </div>
            <ul className="space-y-1.5 text-xs">
              {auditIssues.map((issue) => (
                <li key={issue.id} className="leading-relaxed">
                  <strong>[{issue.severity} · {issue.category}] {issue.title}:</strong>{' '}
                  {issue.description}
                </li>
              ))}
            </ul>
            <p className="text-[11px] opacity-85">
              Você ainda pode enviar se for um caso válido, mas o registro ficará sinalizado para análise do aprovador.
            </p>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/60 text-xs text-emerald-900 flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Nenhuma duplicidade, conflito de horário ou divergência detectada.</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Texto da Passagem (gerado automaticamente)
          </label>
          <textarea
            readOnly
            rows={10}
            value={generatedText}
            className="w-full p-3.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-800 leading-relaxed focus:outline-none"
          />
        </div>

        {pendingContinuationConfirm && matchedOpenAircraft && (
          <div className="p-4 sm:p-5 bg-amber-50 border-2 border-amber-400 rounded-xl space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-amber-950">
                <div className="text-sm font-bold">
                  Confirmação de Continuidade — {matchedOpenAircraft.matricula} ({matchedOpenAircraft.empresa})
                </div>
                <p>
                  Existe um atendimento anterior em aberto ({SERVICE_STAGE_LABELS[matchedOpenAircraft.serviceStage]} em{' '}
                  {matchedOpenAircraft.data.split('-').reverse().join('/')}):{' '}
                  <strong>
                    {matchedOpenAircraft.whereStopped ||
                      matchedOpenAircraft.pendenciasProximoTurno ||
                      'Sem descrição detalhada'}
                  </strong>
                  .
                </p>
                <p>
                  Confirme abaixo se esta passagem <strong>encerra</strong> essa pendência ou se o serviço <strong>continua em aberto</strong> para o próximo turno:
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingContinuationConfirm(false)}
                className="min-h-[42px] px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Voltar e Revisar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const openStage: ServiceStage =
                    draft.serviceStage === 'CONCLUIDO' ? 'EM_ANDAMENTO' : draft.serviceStage;
                  const nextDraft: HandoverDraft = { ...draft, serviceStage: openStage };
                  setDraft(nextDraft);
                  void executeSave(nextDraft);
                }}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg cursor-pointer"
              >
                Manter Em Aberto (Próx. Turno)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const nextDraft: HandoverDraft = { ...draft, serviceStage: 'CONCLUIDO' };
                  setDraft(nextDraft);
                  void executeSave(nextDraft);
                }}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Sim, Concluir Serviço e Encerrar Alerta</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2">
          {!isPublicMode && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[48px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(initialDraft);
                setAssumedServiceId(null);
                setPendingContinuationConfirm(false);
              }}
              className="min-h-[48px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
            >
              Limpar Formulário
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] px-6 py-2.5 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving
                ? 'Salvando...'
                : editingRecord
                ? 'Salvar Alterações'
                : 'Registrar Passagem de Serviço'}
            </span>
          </button>
        </div>
      </section>
    </form>
  );
}
