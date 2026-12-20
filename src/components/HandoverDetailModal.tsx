import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Edit3, Save, X, XCircle } from 'lucide-react';
import { CHECK_TASKS, SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { AuditLog, BillableStatus, FIELD_LIMITS, HandoverRecord, UserProfile } from '../types/handover';
import {
  analyzeHandoverIssues,
  extractOsNumbersFromHandover,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  getTotalOvertimeMinutesFromRecord,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import {
  decideHandoverApproval,
  fetchAuditLogsForHandover,
  updateHandoverReportControls,
} from '../services/firestoreService';

interface HandoverDetailModalProps {
  record: HandoverRecord;
  allHandovers: HandoverRecord[];
  currentUser: UserProfile;
  onClose: () => void;
  onEdit: (record: HandoverRecord) => void;
  onDecisionCompleted: (message: string) => void;
}

export function HandoverDetailModal({
  record,
  allHandovers,
  currentUser,
  onClose,
  onEdit,
  onDecisionCompleted,
}: HandoverDetailModalProps) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [approvalNote, setApprovalNote] = useState(record.approvalNote || '');
  const [submitting, setSubmitting] = useState(false);
  const [savingPcp, setSavingPcp] = useState(false);
  const [pcpSavedNotice, setPcpSavedNotice] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [arrInfo, setArrInfo] = useState(record.arrInfo || '');
  const [depInfo, setDepInfo] = useState(record.depInfo || '');
  const [billable, setBillable] = useState<BillableStatus>(record.billable || 'SIM');
  const [osReceived, setOsReceived] = useState(Boolean(record.osReceived));
  const [maskReceived, setMaskReceived] = useState(Boolean(record.maskReceived));
  const [pcpObs, setPcpObs] = useState(record.pcpObs || '');

  const canApprove = currentUser.role === 'aprovador' || currentUser.role === 'admin';
  const canEdit = true;

  const osNumbers = useMemo(() => extractOsNumbersFromHandover(record), [record]);
  const totalOvertimeMin = useMemo(() => getTotalOvertimeMinutesFromRecord(record), [record]);

  const liveIssues = useMemo(
    () => analyzeHandoverIssues({ ...record, id: record.id }, allHandovers),
    [record, allHandovers]
  );

  useEffect(() => {
    let active = true;
    setLoadingLogs(true);
    fetchAuditLogsForHandover(record.id)
      .then((res) => {
        if (active) setLogs(res);
      })
      .catch(() => {
        if (active) setLogs([]);
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [record.id]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(record.generatedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const hasPcpChanges =
    arrInfo !== (record.arrInfo || '') ||
    depInfo !== (record.depInfo || '') ||
    billable !== (record.billable || 'SIM') ||
    osReceived !== Boolean(record.osReceived) ||
    maskReceived !== Boolean(record.maskReceived) ||
    pcpObs !== (record.pcpObs || '');

  const persistPcpControls = async () => {
    await updateHandoverReportControls(
      record.id,
      {
        arrInfo,
        depInfo,
        billable,
        osReceived,
        maskReceived,
        pcpObs,
        reportSummaryOverride: record.reportSummaryOverride || '',
        additionalServices: record.additionalServices || '',
        overtimeScheduleMinutes: record.overtimeScheduleMinutes || 0,
        overtimeMaintenanceMinutes: record.overtimeMaintenanceMinutes || 0,
      },
      currentUser
    );
  };

  const handleSavePcpOnly = async () => {
    setSavingPcp(true);
    setDecisionError(null);
    try {
      await persistPcpControls();
      setPcpSavedNotice(true);
      setTimeout(() => setPcpSavedNotice(false), 2500);
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao salvar controles PCP.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // Keep original message
      }
      setDecisionError(`Erro ao salvar PCP: ${msg}`);
    } finally {
      setSavingPcp(false);
    }
  };

  const handleDecision = async (decision: 'APROVADO' | 'REJEITADO') => {
    setSubmitting(true);
    setDecisionError(null);
    try {
      if (hasPcpChanges) {
        await persistPcpControls();
      }
      await decideHandoverApproval(
        record.id,
        decision,
        approvalNote,
        currentUser,
        liveIssues.length,
        summarizeAuditIssues(liveIssues)
      );
      onDecisionCompleted(
        decision === 'APROVADO'
          ? `Passagem ${record.matricula} aprovada para consolidação nos relatórios.`
          : `Passagem ${record.matricula} rejeitada.`
      );
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao registrar decisão.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // Keep original message
      }
      setDecisionError(`Não foi possível concluir a validação: ${msg}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-3xl max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 font-mono">
              {record.matricula || 'Sem matrícula'} · {record.empresa || 'Empresa não informada'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Base {record.base || '-'} · {record.data || 'Sem data'} · Lançado por {record.createdByName}
              {record.origemRegistro === 'QUALIARCHIVE' ? ' · Origem: QualiArchive' : ''} · Auditoria:{' '}
              <strong
                className={
                  record.approvalStatus === 'APROVADO'
                    ? 'text-emerald-700'
                    : record.approvalStatus === 'REJEITADO'
                    ? 'text-red-700'
                    : 'text-amber-700'
                }
              >
                {record.approvalStatus}
              </strong>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={() => onEdit(record)}
                className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detalhes"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-sm">
          {/* Live Audit Alerts */}
          {liveIssues.length > 0 && (
            <div className="p-4 rounded-xl bg-red-50/70 border border-red-200 space-y-2">
              <div className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Verificação de Duplicidades e Divergências ({liveIssues.length})</span>
              </div>
              <ul className="space-y-1.5 text-xs text-red-800">
                {liveIssues.map((issue) => (
                  <li key={issue.id}>
                    <strong>[{issue.severity} · {issue.category}] {issue.title}:</strong>{' '}
                    {issue.description}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Key operational info */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div>
              <div className="text-slate-500">Voo / Tipo A/C</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5">
                {record.voo || '-'} / {record.tipoAc || '-'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Nº O.S. / Check</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5">
                {osNumbers} · {record.tipoCheck || '-'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Horário / Duração</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {record.entradaReal || '--:--'}–{record.saidaReal || '--:--'} (
                {formatMinutesToHHMM(record.durationMinutes)})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Homem-Hora / HE Geral</div>
              <div className="font-mono font-semibold text-[#0F4C81] tabular-nums mt-0.5">
                {formatMinutesToDecimalHours(record.totalManHoursMinutes)}h · HE{' '}
                {formatMinutesToHHMM(totalOvertimeMin)}
              </div>
            </div>
          </div>

          {(record.additionalServices || (record.teamOvertimeMinutes && record.teamOvertimeMinutes.some((m) => m > 0))) && (
            <div className="border border-slate-200 rounded-xl p-3.5 text-xs space-y-1.5 bg-white">
              {record.additionalServices && (
                <div>
                  <strong className="text-slate-800">Serviços Adicionais:</strong>{' '}
                  <span className="text-slate-700">{record.additionalServices}</span>
                </div>
              )}
              {record.teamOvertimeMinutes && record.teamOvertimeMinutes.some((m) => m > 0) && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
                  <strong className="text-slate-800">HE Individual:</strong>
                  {record.teamNames.map((name, idx) => {
                    const ot = record.teamOvertimeMinutes?.[idx] || 0;
                    if (!ot) return null;
                    return (
                      <span key={`${name}-${idx}`} className="font-mono">
                        {name}: {formatMinutesToHHMM(ot)}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Continuity */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
            <div className="font-semibold text-slate-900">
              Situação: {SERVICE_STAGE_LABELS[record.serviceStage]}
            </div>
            {record.whereStopped && (
              <p className="text-slate-700">
                <strong>Onde parou:</strong> {record.whereStopped}
              </p>
            )}
            {record.pendenciasProximoTurno && (
              <p className="text-slate-700">
                <strong>Pendências p/ próximo turno:</strong> {record.pendenciasProximoTurno}
              </p>
            )}
            <p className="text-slate-700">
              <strong>Responsável pela continuação:</strong>{' '}
              {record.nextResponsibleName
                ? `${record.nextResponsibleName} (IMP ${record.nextResponsibleCodImp || '-'})`
                : 'Não definido'}
            </p>
          </div>

          {/* Tasks */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700">Checklist do Turno</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {CHECK_TASKS.map((t) => {
                const status = record[t.key];
                return (
                  <div
                    key={t.key}
                    className="border border-slate-200 rounded-lg p-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-slate-700 truncate">{t.label}</span>
                    <span
                      className={`font-mono font-semibold ${
                        status === 'OK'
                          ? 'text-emerald-700'
                          : status === 'PEND'
                          ? 'text-amber-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {status}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Handover text */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700">Texto da Passagem</h3>
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[36px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
            <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
              {record.generatedText}
            </pre>
          </div>

          {record.importUncertainties && record.importUncertainties.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
              <div className="text-xs font-semibold text-amber-900">
                Incertezas / Campos não lidos na importação QualiArchive ({record.importUncertainties.length})
              </div>
              <ul className="list-disc pl-4 space-y-1 text-xs text-amber-900">
                {record.importUncertainties.map((u, idx) => (
                  <li key={idx}>{u}</li>
                ))}
              </ul>
            </div>
          )}

          {record.originalText && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-700">
                  Texto Original (QualiArchive)
                </h3>
                {(record.packageId || record.idempotencyKey) && (
                  <span className="text-[11px] font-mono text-slate-500">
                    {record.packageId ? `Pacote ${record.packageId}` : ''}
                    {record.packageId && record.idempotencyKey ? ' · ' : ''}
                    {record.idempotencyKey ? `Key ${record.idempotencyKey}` : ''}
                  </span>
                )}
              </div>
              <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">
                {record.originalText}
              </pre>
            </div>
          )}

          {/* Approval Actions for Approver / Admin */}
          {canApprove && (
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900">
                  Validação, Controles PCP e Aprovação
                </h3>
                {pcpSavedNotice && (
                  <span className="text-xs font-semibold text-emerald-700">
                    Controles PCP salvos
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-white border border-slate-200 rounded-lg p-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">ARR / PNT</label>
                  <input
                    type="text"
                    value={arrInfo}
                    onChange={(e) => setArrInfo(e.target.value)}
                    maxLength={FIELD_LIMITS.arrDepInfoMax}
                    placeholder="PNT / HH:MM"
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">DEP / SOLO</label>
                  <input
                    type="text"
                    value={depInfo}
                    onChange={(e) => setDepInfo(e.target.value)}
                    maxLength={FIELD_LIMITS.arrDepInfoMax}
                    placeholder="SOLO / HH:MM"
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Cobrar?</label>
                  <select
                    value={billable}
                    onChange={(e) => setBillable(e.target.value as BillableStatus)}
                    className="w-full min-h-[36px] px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="SIM">SIM</option>
                    <option value="NAO">NÃO</option>
                    <option value="N/A">N/A</option>
                  </select>
                </div>
                <div className="flex flex-col justify-center gap-1.5 pt-1">
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={osReceived}
                      onChange={(e) => setOsReceived(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#0F4C81]"
                    />
                    <span>O.S. Recebida</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={maskReceived}
                      onChange={(e) => setMaskReceived(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#0F4C81]"
                    />
                    <span>Máscara OK</span>
                  </label>
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <input
                    type="text"
                    value={pcpObs}
                    onChange={(e) => setPcpObs(e.target.value)}
                    maxLength={FIELD_LIMITS.pcpObsMax}
                    placeholder="OBS PCP (opcional)..."
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={savingPcp || submitting || !hasPcpChanges}
                    onClick={handleSavePcpOnly}
                    className="w-full min-h-[36px] px-3 py-1 text-xs font-semibold text-[#0F4C81] bg-sky-50 hover:bg-sky-100 disabled:opacity-40 rounded-md flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingPcp ? 'Salvando...' : 'Salvar PCP'}</span>
                  </button>
                </div>
              </div>

              {decisionError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {decisionError}
                </div>
              )}
              <textarea
                rows={2}
                value={approvalNote}
                onChange={(e) => setApprovalNote(e.target.value)}
                maxLength={500}
                placeholder="Observação do aprovador (obrigatória ou recomendada em caso de rejeição/divergência)..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision('REJEITADO')}
                  className="min-h-[42px] px-4 py-2 text-xs font-semibold text-red-800 bg-red-100 hover:bg-red-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Rejeitar Registro</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision('APROVADO')}
                  className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Aprovar para Relatórios</span>
                </button>
              </div>
            </div>
          )}

          {/* Audit Logs */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700">Histórico de Auditoria</h3>
            {loadingLogs ? (
              <p className="text-xs text-slate-500">Carregando histórico...</p>
            ) : logs.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhum evento registrado.</p>
            ) : (
              <ul className="space-y-1.5 text-xs text-slate-600">
                {logs.map((l) => (
                  <li key={l.id} className="border-b border-slate-100 pb-1.5">
                    <strong className="text-slate-900">{l.action}</strong> · {l.actorName} — {l.note}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
