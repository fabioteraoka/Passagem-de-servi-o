import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Edit3, X, XCircle } from 'lucide-react';
import { CHECK_TASKS, SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { AuditLog, HandoverRecord, UserProfile } from '../types/handover';
import {
  analyzeHandoverIssues,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import { decideHandoverApproval, fetchAuditLogsForHandover } from '../services/firestoreService';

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
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const canApprove = currentUser.role === 'aprovador' || currentUser.role === 'admin';
  const canEdit =
    currentUser.role === 'admin' ||
    (record.createdByUid === currentUser.uid && record.approvalStatus !== 'APROVADO');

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

  const handleDecision = async (decision: 'APROVADO' | 'REJEITADO') => {
    setSubmitting(true);
    setDecisionError(null);
    try {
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
              {record.matricula} · {record.empresa}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Base {record.base} · {record.data} · Lançado por {record.createdByName} · Auditoria:{' '}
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
              <div className="text-slate-500">Rota / Posição</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5">
                {record.origem || '-'} → {record.destino || '-'} · Pos {record.posicao || '-'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Horário / Duração</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {record.entradaReal}–{record.saidaReal} ({formatMinutesToHHMM(record.durationMinutes)})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Homem-Hora / Extra</div>
              <div className="font-mono font-semibold text-[#0F4C81] tabular-nums mt-0.5">
                {formatMinutesToDecimalHours(record.totalManHoursMinutes)}h · Extra{' '}
                {record.horaExtra || '00:00'}
              </div>
            </div>
          </div>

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

          {/* Approval Actions for Approver / Admin */}
          {canApprove && (
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Validação e Aprovação de Registro
              </h3>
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
