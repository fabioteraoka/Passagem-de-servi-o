import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  DEFAULT_COMPANIES,
  DEFAULT_MECHANICS,
  SERVICE_STAGE_LABELS,
} from '../data/catalogDefaults';
import { fetchPublicHandoverSummaries } from '../services/firestoreService';
import {
  BaseItem,
  CompanyItem,
  MechanicItem,
  PublicHandoverSummary,
  ServiceStage,
} from '../types/handover';

interface PublicBaseConsultViewProps {
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
}

function toIsoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTodayIso(): string {
  return toIsoLocal(new Date());
}

function getDaysAgoIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return toIsoLocal(d);
}

const WEEKDAY_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDateWithWeekday(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAY_PT[dt.getDay()] || '';
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} (${wd})`;
}

function stageBadgeClass(stage: ServiceStage): string {
  switch (stage) {
    case 'CONCLUIDO':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'AGUARDANDO_PECA':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'PAUSADO':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    default:
      return 'bg-sky-50 text-sky-800 border-sky-200';
  }
}

interface MechanicOption {
  key: string;
  label: string;
  name: string;
  codImp: string;
}

export function PublicBaseConsultView({
  bases,
  companies,
  mechanics,
}: PublicBaseConsultViewProps) {
  const [summaries, setSummaries] = useState<PublicHandoverSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [baseFilter, setBaseFilter] = useState('TODAS');
  const [dateFrom, setDateFrom] = useState(() => getDaysAgoIso(6));
  const [dateTo, setDateTo] = useState(() => getTodayIso());
  const [companyFilter, setCompanyFilter] = useState('TODAS');
  const [mechanicFilter, setMechanicFilter] = useState('TODOS');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('DESC');
  const [showFullTextByDefault, setShowFullTextByDefault] = useState(true);
  const [toggledCards, setToggledCards] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadSummaries = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchPublicHandoverSummaries(300);
      setSummaries(data);
    } catch {
      setLoadError('Não foi possível carregar os resumos de passagem da base. Tente atualizar.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  const baseOptions = useMemo(() => {
    const set = new Set([
      ...bases.filter((b) => b.active).map((b) => b.code),
      ...summaries.map((s) => s.base).filter(Boolean),
    ]);
    return Array.from(set).sort();
  }, [bases, summaries]);

  const baseNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    bases.forEach((b) => {
      if (b.code && b.name) map.set(b.code, b.name);
    });
    return map;
  }, [bases]);

  const companyOptions = useMemo(() => {
    const baseCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;
    const set = new Set([
      ...baseCompanies.filter((c) => c.active).map((c) => c.name),
      ...summaries.map((s) => s.empresa).filter(Boolean),
    ]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [companies, summaries]);

  const mechanicOptions = useMemo<MechanicOption[]>(() => {
    const byKey = new Map<string, MechanicOption>();
    const sourceMechanics = mechanics.length > 0 ? mechanics : DEFAULT_MECHANICS;

    sourceMechanics.forEach((m) => {
      const code = (m.codImp || '').trim();
      const name = (m.name || '').trim();
      if (!name) return;
      const key = code && code !== '-' ? `code:${code}` : `name:${name.toLowerCase()}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          name,
          codImp: code,
          label: code && code !== '-' ? `${name} (IMP ${code})` : name,
        });
      }
    });

    summaries.forEach((s) => {
      s.teamNames.forEach((rawName, idx) => {
        const name = (rawName || '').trim();
        const code = (s.teamCodes[idx] || '').trim();
        if (!name) return;
        const key = code && code !== '-' ? `code:${code}` : `name:${name.toLowerCase()}`;
        if (!byKey.has(key)) {
          byKey.set(key, {
            key,
            name,
            codImp: code,
            label: code && code !== '-' ? `${name} (IMP ${code})` : name,
          });
        }
      });
    });

    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [mechanics, summaries]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = summaries.filter((s) => {
      if (baseFilter !== 'TODAS' && s.base !== baseFilter) return false;
      if (dateFrom && s.data < dateFrom) return false;
      if (dateTo && s.data > dateTo) return false;
      if (companyFilter !== 'TODAS' && s.empresa !== companyFilter) return false;

      if (mechanicFilter !== 'TODOS') {
        const selected = mechanicOptions.find((m) => m.key === mechanicFilter);
        if (selected) {
          const matched = s.teamNames.some((n, idx) => {
            const code = (s.teamCodes[idx] || '').trim();
            if (selected.codImp && selected.codImp !== '-' && code === selected.codImp) {
              return true;
            }
            return n.trim().toLowerCase() === selected.name.toLowerCase();
          });
          if (!matched) return false;
        }
      }

      if (q) {
        const hay = [
          s.base,
          s.empresa,
          s.matricula,
          s.voo,
          s.whereStopped,
          s.pendenciasProximoTurno,
          s.nextResponsibleName,
          s.nextResponsibleCodImp,
          s.generatedText,
          ...s.teamNames,
          ...s.teamCodes,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return list.sort((a, b) => {
      const byDate =
        sortOrder === 'ASC' ? a.data.localeCompare(b.data) : b.data.localeCompare(a.data);
      if (byDate !== 0) return byDate;
      return sortOrder === 'ASC'
        ? a.entradaReal.localeCompare(b.entradaReal)
        : b.entradaReal.localeCompare(a.entradaReal);
    });
  }, [
    summaries,
    baseFilter,
    dateFrom,
    dateTo,
    companyFilter,
    mechanicFilter,
    mechanicOptions,
    searchTerm,
    sortOrder,
  ]);

  const applyQuickRange = (daysBack: number | null) => {
    if (daysBack === null) {
      setDateFrom('');
      setDateTo('');
      return;
    }
    setDateFrom(getDaysAgoIso(daysBack));
    setDateTo(getTodayIso());
  };

  const resetFilters = () => {
    setBaseFilter('TODAS');
    setDateFrom(getDaysAgoIso(6));
    setDateTo(getTodayIso());
    setCompanyFilter('TODAS');
    setMechanicFilter('TODOS');
    setSearchTerm('');
    setSortOrder('DESC');
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  const isCardExpanded = (id: string) =>
    id in toggledCards ? toggledCards[id] : showFullTextByDefault;

  const toggleCard = (id: string) => {
    setToggledCards((prev) => ({ ...prev, [id]: !isCardExpanded(id) }));
  };

  return (
    <div className="space-y-5">
      {/* Intro & Refresh Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F4C81]">
            <ClipboardList className="w-4 h-4" />
            <span>CONSULTA PÚBLICA DE PASSAGENS POR BASE</span>
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            Histórico de Turnos e Resumo Final
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Consulte o que ocorreu nos turnos anteriores entre datas de folga ou escala, filtre por base, empresa ou mecânico que atendeu para alinhar detalhes com a equipe.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSummaries()}
          disabled={loading}
          className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-xl flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Atualizando...' : 'Atualizar Lista'}</span>
        </button>
      </div>

      {/* Filters Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5 mr-1">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              Atalhos de período:
            </span>
            <button
              type="button"
              onClick={() => applyQuickRange(0)}
              className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(2)}
              className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Últimos 3 dias
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(6)}
              className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Últimos 7 dias
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(14)}
              className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Últimos 15 dias
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(null)}
              className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Todas as datas
            </button>
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[34px] px-3 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Limpar filtros</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Base</label>
            <select
              value={baseFilter}
              onChange={(e) => setBaseFilter(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
            >
              <option value="TODAS">Todas as Bases</option>
              {baseOptions.map((code) => {
                const name = baseNameByCode.get(code);
                return (
                  <option key={code} value={code}>
                    {name ? `${code} — ${name}` : code}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Data Inicial</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Data Final</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Empresa</label>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
            >
              <option value="TODAS">Todas as Empresas</option>
              {companyOptions.map((comp) => (
                <option key={comp} value={comp}>
                  {comp}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Quem Atendeu</label>
            <select
              value={mechanicFilter}
              onChange={(e) => setMechanicFilter(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
            >
              <option value="TODOS">Todos os Mecânicos</option>
              {mechanicOptions.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Busca rápida
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Prefixo, voo, WO, texto..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
              />
            </div>
          </div>
        </div>

        {/* Sort & View Controls */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div>
            <strong className="text-slate-900 font-semibold">{filtered.length}</strong>{' '}
            {filtered.length === 1 ? 'passagem encontrada' : 'passagens encontradas'}
            {baseFilter !== 'TODAS' ? ` na base ${baseFilter}` : ''}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'DESC' ? 'ASC' : 'DESC'))}
              className="min-h-[36px] px-3 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Ordem: {sortOrder === 'DESC' ? 'Mais recentes primeiro' : 'Cronológica (mais antigos primeiro)'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowFullTextByDefault((prev) => !prev);
                setToggledCards({});
              }}
              className="min-h-[36px] px-3 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {showFullTextByDefault ? 'Recolher textos longos' : 'Expandir todos os textos'}
            </button>
          </div>
        </div>
      </div>

      {/* Error State */}
      {loadError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-sm text-red-800">
          {loadError}
        </div>
      )}

      {/* Results List */}
      {loading && summaries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          Carregando passagens de serviço da base...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-800">
            Nenhuma passagem encontrada para os filtros selecionados
          </div>
          <p className="text-xs text-slate-500">
            Tente ampliar o intervalo de dias ou selecionar &quot;Todas as Bases&quot; / &quot;Todas as datas&quot;.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const expanded = isCardExpanded(item.id);
            const teamLabels = item.teamNames.map((name, idx) => {
              const code = item.teamCodes[idx];
              return code && code !== '-' ? `${name} (IMP ${code})` : name;
            });

            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3"
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 text-xs font-bold bg-[#0F4C81] text-white rounded-md">
                        Base {item.base}
                      </span>
                      <span className="text-sm font-bold text-slate-900 font-mono">
                        {item.matricula}
                      </span>
                      {item.voo && (
                        <span className="text-xs font-medium text-slate-600">
                          · Voo {item.voo}
                        </span>
                      )}
                      <span className="text-xs font-semibold text-slate-700">
                        · {item.empresa}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 font-medium">
                      {formatDateWithWeekday(item.data)} · Turno{' '}
                      <span className="font-mono text-slate-800">
                        {item.entradaReal}–{item.saidaReal}
                      </span>
                      {item.approvalStatus === 'PENDENTE' && (
                        <span className="ml-2 text-amber-700">· Aguardando conferência</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2.5 py-1 text-xs font-semibold border rounded-lg ${stageBadgeClass(
                        item.serviceStage
                      )}`}
                    >
                      {SERVICE_STAGE_LABELS[item.serviceStage]}
                    </span>
                  </div>
                </div>

                {/* Who Attended & Next Responsible (Contact Info) */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2 text-slate-800">
                    <PhoneCall className="w-4 h-4 text-[#0F4C81] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold text-slate-700">Quem atendeu: </span>
                      <span className="font-medium text-slate-900">
                        {teamLabels.length > 0 ? teamLabels.join(', ') : '-'}
                      </span>
                      {item.nextResponsibleName && (
                        <span className="text-slate-600">
                          {' '}
                          · <strong>Continua com:</strong> {item.nextResponsibleName}
                          {item.nextResponsibleCodImp ? ` (IMP ${item.nextResponsibleCodImp})` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.id, item.generatedText)}
                      className="min-h-[36px] px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === item.id ? 'Copiado' : 'Copiar texto'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCard(item.id)}
                      className="min-h-[36px] px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      {expanded ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>Ocultar resumo</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>Ver resumo final</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Quick Pending / Where Stopped Highlight */}
                {(item.whereStopped || item.pendenciasProximoTurno) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {item.whereStopped && (
                      <div className="p-2.5 bg-amber-50/70 border border-amber-200/80 rounded-xl text-amber-950">
                        <span className="font-semibold">Onde parou: </span>
                        {item.whereStopped}
                      </div>
                    )}
                    {item.pendenciasProximoTurno && (
                      <div className="p-2.5 bg-orange-50/70 border border-orange-200/80 rounded-xl text-orange-950">
                        <span className="font-semibold">Pendências p/ próximo turno: </span>
                        {item.pendenciasProximoTurno}
                      </div>
                    )}
                  </div>
                )}

                {/* Final Generated Handover Summary */}
                {expanded && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Resumo Final da Passagem
                    </div>
                    <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed overflow-x-auto">
                      {item.generatedText}
                    </pre>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
