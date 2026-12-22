import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit3, Eye, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { AuditIssue, HandoverRecord, UserProfile } from '../types/handover';
import {
  analyzeHandoverIssues,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import { decideHandoverApproval, HandoverServerCounts } from '../services/firestoreService';

interface ApprovalQueueViewProps {
  currentUser: UserProfile;
  handovers: HandoverRecord[];
  serverCounts?: HandoverServerCounts | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onInspect: (record: HandoverRecord) => void;
  onEdit: (record: HandoverRecord) => void;
  onDecisionDone: (message: string) => void;
}

export function ApprovalQueueView({
  currentUser,
  handovers,
  serverCounts,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onInspect,
  onEdit,
  onDecisionDone,
}: ApprovalQueueViewProps) {
  const [tab, setTab] = useState<'ALERTAS' | 'PENDENTE' | 'APROVADO' | 'REJEITADO'>('ALERTAS');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const evaluated = useMemo(() => {
    return handovers.map((record) => {
      const issues = analyzeHandoverIssues({ ...record, id: record.id }, handovers);
      return { record, issues };
    });
  }, [handovers]);

  const counts = useMemo(() => {
    return {
      ALERTAS: evaluated.filter(
        (e) =>
          e.record.approvalStatus === 'PENDENTE' &&
          (e.issues.length > 0 || (e.record.importUncertainties?.length || 0) > 0)
      ).length,
      PENDENTE:
        serverCounts?.pending ??
        evaluated.filter((e) => e.record.approvalStatus === 'PENDENTE').length,
      APROVADO:
        serverCounts?.approved ??
        evaluated.filter((e) => e.record.approvalStatus === 'APROVADO').length,
      REJEITADO:
        serverCounts?.rejected ??
        evaluated.filter((e) => e.record.approvalStatus === 'REJEITADO').length,
    };
  }, [evaluated, serverCounts]);

  const visibleList = useMemo(() => {
    if (tab === 'ALERTAS') {
      return evaluated.filter(
        (e) =>
          e.record.approvalStatus === 'PENDENTE' &&
          (e.issues.length > 0 || (e.record.importUncertainties?.length || 0) > 0)
      );
    }
    return evaluated.filter((e) => e.record.approvalStatus === tab);
  }, [evaluated, tab]);

  const handleQuickDecision = async (
    record: HandoverRecord,
    issues: AuditIssue[],
    decision: 'APROVADO' | 'REJEITADO'
  ) => {
    setProcessingId(record.id);
    setActionError(null);
    try {
      const note = notesById[record.id] || '';
      await decideHandoverApproval(
        record.id,
        decision,
        note,
        currentUser,
        issues.length,
        summarizeAuditIssues(issues)
      );
      onDecisionDone(
        decision === 'APROVADO'
          ? `Registro ${record.matricula} (${record.data}) aprovado.`
          : `Registro ${record.matricula} (${record.data}) rejeitado.`
      );
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Erro ao registrar decisão de auditoria.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // Keep original message
      }
      setActionError(`Não foi possível concluir a validação de ${record.matricula}: ${msg}`);
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Auditoria de Duplicidades, Divergências e Aprovação
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Valide registros antes da consolidação nos relatórios gerenciais e de produtividade.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
          {(
            [
              { id: 'ALERTAS', label: `Com Alertas (${counts.ALERTAS})` },
              { id: 'PENDENTE', label: `Pendentes (${counts.PENDENTE})` },
              { id: 'APROVADO', label: `Aprovados (${counts.APROVADO})` },
              { id: 'REJEITADO', label: `Rejeitados (${counts.REJEITADO})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {actionError}
        </div>
      )}

      {visibleList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700">
            Nenhum registro nesta fila de validação.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleList.map(({ record, issues }) => {
            const hasCritical = issues.some((i) => i.severity === 'CRITICA');
            return (
              <div
                key={record.id}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold text-slate-900">
                        {record.matricula || 'Sem matrícula'}
                      </span>
                      <span className="text-sm font-semibold text-slate-700">
                        · {record.empresa || 'Empresa não informada'}
                      </span>
                      <span className="text-xs font-mono text-slate-500">
                        · Base {record.base || '-'} · {record.data || 'Sem data'}
                      </span>
                      {record.origemRegistro === 'QUALIARCHIVE' && (
                        <span className="text-xs font-mono font-semibold text-[#0F4C81]">
                          · QualiArchive
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                      Voo {record.voo || '-'} · Horário {record.entradaReal || '--:--'}–
                      {record.saidaReal || '--:--'} ({formatMinutesToHHMM(record.durationMinutes)}) · HH:{' '}
                      {formatMinutesToDecimalHours(record.totalManHoursMinutes)}h · Release:{' '}
                      {record.releaseNum || '-'}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      Equipe:{' '}
                      {record.teamNames.length > 0
                        ? record.teamNames
                            .map((n, i) => `${n} (IMP ${record.teamCodes[i] || '-'})`)
                            .join(', ')
                        : 'Não identificada'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onInspect(record)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Ver Completo</span>
                    </button>
                    {currentUser.role === 'admin' && (
                      <button
                        type="button"
                        onClick={() => onEdit(record)}
                        className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Corrigir</span>
                      </button>
                    )}
                  </div>
                </div>

                {issues.length > 0 ? (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                      hasCritical
                        ? 'bg-red-50/70 border-red-200 text-red-900'
                        : 'bg-amber-50/70 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        {issues.length} apontamento(s) de auditoria detectado(s)
                      </span>
                    </div>
                    <ul className="space-y-1">
                      {issues.map((issue) => {
                        const related = issue.relatedHandoverId
                          ? handovers.find((h) => h.id === issue.relatedHandoverId)
                          : undefined;
                        return (
                          <li key={issue.id} className="flex flex-wrap items-center gap-2">
                            <span>
                              <strong>[{issue.severity} · {issue.category}] {issue.title}:</strong>{' '}
                              {issue.description}
                            </span>
                            {related && (
                              <button
                                type="button"
                                onClick={() => onInspect(related)}
                                className="underline font-semibold hover:opacity-80 cursor-pointer"
                              >
                                Comparar registro conflitante
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/50 text-xs text-emerald-900">
                    Consistência verificada: nenhuma duplicidade ou conflito de horário encontrado.
                  </div>
                )}

                {record.importUncertainties && record.importUncertainties.length > 0 && (
                  <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/70 text-xs text-amber-900 space-y-1.5">
                    <div className="font-semibold">
                      Incertezas da importação QualiArchive ({record.importUncertainties.length})
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {record.importUncertainties.map((u, idx) => (
                        <li key={idx}>{u}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {record.originalText && (
                  <details className="border border-slate-200 rounded-xl bg-slate-50/60 p-3 text-xs">
                    <summary className="cursor-pointer font-semibold text-slate-700 select-none">
                      Texto original (QualiArchive
                      {record.packageId ? ` · pacote ${record.packageId}` : ''})
                    </summary>
                    <pre className="mt-2.5 p-3 bg-white border border-slate-200 rounded-lg font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                      {record.originalText}
                    </pre>
                  </details>
                )}

                {record.approvalStatus === 'PENDENTE' ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      value={notesById[record.id] || ''}
                      onChange={(e) =>
                        setNotesById((prev) => ({ ...prev, [record.id]: e.target.value }))
                      }
                      maxLength={500}
                      placeholder="Nota de validação ou motivo de rejeição..."
                      className="flex-1 min-h-[42px] px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={processingId === record.id}
                        onClick={() => handleQuickDecision(record, issues, 'REJEITADO')}
                        className="min-h-[42px] px-4 py-2 text-xs font-semibold text-red-800 bg-red-100 hover:bg-red-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Rejeitar</span>
                      </button>
                      <button
                        type="button"
                        disabled={processingId === record.id}
                        onClick={() => handleQuickDecision(record, issues, 'APROVADO')}
                        className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Aprovar</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                    Decisão: <strong className="text-slate-800">{record.approvalStatus}</strong> por{' '}
                    {record.approvedByName || '-'}
                    {record.approvalNote ? ` — "${record.approvalNote}"` : ''}
                  </div>
                )}
              </div>
            );
          })}

          {hasMore && onLoadMore && (tab === 'APROVADO' || tab === 'REJEITADO') && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="min-h-[42px] px-5 py-2 text-xs font-semibold text-[#0F4C81] bg-white border border-sky-200 hover:bg-sky-50 disabled:opacity-60 rounded-xl inline-flex items-center gap-2 cursor-pointer"
              >
                {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{loadingMore ? 'Carregando mais...' : 'Carregar mais passagens do servidor'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
