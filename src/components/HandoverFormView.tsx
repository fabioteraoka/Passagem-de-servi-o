import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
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
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  ServiceStage,
  TaskStatus,
  UserProfile,
} from '../types/handover';
import {
  analyzeHandoverIssues,
  computeDurationMinutes,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  generateHandoverText,
  HandoverDraft,
  parseOvertimeMinutes,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import {
  ParsedHandoverResult,
  parseHandoverFromText,
} from '../utils/handoverTextParser';
import { createHandover, updateHandoverRecord } from '../services/firestoreService';

interface HandoverFormViewProps {
  currentUser: UserProfile | null;
  isPublicMode?: boolean;
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  bases: BaseItem[];
  existingHandovers: HandoverRecord[];
  editingRecord: HandoverRecord | null;
  continuationTemplate: Partial<HandoverDraft> | null;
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

export function HandoverFormView({
  currentUser,
  isPublicMode = false,
  companies,
  mechanics,
  bases,
  existingHandovers,
  editingRecord,
  continuationTemplate,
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

    return {
      base: defaultBase,
      empresa: continuationTemplate?.empresa || activeCompanies[0]?.name || '',
      matricula: continuationTemplate?.matricula || '',
      data: getTodayDateString(),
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
      wo3: '',
      wo3Obs: '',
      wo4: '',
      wo4Obs: '',
      entradaReal: '06:00',
      saidaReal: '08:00',
      releaseNum: '',
      horaExtra: '00:00',
      referencias: continuationTemplate?.referencias || '',
      taskParabrisas: 'N/A',
      taskCalibragemRodas: 'N/A',
      taskOleoIdg: 'N/A',
      taskOleoMotores: 'N/A',
      taskOleoHidraulico: 'N/A',
      taskOleoApu: 'N/A',
      taskOxigenio: 'N/A',
      taskDespreservacao: 'N/A',
      materialEmbarcado: continuationTemplate?.materialEmbarcado || '',
      outrosServicos: continuationTemplate?.outrosServicos || '',
      pendenciasProximoTurno: continuationTemplate?.pendenciasProximoTurno || '',
      serviceStage: 'CONCLUIDO',
      whereStopped: '',
      nextResponsibleName: '',
      nextResponsibleCodImp: '',
      teamNames: currentUser
        ? defaultMech
          ? [defaultMech.name]
          : [activeMechanics[0]?.name || currentUser.displayName]
        : [''],
      teamCodes: currentUser
        ? defaultMech
          ? [defaultMech.codImp]
          : [activeMechanics[0]?.codImp || currentUser.codImp || '-']
        : [''],
    };
  }, [editingRecord, continuationTemplate, currentUser, activeCompanies, activeMechanics, activeBases]);

  const [draft, setDraft] = useState<HandoverDraft>(initialDraft);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const [importerOpen, setImporterOpen] = useState(() => !editingRecord && !continuationTemplate);
  const [rawImportText, setRawImportText] = useState('');
  const [parsedResult, setParsedResult] = useState<ParsedHandoverResult | null>(null);
  const [resolvedMechanics, setResolvedMechanics] = useState<Record<string, MechanicItem>>({});
  const [importAppliedBanner, setImportAppliedBanner] = useState<string | null>(null);

  useEffect(() => {
    setDraft(initialDraft);
  }, [initialDraft]);

  const durationMinutes = useMemo(
    () => computeDurationMinutes(draft.entradaReal, draft.saidaReal),
    [draft.entradaReal, draft.saidaReal]
  );

  const overtimeMinutes = useMemo(
    () => parseOvertimeMinutes(draft.horaExtra),
    [draft.horaExtra]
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
    setDraft((prev) => ({ ...prev, [key]: value }));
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
    }));
  };

  const removeTeamSlot = (index: number) => {
    if (draft.teamNames.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      teamNames: prev.teamNames.filter((_, i) => i !== index),
      teamCodes: prev.teamCodes.filter((_, i) => i !== index),
    }));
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

  const handleAnalyzeImportText = () => {
    if (!rawImportText.trim()) return;
    const result = parseHandoverFromText(rawImportText, {
      bases,
      companies,
      mechanics,
    });
    setParsedResult(result);
    setResolvedMechanics({});
    setImportAppliedBanner(null);
  };

  const handleResolveMechanic = (matchId: string, mechanic: MechanicItem) => {
    setResolvedMechanics((prev) => ({ ...prev, [matchId]: mechanic }));
  };

  const unresolvedMechanicMatches = useMemo(() => {
    if (!parsedResult) return [];
    return parsedResult.mechanicMatches.filter(
      (m) => m.status !== 'MATCHED' && !resolvedMechanics[m.id]
    );
  }, [parsedResult, resolvedMechanics]);

  const handleApplyParsedToForm = () => {
    if (!parsedResult) return;

    const finalNames: string[] = [];
    const finalCodes: string[] = [];
    const seenNames = new Set<string>();

    parsedResult.mechanicMatches.forEach((m) => {
      const chosen = m.status === 'MATCHED' ? m.matchedMechanic : resolvedMechanics[m.id];
      if (chosen && !seenNames.has(chosen.name)) {
        seenNames.add(chosen.name);
        finalNames.push(chosen.name);
        finalCodes.push(chosen.codImp);
      }
    });

    const patch = parsedResult.draftPatch;
    setDraft((prev) => ({
      ...prev,
      ...patch,
      teamNames: finalNames.length > 0 ? finalNames : prev.teamNames,
      teamCodes: finalNames.length > 0 ? finalCodes : prev.teamCodes,
    }));

    const pendingCount = unresolvedMechanicMatches.length + parsedResult.missingFields.length;
    setImportAppliedBanner(
      pendingCount > 0
        ? `Dados aplicados ao formulário! Ainda há ${pendingCount} item(ns) para revisar manualmente abaixo.`
        : 'Todos os campos extraídos foram aplicados no formulário! Confira e clique em Registrar Passagem.'
    );
    setFormError(null);
  };

  const handleClearImport = () => {
    setRawImportText('');
    setParsedResult(null);
    setResolvedMechanics({});
    setImportAppliedBanner(null);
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

    setSaving(true);
    try {
      const summary = summarizeAuditIssues(auditIssues);
      if (editingRecord && currentUser) {
        await updateHandoverRecord(
          editingRecord.id,
          draft,
          currentUser,
          auditIssues.length,
          summary,
          currentUser.role === 'admin'
        );
        onSaved('Passagem de serviço atualizada com sucesso.', generatedText);
      } else {
        await createHandover(draft, currentUser, auditIssues.length, summary);
        onSaved('Passagem de serviço registrada e enviada para a base.', generatedText);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar passagem de serviço.');
    } finally {
      setSaving(false);
    }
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

      {/* Importador Inteligente de Texto com Análise */}
      {!editingRecord && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setImporterOpen((prev) => !prev)}
            className="w-full px-4 sm:px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-sky-50 text-[#0F4C81] shrink-0">
                <ClipboardPaste className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                  Importar Texto da Passagem (Copiar e Colar com Análise)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cole o texto recebido no WhatsApp/OS para extrair os campos, verificar ambiguidades de mecânicos e preencher o formulário sem erros.
                </p>
              </div>
            </div>
            {importerOpen ? (
              <ChevronUp className="w-5 h-5 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-5 h-5 text-slate-500 shrink-0" />
            )}
          </button>

          {importerOpen && (
            <div className="px-4 sm:px-6 pb-5 pt-2 border-t border-slate-100 space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  Cole aqui o texto bruto do atendimento
                </label>
                <textarea
                  rows={7}
                  value={rawImportText}
                  onChange={(e) => {
                    setRawImportText(e.target.value);
                    if (parsedResult) {
                      setParsedResult(null);
                      setImportAppliedBanner(null);
                    }
                  }}
                  placeholder={`Exemplo:\nEUROATLANTIC/IMPACTO AVIATION\nOS: VCP 9276/26\nDATA..... 13/12/2026\nMATRÍCULA CS-TSW\nA/C...................: B777\nVOO............:AD8752\nORIG/DEST... LIS/VCP\nCOMB KG....:78700\nPOSIÇÃO......: A02\nPOUSO.. : 15:38\nDECOLOU...: 23:33\nCHECK........T1\nREPORT: APU BLEED AIR\nACTION: RESET FIM PROC PASSED\nTEC: KESLEY ATENDIMENTO + HE03 (15:00 as 23:50)\nOLEO : ENG1 05 ENG2 04`}
                  className="w-full p-3.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAnalyzeImportText}
                    disabled={!rawImportText.trim()}
                    className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    <ClipboardPaste className="w-4 h-4" />
                    <span>Analisar Texto</span>
                  </button>

                  {rawImportText && (
                    <button
                      type="button"
                      onClick={handleClearImport}
                      className="min-h-[42px] px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                    >
                      Limpar Texto
                    </button>
                  )}
                </div>

                {parsedResult && (
                  <button
                    type="button"
                    onClick={handleApplyParsedToForm}
                    className="min-h-[44px] px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Aplicar Dados no Formulário</span>
                  </button>
                )}
              </div>

              {parsedResult && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  {/* Resumo dos campos identificados */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-800">
                      Campos Extraídos ({parsedResult.extractedSummary.length})
                    </div>
                    {parsedResult.extractedSummary.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                        {parsedResult.extractedSummary.map((item) => (
                          <div
                            key={item.label}
                            className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                          >
                            <div className="text-[11px] text-slate-500">{item.label}</div>
                            <div className="font-semibold text-slate-900 truncate font-mono">
                              {item.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                        Nenhum campo estruturado foi reconhecido. Verifique o formato do texto colado.
                      </div>
                    )}
                  </div>

                  {/* Resolução interativa de mecânicos ambíguos / não encontrados */}
                  {parsedResult.mechanicMatches.some((m) => m.status !== 'MATCHED') && (
                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold text-amber-900">
                        Confirmação Necessária na Equipe (evita lançamento no mecânico errado)
                      </div>
                      {parsedResult.mechanicMatches
                        .filter((m) => m.status !== 'MATCHED')
                        .map((m) => {
                          const chosen = resolvedMechanics[m.id];
                          return (
                            <div
                              key={m.id}
                              className={`p-3.5 rounded-xl border space-y-2.5 ${
                                chosen
                                  ? 'bg-emerald-50/60 border-emerald-200'
                                  : 'bg-amber-50/70 border-amber-200'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div>
                                  <span className="font-semibold text-slate-900">
                                    Linha: &quot;{m.rawLine}&quot;
                                  </span>
                                  {chosen ? (
                                    <span className="ml-2 text-emerald-800 font-semibold">
                                      → Selecionado: {chosen.name} (IMP {chosen.codImp})
                                    </span>
                                  ) : (
                                    <span className="ml-2 text-amber-800">
                                      {m.status === 'AMBIGUOUS'
                                        ? `(${m.candidates.length} opções encontradas para "${m.rawName}")`
                                        : '(não encontrado automaticamente)'}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {m.candidates.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                  {m.candidates.map((cand) => {
                                    const active = chosen?.id === cand.id;
                                    return (
                                      <button
                                        key={cand.id}
                                        type="button"
                                        onClick={() => handleResolveMechanic(m.id, cand)}
                                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                          active
                                            ? 'bg-emerald-700 text-white border-emerald-700'
                                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                                        }`}
                                      >
                                        {cand.name} (IMP {cand.codImp})
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <select
                                  value={chosen?.id || ''}
                                  onChange={(e) => {
                                    const found = activeMechanics.find(
                                      (item) => item.id === e.target.value
                                    );
                                    if (found) handleResolveMechanic(m.id, found);
                                  }}
                                  className="w-full sm:w-80 min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                                >
                                  <option value="">Escolha o técnico correspondente...</option>
                                  {activeMechanics.map((item) => (
                                    <option key={item.id} value={item.id}>
                                      {item.name} (IMP {item.codImp})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}

                  {/* Lista completa da Análise Pré-Preenchimento */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-800">
                      Análise de Consistência e Alertas
                    </div>
                    <div className="space-y-1.5">
                      {parsedResult.analysisItems.map((item) => {
                        const resolvedOk =
                          item.id.endsWith('-ambiguous') || item.id.endsWith('-notfound')
                            ? Boolean(
                                resolvedMechanics[
                                  item.id.replace(/-(ambiguous|notfound)$/, '')
                                ]
                              )
                            : false;

                        const effSeverity = resolvedOk ? 'OK' : item.severity;
                        const boxClass =
                          effSeverity === 'OK'
                            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                            : effSeverity === 'PENDENTE'
                            ? 'bg-red-50/70 border-red-200 text-red-900'
                            : 'bg-amber-50/70 border-amber-200 text-amber-900';

                        return (
                          <div
                            key={item.id}
                            className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${boxClass}`}
                          >
                            {effSeverity === 'OK' ? (
                              <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="font-semibold">
                                {resolvedOk ? `Resolvido: ${item.title}` : item.title}
                              </div>
                              <div className="opacity-85">{item.detail}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {importAppliedBanner && (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900 flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>{importAppliedBanner}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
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
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Hora extra (hh:mm)</label>
            <input
              type="time"
              value={draft.horaExtra}
              onChange={(e) => updateField('horaExtra', e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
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

        <div>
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
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-800">
              Equipe Executante (Cód. IMP automático) *
            </label>
            {draft.teamNames.length < 8 && (
              <button
                type="button"
                onClick={addTeamSlot}
                className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-[#0F4C81] bg-sky-50 hover:bg-sky-100 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar técnico</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {draft.teamNames.map((name, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="text-xs font-mono text-slate-500 w-14 shrink-0">
                  Téc {idx + 1}
                </span>
                <select
                  value={name}
                  onChange={(e) => handleTeamMechanicChange(idx, e.target.value)}
                  className="flex-1 min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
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
                  className="w-20 min-h-[44px] px-2.5 py-2 text-sm text-center font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-800"
                />
                {draft.teamNames.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeTeamSlot(idx)}
                    aria-label="Remover técnico"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-red-700 rounded-lg hover:bg-red-50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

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
              onClick={() => setDraft(initialDraft)}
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
