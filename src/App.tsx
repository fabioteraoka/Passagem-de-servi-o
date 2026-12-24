import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  ClipboardPaste,
  Copy,
  FileJson,
  LogIn,
  LogOut,
  Plus,
  Search,
  ShieldCheck,
  UserCog,
  X,
} from 'lucide-react';
import {
  collection,
  DocumentData,
  DocumentSnapshot,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { useAuth } from './context/AuthContext';
import { BaseBoardView } from './components/BaseBoardView';
import { HandoverFormView } from './components/HandoverFormView';
import { ImportHandoverView } from './components/ImportHandoverView';
import { ImportQualiArchiveView } from './components/ImportQualiArchiveView';
import { ApprovalQueueView } from './components/ApprovalQueueView';
import { ReportsAndDashboardView } from './components/ReportsAndDashboardView';
import { AdminManagementView } from './components/AdminManagementView';
import { HandoverDetailModal } from './components/HandoverDetailModal';
import { PublicBaseConsultView } from './components/PublicBaseConsultView';
import { DEFAULT_BASE_ITEMS, DEFAULT_COMPANIES, DEFAULT_MECHANICS } from './data/catalogDefaults';
import { BaseItem, CompanyItem, HandoverRecord, MechanicItem, PublicHandoverSummary } from './types/handover';
import {
  deleteHandoverRecord,
  fetchActiveBasesPublic,
  fetchBases,
  fetchCompanies,
  fetchHandoverCounts,
  fetchHandoversPage,
  fetchMechanics,
  fetchPublicHandoverSummaries,
  HANDOVERS_PAGE_SIZE,
  HANDOVERS_PENDING_LIMIT,
  HandoverServerCounts,
  mergeHandoversUnique,
  normalizeHandoverRecord,
  seedDefaultCatalogsIfAdmin,
  syncMissingPublicSummaries,
} from './services/firestoreService';
import { HandoverDraft } from './utils/handoverLogic';
import { IMPACTO_BRAND } from './utils/companyBranding';

type AppTab =
  | 'BASE'
  | 'FORM'
  | 'IMPORTAR'
  | 'IMPORTAR_QUALIARCHIVE'
  | 'AUDITORIA'
  | 'RELATORIOS'
  | 'ADMIN';
type PublicTab = 'FORM' | 'CONSULTA';

export default function App() {
  const {
    firebaseUser,
    profile,
    authReady,
    signingIn,
    authError,
    signInWithGoogle,
    signOutUser,
    refreshProfile,
    clearAuthError,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>('BASE');
  const [recentHandovers, setRecentHandovers] = useState<HandoverRecord[]>([]);
  const [pendingHandovers, setPendingHandovers] = useState<HandoverRecord[]>([]);
  const [olderHandovers, setOlderHandovers] = useState<HandoverRecord[]>([]);
  const [searchMatchedHandovers, setSearchMatchedHandovers] = useState<HandoverRecord[]>([]);
  const [serverCounts, setServerCounts] = useState<HandoverServerCounts | null>(null);
  const [loadingHandovers, setLoadingHandovers] = useState(true);
  const [loadingMoreHandovers, setLoadingMoreHandovers] = useState(false);
  const [hasMoreHandovers, setHasMoreHandovers] = useState(false);
  const pageCursorRef = useRef<DocumentSnapshot<DocumentData> | null>(null);
  const recentLastDocRef = useRef<DocumentSnapshot<DocumentData> | null>(null);
  const hasPagedRef = useRef(false);
  const countsTimerRef = useRef<number | null>(null);
  const [companies, setCompanies] = useState<CompanyItem[]>(() =>
    DEFAULT_COMPANIES.map((c) => ({ ...c }))
  );
  const [mechanics, setMechanics] = useState<MechanicItem[]>(() =>
    DEFAULT_MECHANICS.map((m) => ({ ...m }))
  );
  const [bases, setBases] = useState<BaseItem[]>(() =>
    DEFAULT_BASE_ITEMS.map((b) => ({ ...b }))
  );
  const [editingRecord, setEditingRecord] = useState<HandoverRecord | null>(null);
  const [continuationTemplate, setContinuationTemplate] = useState<Partial<HandoverDraft> | null>(
    null
  );
  const [importedNotice, setImportedNotice] = useState<string | null>(null);
  const [inspectingRecord, setInspectingRecord] = useState<HandoverRecord | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [publicTab, setPublicTab] = useState<PublicTab>('FORM');
  const [publicSummaries, setPublicSummaries] = useState<PublicHandoverSummary[]>([]);
  const [publicSubmittedText, setPublicSubmittedText] = useState<string | null>(null);
  const [publicCopied, setPublicCopied] = useState(false);
  const seededRef = useRef(false);
  const syncedSummariesRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const loadCatalogs = useCallback(async () => {
    const [compList, mechList, baseList] = await Promise.all([
      fetchCompanies(),
      fetchMechanics(),
      fetchBases(),
    ]);
    setCompanies(compList);
    setMechanics(mechList);
    setBases(baseList);
  }, []);

  const profileUid = profile?.uid || '';
  const profileRole = profile?.role || '';
  const profileActive = Boolean(profile?.active);

  useEffect(() => {
    if (!authReady || !profileUid || !profileActive) return;
    let active = true;

    const init = async () => {
      if (profileRole === 'admin' && !seededRef.current) {
        seededRef.current = true;
        try {
          await seedDefaultCatalogsIfAdmin(profileUid);
        } catch {
          // Non-fatal if already seeded
        }
      }
      if (active) {
        await loadCatalogs();
      }
    };
    void init();

    return () => {
      active = false;
    };
  }, [authReady, profileUid, profileRole, profileActive, loadCatalogs]);

  const loadPublicContext = useCallback(async () => {
    const [baseList, summaryList] = await Promise.all([
      fetchActiveBasesPublic(),
      fetchPublicHandoverSummaries(60).catch(() => [] as PublicHandoverSummary[]),
    ]);
    if (baseList.length > 0) {
      setBases(baseList);
    }
    setPublicSummaries(summaryList);
  }, []);

  useEffect(() => {
    if (!authReady || (firebaseUser && profileUid)) return;
    void loadPublicContext();
  }, [authReady, firebaseUser, profileUid, loadPublicContext]);

  const refreshServerCounts = useCallback(() => {
    if (countsTimerRef.current !== null) {
      window.clearTimeout(countsTimerRef.current);
    }
    countsTimerRef.current = window.setTimeout(() => {
      countsTimerRef.current = null;
      fetchHandoverCounts()
        .then((counts) => setServerCounts(counts))
        .catch(() => {
          // Non-fatal fallback to loaded count
        });
    }, 500);
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser || !profileUid || !profileActive) {
      setRecentHandovers([]);
      setPendingHandovers([]);
      setOlderHandovers([]);
      setSearchMatchedHandovers([]);
      setServerCounts(null);
      setHasMoreHandovers(false);
      pageCursorRef.current = null;
      recentLastDocRef.current = null;
      hasPagedRef.current = false;
      setLoadingHandovers(false);
      return;
    }

    setLoadingHandovers(true);
    const path = 'handovers';
    let unsubRecentFallback: (() => void) | null = null;
    let unsubPendingFallback: (() => void) | null = null;

    // 1. Recent handovers ordered by createdAt desc (never drops newest records!)
    const recentQ = query(
      collection(db, path),
      where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']),
      orderBy('createdAt', 'desc'),
      limit(HANDOVERS_PAGE_SIZE)
    );
    const unsubRecent = onSnapshot(
      recentQ,
      (snapshot) => {
        const list = snapshot.docs.map((d) =>
          normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>)
        );
        setRecentHandovers(list);
        recentLastDocRef.current =
          snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
        if (!hasPagedRef.current) {
          pageCursorRef.current = recentLastDocRef.current;
          setHasMoreHandovers(snapshot.docs.length === HANDOVERS_PAGE_SIZE);
        }
        setLoadingHandovers(false);
        refreshServerCounts();
        if (!syncedSummariesRef.current && list.length > 0) {
          syncedSummariesRef.current = true;
          try {
            if (!window.sessionStorage.getItem('impacto_public_backfill_done')) {
              window.sessionStorage.setItem('impacto_public_backfill_done', '1');
              void syncMissingPublicSummaries(list);
            }
          } catch {
            void syncMissingPublicSummaries(list);
          }
        }
      },
      (error) => {
        const code = (error as { code?: string })?.code;
        if (code === 'failed-precondition') {
          const fallbackQ = query(
            collection(db, path),
            where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']),
            limit(HANDOVERS_PAGE_SIZE)
          );
          unsubRecentFallback = onSnapshot(
            fallbackQ,
            (snap) => {
              setRecentHandovers(
                snap.docs.map((d) =>
                  normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>)
                )
              );
              setLoadingHandovers(false);
              refreshServerCounts();
            },
            (err) => {
              setLoadingHandovers(false);
              handleFirestoreError(err, OperationType.LIST, path);
            }
          );
          return;
        }
        setLoadingHandovers(false);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    // 2. Always-on pending queue (ensures all pending QualiArchive/manual records always appear!)
    const pendingQ = query(
      collection(db, path),
      where('approvalStatus', '==', 'PENDENTE'),
      orderBy('createdAt', 'desc'),
      limit(HANDOVERS_PENDING_LIMIT)
    );
    const unsubPending = onSnapshot(
      pendingQ,
      (snapshot) => {
        setPendingHandovers(
          snapshot.docs.map((d) =>
            normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>)
          )
        );
        refreshServerCounts();
      },
      (error) => {
        const code = (error as { code?: string })?.code;
        if (code === 'failed-precondition') {
          const fallbackPendingQ = query(
            collection(db, path),
            where('approvalStatus', '==', 'PENDENTE'),
            limit(HANDOVERS_PENDING_LIMIT)
          );
          unsubPendingFallback = onSnapshot(
            fallbackPendingQ,
            (snap) => {
              setPendingHandovers(
                snap.docs.map((d) =>
                  normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>)
                )
              );
              refreshServerCounts();
            },
            () => {
              // Non-fatal; recent listener keeps working
            }
          );
        }
      }
    );

    return () => {
      if (countsTimerRef.current !== null) {
        window.clearTimeout(countsTimerRef.current);
        countsTimerRef.current = null;
      }
      unsubRecent();
      unsubPending();
      if (unsubRecentFallback) unsubRecentFallback();
      if (unsubPendingFallback) unsubPendingFallback();
    };
  }, [authReady, firebaseUser, profileUid, profileActive, refreshServerCounts]);

  const handovers = useMemo(
    () =>
      mergeHandoversUnique([
        recentHandovers,
        pendingHandovers,
        olderHandovers,
        searchMatchedHandovers,
      ]),
    [recentHandovers, pendingHandovers, olderHandovers, searchMatchedHandovers]
  );

  const handleLoadMoreHandovers = useCallback(async () => {
    if (loadingMoreHandovers) return;
    const cursor = pageCursorRef.current || recentLastDocRef.current;
    if (!cursor) {
      setHasMoreHandovers(false);
      return;
    }
    setLoadingMoreHandovers(true);
    try {
      const page = await fetchHandoversPage({
        pageSize: HANDOVERS_PAGE_SIZE,
        cursor,
      });
      hasPagedRef.current = true;
      pageCursorRef.current = page.lastDoc;
      setOlderHandovers((prev) => mergeHandoversUnique([prev, page.items]));
      setHasMoreHandovers(page.hasMore);
    } catch {
      showToast('Não foi possível carregar mais passagens. Tente novamente.');
    } finally {
      setLoadingMoreHandovers(false);
    }
  }, [loadingMoreHandovers, showToast]);

  const handleMergeSearchResults = useCallback((items: HandoverRecord[]) => {
    if (items.length === 0) return;
    setSearchMatchedHandovers((prev) => mergeHandoversUnique([prev, items]));
  }, []);

  const canValidate = profile?.role === 'aprovador' || profile?.role === 'admin';
  const pendingFlaggedCount = useMemo(
    () => serverCounts?.pending ?? handovers.filter((h) => h.approvalStatus === 'PENDENTE').length,
    [serverCounts, handovers]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">Carregando sistema IMPACTO MNT...</div>
      </div>
    );
  }

  // Unauthenticated Public Form Mode (no login required to submit handovers!)
  if (!firebaseUser || !profile) {
    const handleCopyPublic = async () => {
      if (!publicSubmittedText) return;
      try {
        await navigator.clipboard.writeText(publicSubmittedText);
        setPublicCopied(true);
        setTimeout(() => setPublicCopied(false), 2000);
      } catch {
        setPublicCopied(false);
      }
    };

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6">
          <div className="max-w-5xl mx-auto h-full flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={IMPACTO_BRAND.emblemUrl}
                alt="Logo IMPACTO MNT"
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
              />
              <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
                IMPACTO MNT
              </span>
              <span className="hidden sm:inline text-xs text-slate-500 truncate">
                Formulário de Passagem de Serviço
              </span>
            </div>

            <button
              type="button"
              onClick={signInWithGoogle}
              disabled={signingIn}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] disabled:opacity-60 disabled:cursor-wait rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>{signingIn ? 'Abrindo login Google...' : 'Entrar com Google (Gestão / Base)'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-5xl w-full mx-auto space-y-5">
          {authError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start justify-between gap-3">
              <span>{authError}</span>
              <button
                type="button"
                onClick={clearAuthError}
                aria-label="Fechar aviso"
                className="p-1 text-red-700 hover:bg-red-100 rounded-md shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Public Mode Switcher: Submit Form vs Base Shift Consultation */}
          <div className="bg-white border border-slate-200 rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 max-w-xl">
            <button
              type="button"
              onClick={() => setPublicTab('FORM')}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                publicTab === 'FORM'
                  ? 'bg-[#0F4C81] text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Registrar Passagem</span>
            </button>
            <button
              type="button"
              onClick={() => setPublicTab('CONSULTA')}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                publicTab === 'CONSULTA'
                  ? 'bg-[#0F4C81] text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Search className="w-4 h-4 shrink-0" />
              <span>Consultar Turnos da Base</span>
            </button>
          </div>

          {publicTab === 'CONSULTA' ? (
            <PublicBaseConsultView
              bases={bases}
              companies={companies}
              mechanics={mechanics}
            />
          ) : publicSubmittedText ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 max-w-3xl mx-auto">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <h1 className="text-lg font-semibold text-slate-900">
                    Passagem de Serviço Registrada com Sucesso
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Os dados foram gravados no banco de dados da base e encaminhados para conferência e aprovação da gestão.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Texto da Passagem Gerado
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPublic}
                    className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    {publicCopied ? (
                      <Check className="w-4 h-4 text-emerald-700" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    <span>{publicCopied ? 'Texto copiado' : 'Copiar texto'}</span>
                  </button>
                </div>
                <pre className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {publicSubmittedText}
                </pre>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPublicSubmittedText(null);
                      setPublicCopied(false);
                    }}
                    className="min-h-[46px] px-5 py-2.5 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Registrar Nova Passagem</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPublicSubmittedText(null);
                      setPublicCopied(false);
                      setPublicTab('CONSULTA');
                    }}
                    className="min-h-[46px] px-4 py-2.5 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <Search className="w-4 h-4" />
                    <span>Consultar Turnos da Base</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  disabled={signingIn}
                  className="min-h-[46px] px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 disabled:cursor-wait rounded-xl whitespace-nowrap cursor-pointer"
                >
                  {signingIn ? 'Abrindo login Google...' : 'Acessar Painel da Base (Login Google)'}
                </button>
              </div>
            </div>
          ) : (
            <HandoverFormView
              currentUser={null}
              isPublicMode
              companies={companies}
              mechanics={mechanics}
              bases={bases}
              existingHandovers={[]}
              publicSummaries={publicSummaries}
              editingRecord={null}
              continuationTemplate={null}
              onSaved={(_msg, text) => {
                setPublicSubmittedText(text || 'Passagem registrada.');
                void loadPublicContext();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}
        </main>
      </div>
    );
  }

  if (!profile.active) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-amber-700">
              IMPACTO MNT · Trava de Segurança
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              Aguardando Liberação do Administrador
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Seu primeiro login com Google (<strong className="font-mono">{profile.email || firebaseUser.email}</strong>) foi registrado, mas por segurança um administrador precisa aprovar seu acesso antes de consultar ou editar os dados da base.
            </p>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600">
            Se você precisa apenas lançar uma passagem de serviço agora, saia da conta para utilizar o formulário público de turno sem login.
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="flex-1 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-xl cursor-pointer"
            >
              Verificar Liberação
            </button>
            <button
              type="button"
              onClick={signOutUser}
              className="flex-1 min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
            >
              Sair / Ir para Formulário
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleOpenNewForm = () => {
    setEditingRecord(null);
    setContinuationTemplate(null);
    setImportedNotice(null);
    setActiveTab('FORM');
  };

  const handleContinueFrom = (template: Partial<HandoverDraft>) => {
    setEditingRecord(null);
    setContinuationTemplate(template);
    setImportedNotice(null);
    setActiveTab('FORM');
  };

  const handleEditRecord = (record: HandoverRecord) => {
    setInspectingRecord(null);
    setContinuationTemplate(null);
    setImportedNotice(null);
    setEditingRecord(record);
    setActiveTab('FORM');
  };

  const handleDeleteRecord = async (record: HandoverRecord) => {
    await deleteHandoverRecord(record.id);
    setOlderHandovers((prev) => prev.filter((item) => item.id !== record.id));
    setSearchMatchedHandovers((prev) => prev.filter((item) => item.id !== record.id));
    refreshServerCounts();
    showToast(`Passagem ${record.matricula} removida.`);
  };

  const navItems: {
    id: AppTab;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    {
      id: 'BASE',
      label: 'Base & Turnos',
      shortLabel: 'Base',
      icon: <ClipboardList className="w-5 h-5" />,
    },
    {
      id: 'FORM',
      label: 'Nova Passagem',
      shortLabel: 'Lançar',
      icon: <Plus className="w-5 h-5" />,
    },
    {
      id: 'IMPORTAR',
      label: 'Importar Texto',
      shortLabel: 'Importar',
      icon: <ClipboardPaste className="w-5 h-5" />,
    },
    ...(canValidate
      ? [
          {
            id: 'IMPORTAR_QUALIARCHIVE' as AppTab,
            label: 'Importar QualiArchive',
            shortLabel: 'QualiArch',
            icon: <FileJson className="w-5 h-5" />,
          },
          {
            id: 'AUDITORIA' as AppTab,
            label: 'Auditoria & Aprovação',
            shortLabel: 'Auditoria',
            icon: <ShieldCheck className="w-5 h-5" />,
            badge: pendingFlaggedCount,
          },
        ]
      : []),
    {
      id: 'RELATORIOS',
      label: 'Painel & Relatórios',
      shortLabel: 'Relatórios',
      icon: <BarChart3 className="w-5 h-5" />,
    },
    {
      id: 'ADMIN',
      label: profile.role === 'admin' ? 'Usuários & Catálogos' : 'Meu Perfil',
      shortLabel: profile.role === 'admin' ? 'Admin' : 'Perfil',
      icon: <UserCog className="w-5 h-5" />,
    },
  ];

  const currentViewTitle =
    activeTab === 'BASE'
      ? 'Base Operacional / Passagem de Serviço'
      : activeTab === 'FORM'
      ? editingRecord
        ? 'Editar Passagem de Serviço'
        : 'Nova Passagem de Serviço'
      : activeTab === 'IMPORTAR'
      ? 'Importar Texto da Passagem'
      : activeTab === 'IMPORTAR_QUALIARCHIVE'
      ? 'Importar pacote QualiArchive'
      : activeTab === 'AUDITORIA'
      ? 'Auditoria de Duplicidades e Aprovação'
      : activeTab === 'RELATORIOS'
      ? 'Painel de Horas e Relatórios Gerenciais'
      : profile.role === 'admin'
      ? 'Gestão de Usuários e Catálogos'
      : 'Meu Perfil Operacional';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
          <img
            src={IMPACTO_BRAND.emblemUrl}
            alt="Logo IMPACTO MNT"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
          />
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            IMPACTO MNT
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'FORM' && activeTab !== 'FORM') {
                    handleOpenNewForm();
                  } else {
                    setActiveTab(item.id);
                  }
                }}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-between transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F4C81] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-sky-100' : 'text-amber-700 font-semibold'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-slate-900 truncate">{profile.displayName}</div>
            <div className="text-slate-500 mt-0.5 capitalize">
              {profile.role} · Base {profile.base || 'GRU'}
              {profile.codImp ? ` · IMP ${profile.codImp}` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={signOutUser}
            className="w-full min-h-[40px] px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair da Conta</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-20 h-14 lg:h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-sm font-bold text-slate-900 whitespace-nowrap shrink-0">
              IMPACTO MNT
            </span>
            <span className="hidden lg:inline text-sm font-semibold text-slate-800 truncate">
              {currentViewTitle}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab !== 'FORM' && (
              <button
                type="button"
                onClick={handleOpenNewForm}
                className="min-h-[40px] px-3.5 sm:px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0c3c66] rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nova Passagem</span>
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              aria-label="Sair"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Toast Banner */}
        {toastMessage && (
          <div className="px-4 sm:px-6 pt-4 max-w-7xl w-full mx-auto">
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900">
              {toastMessage}
            </div>
          </div>
        )}

        {/* Viewport Container */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'BASE' && (
            <BaseBoardView
              currentUser={profile}
              handovers={handovers}
              serverCounts={serverCounts}
              hasMore={
                serverCounts
                  ? handovers.length < serverCounts.total && hasMoreHandovers
                  : hasMoreHandovers
              }
              loadingMore={loadingMoreHandovers}
              onLoadMore={() => void handleLoadMoreHandovers()}
              onFirestoreSearchResults={handleMergeSearchResults}
              companies={companies}
              bases={bases}
              loading={loadingHandovers}
              onCreateNew={handleOpenNewForm}
              onContinueFrom={handleContinueFrom}
              onEdit={handleEditRecord}
              onInspect={setInspectingRecord}
              onDelete={handleDeleteRecord}
            />
          )}

          {activeTab === 'FORM' && (
            <HandoverFormView
              currentUser={profile}
              companies={companies}
              mechanics={mechanics}
              bases={bases}
              existingHandovers={handovers}
              editingRecord={editingRecord}
              continuationTemplate={continuationTemplate}
              importedNotice={importedNotice}
              onCancel={() => {
                setEditingRecord(null);
                setContinuationTemplate(null);
                setImportedNotice(null);
                setActiveTab('BASE');
              }}
              onSaved={(msg) => {
                setEditingRecord(null);
                setContinuationTemplate(null);
                setImportedNotice(null);
                setActiveTab('BASE');
                showToast(msg);
              }}
            />
          )}

          {activeTab === 'IMPORTAR' && (
            <ImportHandoverView
              bases={bases}
              companies={companies}
              mechanics={mechanics}
              onApplyToForm={(patch, msg) => {
                setEditingRecord(null);
                setContinuationTemplate(patch);
                setImportedNotice(msg);
                setActiveTab('FORM');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {activeTab === 'IMPORTAR_QUALIARCHIVE' && canValidate && (
            <ImportQualiArchiveView
              currentUser={profile}
              bases={bases}
              companies={companies}
              mechanics={mechanics}
              existingHandovers={handovers}
              onImportCompleted={(receipt) => {
                if (receipt.createdCount > 0) {
                  showToast(
                    `Pacote ${receipt.packageId}: ${receipt.createdCount} passagem(ns) criada(s) como PENDENTE.`
                  );
                } else {
                  showToast(
                    `Pacote ${receipt.packageId} conferido: 0 novas passagens criadas.`
                  );
                }
              }}
            />
          )}

          {activeTab === 'AUDITORIA' && canValidate && (
            <ApprovalQueueView
              currentUser={profile}
              handovers={handovers}
              serverCounts={serverCounts}
              hasMore={
                serverCounts
                  ? handovers.length < serverCounts.total && hasMoreHandovers
                  : hasMoreHandovers
              }
              loadingMore={loadingMoreHandovers}
              onLoadMore={() => void handleLoadMoreHandovers()}
              onInspect={setInspectingRecord}
              onEdit={handleEditRecord}
              onDecisionDone={showToast}
            />
          )}

          {activeTab === 'RELATORIOS' && (
            <ReportsAndDashboardView
              currentUser={profile}
              handovers={handovers}
              companies={companies}
              mechanics={mechanics}
              bases={bases}
              onGoToApproval={() => setActiveTab('AUDITORIA')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'ADMIN' && (
            <AdminManagementView
              currentUser={profile}
              companies={companies}
              mechanics={mechanics}
              bases={bases}
              onCatalogUpdated={loadCatalogs}
              onProfileUpdated={refreshProfile}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      {/* Mobile / Tablet Bottom Navigation Bar */}
      <nav
        aria-label="Navegação principal móvel"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid"
        style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'FORM' && activeTab !== 'FORM') {
                  handleOpenNewForm();
                } else {
                  setActiveTab(item.id);
                }
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-[#0F4C81] font-semibold' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Detail / Approval Modal */}
      {inspectingRecord && (
        <HandoverDetailModal
          record={inspectingRecord}
          allHandovers={handovers}
          currentUser={profile}
          onClose={() => setInspectingRecord(null)}
          onEdit={handleEditRecord}
          onDecisionCompleted={(msg) => {
            setInspectingRecord(null);
            showToast(msg);
          }}
        />
      )}
    </div>
  );
}
