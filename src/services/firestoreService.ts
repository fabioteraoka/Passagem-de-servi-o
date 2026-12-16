import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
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
  ServiceStage,
  TaskStatus,
  UserProfile,
  UserRole,
} from '../types/handover';
import {
  computeDurationMinutes,
  formatMinutesToHHMM,
  generateHandoverText,
  getTeamOvertimeArray,
  getTotalOvertimeMinutesFromRecord,
  HandoverDraft,
  parseOvertimeMinutes,
  sanitizeString,
} from '../utils/handoverLogic';

function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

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
  };
}

export async function fetchAllHandovers(maxRows = 250): Promise<HandoverRecord[]> {
  const path = 'handovers';
  try {
    const q = query(
      collection(db, path),
      where('approvalStatus', 'in', ['PENDENTE', 'APROVADO', 'REJEITADO']),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => normalizeHandoverRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.data.localeCompare(a.data));
  } catch (error) {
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

export async function fetchPublicHandoverSummaries(
  maxRows = 300
): Promise<PublicHandoverSummary[]> {
  const path = 'publicHandoverSummaries';
  try {
    const q = query(
      collection(db, path),
      where('approvalStatus', 'in', ['PENDENTE', 'APROVADO']),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ ...(d.data() as Omit<PublicHandoverSummary, 'id'>), id: d.id }))
      .sort((a, b) => {
        const byDate = b.data.localeCompare(a.data);
        if (byDate !== 0) return byDate;
        return b.entradaReal.localeCompare(a.entradaReal);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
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
  const summaryPath = `publicHandoverSummaries/${handoverId}`;

  const payload = buildValidatedPayload(draft, auditFlagsCount, auditSummary);
  const createdByUid = user ? user.uid : 'public_form';
  const createdByName = user
    ? sanitizeString(user.displayName || 'Técnico', FIELD_LIMITS.personNameMax) || 'Técnico'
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
    handleFirestoreError(error, OperationType.CREATE, handoverPath);
  }

  try {
    await setDoc(doc(db, 'publicHandoverSummaries', handoverId), {
      ...buildPublicSummaryFields(handoverId, createdByUid, payload, 'PENDENTE'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, summaryPath);
  }

  if (user) {
    const logId = generateDocId('log');
    const logPath = `auditLogs/${logId}`;
    try {
      await setDoc(doc(db, 'auditLogs', logId), {
        handoverId,
        actorUid: user.uid,
        actorName: sanitizeString(user.displayName || 'Técnico', 100) || 'Técnico',
        action: 'CRIADO' as AuditAction,
        note: sanitizeString(
          `Passagem criada (${payload.matricula} · ${payload.empresa})`,
          500
        ),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, logPath);
    }
  }

  return handoverId;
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
  try {
    const payload = buildValidatedPayload(draft, auditFlagsCount, auditSummary);
    const handoverRef = doc(db, 'handovers', handoverId);
    const summaryRef = doc(db, 'publicHandoverSummaries', handoverId);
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

    if (!isAdminOverride && existingApproval === 'APROVADO') {
      throw new Error(
        'Esta passagem já foi aprovada pela gestão e não pode mais ser editada sem perfil de Administrador.'
      );
    }

    const createdByUid =
      typeof existingData.createdByUid === 'string' && existingData.createdByUid.length > 0
        ? existingData.createdByUid
        : actor.uid;
    const rawCreatedByName =
      typeof existingData.createdByName === 'string' ? existingData.createdByName : '';
    const createdByName =
      rawCreatedByName.trim().length >= 1 && rawCreatedByName.length <= FIELD_LIMITS.personNameMax
        ? rawCreatedByName
        : rawCreatedByName.trim().length >= 1
        ? sanitizeString(rawCreatedByName, FIELD_LIMITS.personNameMax)
        : sanitizeString(actor.displayName || actor.email || 'Técnico', FIELD_LIMITS.personNameMax) ||
          'Técnico';

    const currentApproval: ApprovalStatus = !isAdminOverride ? 'PENDENTE' : existingApproval;

    const approvalFields = !isAdminOverride
      ? {
          approvalStatus: 'PENDENTE' as ApprovalStatus,
          approvedByUid: '',
          approvedByName: '',
          approvalNote:
            typeof existingData.approvalNote === 'string'
              ? sanitizeString(existingData.approvalNote, FIELD_LIMITS.approvalNoteMax)
              : '',
          approvedAtIso: '',
        }
      : {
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

    const existingCreatedAt =
      existingData.createdAt instanceof Timestamp ? existingData.createdAt : serverTimestamp();

    await setDoc(handoverRef, {
      createdByUid,
      createdByName,
      ...payload,
      ...approvalFields,
      createdAt: existingCreatedAt,
      updatedAt: serverTimestamp(),
    });

    try {
      const summaryOwnerUid = createdByUid || actor.uid;
      if (summarySnap && summarySnap.exists()) {
        const existingSummary = summarySnap.data() as Record<string, unknown>;
        await setDoc(summaryRef, {
          ...buildPublicSummaryFields(
            handoverId,
            typeof existingSummary.createdByUid === 'string' && existingSummary.createdByUid
              ? existingSummary.createdByUid
              : summaryOwnerUid,
            payload,
            currentApproval
          ),
          createdAt:
            existingSummary.createdAt instanceof Timestamp
              ? existingSummary.createdAt
              : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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
    handleFirestoreError(error, OperationType.UPDATE, path);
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

    const logId = generateDocId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      handoverId,
      actorUid: approver.uid,
      actorName: safeApproverName,
      action: decision as AuditAction,
      note: sanitizeString(note || `Registro ${decision.toLowerCase()}`, 500),
      createdAt: serverTimestamp(),
    });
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
  const candidates = handovers.filter((h) => h.approvalStatus !== 'REJEITADO').slice(0, 150);
  if (candidates.length === 0) return;
  try {
    const existing = await fetchPublicHandoverSummaries(300);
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
