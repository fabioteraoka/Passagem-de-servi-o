import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  documentId,
  DocumentSnapshot,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { DEFAULT_BASE_ITEMS, DEFAULT_COMPANIES, DEFAULT_MECHANICS } from '../data/catalogDefaults';
import {
  ApprovalStatus,
  AuditAction,
  AuditLog,
  BaseItem,
  BillableStatus,
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  PendingInvite,
  PublicHandoverSummary,
  QualiArchiveDrivePackagePayload,
  QualiArchiveDrivePackageRecord,
  QualiArchiveImportReceipt,
  QualiArchiveImportReceiptEntry,
  QualiArchiveRollbackPreview,
  QualiArchiveRollbackReceipt,
  QualiArchiveSyncRunSummary,
  QualiArchiveSyncState,
  ServiceStage,
  TaskStatus,
  TimeSheetAdjustment,
  TimeSheetAdjustmentKind,
  UserProfile,
  UserRole,
} from '../types/handover';
import {
  analyzeHandoverIssues,
  computeDurationMinutes,
  extractOsNumbersFromHandover,
  formatMinutesToHHMM,
  generateHandoverText,
  getTeamOvertimeArray,
  getTotalOvertimeMinutesFromRecord,
  HandoverDraft,
  parseOvertimeMinutes,
  sanitizeString,
  summarizeAuditIssues,
} from '../utils/handoverLogic';
import {
  analyzeCumulativeQualiArchivePackages,
  checkDuplicateAgainstSources,
  extractPackageKeysForCumulativeCheck,
  validateAndPrepareQualiArchivePackage,
} from '../utils/qualiArchiveParser';
import {
  isVisibleInPublicConsult,
  sortPublicSummariesDesc,
} from '../utils/publicSummaryParser';

function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

const HANDOVER_SCHEMA_KEYS = new Set<string>([
  'createdByUid',
  'createdByName',
  'base',
  'empresa',
  'matricula',
  'data',
  'voo',
  'tipoAc',
  'origem',
  'destino',
  'posicao',
  'combustivelKg',
  'decolagem',
  'tipoCheck',
  'wo1',
  'wo1Obs',
  'wo2',
  'wo2Obs',
  'wo3',
  'wo3Obs',
  'wo4',
  'wo4Obs',
  'entradaReal',
  'saidaReal',
  'releaseNum',
  'horaExtra',
  'referencias',
  'taskParabrisas',
  'taskCalibragemRodas',
  'taskOleoIdg',
  'taskOleoMotores',
  'taskOleoHidraulico',
  'taskOleoApu',
  'taskOxigenio',
  'taskDespreservacao',
  'materialEmbarcado',
  'outrosServicos',
  'pendenciasProximoTurno',
  'serviceStage',
  'whereStopped',
  'nextResponsibleName',
  'nextResponsibleCodImp',
  'teamNames',
  'teamCodes',
  'durationMinutes',
  'overtimeMinutes',
  'totalManHoursMinutes',
  'generatedText',
  'approvalStatus',
  'approvedByUid',
  'approvedByName',
  'approvalNote',
  'approvedAtIso',
  'auditFlagsCount',
  'auditSummary',
  'createdAt',
  'updatedAt',
  'teamOvertimeMinutes',
  'overtimeScheduleMinutes',
  'overtimeMaintenanceMinutes',
  'additionalServices',
  'arrInfo',
  'depInfo',
  'billable',
  'osReceived',
  'maskReceived',
  'pcpObs',
  'reportSummaryOverride',
  'origemRegistro',
  'packageId',
  'idempotencyKey',
  'originalText',
  'importUncertainties',
]);

const PUBLIC_SUMMARY_SCHEMA_KEYS = new Set<string>([
  'handoverId',
  'createdByUid',
  'base',
  'empresa',
  'matricula',
  'voo',
  'data',
  'entradaReal',
  'saidaReal',
  'serviceStage',
  'whereStopped',
  'pendenciasProximoTurno',
  'nextResponsibleName',
  'nextResponsibleCodImp',
  'teamNames',
  'teamCodes',
  'generatedText',
  'approvalStatus',
  'createdAt',
  'updatedAt',
]);

export function normalizeHandoverRecord(
  id: string,
  raw: Record<string, unknown>
): HandoverRecord {
  const data = raw as unknown as Omit<HandoverRecord, 'id'>;
  const teamNames = Array.isArray(data.teamNames) ? data.teamNames : [];
  const teamCodes = Array.isArray(data.teamCodes) ? data.teamCodes : [];
  const overtimeMinutes = Math.max(0, Number(data.overtimeMinutes) || 0);
  const teamOvertimeMinutes = getTeamOvertimeArray(
    Math.max(1, teamNames.length),
    Array.isArray(data.teamOvertimeMinutes) ? data.teamOvertimeMinutes : undefined,
    overtimeMinutes
  );
  const rawBillable = data.billable;
  const billable: BillableStatus =
    rawBillable === 'SIM' || rawBillable === 'NAO' || rawBillable === 'N/A'
      ? rawBillable
      : 'SIM';

  return {
    ...data,
    id,
    teamNames,
    teamCodes,
    teamOvertimeMinutes,
    overtimeScheduleMinutes: Math.max(0, Number(data.overtimeScheduleMinutes) || 0),
    overtimeMaintenanceMinutes: Math.max(0, Number(data.overtimeMaintenanceMinutes) || 0),
    additionalServices: typeof data.additionalServices === 'string' ? data.additionalServices : '',
    arrInfo: typeof data.arrInfo === 'string' ? data.arrInfo : '',
    depInfo: typeof data.depInfo === 'string' ? data.depInfo : '',
    billable,
    osReceived: Boolean(data.osReceived),
    maskReceived: Boolean(data.maskReceived),
    pcpObs: typeof data.pcpObs === 'string' ? data.pcpObs : '',
    reportSummaryOverride:
      typeof data.reportSummaryOverride === 'string' ? data.reportSummaryOverride : '',
    origemRegistro:
      typeof data.origemRegistro === 'string' ? data.origemRegistro : undefined,
    packageId: typeof data.packageId === 'string' ? data.packageId : undefined,
    idempotencyKey:
      typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined,
    originalText:
      typeof data.originalText === 'string' ? data.originalText : undefined,
    importUncertainties: Array.isArray(data.importUncertainties)
      ? data.importUncertainties.filter((v): v is string => typeof v === 'string')
      : undefined,
  };
}

export const HANDOVERS_PAGE_SIZE = 100;
export const HANDOVERS_PENDING_LIMIT = 250;

export interface HandoverServerCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export function getHandoverCreatedAtMs(record: HandoverRecord): number {
  const val = record.createdAt;
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === 'object') {
    const maybe = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybe.toMillis === 'function') {
      return maybe.toMillis();
    }
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000 + Math.floor((maybe.nanoseconds || 0) / 1e6);
    }
  }
  return 0;
}

export function sortHandoversByCreatedDesc(list: HandoverRecord[]): HandoverRecord[] {
  return [...list].sort((a, b) => {
    const msDiff = getHandoverCreatedAtMs(b) - getHandoverCreatedAtMs(a);
    if (msDiff !== 0) return msDiff;
    const dateDiff = (b.data || '').localeCompare(a.data || '');
    if (dateDiff !== 0) return dateDiff;
    return (b.id || '').localeCompare(a.id || '');
  });
}

export function mergeHandoversUnique(groups: HandoverRecord[][]): HandoverRecord[] {
  const map = new Map<string, HandoverRecord>();
  for (const group of groups) {
    for (const item of group) {
      if (item?.id) {
        map.set(item.id, item);
      }
    }
  }
  return sortHandoversByCreatedDesc(Array.from(map.values()));
}

export async function fetchAllHandovers(maxRows = 250): Promise<HandoverRecord[]> {
  const path = 'handovers';
  try {
    const q = query(
      collection(db, path),
      where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']),
      orderBy('createdAt', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return sortHandoversByCreatedDesc(
      snap.docs.map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
    );
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      try {
        const fallbackQ = query(
          collection(db, path),
          where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']),
          limit(maxRows)
        );
        const snap = await getDocs(fallbackQ);
        return sortHandoversByCreatedDesc(
          snap.docs.map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
        );
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, path);
      }
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchHandoverCounts(): Promise<HandoverServerCounts> {
  const col = collection(db, 'handovers');
  const [totalSnap, pendingSnap, approvedSnap, rejectedSnap] = await Promise.all([
    getCountFromServer(
      query(col, where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']))
    ),
    getCountFromServer(query(col, where('approvalStatus', '==', 'PENDENTE'))),
    getCountFromServer(query(col, where('approvalStatus', '==', 'APROVADO'))),
    getCountFromServer(query(col, where('approvalStatus', '==', 'REJEITADO'))),
  ]);
  return {
    total: totalSnap.data().count,
    pending: pendingSnap.data().count,
    approved: approvedSnap.data().count,
    rejected: rejectedSnap.data().count,
  };
}

export async function fetchHandoversPage(options: {
  pageSize?: number;
  cursor?: DocumentSnapshot<DocumentData> | null;
  statusFilter?: 'TODOS' | ApprovalStatus;
}): Promise<{
  items: HandoverRecord[];
  lastDoc: DocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const path = 'handovers';
  const pageSize = Math.max(1, Math.min(500, options.pageSize ?? HANDOVERS_PAGE_SIZE));
  const statusConstraint =
    options.statusFilter && options.statusFilter !== 'TODOS'
      ? where('approvalStatus', '==', options.statusFilter)
      : where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']);

  try {
    const baseConstraints = [
      statusConstraint,
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
    ];
    const q = options.cursor
      ? query(collection(db, path), ...baseConstraints, startAfter(options.cursor), limit(pageSize))
      : query(collection(db, path), ...baseConstraints, limit(pageSize));
    const snap = await getDocs(q);
    const items = sortHandoversByCreatedDesc(
      snap.docs.map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
    );
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      items,
      lastDoc,
      hasMore: snap.docs.length === pageSize,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      const q = options.cursor
        ? query(
            collection(db, path),
            statusConstraint,
            orderBy('createdAt', 'desc'),
            startAfter(options.cursor),
            limit(pageSize)
          )
        : query(
            collection(db, path),
            statusConstraint,
            orderBy('createdAt', 'desc'),
            limit(pageSize)
          );
      const snap = await getDocs(q);
      const items = sortHandoversByCreatedDesc(
        snap.docs.map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
      );
      const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      return {
        items,
        lastDoc,
        hasMore: snap.docs.length === pageSize,
      };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function searchHandoversInFirestore(rawTerm: string): Promise<HandoverRecord[]> {
  const trimmed = (rawTerm || '').trim();
  if (trimmed.length < 2) return [];

  const upper = trimmed.toUpperCase();
  const compactUpper = upper.replace(/\s+/g, '');
  const variants = Array.from(new Set([trimmed, upper, compactUpper].filter(Boolean)));
  const col = collection(db, 'handovers');
  const statusIn = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']);
  const queries: ReturnType<typeof query>[] = [];

  for (const v of variants) {
    queries.push(query(col, statusIn, where('wo1', '==', v), limit(100)));
    queries.push(query(col, statusIn, where('wo2', '==', v), limit(50)));
    queries.push(query(col, statusIn, where('wo3', '==', v), limit(50)));
    queries.push(query(col, statusIn, where('wo4', '==', v), limit(50)));
    queries.push(query(col, statusIn, where('matricula', '==', v), limit(100)));
    queries.push(query(col, statusIn, where('voo', '==', v), limit(50)));
    queries.push(query(col, statusIn, where('releaseNum', '==', v), limit(50)));
    queries.push(query(col, statusIn, where('packageId', '==', v), limit(100)));
  }

  // Prefix range queries (supports searching "VCP9567" to find "VCP9567/26", or "PR-" for prefix)
  queries.push(
    query(
      col,
      statusIn,
      where('wo1', '>=', upper),
      where('wo1', '<=', `${upper}\uf8ff`),
      limit(100)
    )
  );
  queries.push(
    query(
      col,
      statusIn,
      where('matricula', '>=', upper),
      where('matricula', '<=', `${upper}\uf8ff`),
      limit(100)
    )
  );
  queries.push(
    query(
      col,
      statusIn,
      where('wo2', '>=', upper),
      where('wo2', '<=', `${upper}\uf8ff`),
      limit(50)
    )
  );

  const settled = await Promise.allSettled(queries.map((q) => getDocs(q)));
  const found: HandoverRecord[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      for (const docSnap of res.value.docs) {
        found.push(normalizeHandoverRecord(docSnap.id, docSnap.data() as Record<string, unknown>));
      }
    }
  }

  return mergeHandoversUnique([found]);
}

export interface QualiArchiveDedupeQueryCache {
  datesLoaded: Set<string>;
  keysChecked: Set<string>;
  recordsById: Map<string, HandoverRecord>;
}

export function createQualiArchiveDedupeCache(): QualiArchiveDedupeQueryCache {
  return {
    datesLoaded: new Set<string>(),
    keysChecked: new Set<string>(),
    recordsById: new Map<string, HandoverRecord>(),
  };
}

export async function fetchHandoversForIdempotencyCheck(
  maxRows = 400
): Promise<HandoverRecord[]> {
  return fetchAllHandovers(maxRows);
}

export async function fetchTargetedHandoversForQualiArchivePackage(params: {
  packageId: string;
  candidateDates: string[];
  candidateKeys: string[];
  cache?: QualiArchiveDedupeQueryCache;
}): Promise<HandoverRecord[]> {
  const path = 'handovers';
  const col = collection(db, path);
  const statusIn = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']);
  const cache = params.cache ?? createQualiArchiveDedupeCache();

  const mergeDocs = (docs: Iterable<DocumentSnapshot<DocumentData>>) => {
    for (const d of docs) {
      const data = d.data() as Record<string, unknown> | undefined;
      if (data) {
        cache.recordsById.set(d.id, normalizeHandoverRecord(d.id, data));
      }
    }
  };

  try {
    // 1) Check packageId first (1 bounded query). If already imported and non-rejected, skip date/key scans.
    const cleanPkgId = params.packageId.trim();
    if (cleanPkgId) {
      const pkgSnap = await getDocs(
        query(col, statusIn, where('packageId', '==', cleanPkgId), limit(100))
      );
      mergeDocs(pkgSnap.docs);

      const alreadyImportedInDb = Array.from(cache.recordsById.values()).some(
        (h) =>
          h.origemRegistro === 'QUALIARCHIVE' &&
          (h.packageId || '').trim() === cleanPkgId &&
          h.approvalStatus !== 'REJEITADO'
      );
      if (alreadyImportedInDb) {
        return Array.from(cache.recordsById.values());
      }
    }

    // 2) Query only the distinct dates present in the package (covers OS+data+matricula & shift overlap audit)
    const pendingDates = Array.from(
      new Set(params.candidateDates.map((d) => d.trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
    ).filter((d) => !cache.datesLoaded.has(d));

    if (pendingDates.length > 20) {
      return await fetchHandoversForIdempotencyCheck(400);
    }

    if (pendingDates.length > 0) {
      const dateSnaps = await Promise.all(
        pendingDates.map((d) =>
          getDocs(query(col, statusIn, where('data', '==', d), limit(200)))
        )
      );
      pendingDates.forEach((d, idx) => {
        cache.datesLoaded.add(d);
        mergeDocs(dateSnaps[idx].docs);
      });
    }

    // 3) Check only idempotencyKeys not already matched in the date-scoped pool (catches edited dates)
    const loadedKeys = new Set(
      Array.from(cache.recordsById.values())
        .map((r) => (r.idempotencyKey || '').trim())
        .filter(Boolean)
    );
    const remainingKeys = Array.from(
      new Set(params.candidateKeys.map((k) => k.trim()).filter(Boolean))
    ).filter((k) => !loadedKeys.has(k) && !cache.keysChecked.has(k));

    if (remainingKeys.length > 40) {
      return await fetchHandoversForIdempotencyCheck(400);
    }

    if (remainingKeys.length > 0) {
      const keySnaps = await Promise.all(
        remainingKeys.map((k) =>
          getDocs(query(col, statusIn, where('idempotencyKey', '==', k), limit(1)))
        )
      );
      remainingKeys.forEach((k, idx) => {
        cache.keysChecked.add(k);
        mergeDocs(keySnaps[idx].docs);
      });
    }

    return Array.from(cache.recordsById.values());
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      return fetchHandoversForIdempotencyCheck(400);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCompanies(): Promise<CompanyItem[]> {
  const path = 'companies';
  try {
    const q = query(
      collection(db, path),
      where('active', 'in', [true, false]),
      limit(100)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_COMPANIES.map((c) => ({ ...c }));
    }
    const items = snap.docs.map((d) => ({ ...(d.data() as Omit<CompanyItem, 'id'>), id: d.id }));
    return items.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMechanics(): Promise<MechanicItem[]> {
  const path = 'mechanics';
  try {
    const q = query(
      collection(db, path),
      where('active', 'in', [true, false]),
      limit(200)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_MECHANICS.map((m) => ({ ...m }));
    }
    const items = snap.docs.map((d) => ({ ...(d.data() as Omit<MechanicItem, 'id'>), id: d.id }));
    return items.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchBases(): Promise<BaseItem[]> {
  const path = 'bases';
  try {
    const q = query(
      collection(db, path),
      where('active', 'in', [true, false]),
      limit(100)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_BASE_ITEMS.map((b) => ({ ...b }));
    }
    const items = snap.docs.map((d) => ({ ...(d.data() as Omit<BaseItem, 'id'>), id: d.id }));
    return items.sort((a, b) => a.code.localeCompare(b.code));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchActiveBasesPublic(): Promise<BaseItem[]> {
  try {
    const q = query(collection(db, 'bases'), where('active', '==', true), limit(100));
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_BASE_ITEMS.map((b) => ({ ...b }));
    }
    const items = snap.docs.map((d) => ({ ...(d.data() as Omit<BaseItem, 'id'>), id: d.id }));
    return items.sort((a, b) => a.code.localeCompare(b.code));
  } catch {
    return DEFAULT_BASE_ITEMS.map((b) => ({ ...b }));
  }
}

export const PUBLIC_SUMMARIES_PAGE_SIZE = 50;
export const PUBLIC_SUMMARIES_PENDING_LIMIT = 150;

export interface PublicSummaryServerCounts {
  total: number;
  pending: number;
  approved: number;
}

function mapPublicSummaryDoc(id: string, data: Record<string, unknown>): PublicHandoverSummary {
  return { ...(data as Omit<PublicHandoverSummary, 'id'>), id };
}

export async function fetchPublicHandoverSummaries(
  maxRows = 300
): Promise<PublicHandoverSummary[]> {
  const path = 'publicHandoverSummaries';
  try {
    const q = query(
      collection(db, path),
      where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']),
      orderBy('data', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return sortPublicSummariesDesc(
      snap.docs
        .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
        .filter(isVisibleInPublicConsult)
    );
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      const fallbackQ = query(
        collection(db, path),
        where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']),
        limit(maxRows)
      );
      const snap = await getDocs(fallbackQ);
      return sortPublicSummariesDesc(
        snap.docs
          .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
          .filter(isVisibleInPublicConsult)
      );
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchPublicSummaryCounts(
  baseFilter?: string
): Promise<PublicSummaryServerCounts> {
  const col = collection(db, 'publicHandoverSummaries');
  const cleanBase = baseFilter && baseFilter !== 'TODAS' ? baseFilter.trim().toUpperCase() : '';
  const baseCond = cleanBase ? [where('base', '==', cleanBase)] : [];

  const [totalSnap, pendingSnap, approvedSnap] = await Promise.all([
    getCountFromServer(
      query(col, where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']), ...baseCond)
    ),
    getCountFromServer(query(col, where('approvalStatus', '==', 'PENDENTE'), ...baseCond)),
    getCountFromServer(query(col, where('approvalStatus', '==', 'APROVADO'), ...baseCond)),
  ]);

  return {
    total: totalSnap.data().count,
    pending: pendingSnap.data().count,
    approved: approvedSnap.data().count,
  };
}

export async function fetchPublicPendingSummaries(
  baseFilter?: string,
  maxRows = PUBLIC_SUMMARIES_PENDING_LIMIT
): Promise<PublicHandoverSummary[]> {
  const path = 'publicHandoverSummaries';
  const col = collection(db, path);
  const cleanBase = baseFilter && baseFilter !== 'TODAS' ? baseFilter.trim().toUpperCase() : '';
  const constraints = [
    where('approvalStatus', '==', 'PENDENTE'),
    ...(cleanBase ? [where('base', '==', cleanBase)] : []),
  ];

  try {
    const q = query(col, ...constraints, orderBy('data', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return sortPublicSummariesDesc(
      snap.docs
        .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item) => item.approvalStatus === 'PENDENTE')
    );
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      const snap = await getDocs(query(col, ...constraints, limit(maxRows)));
      return sortPublicSummariesDesc(
        snap.docs
          .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
          .filter((item) => item.approvalStatus === 'PENDENTE')
      );
    }
    throw error;
  }
}

export async function fetchPublicHandoverSummariesPage(options: {
  pageSize?: number;
  cursor?: DocumentSnapshot<DocumentData> | null;
  baseFilter?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<{
  items: PublicHandoverSummary[];
  lastDoc: DocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const path = 'publicHandoverSummaries';
  const col = collection(db, path);
  const pageSize = Math.max(1, Math.min(300, options.pageSize ?? PUBLIC_SUMMARIES_PAGE_SIZE));
  const cleanBase =
    options.baseFilter && options.baseFilter !== 'TODAS'
      ? options.baseFilter.trim().toUpperCase()
      : '';
  const cleanFrom = (options.dateFrom || '').trim();
  const cleanTo = (options.dateTo || '').trim();

  const statusCond = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']);
  const filterConds = [
    statusCond,
    ...(cleanBase ? [where('base', '==', cleanBase)] : []),
    ...(cleanFrom ? [where('data', '>=', cleanFrom)] : []),
    ...(cleanTo ? [where('data', '<=', cleanTo)] : []),
  ];

  const runPaged = async (constraints: Parameters<typeof query>[1][]) => {
    const q = options.cursor
      ? query(col, ...constraints, startAfter(options.cursor), limit(pageSize))
      : query(col, ...constraints, limit(pageSize));
    const snap = await getDocs(q);
    const items = sortPublicSummariesDesc(
      snap.docs
        .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
        .filter(isVisibleInPublicConsult)
    );
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      items,
      lastDoc,
      hasMore: snap.docs.length === pageSize,
    };
  };

  try {
    return await runPaged([
      ...filterConds,
      orderBy('data', 'desc'),
      orderBy(documentId(), 'desc'),
    ]);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      try {
        return await runPaged([...filterConds, orderBy('data', 'desc')]);
      } catch (innerErr) {
        const innerCode = (innerErr as { code?: string })?.code;
        if (innerCode === 'failed-precondition') {
          const baseOnly = [statusCond, ...(cleanBase ? [where('base', '==', cleanBase)] : [])];
          const fallbackSnap = await getDocs(
            query(col, ...baseOnly, limit(Math.max(pageSize, 200)))
          );
          const items = sortPublicSummariesDesc(
            fallbackSnap.docs
              .map((d) => mapPublicSummaryDoc(d.id, d.data() as Record<string, unknown>))
              .filter(isVisibleInPublicConsult)
              .filter((s) => (!cleanFrom || s.data >= cleanFrom) && (!cleanTo || s.data <= cleanTo))
          );
          return {
            items,
            lastDoc: null,
            hasMore: false,
          };
        }
        handleFirestoreError(innerErr, OperationType.LIST, path);
      }
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function searchPublicSummariesInFirestore(
  rawTerm: string,
  options?: { baseFilter?: string }
): Promise<PublicHandoverSummary[]> {
  const trimmed = (rawTerm || '').trim();
  if (trimmed.length < 2) return [];

  const upper = trimmed.toUpperCase();
  const compactUpper = upper.replace(/\s+/g, '');
  const variants = Array.from(new Set([trimmed, upper, compactUpper].filter(Boolean)));
  const col = collection(db, 'publicHandoverSummaries');
  const statusIn = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']);
  const cleanBase =
    options?.baseFilter && options.baseFilter !== 'TODAS'
      ? options.baseFilter.trim().toUpperCase()
      : '';
  const baseCond = cleanBase ? [where('base', '==', cleanBase)] : [];

  const queries: ReturnType<typeof query>[] = [];
  for (const v of variants) {
    queries.push(query(col, statusIn, ...baseCond, where('matricula', '==', v), limit(100)));
    queries.push(query(col, statusIn, ...baseCond, where('voo', '==', v), limit(50)));
    queries.push(query(col, statusIn, ...baseCond, where('empresa', '==', v), limit(50)));
    if (!cleanBase) {
      queries.push(query(col, statusIn, where('base', '==', v), limit(100)));
    }
  }

  queries.push(
    query(
      col,
      statusIn,
      ...baseCond,
      where('matricula', '>=', upper),
      where('matricula', '<=', `${upper}\uf8ff`),
      limit(100)
    )
  );

  const settled = await Promise.allSettled(queries.map((q) => getDocs(q)));
  const byId = new Map<string, PublicHandoverSummary>();
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const docSnap of res.value.docs) {
      const item = mapPublicSummaryDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
      if (isVisibleInPublicConsult(item) && !byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
  }
  return sortPublicSummariesDesc(Array.from(byId.values()));
}

export async function seedDefaultCatalogsIfAdmin(adminUid: string): Promise<void> {
  try {
    const compSnap = await getDocs(
      query(collection(db, 'companies'), where('active', 'in', [true, false]), limit(1))
    );
    if (compSnap.empty) {
      const batch = writeBatch(db);
      for (const comp of DEFAULT_COMPANIES) {
        batch.set(doc(db, 'companies', comp.id), {
          name: comp.name,
          code: comp.code,
          active: comp.active,
          hourlyRate: comp.hourlyRate,
          createdByUid: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    const mecSnap = await getDocs(
      query(collection(db, 'mechanics'), where('active', 'in', [true, false]), limit(1))
    );
    if (mecSnap.empty) {
      const batch = writeBatch(db);
      for (const mec of DEFAULT_MECHANICS) {
        batch.set(doc(db, 'mechanics', mec.id), {
          name: mec.name,
          codImp: mec.codImp,
          base: mec.base,
          active: mec.active,
          createdByUid: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    const baseSnap = await getDocs(
      query(collection(db, 'bases'), where('active', 'in', [true, false]), limit(1))
    );
    if (baseSnap.empty) {
      const batch = writeBatch(db);
      for (const b of DEFAULT_BASE_ITEMS) {
        batch.set(doc(db, 'bases', b.id), {
          code: b.code,
          name: b.name,
          active: b.active,
          createdByUid: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'companies / mechanics / bases');
  }
}

export async function saveCompanyItem(
  item: { id?: string; name: string; code: string; active: boolean; hourlyRate: number },
  adminUid: string
): Promise<void> {
  const docId = item.id || generateDocId('comp');
  const path = `companies/${docId}`;
  try {
    const ref = doc(db, 'companies', docId);
    const existing = item.id ? await getDoc(ref) : null;
    if (existing && existing.exists()) {
      await updateDoc(ref, {
        name: sanitizeString(item.name, 80),
        code: sanitizeString(item.code.toUpperCase(), 15),
        active: item.active,
        hourlyRate: Math.max(0, Math.min(100000, Number(item.hourlyRate) || 0)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        name: sanitizeString(item.name, 80),
        code: sanitizeString(item.code.toUpperCase(), 15),
        active: item.active,
        hourlyRate: Math.max(0, Math.min(100000, Number(item.hourlyRate) || 0)),
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveMechanicItem(
  item: { id?: string; name: string; codImp: string; base: string; active: boolean },
  adminUid: string
): Promise<void> {
  const docId = item.id || generateDocId('mec');
  const path = `mechanics/${docId}`;
  try {
    const ref = doc(db, 'mechanics', docId);
    const existing = item.id ? await getDoc(ref) : null;
    if (existing && existing.exists()) {
      await updateDoc(ref, {
        name: sanitizeString(item.name, 100),
        codImp: sanitizeString(item.codImp, 10),
        base: sanitizeString(item.base.toUpperCase(), 20),
        active: item.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        name: sanitizeString(item.name, 100),
        codImp: sanitizeString(item.codImp, 10),
        base: sanitizeString(item.base.toUpperCase(), 20),
        active: item.active,
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBaseItem(
  item: { id?: string; code: string; name: string; active: boolean },
  adminUid: string
): Promise<void> {
  const cleanCode = sanitizeString(item.code.toUpperCase(), 20);
  if (cleanCode.length < 2) {
    throw new Error('O código da base deve ter pelo menos 2 caracteres.');
  }
  const docId = item.id || generateDocId('base');
  const path = `bases/${docId}`;
  try {
    const ref = doc(db, 'bases', docId);
    const existing = item.id ? await getDoc(ref) : null;
    if (existing && existing.exists()) {
      await updateDoc(ref, {
        code: cleanCode,
        name: sanitizeString(item.name, 80),
        active: item.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        code: cleanCode,
        name: sanitizeString(item.name, 80),
        active: item.active,
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBaseItem(baseId: string): Promise<void> {
  const path = `bases/${baseId}`;
  try {
    await deleteDoc(doc(db, 'bases', baseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function buildValidatedPayload(
  draft: HandoverDraft,
  auditFlagsCount: number,
  auditSummary: string
) {
  const durationMinutes = computeDurationMinutes(draft.entradaReal, draft.saidaReal);
  const rawTeamEntries = draft.teamNames
    .map((n, idx) => ({
      name: sanitizeString(n, FIELD_LIMITS.personNameMax),
      code: sanitizeString(draft.teamCodes[idx] || '-', FIELD_LIMITS.codImpMax) || '-',
      ot: Math.max(0, Math.min(1440, Math.round(Number(draft.teamOvertimeMinutes?.[idx]) || 0))),
    }))
    .filter((p) => p.name.length > 0)
    .slice(0, 8);

  if (rawTeamEntries.length === 0) {
    throw new Error('Selecione pelo menos 1 técnico na equipe.');
  }

  const cleanTeamNames = rawTeamEntries.map((p) => p.name);
  const cleanTeamCodes = rawTeamEntries.map((p) => p.code);
  const draftTotalOt = parseOvertimeMinutes(draft.horaExtra);
  const hasExplicitTeamOt = rawTeamEntries.some((p) => p.ot > 0);
  const cleanTeamOvertimeMinutes = hasExplicitTeamOt
    ? rawTeamEntries.map((p) => p.ot)
    : rawTeamEntries.map((_, i) => (i === 0 ? Math.min(1440, draftTotalOt) : 0));

  const overtimeScheduleMinutes = Math.max(
    0,
    Math.min(10000, Math.round(Number(draft.overtimeScheduleMinutes) || 0))
  );
  const overtimeMaintenanceMinutes = Math.max(
    0,
    Math.min(10000, Math.round(Number(draft.overtimeMaintenanceMinutes) || 0))
  );
  const overtimeMinutes = Math.min(
    10000,
    getTotalOvertimeMinutesFromRecord({
      overtimeMinutes: draftTotalOt,
      teamOvertimeMinutes: hasExplicitTeamOt ? cleanTeamOvertimeMinutes : undefined,
      overtimeScheduleMinutes,
      overtimeMaintenanceMinutes,
    })
  );
  const normalizedHoraExtra = formatMinutesToHHMM(Math.min(5999, overtimeMinutes));

  const cleanBase = sanitizeString((draft.base || '').toUpperCase(), FIELD_LIMITS.baseMax);
  const cleanEmpresa = sanitizeString(draft.empresa || '', FIELD_LIMITS.empresaMax);
  const cleanMatricula = sanitizeString((draft.matricula || '').toUpperCase(), FIELD_LIMITS.matriculaMax);
  const cleanData = sanitizeString(draft.data || '', 10);
  const cleanEntrada = sanitizeString(draft.entradaReal || '', 5);
  const cleanSaida = sanitizeString(draft.saidaReal || '', 5);

  if (cleanBase.length < 2) {
    throw new Error('Informe a Base operacional com pelo menos 2 caracteres (ex: GRU).');
  }
  if (cleanEmpresa.length < 2) {
    throw new Error('Selecione uma Empresa / Companhia Aérea válida.');
  }
  if (cleanMatricula.length < 2 || !FIELD_LIMITS.matriculaPattern.test(cleanMatricula)) {
    throw new Error('Informe uma Matrícula válida com pelo menos 2 caracteres (apenas letras, números e hífen).');
  }
  if (!FIELD_LIMITS.datePattern.test(cleanData)) {
    throw new Error('Informe uma Data válida no formato AAAA-MM-DD.');
  }
  if (!FIELD_LIMITS.timePattern.test(cleanEntrada) || !FIELD_LIMITS.timePattern.test(cleanSaida)) {
    throw new Error('Preencha Entrada real e Saída real no formato HH:MM.');
  }

  const totalManHoursMinutes = durationMinutes * cleanTeamNames.length;
  const cleanBillable: BillableStatus =
    draft.billable === 'SIM' || draft.billable === 'NAO' || draft.billable === 'N/A'
      ? draft.billable
      : 'SIM';

  const safeTask = (val: unknown): TaskStatus =>
    val === 'OK' || val === 'PEND' || val === 'N/A' ? val : 'N/A';
  const safeStage = (val: unknown): ServiceStage =>
    val === 'EM_ANDAMENTO' ||
    val === 'AGUARDANDO_PECA' ||
    val === 'PAUSADO' ||
    val === 'CONCLUIDO'
      ? val
      : 'CONCLUIDO';

  const normalizedDraft: HandoverDraft = {
    base: cleanBase,
    empresa: cleanEmpresa,
    matricula: cleanMatricula,
    data: cleanData,
    voo: sanitizeString((draft.voo || '').toUpperCase(), FIELD_LIMITS.vooMax),
    tipoAc: sanitizeString((draft.tipoAc || '').toUpperCase(), FIELD_LIMITS.tipoAcMax),
    origem: sanitizeString((draft.origem || '').toUpperCase(), FIELD_LIMITS.iataMax),
    destino: sanitizeString((draft.destino || '').toUpperCase(), FIELD_LIMITS.iataMax),
    posicao: sanitizeString((draft.posicao || '').toUpperCase(), FIELD_LIMITS.posicaoMax),
    combustivelKg: Math.max(0, Math.min(FIELD_LIMITS.combustivelMax, Number(draft.combustivelKg) || 0)),
    decolagem: sanitizeString(draft.decolagem || '', 10),
    tipoCheck: sanitizeString(draft.tipoCheck || '', FIELD_LIMITS.tipoCheckMax),
    wo1: sanitizeString(draft.wo1 || '', FIELD_LIMITS.woMax),
    wo1Obs: sanitizeString(draft.wo1Obs || '', FIELD_LIMITS.woObsMax),
    wo2: sanitizeString(draft.wo2 || '', FIELD_LIMITS.woMax),
    wo2Obs: sanitizeString(draft.wo2Obs || '', FIELD_LIMITS.woObsMax),
    wo3: sanitizeString(draft.wo3 || '', FIELD_LIMITS.woMax),
    wo3Obs: sanitizeString(draft.wo3Obs || '', FIELD_LIMITS.woObsMax),
    wo4: sanitizeString(draft.wo4 || '', FIELD_LIMITS.woMax),
    wo4Obs: sanitizeString(draft.wo4Obs || '', FIELD_LIMITS.woObsMax),
    entradaReal: cleanEntrada,
    saidaReal: cleanSaida,
    releaseNum: sanitizeString(draft.releaseNum || '', FIELD_LIMITS.releaseMax),
    horaExtra: normalizedHoraExtra,
    referencias: sanitizeString(draft.referencias || '', FIELD_LIMITS.referenciasMax),
    taskParabrisas: safeTask(draft.taskParabrisas),
    taskCalibragemRodas: safeTask(draft.taskCalibragemRodas),
    taskOleoIdg: safeTask(draft.taskOleoIdg),
    taskOleoMotores: safeTask(draft.taskOleoMotores),
    taskOleoHidraulico: safeTask(draft.taskOleoHidraulico),
    taskOleoApu: safeTask(draft.taskOleoApu),
    taskOxigenio: safeTask(draft.taskOxigenio),
    taskDespreservacao: safeTask(draft.taskDespreservacao),
    materialEmbarcado: sanitizeString(draft.materialEmbarcado || '', FIELD_LIMITS.materialMax),
    outrosServicos: sanitizeString(draft.outrosServicos || '', FIELD_LIMITS.outrosMax),
    pendenciasProximoTurno: sanitizeString(draft.pendenciasProximoTurno || '', FIELD_LIMITS.pendenciasMax),
    serviceStage: safeStage(draft.serviceStage),
    whereStopped: sanitizeString(draft.whereStopped || '', FIELD_LIMITS.whereStoppedMax),
    nextResponsibleName: sanitizeString(draft.nextResponsibleName || '', FIELD_LIMITS.personNameMax),
    nextResponsibleCodImp: sanitizeString(draft.nextResponsibleCodImp || '', FIELD_LIMITS.codImpMax),
    teamNames: cleanTeamNames,
    teamCodes: cleanTeamCodes.map((c) => c || '-'),
    teamOvertimeMinutes: cleanTeamOvertimeMinutes,
    overtimeScheduleMinutes,
    overtimeMaintenanceMinutes,
    additionalServices: sanitizeString(draft.additionalServices || '', FIELD_LIMITS.additionalServicesMax),
    arrInfo: sanitizeString(draft.arrInfo || '', FIELD_LIMITS.arrDepInfoMax),
    depInfo: sanitizeString(draft.depInfo || '', FIELD_LIMITS.arrDepInfoMax),
    billable: cleanBillable,
    osReceived: Boolean(draft.osReceived),
    maskReceived: Boolean(draft.maskReceived),
    pcpObs: sanitizeString(draft.pcpObs || '', FIELD_LIMITS.pcpObsMax),
    reportSummaryOverride: sanitizeString(draft.reportSummaryOverride || '', FIELD_LIMITS.reportSummaryMax),
  };

  const generatedText = sanitizeString(
    generateHandoverText(normalizedDraft),
    FIELD_LIMITS.generatedTextMax
  );
  const safeFlags = Math.max(0, Math.min(50, Math.round(Number(auditFlagsCount) || 0)));

  return {
    ...normalizedDraft,
    durationMinutes,
    overtimeMinutes,
    totalManHoursMinutes,
    generatedText,
    auditFlagsCount: safeFlags,
    auditSummary: sanitizeString(auditSummary || '', FIELD_LIMITS.auditSummaryMax),
  };
}

function buildQualiArchivePayload(
  draft: HandoverDraft,
  auditFlagsCount: number,
  auditSummary: string
) {
  const durationMinutes = computeDurationMinutes(draft.entradaReal, draft.saidaReal);
  const rawTeamEntries = draft.teamNames
    .map((n, idx) => ({
      name: sanitizeString(n, FIELD_LIMITS.personNameMax),
      code: sanitizeString(draft.teamCodes[idx] || '-', FIELD_LIMITS.codImpMax) || '-',
      ot: Math.max(0, Math.min(1440, Math.round(Number(draft.teamOvertimeMinutes?.[idx]) || 0))),
    }))
    .filter((p) => p.name.length > 0)
    .slice(0, 8);

  const cleanTeamNames = rawTeamEntries.map((p) => p.name);
  const cleanTeamCodes = rawTeamEntries.map((p) => p.code);
  const draftTotalOt = parseOvertimeMinutes(draft.horaExtra);
  const hasExplicitTeamOt = rawTeamEntries.some((p) => p.ot > 0);
  const cleanTeamOvertimeMinutes =
    rawTeamEntries.length === 0
      ? []
      : hasExplicitTeamOt
      ? rawTeamEntries.map((p) => p.ot)
      : rawTeamEntries.map((_, i) => (i === 0 ? Math.min(1440, draftTotalOt) : 0));

  const overtimeScheduleMinutes = Math.max(
    0,
    Math.min(10000, Math.round(Number(draft.overtimeScheduleMinutes) || 0))
  );
  const overtimeMaintenanceMinutes = Math.max(
    0,
    Math.min(10000, Math.round(Number(draft.overtimeMaintenanceMinutes) || 0))
  );
  const overtimeMinutes = Math.min(
    10000,
    getTotalOvertimeMinutesFromRecord({
      overtimeMinutes: draftTotalOt,
      teamOvertimeMinutes: hasExplicitTeamOt ? cleanTeamOvertimeMinutes : undefined,
      overtimeScheduleMinutes,
      overtimeMaintenanceMinutes,
    })
  );
  const normalizedHoraExtra =
    overtimeMinutes > 0
      ? formatMinutesToHHMM(Math.min(5999, overtimeMinutes))
      : sanitizeString(draft.horaExtra || '', 5);

  const cleanBase = sanitizeString((draft.base || '').toUpperCase(), FIELD_LIMITS.baseMax);
  const cleanEmpresa = sanitizeString(draft.empresa || '', FIELD_LIMITS.empresaMax);
  const cleanMatricula = sanitizeString((draft.matricula || '').toUpperCase(), FIELD_LIMITS.matriculaMax);
  const cleanData = sanitizeString(draft.data || '', 10);
  const cleanEntrada = sanitizeString(draft.entradaReal || '', 5);
  const cleanSaida = sanitizeString(draft.saidaReal || '', 5);
  const totalManHoursMinutes = durationMinutes * cleanTeamNames.length;

  const cleanBillable: BillableStatus =
    draft.billable === 'SIM' || draft.billable === 'NAO' || draft.billable === 'N/A'
      ? draft.billable
      : 'SIM';
  const safeTask = (val: unknown): TaskStatus =>
    val === 'OK' || val === 'PEND' || val === 'N/A' ? val : 'N/A';
  const safeStage = (val: unknown): ServiceStage =>
    val === 'EM_ANDAMENTO' ||
    val === 'AGUARDANDO_PECA' ||
    val === 'PAUSADO' ||
    val === 'CONCLUIDO'
      ? val
      : 'CONCLUIDO';

  const normalizedDraft: HandoverDraft = {
    base: cleanBase,
    empresa: cleanEmpresa,
    matricula: cleanMatricula,
    data: cleanData,
    voo: sanitizeString((draft.voo || '').toUpperCase(), FIELD_LIMITS.vooMax),
    tipoAc: sanitizeString((draft.tipoAc || '').toUpperCase(), FIELD_LIMITS.tipoAcMax),
    origem: sanitizeString((draft.origem || '').toUpperCase(), FIELD_LIMITS.iataMax),
    destino: sanitizeString((draft.destino || '').toUpperCase(), FIELD_LIMITS.iataMax),
    posicao: sanitizeString((draft.posicao || '').toUpperCase(), FIELD_LIMITS.posicaoMax),
    combustivelKg: Math.max(0, Math.min(FIELD_LIMITS.combustivelMax, Number(draft.combustivelKg) || 0)),
    decolagem: sanitizeString(draft.decolagem || '', 10),
    tipoCheck: sanitizeString(draft.tipoCheck || '', FIELD_LIMITS.tipoCheckMax),
    wo1: sanitizeString(draft.wo1 || '', FIELD_LIMITS.woMax),
    wo1Obs: sanitizeString(draft.wo1Obs || '', FIELD_LIMITS.woObsMax),
    wo2: sanitizeString(draft.wo2 || '', FIELD_LIMITS.woMax),
    wo2Obs: sanitizeString(draft.wo2Obs || '', FIELD_LIMITS.woObsMax),
    wo3: sanitizeString(draft.wo3 || '', FIELD_LIMITS.woMax),
    wo3Obs: sanitizeString(draft.wo3Obs || '', FIELD_LIMITS.woObsMax),
    wo4: sanitizeString(draft.wo4 || '', FIELD_LIMITS.woMax),
    wo4Obs: sanitizeString(draft.wo4Obs || '', FIELD_LIMITS.woObsMax),
    entradaReal: cleanEntrada,
    saidaReal: cleanSaida,
    releaseNum: sanitizeString(draft.releaseNum || '', FIELD_LIMITS.releaseMax),
    horaExtra: normalizedHoraExtra,
    referencias: sanitizeString(draft.referencias || '', FIELD_LIMITS.referenciasMax),
    taskParabrisas: safeTask(draft.taskParabrisas),
    taskCalibragemRodas: safeTask(draft.taskCalibragemRodas),
    taskOleoIdg: safeTask(draft.taskOleoIdg),
    taskOleoMotores: safeTask(draft.taskOleoMotores),
    taskOleoHidraulico: safeTask(draft.taskOleoHidraulico),
    taskOleoApu: safeTask(draft.taskOleoApu),
    taskOxigenio: safeTask(draft.taskOxigenio),
    taskDespreservacao: safeTask(draft.taskDespreservacao),
    materialEmbarcado: sanitizeString(draft.materialEmbarcado || '', FIELD_LIMITS.materialMax),
    outrosServicos: sanitizeString(draft.outrosServicos || '', FIELD_LIMITS.outrosMax),
    pendenciasProximoTurno: sanitizeString(draft.pendenciasProximoTurno || '', FIELD_LIMITS.pendenciasMax),
    serviceStage: safeStage(draft.serviceStage),
    whereStopped: sanitizeString(draft.whereStopped || '', FIELD_LIMITS.whereStoppedMax),
    nextResponsibleName: sanitizeString(draft.nextResponsibleName || '', FIELD_LIMITS.personNameMax),
    nextResponsibleCodImp: sanitizeString(draft.nextResponsibleCodImp || '', FIELD_LIMITS.codImpMax),
    teamNames: cleanTeamNames,
    teamCodes: cleanTeamCodes.map((c) => c || '-'),
    teamOvertimeMinutes: cleanTeamOvertimeMinutes,
    overtimeScheduleMinutes,
    overtimeMaintenanceMinutes,
    additionalServices: sanitizeString(draft.additionalServices || '', FIELD_LIMITS.additionalServicesMax),
    arrInfo: sanitizeString(draft.arrInfo || '', FIELD_LIMITS.arrDepInfoMax),
    depInfo: sanitizeString(draft.depInfo || '', FIELD_LIMITS.arrDepInfoMax),
    billable: cleanBillable,
    osReceived: Boolean(draft.osReceived),
    maskReceived: Boolean(draft.maskReceived),
    pcpObs: sanitizeString(draft.pcpObs || '', FIELD_LIMITS.pcpObsMax),
    reportSummaryOverride: sanitizeString(draft.reportSummaryOverride || '', FIELD_LIMITS.reportSummaryMax),
  };

  const generatedText = sanitizeString(
    generateHandoverText(normalizedDraft),
    FIELD_LIMITS.generatedTextMax
  );
  const safeFlags = Math.max(0, Math.min(50, Math.round(Number(auditFlagsCount) || 0)));

  return {
    ...normalizedDraft,
    durationMinutes,
    overtimeMinutes,
    totalManHoursMinutes,
    generatedText,
    auditFlagsCount: safeFlags,
    auditSummary: sanitizeString(auditSummary || '', FIELD_LIMITS.auditSummaryMax),
  };
}

function buildPublicSummaryFields(
  handoverId: string,
  createdByUid: string,
  payload: ReturnType<typeof buildValidatedPayload>,
  approvalStatus: ApprovalStatus
) {
  return {
    handoverId,
    createdByUid,
    base: payload.base,
    empresa: payload.empresa,
    matricula: payload.matricula,
    voo: payload.voo,
    data: payload.data,
    entradaReal: payload.entradaReal,
    saidaReal: payload.saidaReal,
    serviceStage: payload.serviceStage,
    whereStopped: payload.whereStopped,
    pendenciasProximoTurno: payload.pendenciasProximoTurno,
    nextResponsibleName: payload.nextResponsibleName,
    nextResponsibleCodImp: payload.nextResponsibleCodImp,
    teamNames: payload.teamNames,
    teamCodes: payload.teamCodes,
    generatedText: payload.generatedText,
    approvalStatus,
  };
}

export async function createHandover(
  draft: HandoverDraft,
  user: UserProfile | null,
  auditFlagsCount: number,
  auditSummary: string
): Promise<string> {
  const handoverId = generateDocId('ps');
  const handoverPath = `handovers/${handoverId}`;

  const payload = buildValidatedPayload(draft, auditFlagsCount, auditSummary);
  const authUser = auth.currentUser;
  const effectiveUid = authUser?.uid || user?.uid || '';
  const createdByUid = effectiveUid || 'public_form';
  const createdByName = user
    ? sanitizeString(user.displayName || authUser?.displayName || 'Técnico', FIELD_LIMITS.personNameMax) || 'Técnico'
    : sanitizeString(
        `${payload.teamNames[0]} (IMP ${payload.teamCodes[0] || '-'})`,
        FIELD_LIMITS.personNameMax
      ) || 'Formulário Público';

  try {
    await setDoc(doc(db, 'handovers', handoverId), {
      createdByUid,
      createdByName,
      ...payload,
      approvalStatus: 'PENDENTE' as ApprovalStatus,
      approvedByUid: '',
      approvedByName: '',
      approvalNote: '',
      approvedAtIso: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const baseMsg = error instanceof Error ? error.message : String(error);
    const diag = `stage=createDoc,id=${handoverId},uid=${user?.uid || ''},authUid=${authUser?.uid || ''},ev=${String(
      authUser?.emailVerified
    )},createdByUid=${createdByUid}`;
    handleFirestoreError(new Error(`${baseMsg} [${diag}]`), OperationType.CREATE, handoverPath);
  }

  try {
    await setDoc(doc(db, 'publicHandoverSummaries', handoverId), {
      ...buildPublicSummaryFields(handoverId, createdByUid, payload, 'PENDENTE'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal public summary sync
  }

  if (effectiveUid) {
    const logId = generateDocId('log');
    try {
      await setDoc(doc(db, 'auditLogs', logId), {
        handoverId,
        actorUid: effectiveUid,
        actorName:
          sanitizeString(user?.displayName || authUser?.displayName || 'Técnico', 100) ||
          'Técnico',
        action: 'CRIADO' as AuditAction,
        note: sanitizeString(
          `Passagem criada (${payload.matricula} · ${payload.empresa})`,
          500
        ),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal audit log write
    }
  }

  return handoverId;
}

function diagnoseHandoverRuleChecks(
  merged: Record<string, unknown>,
  existingData: Record<string, unknown>
): string[] {
  const issues: string[] = [];
  const optionalKeys = new Set<string>([
    'origemRegistro',
    'packageId',
    'idempotencyKey',
    'originalText',
    'importUncertainties',
  ]);
  const mergedKeys = Object.keys(merged);
  for (const k of HANDOVER_SCHEMA_KEYS) {
    if (!optionalKeys.has(k) && !(k in merged)) {
      issues.push(`missing:${k}`);
    }
  }
  for (const k of mergedKeys) {
    if (!HANDOVER_SCHEMA_KEYS.has(k)) {
      issues.push(`extra:${k}`);
    }
  }
  const checkStr = (field: string, min: number, max: number) => {
    const val = merged[field];
    if (typeof val !== 'string' || val.length < min || val.length > max) {
      issues.push(`badStr:${field}(${typeof val}:${typeof val === 'string' ? val.length : String(val)})`);
    }
  };
  const checkInt = (field: string, min: number, max: number) => {
    const val = merged[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      issues.push(`badInt:${field}=${String(val)}`);
    }
  };
  const checkEnum = (field: string, allowed: string[]) => {
    const val = merged[field];
    if (typeof val !== 'string' || !allowed.includes(val)) {
      issues.push(`badEnum:${field}=${String(val)}`);
    }
  };

  checkStr('createdByUid', 0, 128);
  checkStr('createdByName', 1, 100);
  checkStr('base', 2, 20);
  checkStr('empresa', 2, 80);
  if (typeof merged.matricula !== 'string' || !/^[A-Z0-9-]{2,20}$/.test(merged.matricula)) {
    issues.push(`bad:matricula(${String(merged.matricula)})`);
  }
  if (typeof merged.data !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(merged.data)) {
    issues.push(`bad:data(${String(merged.data)})`);
  }
  checkStr('voo', 0, 20);
  checkStr('tipoAc', 0, 30);
  checkStr('origem', 0, 10);
  checkStr('destino', 0, 10);
  checkStr('posicao', 0, 20);
  if (
    typeof merged.combustivelKg !== 'number' ||
    !Number.isFinite(merged.combustivelKg) ||
    merged.combustivelKg < 0 ||
    merged.combustivelKg > 500000
  ) {
    issues.push(`badNum:combustivelKg=${String(merged.combustivelKg)}`);
  }
  checkStr('decolagem', 0, 10);
  checkStr('tipoCheck', 0, 50);
  checkStr('wo1', 0, 30);
  checkStr('wo1Obs', 0, 250);
  checkStr('wo2', 0, 30);
  checkStr('wo2Obs', 0, 250);
  checkStr('wo3', 0, 30);
  checkStr('wo3Obs', 0, 250);
  checkStr('wo4', 0, 30);
  checkStr('wo4Obs', 0, 250);
  if (
    typeof merged.entradaReal !== 'string' ||
    !/^[0-9]{2}:[0-9]{2}$/.test(merged.entradaReal) ||
    typeof merged.saidaReal !== 'string' ||
    !/^[0-9]{2}:[0-9]{2}$/.test(merged.saidaReal)
  ) {
    issues.push('bad:time');
  }
  checkStr('releaseNum', 0, 40);
  checkStr('horaExtra', 0, 5);
  checkStr('referencias', 0, 500);

  for (const tf of [
    'taskParabrisas',
    'taskCalibragemRodas',
    'taskOleoIdg',
    'taskOleoMotores',
    'taskOleoHidraulico',
    'taskOleoApu',
    'taskOxigenio',
    'taskDespreservacao',
  ]) {
    checkEnum(tf, ['OK', 'PEND', 'N/A']);
  }
  checkStr('materialEmbarcado', 0, 300);
  checkStr('outrosServicos', 0, 1500);
  checkStr('pendenciasProximoTurno', 0, 1500);
  checkEnum('serviceStage', ['EM_ANDAMENTO', 'AGUARDANDO_PECA', 'PAUSADO', 'CONCLUIDO']);
  checkStr('whereStopped', 0, 500);
  checkStr('nextResponsibleName', 0, 100);
  checkStr('nextResponsibleCodImp', 0, 10);

  if (
    !Array.isArray(merged.teamNames) ||
    merged.teamNames.length < 1 ||
    merged.teamNames.length > 8 ||
    typeof merged.teamNames[0] !== 'string' ||
    merged.teamNames[0].length > 100
  ) {
    issues.push('bad:teamNames');
  }
  if (
    !Array.isArray(merged.teamCodes) ||
    merged.teamCodes.length < 1 ||
    merged.teamCodes.length > 8 ||
    typeof merged.teamCodes[0] !== 'string' ||
    merged.teamCodes[0].length > 10
  ) {
    issues.push('bad:teamCodes');
  }
  if (
    !Array.isArray(merged.teamOvertimeMinutes) ||
    merged.teamOvertimeMinutes.length < 1 ||
    merged.teamOvertimeMinutes.length > 8 ||
    typeof merged.teamOvertimeMinutes[0] !== 'number' ||
    !Number.isInteger(merged.teamOvertimeMinutes[0]) ||
    merged.teamOvertimeMinutes[0] < 0 ||
    merged.teamOvertimeMinutes[0] > 1440
  ) {
    issues.push(`bad:teamOt0=${String(Array.isArray(merged.teamOvertimeMinutes) ? merged.teamOvertimeMinutes[0] : merged.teamOvertimeMinutes)}`);
  }

  checkInt('overtimeScheduleMinutes', 0, 10000);
  checkInt('overtimeMaintenanceMinutes', 0, 10000);
  checkStr('additionalServices', 0, 300);
  checkStr('arrInfo', 0, 30);
  checkStr('depInfo', 0, 30);
  checkEnum('billable', ['SIM', 'NAO', 'N/A']);
  if (typeof merged.osReceived !== 'boolean') issues.push('badBool:osReceived');
  if (typeof merged.maskReceived !== 'boolean') issues.push('badBool:maskReceived');
  checkStr('pcpObs', 0, 500);
  checkStr('reportSummaryOverride', 0, 1500);
  checkInt('durationMinutes', 0, 1440);
  checkInt('overtimeMinutes', 0, 10000);
  checkInt('totalManHoursMinutes', 0, 20000);
  checkStr('generatedText', 0, 6000);
  checkEnum('approvalStatus', ['PENDENTE', 'APROVADO', 'REJEITADO']);
  checkStr('approvedByUid', 0, 128);
  checkStr('approvedByName', 0, 100);
  checkStr('approvalNote', 0, 500);
  checkStr('approvedAtIso', 0, 40);
  checkInt('auditFlagsCount', 0, 50);
  checkStr('auditSummary', 0, 600);

  if (!(existingData.createdAt instanceof Timestamp) && !merged.createdAt) {
    issues.push('bad:createdAt');
  }
  return issues;
}

export async function updateHandoverRecord(
  handoverId: string,
  draft: HandoverDraft,
  actor: UserProfile,
  auditFlagsCount: number,
  auditSummary: string,
  isAdminOverride: boolean
): Promise<void> {
  const path = `handovers/${handoverId}`;
  let stage = 'validatePayload';
  let diagInfo = '';
  try {
    const payload = buildValidatedPayload(draft, auditFlagsCount, auditSummary);
    const handoverRef = doc(db, 'handovers', handoverId);
    const summaryRef = doc(db, 'publicHandoverSummaries', handoverId);

    stage = 'getHandoverDoc';
    const handoverSnap = await getDoc(handoverRef);
    const summarySnap = await getDoc(summaryRef).catch(() => null);

    if (!handoverSnap.exists()) {
      throw new Error('Registro de passagem não encontrado no banco de dados.');
    }

    const existingData = handoverSnap.data() as Record<string, unknown>;
    const existingApproval: ApprovalStatus =
      existingData.approvalStatus === 'APROVADO' ||
      existingData.approvalStatus === 'REJEITADO' ||
      existingData.approvalStatus === 'PENDENTE'
        ? existingData.approvalStatus
        : 'PENDENTE';

    const hasValidCreatedByUid =
      typeof existingData.createdByUid === 'string' &&
      existingData.createdByUid.length > 0 &&
      existingData.createdByUid.length <= 128;
    const createdByUid = hasValidCreatedByUid ? (existingData.createdByUid as string) : actor.uid;

    const hasValidCreatedByName =
      typeof existingData.createdByName === 'string' &&
      existingData.createdByName.length >= 1 &&
      existingData.createdByName.length <= FIELD_LIMITS.personNameMax;
    const rawCreatedByName =
      typeof existingData.createdByName === 'string' ? existingData.createdByName : '';
    const fallbackCreatedByName =
      rawCreatedByName.trim().length >= 1
        ? sanitizeString(rawCreatedByName, FIELD_LIMITS.personNameMax)
        : sanitizeString(actor.displayName || actor.email || 'Técnico', FIELD_LIMITS.personNameMax) ||
          'Técnico';

    const currentApproval: ApprovalStatus = existingApproval;

    const approvalFields = {
      approvalStatus: currentApproval,
      approvedByUid:
        typeof existingData.approvedByUid === 'string'
          ? sanitizeString(existingData.approvedByUid, 128)
          : '',
      approvedByName:
        typeof existingData.approvedByName === 'string'
          ? sanitizeString(existingData.approvedByName, FIELD_LIMITS.personNameMax)
          : '',
      approvalNote:
        typeof existingData.approvalNote === 'string'
          ? sanitizeString(existingData.approvalNote, FIELD_LIMITS.approvalNoteMax)
          : '',
      approvedAtIso:
        typeof existingData.approvedAtIso === 'string'
          ? sanitizeString(existingData.approvedAtIso, 40)
          : '',
    };

    const updatePayload: Record<string, unknown> = {
      ...payload,
      ...approvalFields,
      updatedAt: serverTimestamp(),
    };
    if (!hasValidCreatedByUid) {
      updatePayload.createdByUid = createdByUid;
    }
    if (!hasValidCreatedByName) {
      updatePayload.createdByName = fallbackCreatedByName;
    }
    if (!(existingData.createdAt instanceof Timestamp)) {
      updatePayload.createdAt = serverTimestamp();
    }
    for (const key of Object.keys(existingData)) {
      if (!HANDOVER_SCHEMA_KEYS.has(key)) {
        updatePayload[key] = deleteField();
      }
    }

    const simulatedMerged: Record<string, unknown> = { ...existingData };
    for (const [k, v] of Object.entries(updatePayload)) {
      if (HANDOVER_SCHEMA_KEYS.has(k)) {
        simulatedMerged[k] = v;
      } else {
        delete simulatedMerged[k];
      }
    }
    const ruleIssues = diagnoseHandoverRuleChecks(simulatedMerged, existingData);
    const authUser = auth.currentUser;
    diagInfo = `stage=updateDoc,id=${handoverId},uid=${actor.uid},authUid=${authUser?.uid || ''},email=${actor.email || ''},authEmail=${authUser?.email || ''},ev=${String(
      authUser?.emailVerified
    )},admin=${isAdminOverride},existingUid=${String(
      existingData.createdByUid || ''
    )},existingKeys=${Object.keys(existingData).length},updateKeys=${Object.keys(updatePayload).length},createdAtTs=${
      existingData.createdAt instanceof Timestamp
    },issues=${ruleIssues.length ? ruleIssues.join(';') : 'none'}`;

    stage = 'updateHandoverDoc';
    await updateDoc(handoverRef, updatePayload);

    try {
      const summaryOwnerUid = createdByUid || actor.uid;
      if (summarySnap && summarySnap.exists()) {
        const existingSummary = summarySnap.data() as Record<string, unknown>;
        const existingSummaryUid =
          typeof existingSummary.createdByUid === 'string' &&
          existingSummary.createdByUid.length >= 1 &&
          existingSummary.createdByUid.length <= 128
            ? existingSummary.createdByUid
            : summaryOwnerUid;
        const summaryUpdate: Record<string, unknown> = {
          ...buildPublicSummaryFields(handoverId, existingSummaryUid, payload, currentApproval),
          updatedAt: serverTimestamp(),
        };
        if (existingSummary.handoverId === handoverId) {
          delete summaryUpdate.handoverId;
        }
        if (
          typeof existingSummary.createdByUid === 'string' &&
          existingSummary.createdByUid.length >= 1 &&
          existingSummary.createdByUid.length <= 128
        ) {
          delete summaryUpdate.createdByUid;
        }
        if (!(existingSummary.createdAt instanceof Timestamp)) {
          summaryUpdate.createdAt = serverTimestamp();
        }
        for (const key of Object.keys(existingSummary)) {
          if (!PUBLIC_SUMMARY_SCHEMA_KEYS.has(key)) {
            summaryUpdate[key] = deleteField();
          }
        }
        await updateDoc(summaryRef, summaryUpdate);
      } else if (currentApproval !== 'REJEITADO') {
        await setDoc(summaryRef, {
          ...buildPublicSummaryFields(handoverId, summaryOwnerUid, payload, currentApproval),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal public summary sync
    }

    try {
      const logId = generateDocId('log');
      const safeActorName =
        sanitizeString(actor.displayName || actor.email || 'Técnico', 100) || 'Técnico';
      await setDoc(doc(db, 'auditLogs', logId), {
        handoverId,
        actorUid: actor.uid,
        actorName: safeActorName,
        action: 'EDITADO' as AuditAction,
        note: sanitizeString(`Registro atualizado por ${safeActorName}`, 500),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal audit log write
    }
  } catch (error) {
    const baseMsg = error instanceof Error ? error.message : String(error);
    const enriched = new Error(`${baseMsg} [${diagInfo || `stage=${stage}`}]`);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function decideHandoverApproval(
  handoverId: string,
  decision: 'APROVADO' | 'REJEITADO',
  note: string,
  approver: UserProfile,
  auditFlagsCount: number,
  auditSummary: string
): Promise<void> {
  const path = `handovers/${handoverId}`;
  try {
    const handoverRef = doc(db, 'handovers', handoverId);
    const summaryRef = doc(db, 'publicHandoverSummaries', handoverId);
    const summarySnap = await getDoc(summaryRef);

    const safeApproverName =
      sanitizeString(approver.displayName || approver.email || 'Aprovador', 100) || 'Aprovador';
    const safeFlagsCount = Math.max(0, Math.min(50, Math.round(Number(auditFlagsCount) || 0)));

    const batch = writeBatch(db);
    batch.update(handoverRef, {
      approvalStatus: decision,
      approvedByUid: approver.uid,
      approvedByName: safeApproverName,
      approvalNote: sanitizeString(note, FIELD_LIMITS.approvalNoteMax),
      approvedAtIso: new Date().toISOString(),
      auditFlagsCount: safeFlagsCount,
      auditSummary: sanitizeString(auditSummary, FIELD_LIMITS.auditSummaryMax),
      updatedAt: serverTimestamp(),
    });

    if (summarySnap.exists()) {
      batch.update(summaryRef, {
        approvalStatus: decision,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    try {
      const logId = generateDocId('log');
      await setDoc(doc(db, 'auditLogs', logId), {
        handoverId,
        actorUid: approver.uid,
        actorName: safeApproverName,
        action: decision as AuditAction,
        note: sanitizeString(note || `Registro ${decision.toLowerCase()}`, 500),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal audit log write
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface HandoverReportControlsPatch {
  arrInfo: string;
  depInfo: string;
  billable: BillableStatus;
  osReceived: boolean;
  maskReceived: boolean;
  pcpObs: string;
  reportSummaryOverride: string;
  additionalServices: string;
  overtimeScheduleMinutes: number;
  overtimeMaintenanceMinutes: number;
}

export async function updateHandoverReportControls(
  handoverId: string,
  controls: HandoverReportControlsPatch,
  actor: UserProfile
): Promise<void> {
  const path = `handovers/${handoverId}`;
  try {
    const cleanBillable: BillableStatus =
      controls.billable === 'SIM' || controls.billable === 'NAO' || controls.billable === 'N/A'
        ? controls.billable
        : 'SIM';
    await updateDoc(doc(db, 'handovers', handoverId), {
      arrInfo: sanitizeString(controls.arrInfo, FIELD_LIMITS.arrDepInfoMax),
      depInfo: sanitizeString(controls.depInfo, FIELD_LIMITS.arrDepInfoMax),
      billable: cleanBillable,
      osReceived: Boolean(controls.osReceived),
      maskReceived: Boolean(controls.maskReceived),
      pcpObs: sanitizeString(controls.pcpObs, FIELD_LIMITS.pcpObsMax),
      reportSummaryOverride: sanitizeString(
        controls.reportSummaryOverride,
        FIELD_LIMITS.reportSummaryMax
      ),
      additionalServices: sanitizeString(
        controls.additionalServices,
        FIELD_LIMITS.additionalServicesMax
      ),
      overtimeScheduleMinutes: Math.max(
        0,
        Math.min(10000, Math.round(Number(controls.overtimeScheduleMinutes) || 0))
      ),
      overtimeMaintenanceMinutes: Math.max(
        0,
        Math.min(10000, Math.round(Number(controls.overtimeMaintenanceMinutes) || 0))
      ),
      updatedAt: serverTimestamp(),
    });

    try {
      const logId = generateDocId('log');
      await setDoc(doc(db, 'auditLogs', logId), {
        handoverId,
        actorUid: actor.uid,
        actorName: sanitizeString(actor.displayName || 'Aprovador', 100) || 'Aprovador',
        action: 'EDITADO' as AuditAction,
        note: sanitizeString('Controles PCP / Relatório Mensal atualizados', 500),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal audit log write
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteHandoverRecord(handoverId: string): Promise<void> {
  const path = `handovers/${handoverId}`;
  try {
    const summaryRef = doc(db, 'publicHandoverSummaries', handoverId);
    const summarySnap = await getDoc(summaryRef);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'handovers', handoverId));
    if (summarySnap.exists()) {
      batch.delete(summaryRef);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncMissingPublicSummaries(handovers: HandoverRecord[]): Promise<void> {
  const candidates = handovers.filter((h) => h.approvalStatus !== 'REJEITADO').slice(0, 40);
  if (candidates.length === 0) return;
  try {
    const existing = await fetchPublicHandoverSummaries(80);
    const existingIds = new Set(existing.map((s) => s.handoverId));
    const missing = candidates.filter((h) => !existingIds.has(h.id));
    if (missing.length === 0) return;

    const batch = writeBatch(db);
    for (const h of missing.slice(0, 40)) {
      batch.set(doc(db, 'publicHandoverSummaries', h.id), {
        handoverId: h.id,
        createdByUid: h.createdByUid,
        base: sanitizeString(h.base.toUpperCase(), FIELD_LIMITS.baseMax),
        empresa: sanitizeString(h.empresa, FIELD_LIMITS.empresaMax),
        matricula: sanitizeString(h.matricula.toUpperCase(), FIELD_LIMITS.matriculaMax),
        voo: sanitizeString(h.voo.toUpperCase(), FIELD_LIMITS.vooMax),
        data: h.data,
        entradaReal: h.entradaReal,
        saidaReal: h.saidaReal,
        serviceStage: h.serviceStage,
        whereStopped: sanitizeString(h.whereStopped, FIELD_LIMITS.whereStoppedMax),
        pendenciasProximoTurno: sanitizeString(h.pendenciasProximoTurno, FIELD_LIMITS.pendenciasMax),
        nextResponsibleName: sanitizeString(h.nextResponsibleName, FIELD_LIMITS.personNameMax),
        nextResponsibleCodImp: sanitizeString(h.nextResponsibleCodImp, FIELD_LIMITS.codImpMax),
        teamNames: h.teamNames.slice(0, 8),
        teamCodes: h.teamCodes.slice(0, 8),
        generatedText: sanitizeString(h.generatedText, FIELD_LIMITS.generatedTextMax),
        approvalStatus: h.approvalStatus,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-fatal background backfill
  }
}

export async function fetchAuditLogsForHandover(handoverId: string): Promise<AuditLog[]> {
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, path),
      where('handoverId', '==', handoverId),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as Omit<AuditLog, 'id'>), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllUsersForAdmin(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    const users = snap.docs.map((d) => d.data() as UserProfile);

    // Fetch isolated emails (permitted for admin)
    const enriched = await Promise.all(
      users.map(async (u) => {
        try {
          const privSnap = await getDoc(doc(db, 'users', u.uid, 'private', 'info'));
          const email = privSnap.exists() ? (privSnap.data() as { email?: string }).email : '';
          return { ...u, email };
        } catch {
          return u;
        }
      })
    );
    return enriched.sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateUserByAdmin(
  targetUid: string,
  updates: Partial<{ role: UserRole; active: boolean; codImp: string; base: string; displayName: string }>
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.displayName !== undefined) {
      payload.displayName = sanitizeString(updates.displayName, 100) || 'Técnico';
    }
    if (updates.role !== undefined) {
      payload.role = updates.role;
    }
    if (updates.active !== undefined) {
      payload.active = updates.active;
    }
    if (updates.codImp !== undefined) {
      payload.codImp = sanitizeString(updates.codImp, 10);
    }
    if (updates.base !== undefined) {
      payload.base = sanitizeString(updates.base.toUpperCase(), 20);
    }
    await updateDoc(doc(db, 'users', targetUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: { displayName: string; codImp: string; base: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: sanitizeString(updates.displayName, 100),
      codImp: sanitizeString(updates.codImp, 10),
      base: sanitizeString(updates.base.toUpperCase(), 20),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchPendingInvitesForAdmin(): Promise<PendingInvite[]> {
  const path = 'pendingInvites';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as Omit<PendingInvite, 'id'>), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPendingInvite(
  invite: { email: string; displayName: string; role: UserRole; codImp: string; base: string },
  adminUid: string
): Promise<void> {
  const id = generateDocId('inv');
  const path = `pendingInvites/${id}`;
  try {
    await setDoc(doc(db, 'pendingInvites', id), {
      email: sanitizeString(invite.email.toLowerCase(), 200),
      displayName: sanitizeString(invite.displayName, 100),
      role: invite.role,
      codImp: sanitizeString(invite.codImp, 10),
      base: sanitizeString(invite.base.toUpperCase(), 20),
      createdByUid: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deletePendingInvite(inviteId: string): Promise<void> {
  const path = `pendingInvites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'pendingInvites', inviteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function hashFnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function makeTimeSheetAdjustmentId(
  monthFilter: string,
  mechanicKey: string,
  rowId: string
): string {
  const normMonth = (monthFilter || 'ALL').replace(/[^a-zA-Z0-9_-]/g, '');
  const h1 = hashFnv1aHex(`${normMonth}::${mechanicKey}::${rowId}`);
  const h2 = hashFnv1aHex(`${rowId}::${mechanicKey}::${normMonth}`);
  return `ts_${normMonth}_${h1}${h2}`.slice(0, 120);
}

export async function fetchTimeSheetAdjustments(
  monthFilter: string
): Promise<TimeSheetAdjustment[]> {
  const path = 'timeSheetAdjustments';
  try {
    const cleanMonth = monthFilter.trim();
    const q = cleanMonth
      ? query(
          collection(db, path),
          where('monthFilter', '==', cleanMonth),
          limit(500)
        )
      : query(
          collection(db, path),
          where('monthFilter', '>=', ''),
          limit(500)
        );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      ...(d.data() as Omit<TimeSheetAdjustment, 'id'>),
      id: d.id,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export type TimeSheetAdjustmentUpsertInput = Omit<
  TimeSheetAdjustment,
  'createdByUid' | 'updatedByUid' | 'updatedByName' | 'createdAt' | 'updatedAt'
>;

export async function saveTimeSheetAdjustmentsBatch(
  upserts: TimeSheetAdjustmentUpsertInput[],
  deleteIds: string[],
  actor: UserProfile
): Promise<void> {
  if (upserts.length === 0 && deleteIds.length === 0) return;
  const path = 'timeSheetAdjustments';
  const safeActorName =
    sanitizeString(actor.displayName || actor.email || 'Aprovador', FIELD_LIMITS.personNameMax) ||
    'Aprovador';

  try {
    // Pre-fetch any docs we're updating so createdByUid & createdAt remain strictly immutable
    const existingSnapshots = await Promise.all(
      upserts.map((item) => getDoc(doc(db, path, item.id)))
    );

    const batch = writeBatch(db);

    upserts.forEach((item, idx) => {
      const ref = doc(db, path, item.id);
      const snap = existingSnapshots[idx];
      const existingData = snap.exists()
        ? (snap.data() as Record<string, unknown>)
        : null;

      const safeKind: TimeSheetAdjustmentKind =
        item.kind === 'SHEET_META' ||
        item.kind === 'ROW_EDIT' ||
        item.kind === 'MANUAL_ROW' ||
        item.kind === 'HIDDEN_ROW'
          ? item.kind
          : 'ROW_EDIT';

      const createdByUid =
        existingData && typeof existingData.createdByUid === 'string' && existingData.createdByUid
          ? existingData.createdByUid
          : actor.uid;

      const createdAt =
        existingData && existingData.createdAt instanceof Timestamp
          ? existingData.createdAt
          : serverTimestamp();

      batch.set(ref, {
        monthFilter: sanitizeString(item.monthFilter || 'ALL', 10) || 'ALL',
        mechanicKey: sanitizeString(item.mechanicKey, 160) || '-',
        rowId: sanitizeString(item.rowId, 128) || 'meta',
        kind: safeKind,
        isoDate: sanitizeString(item.isoDate || '', 10),
        prefix: sanitizeString((item.prefix || '').toUpperCase(), FIELD_LIMITS.matriculaMax),
        workOrder: sanitizeString((item.workOrder || '').toUpperCase(), FIELD_LIMITS.tsWorkOrderMax),
        empresa: sanitizeString(item.empresa || '', FIELD_LIMITS.empresaMax),
        base: sanitizeString((item.base || '').toUpperCase(), FIELD_LIMITS.baseMax),
        startTime: sanitizeString(item.startTime || '', 5),
        endTime: sanitizeString(item.endTime || '', 5),
        isTransit: Boolean(item.isTransit),
        overtimeMinutes: Math.max(0, Math.min(1440, Math.round(Number(item.overtimeMinutes) || 0))),
        regularMinutes: Math.max(0, Math.min(1440, Math.round(Number(item.regularMinutes) || 0))),
        tasks: sanitizeString(item.tasks || '', FIELD_LIMITS.tsTasksMax),
        remarks: sanitizeString(item.remarks || '', FIELD_LIMITS.tsRemarksMax),
        attendanceOverride: Math.max(
          -1,
          Math.min(366, Math.round(Number(item.attendanceOverride ?? -1)))
        ),
        employeeCodeOverride: sanitizeString(
          item.employeeCodeOverride || '',
          FIELD_LIMITS.tsEmployeeCodeMax
        ),
        mechanicNameOverride: sanitizeString(
          item.mechanicNameOverride || '',
          FIELD_LIMITS.personNameMax
        ),
        createdByUid,
        updatedByUid: actor.uid,
        updatedByName: safeActorName,
        createdAt,
        updatedAt: serverTimestamp(),
      });
    });

    for (const delId of deleteIds) {
      if (!delId) continue;
      batch.delete(doc(db, path, delId));
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function importQualiArchiveHandovers(params: {
  rawJson: string;
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  actor: UserProfile;
  existingPackageIds?: string[];
  dedupeCache?: QualiArchiveDedupeQueryCache;
}): Promise<
  | { ok: false; packageErrors: string[] }
  | { ok: true; receipt: QualiArchiveImportReceipt }
> {
  const authUser = auth.currentUser;
  const effectiveUid = authUser?.uid || params.actor.uid;
  const createdByName =
    sanitizeString(
      params.actor.displayName || authUser?.displayName || params.actor.email || 'PCP',
      FIELD_LIMITS.personNameMax
    ) || 'PCP';

  // Phase 1: Zero-read local parse & structural validation before touching Firestore
  const preParsed = validateAndPrepareQualiArchivePackage(params.rawJson, {
    existingHandovers: [],
    bases: params.bases,
    companies: params.companies,
    mechanics: params.mechanics,
    existingPackageIds: params.existingPackageIds,
  });

  if (!preParsed.isPackageValid) {
    return {
      ok: false,
      packageErrors: preParsed.packageErrors,
    };
  }

  const candidateItems = preParsed.items.filter(
    (item) => item.classification === 'NOVO' || item.classification === 'INCERTO'
  );

  // If no candidate items can possibly be inserted (e.g. packageId already known or all structural errors), skip DB reads
  let freshExisting: HandoverRecord[] = [];
  if (candidateItems.length > 0) {
    const candidateDates = candidateItems
      .map((item) => item.draft.data || '')
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.trim()));
    const candidateKeys = candidateItems
      .map((item) => item.idempotencyKey || '')
      .filter((k) => Boolean(k.trim()));

    freshExisting = await fetchTargetedHandoversForQualiArchivePackage({
      packageId: preParsed.packageId,
      candidateDates,
      candidateKeys,
      cache: params.dedupeCache,
    });
  }

  const parsed =
    candidateItems.length === 0
      ? preParsed
      : validateAndPrepareQualiArchivePackage(params.rawJson, {
          existingHandovers: freshExisting,
          bases: params.bases,
          companies: params.companies,
          mechanics: params.mechanics,
          existingPackageIds: params.existingPackageIds,
        });

  if (!parsed.isPackageValid) {
    return {
      ok: false,
      packageErrors: parsed.packageErrors,
    };
  }

  const cleanPackageId = sanitizeString(parsed.packageId, FIELD_LIMITS.packageIdMax);
  const combinedPool: HandoverRecord[] = [...freshExisting];

  const entries: QualiArchiveImportReceiptEntry[] = [];
  let createdCount = 0;
  let createdWithUncertaintiesCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let failedCount = 0;

  for (const item of parsed.items) {
    const workOrderSummary = extractOsNumbersFromHandover(item.draft);

    if (item.classification === 'ERRO') {
      errorCount += 1;
      entries.push({
        index: item.index,
        idempotencyKey: item.idempotencyKey,
        matricula: item.draft.matricula || '-',
        data: item.draft.data || '-',
        workOrder: workOrderSummary,
        classification: 'ERRO',
        outcome: 'IGNORADO_ERRO',
        detail: item.reasons.join(' | ') || 'Erro estrutural no item.',
      });
      continue;
    }

    if (item.classification === 'DUPLICADO') {
      duplicateCount += 1;
      entries.push({
        index: item.index,
        idempotencyKey: item.idempotencyKey,
        matricula: item.draft.matricula || '-',
        data: item.draft.data || '-',
        workOrder: workOrderSummary,
        classification: 'DUPLICADO',
        outcome: 'IGNORADO_DUPLICADO',
        detail: item.reasons[0] || 'Duplicado detectado.',
      });
      continue;
    }

    // Both NOVO and INCERTO are valid & non-duplicated -> re-check against live pool and create as PENDENTE
    const liveDup = checkDuplicateAgainstSources(
      item.idempotencyKey,
      item.draft,
      combinedPool,
      []
    );
    if (liveDup) {
      duplicateCount += 1;
      entries.push({
        index: item.index,
        idempotencyKey: item.idempotencyKey,
        matricula: item.draft.matricula || '-',
        data: item.draft.data || '-',
        workOrder: workOrderSummary,
        classification: 'DUPLICADO',
        outcome: 'IGNORADO_DUPLICADO',
        detail:
          liveDup.matchedBy === 'IDEMPOTENCY_KEY'
            ? `Duplicado por idempotencyKey no banco: ${liveDup.matchedTarget}`
            : `Duplicado por OS + data + matrícula no banco: ${liveDup.matchedTarget}`,
      });
      continue;
    }

    const handoverId = generateDocId('ps');
    try {
      const issues = analyzeHandoverIssues(item.draft, combinedPool);
      const auditSummary = summarizeAuditIssues(issues);
      const totalFlags = issues.length + item.uncertainties.length;
      const payload = buildQualiArchivePayload(item.draft, totalFlags, auditSummary);
      const cleanIdempotencyKey = sanitizeString(
        item.idempotencyKey,
        FIELD_LIMITS.idempotencyKeyMax
      );
      const cleanOriginalText = sanitizeString(
        item.originalText,
        FIELD_LIMITS.originalTextMax
      );
      const cleanUncertainties = item.uncertainties
        .map((u) => sanitizeString(u, 400))
        .filter(Boolean)
        .slice(0, 30);

      await setDoc(doc(db, 'handovers', handoverId), {
        createdByUid: effectiveUid,
        createdByName,
        ...payload,
        approvalStatus: 'PENDENTE' as ApprovalStatus,
        approvedByUid: '',
        approvedByName: '',
        approvalNote: '',
        approvedAtIso: '',
        origemRegistro: 'QUALIARCHIVE',
        packageId: cleanPackageId,
        idempotencyKey: cleanIdempotencyKey,
        originalText: cleanOriginalText,
        ...(cleanUncertainties.length > 0 ? { importUncertainties: cleanUncertainties } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await setDoc(doc(db, 'publicHandoverSummaries', handoverId), {
          ...buildPublicSummaryFields(handoverId, effectiveUid, payload, 'PENDENTE'),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal summary sync
      }

      try {
        const logId = generateDocId('log');
        await setDoc(doc(db, 'auditLogs', logId), {
          handoverId,
          actorUid: effectiveUid,
          actorName: createdByName,
          action: 'CRIADO' as AuditAction,
          note: sanitizeString(
            `Importado via pacote QualiArchive ${cleanPackageId}${
              cleanUncertainties.length > 0
                ? ` (${cleanUncertainties.length} incerteza(s) para validação PCP)`
                : ''
            }`,
            500
          ),
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal audit log write
      }

      const createdRecord = normalizeHandoverRecord(handoverId, {
        createdByUid: effectiveUid,
        createdByName,
        ...payload,
        approvalStatus: 'PENDENTE',
        approvedByUid: '',
        approvedByName: '',
        approvalNote: '',
        approvedAtIso: '',
        origemRegistro: 'QUALIARCHIVE',
        packageId: cleanPackageId,
        idempotencyKey: cleanIdempotencyKey,
        originalText: cleanOriginalText,
        ...(cleanUncertainties.length > 0 ? { importUncertainties: cleanUncertainties } : {}),
      });
      combinedPool.push(createdRecord);
      params.dedupeCache?.recordsById.set(handoverId, createdRecord);

      createdCount += 1;
      if (cleanUncertainties.length > 0) {
        createdWithUncertaintiesCount += 1;
      }
      entries.push({
        index: item.index,
        idempotencyKey: cleanIdempotencyKey,
        matricula: payload.matricula || '-',
        data: payload.data || '-',
        workOrder: extractOsNumbersFromHandover(payload),
        classification: item.classification,
        hadUncertainties: cleanUncertainties.length > 0,
        uncertainties: cleanUncertainties,
        outcome: 'CRIADO',
        handoverId,
        detail:
          cleanUncertainties.length > 0
            ? `Criado como PENDENTE com ${cleanUncertainties.length} incerteza(s) para validação do PCP`
            : 'Criado como PENDENTE',
      });
    } catch (err) {
      failedCount += 1;
      const errMsg = err instanceof Error ? err.message : String(err);
      entries.push({
        index: item.index,
        idempotencyKey: item.idempotencyKey,
        matricula: item.draft.matricula || '-',
        data: item.draft.data || '-',
        workOrder: workOrderSummary,
        classification: item.classification,
        hadUncertainties: item.uncertainties.length > 0,
        uncertainties: item.uncertainties,
        outcome: 'FALHA_GRAVACAO',
        detail: `Falha ao gravar no banco: ${errMsg}`,
      });
    }
  }

  return {
    ok: true,
    receipt: {
      packageId: cleanPackageId,
      schema: parsed.schema,
      importedAtIso: new Date().toISOString(),
      actorName: createdByName,
      actorEmail: params.actor.email || authUser?.email || undefined,
      totalInPackage: parsed.items.length,
      createdCount,
      createdWithUncertaintiesCount,
      duplicateCount,
      errorCount,
      failedCount,
      entries,
    },
  };
}

function getFirestoreTimestampMillis(value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  const maybe = value as { toMillis?: () => number; seconds?: number };
  if (typeof maybe.toMillis === 'function') {
    return maybe.toMillis();
  }
  if (typeof maybe.seconds === 'number') {
    return maybe.seconds * 1000;
  }
  return 0;
}

function formatPackageTimestampLabel(maxCreatedAtMs: number, records: HandoverRecord[]): string {
  if (maxCreatedAtMs > 0) {
    return new Date(maxCreatedAtMs).toLocaleString('pt-BR');
  }
  const firstDate = records.map((r) => r.data).find((d) => Boolean(d));
  return firstDate || 'Data não registrada';
}

export async function getLastQualiArchiveImportPreview(): Promise<QualiArchiveRollbackPreview | null> {
  const path = 'handovers';
  const col = collection(db, path);
  const statusIn = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']);

  let qaRecords: HandoverRecord[] = [];
  try {
    const recentQaSnap = await getDocs(
      query(
        col,
        statusIn,
        where('origemRegistro', '==', 'QUALIARCHIVE'),
        orderBy('createdAt', 'desc'),
        limit(60)
      )
    );
    qaRecords = recentQaSnap.docs
      .map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
      .filter((h) => Boolean(h.packageId && h.packageId.trim()));
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      try {
        const unorderedSnap = await getDocs(
          query(col, statusIn, where('origemRegistro', '==', 'QUALIARCHIVE'), limit(150))
        );
        qaRecords = unorderedSnap.docs
          .map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
          .filter((h) => Boolean(h.packageId && h.packageId.trim()));
      } catch {
        const fallback = await fetchHandoversForIdempotencyCheck(250);
        qaRecords = fallback.filter(
          (h) => h.origemRegistro === 'QUALIARCHIVE' && Boolean(h.packageId && h.packageId.trim())
        );
      }
    } else {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  if (qaRecords.length === 0) return null;

  const byPackage = new Map<string, { maxMs: number; records: HandoverRecord[] }>();
  for (const rec of qaRecords) {
    const pkgId = (rec.packageId || '').trim();
    const ms = getFirestoreTimestampMillis(rec.createdAt);
    const group = byPackage.get(pkgId);
    if (!group) {
      byPackage.set(pkgId, { maxMs: ms, records: [rec] });
    } else {
      group.records.push(rec);
      if (ms > group.maxMs) group.maxMs = ms;
    }
  }

  let latestPkgId = '';
  let latestMs = -1;
  let latestRecords: HandoverRecord[] = [];
  for (const [pkgId, info] of byPackage.entries()) {
    if (info.maxMs > latestMs) {
      latestMs = info.maxMs;
      latestPkgId = pkgId;
      latestRecords = info.records;
    }
  }

  if (!latestPkgId) return null;

  // Fetch all records belonging strictly to latestPkgId so counts stay exact even if > 60 items
  try {
    const pkgSnap = await getDocs(
      query(col, statusIn, where('packageId', '==', latestPkgId), limit(500))
    );
    const fullPkgRecords = pkgSnap.docs
      .map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
      .filter((h) => h.origemRegistro === 'QUALIARCHIVE' && (h.packageId || '').trim() === latestPkgId);
    if (fullPkgRecords.length > 0) {
      latestRecords = fullPkgRecords;
      latestMs = fullPkgRecords.reduce(
        (acc, rec) => Math.max(acc, getFirestoreTimestampMillis(rec.createdAt)),
        latestMs
      );
    }
  } catch {
    // Keep partial latestRecords if package query fails
  }

  const pendingCount = latestRecords.filter((r) => r.approvalStatus === 'PENDENTE').length;
  const preservedNonPendingCount = latestRecords.length - pendingCount;

  return {
    packageId: latestPkgId,
    importedAtIso: latestMs > 0 ? new Date(latestMs).toISOString() : '',
    importedAtLabel: formatPackageTimestampLabel(latestMs, latestRecords),
    pendingCount,
    preservedNonPendingCount,
    totalInPackage: latestRecords.length,
  };
}

export async function deleteLastQualiArchiveImport(params: {
  packageId: string;
  actor: UserProfile;
}): Promise<QualiArchiveRollbackReceipt> {
  const authUser = auth.currentUser;
  if (!authUser?.uid || (params.actor.role !== 'aprovador' && params.actor.role !== 'admin')) {
    throw new Error('Apenas usuários PCP (aprovador ou admin) logados podem apagar a última importação.');
  }

  const targetPackageId = params.packageId.trim();
  if (!targetPackageId) {
    throw new Error('packageId inválido para exclusão.');
  }

  const path = 'handovers';
  const col = collection(db, path);
  const statusIn = where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']);
  let packageRecords: HandoverRecord[] = [];
  try {
    const pkgSnap = await getDocs(
      query(col, statusIn, where('packageId', '==', targetPackageId), limit(500))
    );
    packageRecords = pkgSnap.docs
      .map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
      .filter((h) => h.origemRegistro === 'QUALIARCHIVE' && (h.packageId || '').trim() === targetPackageId);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'failed-precondition') {
      const all = await fetchHandoversForIdempotencyCheck(400);
      packageRecords = all.filter(
        (h) => h.origemRegistro === 'QUALIARCHIVE' && (h.packageId || '').trim() === targetPackageId
      );
    } else {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  const maxMs = packageRecords.reduce(
    (acc, rec) => Math.max(acc, getFirestoreTimestampMillis(rec.createdAt)),
    0
  );
  const importedAtLabel = formatPackageTimestampLabel(maxMs, packageRecords);

  const pendingTargets = packageRecords.filter(
    (h) =>
      h.origemRegistro === 'QUALIARCHIVE' &&
      (h.packageId || '').trim() === targetPackageId &&
      h.approvalStatus === 'PENDENTE'
  );
  const preservedNonPendingCount = packageRecords.length - pendingTargets.length;

  const CHUNK_SIZE = 400;
  const deletedIds: string[] = [];

  try {
    for (let i = 0; i < pendingTargets.length; i += CHUNK_SIZE) {
      const slice = pendingTargets.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const rec of slice) {
        batch.delete(doc(db, 'handovers', rec.id));
      }
      await batch.commit();
      deletedIds.push(...slice.map((r) => r.id));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `handovers (pacote ${targetPackageId})`);
  }

  try {
    for (let i = 0; i < deletedIds.length; i += CHUNK_SIZE) {
      const slice = deletedIds.slice(i, i + CHUNK_SIZE);
      const summaryBatch = writeBatch(db);
      for (const id of slice) {
        summaryBatch.delete(doc(db, 'publicHandoverSummaries', id));
      }
      await summaryBatch.commit();
    }
  } catch {
    // Non-fatal public summary cleanup
  }

  const actorName =
    sanitizeString(
      params.actor.displayName || authUser.displayName || params.actor.email || 'PCP',
      FIELD_LIMITS.personNameMax
    ) || 'PCP';

  return {
    packageId: targetPackageId,
    importedAtLabel,
    deletedAtIso: new Date().toISOString(),
    actorName,
    actorEmail: params.actor.email || authUser.email || undefined,
    deletedCount: deletedIds.length,
    preservedNonPendingCount,
    deletedIds,
  };
}

const QUALIARCHIVE_SYNC_STATE_DOC_ID = 'drive_default';

export function getDefaultQualiArchiveSyncState(): QualiArchiveSyncState {
  return {
    lastReadAtIso: '',
    lastScanStatus: 'NUNCA',
    lastError: '',
    baselineInitialized: false,
    baselineConfirmedCumulative: false,
    baselinePackageId: '',
    processedFileIds: [],
    totalPackagesImported: 0,
    totalPackagesDuplicated: 0,
    totalPackagesErrors: 0,
    totalNewRecords: 0,
    totalDuplicateRecords: 0,
    totalErrorRecords: 0,
    updatedAtIso: '',
    updatedByName: '',
  };
}

function toSafePackageDocId(driveFileId: string): string {
  const clean = (driveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 118);
  return `drv_${clean || 'unknown'}`;
}

export async function fetchQualiArchiveSyncState(): Promise<QualiArchiveSyncState> {
  try {
    const snap = await getDoc(doc(db, 'qualiArchiveSyncState', QUALIARCHIVE_SYNC_STATE_DOC_ID));
    if (!snap.exists()) {
      return getDefaultQualiArchiveSyncState();
    }
    const d = snap.data() as Record<string, unknown>;
    return {
      lastReadAtIso: typeof d.lastReadAtIso === 'string' ? d.lastReadAtIso : '',
      lastScanStatus:
        d.lastScanStatus === 'OK' ||
        d.lastScanStatus === 'ERRO' ||
        d.lastScanStatus === 'NAO_CONFIGURADO'
          ? d.lastScanStatus
          : 'NUNCA',
      lastError: typeof d.lastError === 'string' ? d.lastError : '',
      baselineInitialized: Boolean(d.baselineInitialized),
      baselineConfirmedCumulative: Boolean(d.baselineConfirmedCumulative),
      baselinePackageId: typeof d.baselinePackageId === 'string' ? d.baselinePackageId : '',
      processedFileIds: Array.isArray(d.processedFileIds)
        ? d.processedFileIds.filter((v): v is string => typeof v === 'string')
        : [],
      totalPackagesImported: Number(d.totalPackagesImported) || 0,
      totalPackagesDuplicated: Number(d.totalPackagesDuplicated) || 0,
      totalPackagesErrors: Number(d.totalPackagesErrors) || 0,
      totalNewRecords: Number(d.totalNewRecords) || 0,
      totalDuplicateRecords: Number(d.totalDuplicateRecords) || 0,
      totalErrorRecords: Number(d.totalErrorRecords) || 0,
      updatedAtIso: typeof d.updatedAtIso === 'string' ? d.updatedAtIso : '',
      updatedByName: typeof d.updatedByName === 'string' ? d.updatedByName : '',
    };
  } catch {
    return getDefaultQualiArchiveSyncState();
  }
}

export async function fetchQualiArchivePackages(
  maxDocs = 150
): Promise<QualiArchiveDrivePackageRecord[]> {
  try {
    const q = query(collection(db, 'qualiArchivePackages'), limit(maxDocs));
    const snap = await getDocs(q);
    const items: QualiArchiveDrivePackageRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      items.push({
        id: docSnap.id,
        driveFileId: typeof d.driveFileId === 'string' ? d.driveFileId : '',
        fileName: typeof d.fileName === 'string' ? d.fileName : '',
        driveModifiedTime: typeof d.driveModifiedTime === 'string' ? d.driveModifiedTime : '',
        packageId: typeof d.packageId === 'string' ? d.packageId : '',
        formatOrSchema: typeof d.formatOrSchema === 'string' ? d.formatOrSchema : '',
        generatedAt: typeof d.generatedAt === 'string' ? d.generatedAt : undefined,
        source: typeof d.source === 'string' ? d.source : undefined,
        recordCount: Number(d.recordCount) || 0,
        status:
          d.status === 'IMPORTADO' ||
          d.status === 'DUPLICADO_PACOTE' ||
          d.status === 'BASELINE_IGNORADO'
            ? d.status
            : 'ERRO',
        newCount: Number(d.newCount) || 0,
        uncertainCount: Number(d.uncertainCount) || 0,
        duplicateCount: Number(d.duplicateCount) || 0,
        errorCount: Number(d.errorCount) || 0,
        failedCount: Number(d.failedCount) || 0,
        processedAtIso: typeof d.processedAtIso === 'string' ? d.processedAtIso : '',
        actorName: typeof d.actorName === 'string' ? d.actorName : '',
        errorSummary: typeof d.errorSummary === 'string' ? d.errorSummary : undefined,
        errors: Array.isArray(d.errors)
          ? d.errors.filter((v): v is string => typeof v === 'string')
          : undefined,
        isBaseline: Boolean(d.isBaseline),
        receiptText: typeof d.receiptText === 'string' ? d.receiptText : undefined,
      });
    });
    items.sort((a, b) => (b.processedAtIso || '').localeCompare(a.processedAtIso || ''));
    return items;
  } catch {
    return [];
  }
}

export async function saveQualiArchiveSyncState(state: QualiArchiveSyncState): Promise<void> {
  const payload = {
    lastReadAtIso: sanitizeString(state.lastReadAtIso, 40),
    lastScanStatus: state.lastScanStatus,
    lastError: sanitizeString(state.lastError, 1500),
    baselineInitialized: Boolean(state.baselineInitialized),
    baselineConfirmedCumulative: Boolean(state.baselineConfirmedCumulative),
    baselinePackageId: sanitizeString(state.baselinePackageId, 128),
    processedFileIds: Array.from(new Set(state.processedFileIds))
      .map((s) => sanitizeString(s, 200))
      .filter(Boolean)
      .slice(-2000),
    totalPackagesImported: Math.max(0, Math.round(state.totalPackagesImported || 0)),
    totalPackagesDuplicated: Math.max(0, Math.round(state.totalPackagesDuplicated || 0)),
    totalPackagesErrors: Math.max(0, Math.round(state.totalPackagesErrors || 0)),
    totalNewRecords: Math.max(0, Math.round(state.totalNewRecords || 0)),
    totalDuplicateRecords: Math.max(0, Math.round(state.totalDuplicateRecords || 0)),
    totalErrorRecords: Math.max(0, Math.round(state.totalErrorRecords || 0)),
    updatedAtIso: sanitizeString(state.updatedAtIso, 40),
    updatedByName: sanitizeString(state.updatedByName, 100),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'qualiArchiveSyncState', QUALIARCHIVE_SYNC_STATE_DOC_ID), payload);
}

export async function saveQualiArchivePackageRecord(
  rec: QualiArchiveDrivePackageRecord
): Promise<void> {
  const docId = toSafePackageDocId(rec.driveFileId);
  const payload: Record<string, unknown> = {
    driveFileId: sanitizeString(rec.driveFileId, 200),
    fileName: sanitizeString(rec.fileName, 255),
    driveModifiedTime: sanitizeString(rec.driveModifiedTime, 40),
    packageId: sanitizeString(rec.packageId, 128),
    formatOrSchema: sanitizeString(rec.formatOrSchema, 64),
    recordCount: Math.max(0, Math.round(rec.recordCount || 0)),
    status: rec.status,
    newCount: Math.max(0, Math.round(rec.newCount || 0)),
    uncertainCount: Math.max(0, Math.round(rec.uncertainCount || 0)),
    duplicateCount: Math.max(0, Math.round(rec.duplicateCount || 0)),
    errorCount: Math.max(0, Math.round(rec.errorCount || 0)),
    failedCount: Math.max(0, Math.round(rec.failedCount || 0)),
    processedAtIso: sanitizeString(rec.processedAtIso, 40),
    actorName: sanitizeString(rec.actorName, 100),
    updatedAt: serverTimestamp(),
  };
  if (rec.generatedAt) payload.generatedAt = sanitizeString(rec.generatedAt, 40);
  if (rec.source) payload.source = sanitizeString(rec.source, 200);
  if (rec.errorSummary) payload.errorSummary = sanitizeString(rec.errorSummary, 1000);
  if (rec.errors && rec.errors.length > 0) {
    payload.errors = rec.errors.map((e) => sanitizeString(e, 500)).filter(Boolean).slice(0, 30);
  }
  if (rec.isBaseline !== undefined) payload.isBaseline = Boolean(rec.isBaseline);
  if (rec.receiptText) payload.receiptText = sanitizeString(rec.receiptText, 12000);

  await setDoc(doc(db, 'qualiArchivePackages', docId), payload);
}

function buildDrivePackageReceiptText(
  pkg: { fileName: string; packageId: string; processedAtIso: string; actorName: string },
  receipt: QualiArchiveImportReceipt
): string {
  const lines: string[] = [
    'RECIBO DE IMPORTAÇÃO AUTOMÁTICA (DRIVE) — QUALIARCHIVE',
    `Arquivo Drive: ${pkg.fileName}`,
    `Pacote ID: ${receipt.packageId}`,
    `Formato/Schema: ${receipt.schema}`,
    `Data/Hora (UTC): ${pkg.processedAtIso}`,
    `Responsável PCP: ${pkg.actorName}`,
    `Resumo: Total=${receipt.totalInPackage} | Novos(PENDENTE)=${receipt.createdCount} (c/ incertezas=${receipt.createdWithUncertaintiesCount}) | Duplicados=${receipt.duplicateCount} | Erros=${receipt.errorCount} | Falhas=${receipt.failedCount}`,
  ];
  for (const entry of receipt.entries.slice(0, 50)) {
    lines.push(
      `#${entry.index + 1} | ${entry.outcome} | Key=${entry.idempotencyKey || '-'} | ${entry.data} | ${entry.matricula} | OS=${entry.workOrder} | ${entry.detail}`
    );
  }
  return lines.join('\n');
}

function buildDrivePackageErrorText(
  fileName: string,
  driveFileId: string,
  processedAtIso: string,
  errors: string[]
): string {
  return [
    'ERRO DE PACOTE QUALIARCHIVE (DRIVE)',
    `Arquivo: ${fileName}`,
    `Drive File ID: ${driveFileId}`,
    `Data/Hora (UTC): ${processedAtIso}`,
    'Erros:',
    ...errors.map((e) => `- ${e}`),
  ].join('\n');
}

export async function runQualiArchiveDriveSync(params: {
  bases: BaseItem[];
  companies: CompanyItem[];
  mechanics: MechanicItem[];
  actor: UserProfile;
}): Promise<QualiArchiveSyncRunSummary> {
  const authUser = auth.currentUser;
  if (!authUser || (params.actor.role !== 'aprovador' && params.actor.role !== 'admin')) {
    throw new Error('Apenas usuários PCP (aprovador ou admin) logados podem executar a leitura do Drive.');
  }

  const actorName =
    sanitizeString(params.actor.displayName || authUser.displayName || params.actor.email || 'PCP', 100) ||
    'PCP';
  const executedAtIso = new Date().toISOString();

  const currentState = await fetchQualiArchiveSyncState();
  const existingPackageDocs = await fetchQualiArchivePackages(50);
  const processedSet = new Set<string>(currentState.processedFileIds);
  for (const d of existingPackageDocs) {
    if (d.driveFileId && d.status !== 'ERRO') {
      processedSet.add(d.driveFileId);
    }
  }

  const summary: QualiArchiveSyncRunSummary = {
    executedAtIso,
    driveFilesFound: 0,
    baselineInitializedNow: false,
    baselineConfirmedCumulative: currentState.baselineConfirmedCumulative,
    baselineSkippedCount: 0,
    packagesImported: 0,
    packagesDuplicated: 0,
    packagesErrored: 0,
    recordsCreated: 0,
    recordsCreatedWithUncertainties: 0,
    recordsDuplicated: 0,
    recordsErrored: 0,
    recordsFailed: 0,
    messages: [],
    packageResults: [],
  };

  let idToken = '';
  try {
    idToken = await authUser.getIdToken();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha ao obter token de autenticação.';
    await saveQualiArchiveSyncState({
      ...currentState,
      lastReadAtIso: executedAtIso,
      lastScanStatus: 'ERRO',
      lastError: msg,
      updatedAtIso: executedAtIso,
      updatedByName: actorName,
    });
    throw new Error(msg);
  }

  let responseData: {
    ok: boolean;
    configured?: boolean;
    error?: string;
    totalFilesInFolder?: number;
    packages?: QualiArchiveDrivePackagePayload[];
  };

  try {
    const res = await fetch('/api/qualiarchive/drive-packages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        knownProcessedFileIds: Array.from(processedSet),
      }),
    });
    responseData = (await res.json()) as typeof responseData;
    if (!res.ok || !responseData.ok) {
      const scanStatus = responseData.configured === false ? 'NAO_CONFIGURADO' : 'ERRO';
      const errMsg = responseData.error || `Erro HTTP ${res.status} ao consultar Google Drive.`;
      await saveQualiArchiveSyncState({
        ...currentState,
        lastReadAtIso: executedAtIso,
        lastScanStatus: scanStatus,
        lastError: errMsg,
        updatedAtIso: executedAtIso,
        updatedByName: actorName,
      });
      summary.messages.push(errMsg);
      return summary;
    }
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Falha de rede ao consultar o endpoint do Google Drive.';
    await saveQualiArchiveSyncState({
      ...currentState,
      lastReadAtIso: executedAtIso,
      lastScanStatus: 'ERRO',
      lastError: errMsg,
      updatedAtIso: executedAtIso,
      updatedByName: actorName,
    });
    summary.messages.push(errMsg);
    return summary;
  }

  const packages = Array.isArray(responseData.packages) ? responseData.packages : [];
  summary.driveFilesFound = responseData.totalFilesInFolder ?? packages.length;

  // Separate unreadable Drive files from readable payloads
  const unreadable = packages.filter((p) => Boolean(p.readError));
  const readable = packages.filter((p) => !p.readError);

  // Determine order & baseline on first run
  let nextBaselineInitialized = currentState.baselineInitialized;
  let nextBaselineConfirmedCumulative = currentState.baselineConfirmedCumulative;
  let nextBaselinePackageId = currentState.baselinePackageId;
  let toProcessQueue: QualiArchiveDrivePackagePayload[] = readable;

  if (!currentState.baselineInitialized && readable.length > 0) {
    const analysis = analyzeCumulativeQualiArchivePackages(
      readable.map((p) => ({
        fileId: p.fileId,
        fileName: p.name,
        modifiedTime: p.modifiedTime,
        rawJson: p.rawJson,
      }))
    );

    nextBaselineInitialized = true;
    nextBaselineConfirmedCumulative = analysis.isCumulativeConfirmed;
    nextBaselinePackageId = analysis.newestPackageId || '';
    summary.baselineInitializedNow = true;
    summary.baselineConfirmedCumulative = analysis.isCumulativeConfirmed;
    summary.messages.push(...analysis.details);

    if (analysis.isCumulativeConfirmed && analysis.newestFileId) {
      // Mark older valid files as baseline without importing them
      const baselineSet = new Set(analysis.baselineFileIds);
      for (const pkg of readable) {
        if (baselineSet.has(pkg.fileId)) {
          const meta = extractPackageKeysForCumulativeCheck(pkg.rawJson);
          const baseRec: QualiArchiveDrivePackageRecord = {
            id: toSafePackageDocId(pkg.fileId),
            driveFileId: pkg.fileId,
            fileName: pkg.name,
            driveModifiedTime: pkg.modifiedTime,
            packageId: meta.packageId || pkg.fileId,
            formatOrSchema: 'qualiarchive-passagem-v1',
            recordCount: meta.count,
            status: 'BASELINE_IGNORADO',
            newCount: 0,
            uncertainCount: 0,
            duplicateCount: 0,
            errorCount: 0,
            failedCount: 0,
            processedAtIso: executedAtIso,
            actorName,
            isBaseline: true,
            receiptText: `Baseline inicial (pacote cumulativo mais antigo contido em ${analysis.newestPackageId}). Nenhum registro criado.`,
          };
          await saveQualiArchivePackageRecord(baseRec);
          processedSet.add(pkg.fileId);
          summary.baselineSkippedCount += 1;
          summary.packageResults.push(baseRec);
        }
      }

      // Process only newest valid + any invalid files (so errors are logged)
      toProcessQueue = readable.filter((pkg) => !baselineSet.has(pkg.fileId));
    } else {
      // Not confirmed strictly cumulative -> process oldest to newest (dedupe prevents duplicates!)
      summary.messages.push(
        'Atenção: pacotes não confirmaram subconjunto cumulativo estrito; processando do mais antigo ao mais novo com deduplicação.'
      );
      toProcessQueue = [...readable].sort((a, b) =>
        (a.modifiedTime || '').localeCompare(b.modifiedTime || '')
      );
    }
  } else {
    // Subsequent runs: oldest -> newest
    toProcessQueue = [...readable].sort((a, b) =>
      (a.modifiedTime || '').localeCompare(b.modifiedTime || '')
    );
  }

  // Record unreadable Drive files as ERRO (without marking them processed so next run retries)
  for (const pkg of unreadable) {
    const errs = [pkg.readError || 'Falha ao ler arquivo do Google Drive.'];
    const errRec: QualiArchiveDrivePackageRecord = {
      id: toSafePackageDocId(pkg.fileId),
      driveFileId: pkg.fileId,
      fileName: pkg.name,
      driveModifiedTime: pkg.modifiedTime,
      packageId: '',
      formatOrSchema: '',
      recordCount: 0,
      status: 'ERRO',
      newCount: 0,
      uncertainCount: 0,
      duplicateCount: 0,
      errorCount: 1,
      failedCount: 0,
      processedAtIso: executedAtIso,
      actorName,
      errorSummary: errs[0],
      errors: errs,
      receiptText: buildDrivePackageErrorText(pkg.name, pkg.fileId, executedAtIso, errs),
    };
    await saveQualiArchivePackageRecord(errRec);
    summary.packagesErrored += 1;
    summary.recordsErrored += 1;
    summary.packageResults.push(errRec);
  }

  // Process each readable package using the exact same direct-import function + shared dedupe cache
  const dedupeCache = createQualiArchiveDedupeCache();
  for (const pkg of toProcessQueue) {
    const result = await importQualiArchiveHandovers({
      rawJson: pkg.rawJson,
      bases: params.bases,
      companies: params.companies,
      mechanics: params.mechanics,
      actor: params.actor,
      dedupeCache,
    });

    if (!result.ok) {
      const meta = extractPackageKeysForCumulativeCheck(pkg.rawJson);
      const errRec: QualiArchiveDrivePackageRecord = {
        id: toSafePackageDocId(pkg.fileId),
        driveFileId: pkg.fileId,
        fileName: pkg.name,
        driveModifiedTime: pkg.modifiedTime,
        packageId: meta.packageId || '',
        formatOrSchema: '',
        recordCount: meta.count || 0,
        status: 'ERRO',
        newCount: 0,
        uncertainCount: 0,
        duplicateCount: 0,
        errorCount: result.packageErrors.length,
        failedCount: 0,
        processedAtIso: executedAtIso,
        actorName,
        errorSummary: result.packageErrors.join(' | '),
        errors: result.packageErrors,
        receiptText: buildDrivePackageErrorText(
          pkg.name,
          pkg.fileId,
          executedAtIso,
          result.packageErrors
        ),
      };
      await saveQualiArchivePackageRecord(errRec);
      summary.packagesErrored += 1;
      summary.recordsErrored += result.packageErrors.length;
      summary.packageResults.push(errRec);
      continue;
    }

    const r = result.receipt;
    const isFullDuplicate = r.createdCount === 0 && r.duplicateCount > 0 && r.errorCount === 0 && r.failedCount === 0;
    const hasFailures = r.failedCount > 0;
    const status = hasFailures ? 'ERRO' : isFullDuplicate ? 'DUPLICADO_PACOTE' : 'IMPORTADO';

    const pkgRec: QualiArchiveDrivePackageRecord = {
      id: toSafePackageDocId(pkg.fileId),
      driveFileId: pkg.fileId,
      fileName: pkg.name,
      driveModifiedTime: pkg.modifiedTime,
      packageId: r.packageId,
      formatOrSchema: r.schema,
      recordCount: r.totalInPackage,
      status,
      newCount: r.createdCount,
      uncertainCount: r.createdWithUncertaintiesCount,
      duplicateCount: r.duplicateCount,
      errorCount: r.errorCount,
      failedCount: r.failedCount,
      processedAtIso: executedAtIso,
      actorName,
      receiptText: buildDrivePackageReceiptText(
        { fileName: pkg.name, packageId: r.packageId, processedAtIso: executedAtIso, actorName },
        r
      ),
      ...(hasFailures
        ? {
            errorSummary: `${r.failedCount} falha(s) ao gravar registros no banco.`,
            errors: r.entries
              .filter((e) => e.outcome === 'FALHA_GRAVACAO')
              .map((e) => e.detail)
              .slice(0, 30),
          }
        : {}),
    };

    await saveQualiArchivePackageRecord(pkgRec);

    if (!hasFailures) {
      processedSet.add(pkg.fileId);
    }

    if (status === 'IMPORTADO') summary.packagesImported += 1;
    else if (status === 'DUPLICADO_PACOTE') summary.packagesDuplicated += 1;
    else summary.packagesErrored += 1;

    summary.recordsCreated += r.createdCount;
    summary.recordsCreatedWithUncertainties += r.createdWithUncertaintiesCount;
    summary.recordsDuplicated += r.duplicateCount;
    summary.recordsErrored += r.errorCount;
    summary.recordsFailed += r.failedCount;
    summary.packageResults.push(pkgRec);
  }

  if (toProcessQueue.length === 0 && unreadable.length === 0) {
    summary.messages.push('Nenhum arquivo novo pendente na pasta do Google Drive.');
  }

  await saveQualiArchiveSyncState({
    lastReadAtIso: executedAtIso,
    lastScanStatus: summary.packagesErrored > 0 && summary.packagesImported === 0 && summary.packagesDuplicated === 0 ? 'ERRO' : 'OK',
    lastError:
      summary.packagesErrored > 0
        ? `${summary.packagesErrored} pacote(s) com erro na última leitura.`
        : '',
    baselineInitialized: nextBaselineInitialized,
    baselineConfirmedCumulative: nextBaselineConfirmedCumulative,
    baselinePackageId: nextBaselinePackageId,
    processedFileIds: Array.from(processedSet),
    totalPackagesImported: currentState.totalPackagesImported + summary.packagesImported,
    totalPackagesDuplicated: currentState.totalPackagesDuplicated + summary.packagesDuplicated,
    totalPackagesErrors: currentState.totalPackagesErrors + summary.packagesErrored,
    totalNewRecords: currentState.totalNewRecords + summary.recordsCreated,
    totalDuplicateRecords: currentState.totalDuplicateRecords + summary.recordsDuplicated,
    totalErrorRecords: currentState.totalErrorRecords + summary.recordsErrored + summary.recordsFailed,
    updatedAtIso: executedAtIso,
    updatedByName: actorName,
  });

  return summary;
}

