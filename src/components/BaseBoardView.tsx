import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import {
  ApprovalStatus,
  BaseItem,
  CompanyItem,
  HandoverRecord,
  ServiceStage,
  UserProfile,
} from '../types/handover';
import {
  HandoverServerCounts,
  searchHandoversInFirestore,
} from '../services/firestoreService';
import {
  findOpenAircraftServices,
  formatElapsedSinceHandover,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  HandoverDraft,
} from '../utils/handoverLogic';

interface BaseBoardViewProps {
  currentUser: UserProfile;
  handovers: HandoverRecord[];
  serverCounts?: HandoverServerCounts | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onFirestoreSearchResults?: (items: HandoverRecord[]) => void;
  companies: CompanyItem[];
  bases: BaseItem[];
  loading: boolean;
  onCreateNew: () => void;
  onContinueFrom: (template: Partial<HandoverDraft>) => void;
  onEdit: (record: HandoverRecord) => void;
  onInspect: (record: HandoverRecord) => void;
  onDelete: (record: HandoverRecord) => void;
}

export function BaseBoardView({
  currentUser,
  handovers,
  serverCounts,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onFirestoreSearchResults,
  companies,
  bases,
  loading,
  onCreateNew,
  onContinueFrom,
  onEdit,
  onInspect,
  onDelete,
}: BaseBoardViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [baseFilter, setBaseFilter] = useState('TODAS');
  const [companyFilter, setCompanyFilter] = useState('TODAS');
  const [stageFilter, setStageFilter] = useState<'TODOS' | 'ABERTOS' | ServiceStage>('TODOS');
  const [approvalFilter, setApprovalFilter] = useState<'TODOS' | ApprovalStatus>('TODOS');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchingServer, setSearchingServer] = useState(false);
  const [serverSearchStatus, setServerSearchStatus] = useState<{
    term: string;
    found: number;
    error?: string;
  } | null>(null);

  const runServerSearch = useCallback(
    async (term: string) => {
      const clean = term.trim();
      if (clean.length < 2) {
        setServerSearchStatus(null);
        return;
      }
      setSearchingServer(true);
      try {
        const results = await searchHandoversInFirestore(clean);
        if (onFirestoreSearchResults && results.length > 0) {
          onFirestoreSearchResults(results);
        }
        setServerSearchStatus({ term: clean, found: results.length });
      } catch {
        setServerSearchStatus({
          term: clean,
          found: 0,
          error: 'Não foi possível consultar o servidor agora.',
        });
      } finally {
        setSearchingServer(false);
      }
    },
    [onFirestoreSearchResults]
  );

  useEffect(() => {
    const clean = searchTerm.trim();
    if (clean.length < 3) {
      if (clean.length === 0) setServerSearchStatus(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void runServerSearch(clean);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [searchTerm, runServerSearch]);

  const uniqueBases = useMemo(() => {
    const set = new Set([
      ...bases.filter((b) => b.active).map((b) => b.code),
      ...handovers.map((h) => h.base).filter(Boolean),
    ]);
    return Array.from(set).sort();
  }, [bases, handovers]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return handovers.filter((h) => {
      if (baseFilter !== 'TODAS' && h.base !== baseFilter) return false;
      if (companyFilter !== 'TODAS' && h.empresa !== companyFilter) return false;
      if (stageFilter === 'ABERTOS' && h.serviceStage === 'CONCLUIDO') return false;
      if (
        stageFilter !== 'TODOS' &&
        stageFilter !== 'ABERTOS' &&
        h.serviceStage !== stageFilter
      ) {
        return false;
      }
      if (approvalFilter !== 'TODOS' && h.approvalStatus !== approvalFilter) return false;
      if (q) {
        const qCompact = q.replace(/\s+/g, '');
        const hay = [
          h.matricula,
          h.voo,
          h.empresa,
          h.base,
          h.wo1,
          h.wo2,
          h.wo3,
          h.wo4,
          h.releaseNum,
          h.packageId || '',
          h.idempotencyKey || '',
          h.origemRegistro || '',
          h.whereStopped,
          h.nextResponsibleName,
          ...h.teamNames,
          ...h.teamCodes,
        ]
          .join(' ')
          .toLowerCase();
        const hayCompact = hay.replace(/\s+/g, '');
        if (!hay.includes(q) && !hayCompact.includes(qCompact)) return false;
      }
      return true;
    });
  }, [handovers, searchTerm, baseFilter, companyFilter, stageFilter, approvalFilter]);

  const openServices = useMemo(() => findOpenAircraftServices(handovers), [handovers]);

  const pendingApprovalCount = useMemo(
    () => serverCounts?.pending ?? handovers.filter((h) => h.approvalStatus === 'PENDENTE').length,
    [serverCounts, handovers]
  );

  const totalRegisteredCount = serverCounts?.total ?? handovers.length;

  const flaggedCount = useMemo(
    () => handovers.filter((h) => h.auditFlagsCount > 0 && h.approvalStatus === 'PENDENTE').length,
    [handovers]
  );

  const approvedManHoursMin = useMemo(
    () =>
      handovers
        .filter((h) => h.approvalStatus === 'APROVADO')
        .reduce((acc, h) => acc + h.totalManHoursMinutes, 0),
    [handovers]
  );

  const handleCopy = async (record: HandoverRecord) => {
    try {
      await navigator.clipboard.writeText(record.generatedText);
      setCopiedId(record.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  const canEditRecord = (_r: HandoverRecord) => true;

  const canDeleteRecord = (_r: HandoverRecord) => true;

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Passagens Registradas</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {totalRegisteredCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {handovers.length < totalRegisteredCount
              ? `${handovers.length} carregada(s) no navegador`
              : 'Base operacional compartilhada'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Serviços em Continuação</div>
          <div className="text-2xl font-bold text-amber-700 tabular-nums mt-1">
            {openServices.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Aguardando próximo turno / peça</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Pendentes de Aprovação</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {pendingApprovalCount}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {flaggedCount} com alertas de auditoria
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Homem-Hora Aprovado</div>
          <div className="text-2xl font-bold text-[#0F4C81] tabular-nums mt-1">
            {formatMinutesToDecimalHours(approvedManHoursMin)}h
          </div>
          <div className="text-xs text-slate-500 mt-1">Validado pela auditoria</div>
        </div>
      </div>

      {/* Continuity Spotlight: Where services stopped & next responsible */}
      {openServices.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Serviços em Andamento — Onde Parou e Responsável pela Continuação
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Visão imediata para a equipe da base assumir o próximo turno sem perda de informação.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {openServices.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/40"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900 font-mono">
                      {item.matricula} · {item.empresa}
                    </div>
                    <span className="text-xs font-medium text-amber-800 whitespace-nowrap">
                      {SERVICE_STAGE_LABELS[item.serviceStage]}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-2">
                    <span>
                      {item.base} · {item.data} ({item.entradaReal}) · Voo {item.voo || '-'} · Pos {item.posicao || '-'}
                    </span>
                    <span className="text-amber-800 font-semibold">
                      · {formatElapsedSinceHandover(item.data, item.entradaReal)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    <strong className="text-slate-900">Onde parou:</strong>{' '}
                    {item.whereStopped || item.pendenciasProximoTurno || 'Sem descrição detalhada.'}
                  </p>
                  <div className="text-xs text-slate-700">
                    <strong className="text-slate-900">Continua com:</strong>{' '}
                    {item.nextResponsibleName
                      ? `${item.nextResponsibleName} (IMP ${item.nextResponsibleCodImp || '-'})`
                      : 'A definir pelo turno'}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => onInspect(item)}
                    className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                  >
                    Detalhes
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onContinueFrom({
                        base: item.base,
                        empresa: item.empresa,
                        matricula: item.matricula,
                        voo: item.voo,
                        tipoAc: item.tipoAc,
                        origem: item.origem,
                        destino: item.destino,
                        posicao: item.posicao,
                        tipoCheck: item.tipoCheck,
                        wo1: item.wo1,
                        wo1Obs: item.wo1Obs,
                        referencias: item.referencias,
                        pendenciasProximoTurno: item.pendenciasProximoTurno,
                      })
                    }
                    className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Continuar Serviço</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filter Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void runServerSearch(searchTerm);
                  }
                }}
                placeholder="Buscar por matrícula, OS (ex.: VCP9567/26), voo, release, pacote ou mecânico..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
              />
            </div>
            <button
              type="button"
              onClick={() => void runServerSearch(searchTerm)}
              disabled={searchingServer || searchTerm.trim().length < 2}
              className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              {searchingServer ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>Buscar</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 lg:w-auto">
            <select
              value={baseFilter}
              onChange={(e) => setBaseFilter(e.target.value)}
              aria-label="Filtrar por Base"
              className="min-h-[44px] px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas as Bases</option>
              {uniqueBases.map((b) => (
                <option key={b} value={b}>
                  Base {b}
                </option>
              ))}
            </select>

            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              aria-label="Filtrar por Empresa"
              className="min-h-[44px] px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODAS">Todas Empresas</option>
              {companies.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as 'TODOS' | 'ABERTOS' | ServiceStage)}
              aria-label="Filtrar por Situação"
              className="min-h-[44px] px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODOS">Todas Situações</option>
              <option value="ABERTOS">Somente Em Aberto</option>
              {(Object.keys(SERVICE_STAGE_LABELS) as ServiceStage[]).map((s) => (
                <option key={s} value={s}>
                  {SERVICE_STAGE_LABELS[s]}
                </option>
              ))}
            </select>

            <select
              value={approvalFilter}
              onChange={(e) => setApprovalFilter(e.target.value as 'TODOS' | ApprovalStatus)}
              aria-label="Filtrar por Auditoria"
              className="min-h-[44px] px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              <option value="TODOS">Toda Auditoria</option>
              <option value="PENDENTE">Pendente</option>
              <option value="APROVADO">Aprovado</option>
              <option value="REJEITADO">Rejeitado</option>
            </select>
          </div>
        </div>

        {serverSearchStatus && (
          <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 px-1">
            <span>
              {serverSearchStatus.error
                ? serverSearchStatus.error
                : `Busca no Firestore por "${serverSearchStatus.term}": ${serverSearchStatus.found} registro(s) localizado(s) no servidor.`}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setServerSearchStatus(null);
              }}
              className="text-[#0F4C81] font-semibold hover:underline cursor-pointer"
            >
              Limpar busca
            </button>
          </div>
        )}

        {/* Loading / Empty / Populated states */}
        {loading ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700">
              Nenhuma passagem de serviço encontrada com os filtros selecionados.
            </p>
            <button
              type="button"
              onClick={onCreateNew}
              className="min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-xl inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar Primeira Passagem</span>
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 pr-4">Data / Base</th>
                    <th className="py-3 pr-4">Aeronave / Empresa</th>
                    <th className="py-3 pr-4">Horário / HH</th>
                    <th className="py-3 pr-4">Situação / Continuação</th>
                    <th className="py-3 pr-4">Equipe</th>
                    <th className="py-3 pr-4">Auditoria</th>
                    <th className="py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 pr-4 align-top">
                        <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {r.data}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Base {r.base} · {r.tipoCheck || '-'}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 align-top">
                        <div className="font-mono font-semibold text-slate-900">
                          {r.matricula} {r.voo ? `· ${r.voo}` : ''}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {r.empresa} {r.releaseNum ? `· Rel ${r.releaseNum}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 align-top font-mono text-xs tabular-nums">
                        <div className="text-slate-900 font-medium">
                          {r.entradaReal}–{r.saidaReal} ({formatMinutesToHHMM(r.durationMinutes)})
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          HH: {formatMinutesToDecimalHours(r.totalManHoursMinutes)}h
                          {r.overtimeMinutes > 0 ? ` · Extra ${r.horaExtra}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 align-top">
                        <div
                          className={`text-xs font-semibold ${
                            r.serviceStage === 'CONCLUIDO' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {SERVICE_STAGE_LABELS[r.serviceStage]}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 max-w-xs truncate">
                          {r.nextResponsibleName
                            ? `Cont: ${r.nextResponsibleName}`
                            : r.whereStopped || r.pendenciasProximoTurno || 'Sem pendências'}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 align-top text-xs text-slate-700">
                        <div>{r.teamNames[0]}</div>
                        {r.teamNames.length > 1 && (
                          <div className="text-slate-500 mt-0.5">
                            +{r.teamNames.length - 1} técnico(s)
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 align-top text-xs">
                        <div
                          className={`font-semibold flex items-center gap-1 ${
                            r.approvalStatus === 'APROVADO'
                              ? 'text-emerald-700'
                              : r.approvalStatus === 'REJEITADO'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          <span>{r.approvalStatus}</span>
                        </div>
                        {r.auditFlagsCount > 0 && (
                          <div className="text-red-700 flex items-center gap-1 mt-0.5">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{r.auditFlagsCount} alerta(s)</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 text-right align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopy(r)}
                            title="Copiar texto da passagem"
                            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                          >
                            {copiedId === r.id ? (
                              <Check className="w-4 h-4 text-emerald-700" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onInspect(r)}
                            title="Ver detalhes"
                            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEditRecord(r) && (
                            <button
                              type="button"
                              onClick={() => onEdit(r)}
                              title="Editar passagem"
                              className="p-2 text-slate-600 hover:text-[#0F4C81] hover:bg-sky-50 rounded-lg cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {canDeleteRecord(r) && (
                            <button
                              type="button"
                              onClick={() => onDelete(r)}
                              title="Excluir passagem"
                              className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="lg:hidden space-y-3">
              {filtered.map((r) => (
                <div
                  key={r.id}
                  className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-sm font-bold text-slate-900">
                        {r.matricula} {r.voo ? `· ${r.voo}` : ''}
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {r.empresa} · Base {r.base} · {r.data}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        r.approvalStatus === 'APROVADO'
                          ? 'text-emerald-700'
                          : r.approvalStatus === 'REJEITADO'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {r.approvalStatus}
                    </span>
                  </div>

                  <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                    <span>
                      {r.entradaReal}–{r.saidaReal} ({formatMinutesToHHMM(r.durationMinutes)})
                    </span>
                    <span>·</span>
                    <span>HH: {formatMinutesToDecimalHours(r.totalManHoursMinutes)}h</span>
                    <span>·</span>
                    <span
                      className={
                        r.serviceStage === 'CONCLUIDO' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'
                      }
                    >
                      {SERVICE_STAGE_LABELS[r.serviceStage]}
                    </span>
                  </div>

                  {(r.whereStopped || r.nextResponsibleName) && (
                    <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg space-y-1">
                      {r.whereStopped && <div>Parou: {r.whereStopped}</div>}
                      {r.nextResponsibleName && (
                        <div>
                          Continua: <strong>{r.nextResponsibleName}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {r.auditFlagsCount > 0 && (
                    <div className="text-xs text-red-700 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{r.auditFlagsCount} alerta(s): {r.auditSummary}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                    <div className="text-xs text-slate-500 truncate">
                      {r.teamNames.join(', ')}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(r)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                      >
                        {copiedId === r.id ? (
                          <Check className="w-4 h-4 text-emerald-700" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspect(r)}
                        className="min-h-[44px] px-3 text-xs font-semibold text-[#0F4C81] bg-sky-50 rounded-lg cursor-pointer"
                      >
                        Detalhes
                      </button>
                      {canEditRecord(r) && (
                        <button
                          type="button"
                          onClick={() => onEdit(r)}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination Footer */}
            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-600">
              <span>
                Exibindo <strong className="font-mono text-slate-900">{filtered.length}</strong>{' '}
                registro(s) filtrado(s) ·{' '}
                <strong className="font-mono text-slate-900">{handovers.length}</strong> de{' '}
                <strong className="font-mono text-slate-900">{totalRegisteredCount}</strong>{' '}
                carregado(s) do Firestore
              </span>
              {hasMore && onLoadMore && (
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-[#0F4C81] bg-sky-50 border border-sky-200 hover:bg-sky-100 disabled:opacity-60 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {loadingMore ? 'Carregando mais...' : 'Carregar mais passagens'}
                  </span>
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
