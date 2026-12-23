import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocumentData, DocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  FileText,
  ListChecks,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Search,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_COMPANIES,
  DEFAULT_MECHANICS,
  SERVICE_STAGE_LABELS,
} from '../data/catalogDefaults';
import {
  fetchPublicHandoverSummariesPage,
  fetchPublicPendingSummaries,
  fetchPublicSummaryCounts,
  PUBLIC_SUMMARIES_PAGE_SIZE,
  PublicSummaryServerCounts,
  searchPublicSummariesInFirestore,
} from '../services/firestoreService';
import {
  BaseItem,
  CompanyItem,
  MechanicItem,
  PublicHandoverSummary,
  ServiceStage,
} from '../types/handover';
import {
  isVisibleInPublicConsult,
  mergePublicSummariesUnique,
  parsePublicSummaryDetails,
} from '../utils/publicSummaryParser';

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
  const [pageSummaries, setPageSummaries] = useState<PublicHandoverSummary[]>([]);
  const [pendingSummaries, setPendingSummaries] = useState<PublicHandoverSummary[]>([]);
  const [searchMatchedSummaries, setSearchMatchedSummaries] = useState<PublicHandoverSummary[]>([]);
  const [serverCounts, setServerCounts] = useState<PublicSummaryServerCounts | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchingServer, setSearchingServer] = useState(false);
  const [serverSearchMessage, setServerSearchMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const pageCursorRef = useRef<DocumentSnapshot<DocumentData> | null>(null);
  const requestSeqRef = useRef(0);

  const [baseFilter, setBaseFilter] = useState('TODAS');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [aircraftFilter, setAircraftFilter] = useState('');
  const [osFilter, setOsFilter] = useState('');
  const [companyFilter, setCompanyFilter] = useState('TODAS');
  const [mechanicFilter, setMechanicFilter] = useState('TODOS');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('DESC');
  const [showFullTextByDefault, setShowFullTextByDefault] = useState(false);
  const [toggledCards, setToggledCards] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const summaries = useMemo(
    () => mergePublicSummariesUnique([pendingSummaries, pageSummaries, searchMatchedSummaries]),
    [pendingSummaries, pageSummaries, searchMatchedSummaries]
  );

  const parsedById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parsePublicSummaryDetails>>();
    summaries.forEach((item) => {
      map.set(item.id, parsePublicSummaryDetails(item));
    });
    return map;
  }, [summaries]);

  const loadInitialSummaries = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    setServerSearchMessage(null);
    pageCursorRef.current = null;

    try {
      const [pageRes, pendingRes, countsRes] = await Promise.all([
        fetchPublicHandoverSummariesPage({
          pageSize: PUBLIC_SUMMARIES_PAGE_SIZE,
          cursor: null,
          baseFilter,
          dateFrom,
          dateTo,
        }),
        fetchPublicPendingSummaries(baseFilter).catch(() => [] as PublicHandoverSummary[]),
        fetchPublicSummaryCounts(baseFilter).catch(() => null),
      ]);

      if (seq !== requestSeqRef.current) return;

      setPageSummaries(pageRes.items.filter(isVisibleInPublicConsult));
      setPendingSummaries(pendingRes.filter((item) => item.approvalStatus === 'PENDENTE'));
      setServerCounts(countsRes);
      pageCursorRef.current = pageRes.lastDoc;
      setHasMore(pageRes.hasMore);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLoadError('Não foi possível carregar os resumos de passagem da base. Tente atualizar.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [baseFilter, dateFrom, dateTo]);

  useEffect(() => {
    void loadInitialSummaries();
  }, [loadInitialSummaries]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !pageCursorRef.current) return;
    setLoadingMore(true);
    try {
      const pageRes = await fetchPublicHandoverSummariesPage({
        pageSize: PUBLIC_SUMMARIES_PAGE_SIZE,
        cursor: pageCursorRef.current,
        baseFilter,
        dateFrom,
        dateTo,
      });
      setPageSummaries((prev) => mergePublicSummariesUnique([prev, pageRes.items]));
      pageCursorRef.current = pageRes.lastDoc;
      setHasMore(pageRes.hasMore);
    } catch {
      setLoadError('Falha ao carregar mais passagens do servidor.');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, baseFilter, dateFrom, dateTo]);

  const runServerSearch = useCallback(
    async (opts?: { aircraft?: string; os?: string; term?: string }) => {
      const aircraftVal = (opts?.aircraft ?? aircraftFilter).trim();
      const osVal = (opts?.os ?? osFilter).trim();
      const quickVal = (opts?.term ?? searchTerm).trim();

      const terms = [aircraftVal, quickVal].filter((v) => v.length >= 2);
      if (terms.length === 0 && osVal.length < 2) {
        setServerSearchMessage(null);
        return;
      }

      setSearchingServer(true);
      try {
        const directMatches: PublicHandoverSummary[] = [];
        for (const t of terms) {
          const found = await searchPublicSummariesInFirestore(t, { baseFilter });
          directMatches.push(...found);
        }

        let extraPagesScanned = 0;
        let currentCursor = pageCursorRef.current;
        let currentHasMore = hasMore;
        const collectedFromPages: PublicHandoverSummary[] = [];

        // When searching by OS (stored inside generatedText), pull additional Firestore pages if available
        if (osVal.length >= 2 && currentHasMore && currentCursor) {
          const maxExtraPages = 5;
          while (currentHasMore && currentCursor && extraPagesScanned < maxExtraPages) {
            const pageRes = await fetchPublicHandoverSummariesPage({
              pageSize: PUBLIC_SUMMARIES_PAGE_SIZE,
              cursor: currentCursor,
              baseFilter,
              dateFrom,
              dateTo,
            });
            extraPagesScanned += 1;
            collectedFromPages.push(...pageRes.items);
            currentCursor = pageRes.lastDoc;
            currentHasMore = pageRes.hasMore;
          }
          pageCursorRef.current = currentCursor;
          setHasMore(currentHasMore);
          if (collectedFromPages.length > 0) {
            setPageSummaries((prev) => mergePublicSummariesUnique([prev, collectedFromPages]));
          }
        }

        if (directMatches.length > 0) {
          setSearchMatchedSummaries((prev) => mergePublicSummariesUnique([prev, directMatches]));
        }

        const label = [
          aircraftVal ? `aeronave "${aircraftVal}"` : '',
          osVal ? `OS "${osVal}"` : '',
          quickVal ? `"${quickVal}"` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        if (extraPagesScanned > 0) {
          setServerSearchMessage(
            `Busca no Firestore (${label}): ${directMatches.length} retorno(s) direto(s) e ${extraPagesScanned} página(s) adicional(is) carregada(s).`
          );
        } else {
          setServerSearchMessage(
            `Busca no Firestore (${label}): ${directMatches.length} registro(s) localizado(s) no servidor.`
          );
        }
      } catch {
        setServerSearchMessage('Não foi possível concluir a busca no servidor agora.');
      } finally {
        setSearchingServer(false);
      }
    },
    [aircraftFilter, osFilter, searchTerm, baseFilter, hasMore, dateFrom, dateTo]
  );

  // Debounced Firestore search for aeronave / OS / busca rápida
  useEffect(() => {
    const a = aircraftFilter.trim();
    const o = osFilter.trim();
    const s = searchTerm.trim();
    if (a.length < 3 && s.length < 3 && o.length < 3) {
      if (!a && !o && !s) {
        setServerSearchMessage(null);
        setSearchMatchedSummaries([]);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      void runServerSearch({ aircraft: a, os: o, term: s });
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aircraftFilter, osFilter, searchTerm, baseFilter]);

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
    const qCompact = q.replace(/\s+/g, '');
    const acQ = aircraftFilter.trim().toLowerCase();
    const acCompact = acQ.replace(/\s+/g, '');
    const osQ = osFilter.trim().toLowerCase();
    const osCompact = osQ.replace(/\s+/g, '');

    const list = summaries.filter((s) => {
      if (!isVisibleInPublicConsult(s)) return false;
      if (baseFilter !== 'TODAS' && s.base !== baseFilter) return false;
      if (dateFrom && s.data < dateFrom) return false;
      if (dateTo && s.data > dateTo) return false;
      if (companyFilter !== 'TODAS' && s.empresa !== companyFilter) return false;

      const parsed = parsedById.get(s.id);

      if (acQ) {
        const acHay = `${s.matricula || ''} ${parsed?.aircraftType || ''}`.toLowerCase();
        const acHayCompact = acHay.replace(/\s+/g, '');
        if (!acHay.includes(acQ) && !acHayCompact.includes(acCompact)) return false;
      }

      if (osQ) {
        const osHay = [
          ...(parsed?.workOrders.map((w) => `${w.code} ${w.obs}`) || []),
          parsed?.sanitizedGeneratedText || s.generatedText || '',
        ]
          .join(' ')
          .toLowerCase();
        const osHayCompact = osHay.replace(/\s+/g, '');
        if (!osHay.includes(osQ) && !osHayCompact.includes(osCompact)) return false;
      }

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
          parsed?.sanitizedGeneratedText || '',
          ...(parsed?.workOrders.map((w) => `${w.code} ${w.obs}`) || []),
          ...(parsed?.hilsOpen || []),
          ...(parsed?.hilsClosed || []),
          ...(parsed?.hilsOther || []),
          ...(parsed?.observations || []),
          ...s.teamNames,
          ...s.teamCodes,
        ]
          .join(' ')
          .toLowerCase();
        const hayCompact = hay.replace(/\s+/g, '');
        if (!hay.includes(q) && !hayCompact.includes(qCompact)) return false;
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
    parsedById,
    baseFilter,
    dateFrom,
    dateTo,
    aircraftFilter,
    osFilter,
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
    setDateFrom('');
    setDateTo('');
    setAircraftFilter('');
    setOsFilter('');
    setCompanyFilter('TODAS');
    setMechanicFilter('TODOS');
    setSearchTerm('');
    setSortOrder('DESC');
    setSearchMatchedSummaries([]);
    setServerSearchMessage(null);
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

  const pendingShownCount = useMemo(
    () => filtered.filter((s) => s.approvalStatus === 'PENDENTE').length,
    [filtered]
  );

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
            Histórico de Turnos Anteriores
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Exibe registros <strong>aprovados</strong> e <strong>pendentes de aprovação</strong> (marcados como{' '}
            <span className="font-semibold text-amber-800">PENDENTE PCP</span>). Registros rejeitados ficam ocultos. Nenhum valor financeiro ou dado sensível é exibido.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadInitialSummaries()}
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
              Período:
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

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runServerSearch();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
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
              <label className="block text-xs font-medium text-slate-600 mb-1">Aeronave</label>
              <input
                type="text"
                value={aircraftFilter}
                onChange={(e) => setAircraftFilter(e.target.value)}
                placeholder="Ex.: CS-TSU, PR-..."
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">OS / WO</label>
              <input
                type="text"
                value={osFilter}
                onChange={(e) => setOsFilter(e.target.value)}
                placeholder="Ex.: VCP9567/26"
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
              <label className="block text-xs font-medium text-slate-600 mb-1">Equipe / Técnico</label>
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

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Busca rápida (voo, HIL, tarefa, observação)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar voo, HIL, observação..."
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searchingServer}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-60 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {searchingServer ? 'Buscando...' : 'Buscar'}
                </button>
              </div>
            </div>
          </div>
        </form>

        {serverSearchMessage && (
          <div className="text-xs text-[#0F4C81] bg-sky-50 border border-sky-200 rounded-xl px-3 py-2">
            {serverSearchMessage}
          </div>
        )}

        {/* Sort & View Controls */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <strong className="text-slate-900 font-semibold">{filtered.length}</strong>{' '}
              {filtered.length === 1 ? 'passagem exibida' : 'passagens exibidas'}
              {baseFilter !== 'TODAS' ? ` na base ${baseFilter}` : ''}
            </span>
            {pendingShownCount > 0 && (
              <span className="font-semibold text-amber-800">
                · {pendingShownCount} PENDENTE PCP
              </span>
            )}
            {serverCounts && (
              <span className="text-slate-500">
                · Total no servidor: {serverCounts.total} ({serverCounts.approved} aprov. /{' '}
                {serverCounts.pending} pend.)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'DESC' ? 'ASC' : 'DESC'))}
              className="min-h-[36px] px-3 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Ordem:{' '}
              {sortOrder === 'DESC'
                ? 'Mais recentes primeiro'
                : 'Cronológica (mais antigos primeiro)'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowFullTextByDefault((prev) => !prev);
                setToggledCards({});
              }}
              className="min-h-[36px] px-3 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {showFullTextByDefault ? 'Recolher texto completo' : 'Expandir texto completo'}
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
            {hasMore
              ? 'Há mais registros antigos no servidor. Use "Carregar mais passagens" ou clique em "Buscar".'
              : 'Tente ampliar o intervalo de datas ou selecionar "Todas as Bases".'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const expanded = isCardExpanded(item.id);
            const details = parsedById.get(item.id) || parsePublicSummaryDetails(item);
            const teamLabels = item.teamNames.map((name, idx) => {
              const code = item.teamCodes[idx];
              return code && code !== '-' ? `${name} (IMP ${code})` : name;
            });
            const hasHils =
              details.hilsOpen.length > 0 ||
              details.hilsClosed.length > 0 ||
              details.hilsOther.length > 0;
            const hasTasks =
              Boolean(details.checkType) ||
              details.completedTasks.length > 0 ||
              details.pendingTasks.length > 0 ||
              Boolean(details.additionalServices);
            const hasObs =
              Boolean(item.whereStopped) ||
              Boolean(item.pendenciasProximoTurno) ||
              details.observations.length > 0 ||
              Boolean(details.references);

            return (
              <article
                key={item.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 space-y-3 ${
                  item.approvalStatus === 'PENDENTE'
                    ? 'border-amber-300'
                    : 'border-slate-200'
                }`}
              >
                {/* Header Row: Base, Aeronave, Empresa, Approval Badge & Stage */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 text-xs font-bold bg-[#0F4C81] text-white rounded-md">
                        Base {item.base}
                      </span>
                      <span className="text-sm font-bold text-slate-900 font-mono">
                        {item.matricula}
                        {details.aircraftType ? (
                          <span className="text-xs font-normal text-slate-500 ml-1">
                            ({details.aircraftType})
                          </span>
                        ) : null}
                      </span>
                      {item.voo && (
                        <span className="text-xs font-medium text-slate-600">
                          · Voo {item.voo}
                        </span>
                      )}
                      {details.route && (
                        <span className="text-xs text-slate-500">· {details.route}</span>
                      )}
                      {details.position && (
                        <span className="text-xs text-slate-500">· Pos. {details.position}</span>
                      )}
                      <span className="text-xs font-semibold text-slate-700">
                        · {item.empresa}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 font-medium flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{formatDateWithWeekday(item.data)}</span>
                      <span>·</span>
                      <span>
                        Turno:{' '}
                        <span className="font-mono text-slate-800 font-semibold">
                          {item.entradaReal || '--:--'}–{item.saidaReal || '--:--'}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.approvalStatus === 'PENDENTE' ? (
                      <span className="px-2.5 py-1 text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300 rounded-lg">
                        PENDENTE PCP
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg">
                        APROVADO
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-1 text-xs font-semibold border rounded-lg ${stageBadgeClass(
                        item.serviceStage
                      )}`}
                    >
                      {SERVICE_STAGE_LABELS[item.serviceStage]}
                    </span>
                  </div>
                </div>

                {/* Equipe & Actions */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2 text-slate-800">
                    <PhoneCall className="w-4 h-4 text-[#0F4C81] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold text-slate-700">Equipe: </span>
                      <span className="font-medium text-slate-900">
                        {teamLabels.length > 0 ? teamLabels.join(', ') : 'Não informado'}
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
                      onClick={() => void handleCopy(item.id, details.sanitizedGeneratedText)}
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
                          <span>Ocultar texto</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>Ver texto</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Structured Operational Sections: OS, Tarefas, HILs */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {/* OS / WOs */}
                  <div className="p-3 bg-slate-50/70 border border-slate-200 rounded-xl space-y-1.5">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-[#0F4C81]" />
                      <span>OS / Ordens de Serviço</span>
                    </div>
                    {details.workOrders.length > 0 ? (
                      <ul className="space-y-1 text-slate-800">
                        {details.workOrders.map((wo, idx) => (
                          <li key={`${item.id}-wo-${idx}`}>
                            <span className="font-mono font-semibold text-slate-900">
                              {wo.code}
                            </span>
                            {wo.obs ? <span> — {wo.obs}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-slate-500">Nenhuma OS registrada.</div>
                    )}
                  </div>

                  {/* Tarefas */}
                  <div className="p-3 bg-slate-50/70 border border-slate-200 rounded-xl space-y-1.5">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <ListChecks className="w-3.5 h-3.5 text-[#0F4C81]" />
                      <span>
                        Tarefas{details.checkType ? ` (Check: ${details.checkType})` : ''}
                      </span>
                    </div>
                    {hasTasks ? (
                      <div className="space-y-1 text-slate-800">
                        {details.completedTasks.length > 0 && (
                          <div>
                            <span className="font-semibold text-emerald-800">Executadas: </span>
                            <span>{details.completedTasks.join(', ')}</span>
                          </div>
                        )}
                        {details.pendingTasks.length > 0 && (
                          <div>
                            <span className="font-semibold text-amber-800">Pendentes: </span>
                            <span>{details.pendingTasks.join(', ')}</span>
                          </div>
                        )}
                        {details.additionalServices && (
                          <div>
                            <span className="font-semibold text-slate-700">Adicionais: </span>
                            <span>{details.additionalServices}</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-slate-500">Sem tarefas de check registradas.</div>
                    )}
                  </div>
                </div>

                {/* HILs */}
                {hasHils && (
                  <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl text-xs space-y-1">
                    <div className="font-semibold text-amber-900 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                      <span>HILs</span>
                    </div>
                    {details.hilsOpen.length > 0 && (
                      <div className="text-amber-950">
                        <span className="font-semibold">Em aberto: </span>
                        {details.hilsOpen.join(' | ')}
                      </div>
                    )}
                    {details.hilsClosed.length > 0 && (
                      <div className="text-emerald-900">
                        <span className="font-semibold">Fechadas: </span>
                        {details.hilsClosed.join(' | ')}
                      </div>
                    )}
                    {details.hilsOther.length > 0 && (
                      <div className="text-slate-800">
                        <span className="font-semibold">Referência HIL: </span>
                        {details.hilsOther.join(' | ')}
                      </div>
                    )}
                  </div>
                )}

                {/* Observações */}
                {hasObs && (
                  <div className="p-3 bg-white border border-slate-200 rounded-xl text-xs space-y-1.5">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#0F4C81]" />
                      <span>Observações</span>
                    </div>
                    {item.whereStopped && (
                      <div className="text-amber-950">
                        <span className="font-semibold">Onde parou: </span>
                        {item.whereStopped}
                      </div>
                    )}
                    {item.pendenciasProximoTurno && (
                      <div className="text-orange-950">
                        <span className="font-semibold">Pendências p/ próximo turno: </span>
                        {item.pendenciasProximoTurno}
                      </div>
                    )}
                    {details.observations.length > 0 && (
                      <ul className="space-y-1 text-slate-800">
                        {details.observations.map((obs, idx) => (
                          <li key={`${item.id}-obs-${idx}`}>{obs}</li>
                        ))}
                      </ul>
                    )}
                    {details.references && (
                      <div className="text-slate-600">
                        <span className="font-semibold">Referências: </span>
                        {details.references}
                      </div>
                    )}
                  </div>
                )}

                {/* Expandable Full Sanitized Handover Text */}
                {expanded && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Resumo Final da Passagem (sem valores ou dados sensíveis)
                    </div>
                    <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed overflow-x-auto">
                      {details.sanitizedGeneratedText}
                    </pre>
                  </div>
                )}
              </article>
            );
          })}

          {/* Pagination Footer */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-600">
            <div>
              Carregadas <strong className="text-slate-900">{summaries.length}</strong> passagens
              {serverCounts ? ` de ${serverCounts.total} no servidor` : ''}. Exibindo{' '}
              <strong className="text-slate-900">{filtered.length}</strong> após filtros.
            </div>
            {hasMore && (
              <button
                type="button"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3d68] disabled:opacity-60 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                {loadingMore ? 'Carregando...' : 'Carregar mais passagens'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
