import { DEFAULT_CHECK_TYPES } from '../data/catalogDefaults';
import {
  BaseItem,
  BillableStatus,
  CompanyItem,
  FIELD_LIMITS,
  HandoverRecord,
  MechanicItem,
  QualiArchiveItemClassification,
  ServiceStage,
  TaskStatus,
} from '../types/handover';
import {
  computeDurationMinutes,
  formatMinutesToHHMM,
  HandoverDraft,
  parseHHMM,
  parseOvertimeMinutes,
  sanitizeString,
} from './handoverLogic';

export const QUALIARCHIVE_SCHEMA_VERSION = 'qualiarchive-passagem-v1';

export interface QualiArchivePreparedItem {
  index: number;
  idempotencyKey: string;
  originalText: string;
  classification: QualiArchiveItemClassification;
  wasUncertain: boolean;
  resolvedByPcp: boolean;
  draft: HandoverDraft;
  reasons: string[];
  uncertainFields: string[];
  duplicateInfo?: {
    matchedBy: 'IDEMPOTENCY_KEY' | 'OS_DATA_MATRICULA';
    matchedTarget: string;
  };
  confidence?: number;
}

export interface QualiArchivePackageParseResult {
  isPackageValid: boolean;
  schema: string;
  packageId: string;
  exportedAt?: string;
  packageErrors: string[];
  items: QualiArchivePreparedItem[];
  counts: {
    total: number;
    novo: number;
    duplicado: number;
    incerto: number;
    erro: number;
  };
}

function normalizeAscii(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function asTrimmedString(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

function normalizeIsoDate(raw: unknown): string {
  const s = asTrimmedString(raw);
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return s;
    }
    return '';
  }
  const brMatch = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (brMatch) {
    const d = Number(brMatch[1]);
    const m = Number(brMatch[2]);
    const y = Number(brMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function normalizeTimeHHMM(raw: unknown): string {
  const s = asTrimmedString(raw);
  if (!s) return '';
  const match = s.match(/^(\d{1,2})[:hH](\d{2})$/);
  if (!match) return '';
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeTaskStatus(raw: unknown): TaskStatus {
  const norm = normalizeAscii(asTrimmedString(raw));
  if (norm === 'OK' || norm === 'FEITO' || norm === 'SIM' || norm === 'DONE') return 'OK';
  if (norm === 'PEND' || norm === 'PENDENTE' || norm === 'PENDING') return 'PEND';
  return 'N/A';
}

function normalizeServiceStage(raw: unknown): ServiceStage {
  const norm = normalizeAscii(asTrimmedString(raw)).replace(/[\s-]+/g, '_');
  if (norm === 'EM_ANDAMENTO' || norm === 'ANDAMENTO' || norm === 'IN_PROGRESS') {
    return 'EM_ANDAMENTO';
  }
  if (norm === 'AGUARDANDO_PECA' || norm === 'AGUARDANDO_MATERIAL' || norm === 'WAITING_PARTS') {
    return 'AGUARDANDO_PECA';
  }
  if (norm === 'PAUSADO' || norm === 'PAUSA' || norm === 'PAUSED') {
    return 'PAUSADO';
  }
  return 'CONCLUIDO';
}

function normalizeBillable(raw: unknown): BillableStatus {
  const norm = normalizeAscii(asTrimmedString(raw));
  if (norm === 'NAO' || norm === 'NO' || norm === 'FALSE') return 'NAO';
  if (norm === 'N/A' || norm === 'NA') return 'N/A';
  return 'SIM';
}

function matchBaseInCatalog(rawBase: string, bases: BaseItem[]): BaseItem | null {
  const norm = normalizeAscii(rawBase);
  if (!norm) return null;
  const activeOrAll = [...bases].sort((a, b) => Number(b.active) - Number(a.active));
  return (
    activeOrAll.find((b) => normalizeAscii(b.code) === norm) ||
    activeOrAll.find((b) => normalizeAscii(b.name) === norm) ||
    activeOrAll.find((b) => normalizeAscii(b.name).includes(norm) && norm.length >= 3) ||
    null
  );
}

function matchCompanyInCatalog(
  rawCompany: string,
  companies: CompanyItem[]
): { match: CompanyItem | null; ambiguous: boolean } {
  const norm = normalizeAscii(rawCompany);
  if (!norm) return { match: null, ambiguous: false };
  const pool = [...companies].sort((a, b) => Number(b.active) - Number(a.active));

  const exact = pool.filter(
    (c) => normalizeAscii(c.name) === norm || normalizeAscii(c.code) === norm
  );
  if (exact.length === 1) return { match: exact[0], ambiguous: false };
  if (exact.length > 1) return { match: null, ambiguous: true };

  const partial = pool.filter((c) => {
    const cName = normalizeAscii(c.name);
    const cCode = normalizeAscii(c.code);
    return (
      (cName.length >= 3 && (cName.includes(norm) || norm.includes(cName))) ||
      (cCode.length >= 2 && norm === cCode)
    );
  });
  if (partial.length === 1) return { match: partial[0], ambiguous: false };
  if (partial.length > 1) return { match: null, ambiguous: true };

  return { match: null, ambiguous: false };
}

function matchMechanicInCatalog(
  rawName: string,
  rawCode: string,
  mechanics: MechanicItem[]
): { match: MechanicItem | null; ambiguous: boolean } {
  const normCode = normalizeAscii(rawCode).replace(/^IMP\s*/i, '').trim();
  const normName = normalizeAscii(rawName);
  const pool = [...mechanics].sort((a, b) => Number(b.active) - Number(a.active));

  if (normCode && normCode !== '-') {
    const byCode = pool.filter((m) => normalizeAscii(m.codImp) === normCode);
    if (byCode.length === 1) return { match: byCode[0], ambiguous: false };
    if (byCode.length > 1) return { match: null, ambiguous: true };
  }

  if (normName) {
    const exactName = pool.filter((m) => normalizeAscii(m.name) === normName);
    if (exactName.length === 1) return { match: exactName[0], ambiguous: false };
    if (exactName.length > 1) return { match: null, ambiguous: true };

    const tokens = normName.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      const tokenMatches = pool.filter((m) => {
        const mName = normalizeAscii(m.name);
        return tokens.every((t) => mName.includes(t));
      });
      if (tokenMatches.length === 1) return { match: tokenMatches[0], ambiguous: false };
      if (tokenMatches.length > 1) return { match: null, ambiguous: true };
    }
  }

  return { match: null, ambiguous: false };
}

function matchCheckType(rawCheck: string): string {
  const norm = normalizeAscii(rawCheck);
  if (!norm) return DEFAULT_CHECK_TYPES[0];
  const found = DEFAULT_CHECK_TYPES.find((c) => normalizeAscii(c) === norm);
  return found || sanitizeString(rawCheck, FIELD_LIMITS.tipoCheckMax);
}

export function extractWorkOrdersForDedupe(fields: {
  wo1?: string;
  wo2?: string;
  wo3?: string;
  wo4?: string;
  extraOs?: string;
}): string[] {
  const rawList = [fields.wo1, fields.wo2, fields.wo3, fields.wo4, fields.extraOs];
  const result = new Set<string>();
  for (const raw of rawList) {
    const clean = normalizeAscii(raw || '').replace(/\s+/g, '');
    if (!clean || clean === '-' || clean === 'ATENDIMENTO' || clean === 'N/A' || clean === 'NIL') {
      continue;
    }
    result.add(clean);
  }
  return Array.from(result);
}

export function buildCompositeDedupeKeys(fields: {
  wo1?: string;
  wo2?: string;
  wo3?: string;
  wo4?: string;
  extraOs?: string;
  data?: string;
  matricula?: string;
}): string[] {
  const cleanDate = (fields.data || '').trim();
  const cleanMat = normalizeAscii(fields.matricula || '').replace(/\s+/g, '');
  if (!cleanDate || !cleanMat) return [];
  const wos = extractWorkOrdersForDedupe(fields);
  return wos.map((os) => `${os}::${cleanDate}::${cleanMat}`);
}

export function validateDraftForImportCreation(draft: HandoverDraft): string[] {
  const errors: string[] = [];
  const base = sanitizeString((draft.base || '').toUpperCase(), FIELD_LIMITS.baseMax);
  const empresa = sanitizeString(draft.empresa || '', FIELD_LIMITS.empresaMax);
  const matricula = sanitizeString((draft.matricula || '').toUpperCase(), FIELD_LIMITS.matriculaMax);
  const data = sanitizeString(draft.data || '', 10);
  const entrada = sanitizeString(draft.entradaReal || '', 5);
  const saida = sanitizeString(draft.saidaReal || '', 5);
  const teamNames = (draft.teamNames || []).map((n) => n.trim()).filter(Boolean);

  if (base.length < 2) {
    errors.push('Base operacional ausente ou inválida (mínimo 2 caracteres).');
  }
  if (empresa.length < 2) {
    errors.push('Empresa / companhia aérea ausente ou inválida.');
  }
  if (matricula.length < 2 || !FIELD_LIMITS.matriculaPattern.test(matricula)) {
    errors.push('Matrícula da aeronave inválida (use letras, números e hífen).');
  }
  if (!FIELD_LIMITS.datePattern.test(data) || !normalizeIsoDate(data)) {
    errors.push('Data inválida (esperado AAAA-MM-DD).');
  }
  if (parseHHMM(entrada) === null || parseHHMM(saida) === null) {
    errors.push('Entrada real e/ou Saída real inválidas (esperado HH:MM).');
  }
  if (teamNames.length === 0) {
    errors.push('Equipe sem técnico selecionado.');
  }
  if (draft.combustivelKg < 0 || draft.combustivelKg > FIELD_LIMITS.combustivelMax) {
    errors.push('Combustível (kg) fora da faixa permitida.');
  }
  return errors;
}

export function checkDuplicateAgainstSources(
  idempotencyKey: string,
  draft: HandoverDraft,
  existingHandovers: HandoverRecord[],
  otherPackageItems: { index: number; idempotencyKey: string; draft: HandoverDraft }[] = [],
  extraOs?: string
): QualiArchivePreparedItem['duplicateInfo'] | undefined {
  const cleanKey = idempotencyKey.trim();
  if (cleanKey) {
    const dbKeyMatch = existingHandovers.find(
      (h) => (h.idempotencyKey || '').trim() === cleanKey
    );
    if (dbKeyMatch) {
      return {
        matchedBy: 'IDEMPOTENCY_KEY',
        matchedTarget: `Registro existente (${dbKeyMatch.matricula} · ${dbKeyMatch.data} · ID ${dbKeyMatch.id})`,
      };
    }

    const pkgKeyMatch = otherPackageItems.find(
      (other) => other.idempotencyKey.trim() === cleanKey
    );
    if (pkgKeyMatch) {
      return {
        matchedBy: 'IDEMPOTENCY_KEY',
        matchedTarget: `Item #${pkgKeyMatch.index + 1} do mesmo pacote`,
      };
    }
  }

  const candidateCompositeKeys = buildCompositeDedupeKeys({
    wo1: draft.wo1,
    wo2: draft.wo2,
    wo3: draft.wo3,
    wo4: draft.wo4,
    extraOs,
    data: draft.data,
    matricula: draft.matricula,
  });

  if (candidateCompositeKeys.length > 0) {
    const candidateSet = new Set(candidateCompositeKeys);

    for (const existing of existingHandovers) {
      if (existing.approvalStatus === 'REJEITADO') continue;
      const existingKeys = buildCompositeDedupeKeys(existing);
      const hit = existingKeys.find((k) => candidateSet.has(k));
      if (hit) {
        const [os] = hit.split('::');
        return {
          matchedBy: 'OS_DATA_MATRICULA',
          matchedTarget: `OS ${os} · ${existing.data} · ${existing.matricula} (ID ${existing.id})`,
        };
      }
    }

    for (const other of otherPackageItems) {
      const otherKeys = buildCompositeDedupeKeys(other.draft);
      const hit = otherKeys.find((k) => candidateSet.has(k));
      if (hit) {
        const [os] = hit.split('::');
        return {
          matchedBy: 'OS_DATA_MATRICULA',
          matchedTarget: `Item #${other.index + 1} do pacote (OS ${os} · ${other.draft.data} · ${other.draft.matricula})`,
        };
      }
    }
  }

  return undefined;
}

export function validateAndPrepareQualiArchivePackage(
  rawJson: string,
  context: {
    existingHandovers: HandoverRecord[];
    bases: BaseItem[];
    companies: CompanyItem[];
    mechanics: MechanicItem[];
  }
): QualiArchivePackageParseResult {
  const emptyResult = (
    packageErrors: string[],
    schema = '',
    packageId = '',
    exportedAt?: string
  ): QualiArchivePackageParseResult => ({
    isPackageValid: false,
    schema,
    packageId,
    exportedAt,
    packageErrors,
    items: [],
    counts: { total: 0, novo: 0, duplicado: 0, incerto: 0, erro: 0 },
  });

  const trimmed = (rawJson || '').trim();
  if (!trimmed) {
    return emptyResult(['Cole ou selecione um arquivo JSON do pacote QualiArchive.']);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro de sintaxe JSON';
    return emptyResult([`JSON inválido: ${msg}`]);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return emptyResult(['A raiz do JSON deve ser um objeto contendo schema, packageId e items.']);
  }

  const root = parsed as Record<string, unknown>;
  const schema = asTrimmedString(root.schema);
  const packageId = asTrimmedString(root.packageId);
  const exportedAt = asTrimmedString(root.exportedAt) || undefined;
  const rawItems = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.passagens)
    ? root.passagens
    : null;

  const packageErrors: string[] = [];
  if (schema !== QUALIARCHIVE_SCHEMA_VERSION) {
    packageErrors.push(
      `Campo "schema" inválido: esperado "${QUALIARCHIVE_SCHEMA_VERSION}", recebido "${schema || '(vazio)'}".`
    );
  }
  if (!packageId) {
    packageErrors.push('Campo obrigatório "packageId" ausente ou vazio.');
  } else if (packageId.length > FIELD_LIMITS.packageIdMax) {
    packageErrors.push(
      `Campo "packageId" excede o limite de ${FIELD_LIMITS.packageIdMax} caracteres.`
    );
  }
  if (!rawItems) {
    packageErrors.push('Campo obrigatório "items" deve ser um array.');
  } else if (rawItems.length === 0) {
    packageErrors.push('O array "items" do pacote está vazio. Nenhuma passagem para validar.');
  }

  if (packageErrors.length > 0 || !rawItems) {
    return emptyResult(packageErrors, schema, packageId, exportedAt);
  }

  const preparedItems: QualiArchivePreparedItem[] = [];
  const priorNonErrorItems: { index: number; idempotencyKey: string; draft: HandoverDraft }[] = [];

  rawItems.forEach((rawEntry, index) => {
    const baseDraft: HandoverDraft = {
      base: '',
      empresa: '',
      matricula: '',
      data: '',
      voo: '',
      tipoAc: '',
      origem: '',
      destino: '',
      posicao: '',
      combustivelKg: 0,
      decolagem: '',
      tipoCheck: DEFAULT_CHECK_TYPES[0],
      wo1: '',
      wo1Obs: '',
      wo2: '',
      wo2Obs: '',
      wo3: '',
      wo3Obs: '',
      wo4: '',
      wo4Obs: '',
      entradaReal: '',
      saidaReal: '',
      releaseNum: '',
      horaExtra: '00:00',
      referencias: '',
      taskParabrisas: 'N/A',
      taskCalibragemRodas: 'N/A',
      taskOleoIdg: 'N/A',
      taskOleoMotores: 'N/A',
      taskOleoHidraulico: 'N/A',
      taskOleoApu: 'N/A',
      taskOxigenio: 'N/A',
      taskDespreservacao: 'N/A',
      materialEmbarcado: '',
      outrosServicos: '',
      pendenciasProximoTurno: '',
      serviceStage: 'CONCLUIDO',
      whereStopped: '',
      nextResponsibleName: '',
      nextResponsibleCodImp: '',
      teamNames: [],
      teamCodes: [],
      teamOvertimeMinutes: [],
      overtimeScheduleMinutes: 0,
      overtimeMaintenanceMinutes: 0,
      additionalServices: '',
      arrInfo: '',
      depInfo: '',
      billable: 'SIM',
      osReceived: false,
      maskReceived: false,
      pcpObs: '',
      reportSummaryOverride: '',
    };

    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      preparedItems.push({
        index,
        idempotencyKey: '',
        originalText: '',
        classification: 'ERRO',
        wasUncertain: false,
        resolvedByPcp: false,
        draft: baseDraft,
        reasons: ['Item não é um objeto JSON válido.'],
        uncertainFields: [],
      });
      return;
    }

    const item = rawEntry as Record<string, unknown>;
    const payloadObj =
      item.fields && typeof item.fields === 'object' && !Array.isArray(item.fields)
        ? (item.fields as Record<string, unknown>)
        : item.passagem && typeof item.passagem === 'object' && !Array.isArray(item.passagem)
        ? (item.passagem as Record<string, unknown>)
        : item;

    const getField = (...keys: string[]): unknown => {
      for (const k of keys) {
        if (payloadObj[k] !== undefined && payloadObj[k] !== null) return payloadObj[k];
        if (item[k] !== undefined && item[k] !== null) return item[k];
      }
      return undefined;
    };

    const idempotencyKey = asTrimmedString(
      getField('idempotencyKey', 'idempotency_key', 'chaveIdempotencia')
    );
    const originalText = asTrimmedString(
      getField('originalText', 'textoOriginal', 'rawText', 'texto_original', 'texto')
    );

    const errorReasons: string[] = [];
    const uncertainReasons: string[] = [];
    const uncertainFields = new Set<string>();

    if (!idempotencyKey) {
      errorReasons.push('Campo obrigatório "idempotencyKey" ausente ou vazio.');
    } else if (idempotencyKey.length > FIELD_LIMITS.idempotencyKeyMax) {
      errorReasons.push(
        `Campo "idempotencyKey" excede ${FIELD_LIMITS.idempotencyKeyMax} caracteres.`
      );
    }

    if (!originalText) {
      errorReasons.push('Campo obrigatório "originalText" (texto original) ausente ou vazio.');
    } else if (originalText.length > FIELD_LIMITS.originalTextMax) {
      errorReasons.push(
        `Campo "originalText" excede ${FIELD_LIMITS.originalTextMax} caracteres.`
      );
    }

    const explicitStatus = normalizeAscii(asTrimmedString(item.status || item.classification));
    const explicitError = asTrimmedString(item.error || item.errorMessage || item.motivoErro);
    if (explicitStatus === 'ERRO' || explicitStatus === 'ERROR' || explicitError) {
      errorReasons.push(explicitError || 'Item marcado com erro pelo pacote QualiArchive.');
    }

    const rawBase = asTrimmedString(getField('base', 'aeroporto'));
    const rawEmpresa = asTrimmedString(getField('empresa', 'companhia', 'company', 'airline'));
    const rawMatricula = asTrimmedString(getField('matricula', 'prefixo', 'aircraft', 'tail')).toUpperCase();
    const rawData = asTrimmedString(getField('data', 'date', 'dataTurno'));
    const cleanData = normalizeIsoDate(rawData);
    const rawEntrada = asTrimmedString(getField('entradaReal', 'entrada', 'startTime', 'inicio'));
    const cleanEntrada = normalizeTimeHHMM(rawEntrada);
    const rawSaida = asTrimmedString(getField('saidaReal', 'saida', 'endTime', 'fim'));
    const cleanSaida = normalizeTimeHHMM(rawSaida);

    const baseMatch = matchBaseInCatalog(rawBase, context.bases);
    const companyMatch = matchCompanyInCatalog(rawEmpresa, context.companies);

    // Work orders
    let wo1 = asTrimmedString(getField('wo1', 'os', 'workOrder', 'ordemServico'));
    let wo1Obs = asTrimmedString(getField('wo1Obs', 'osObs', 'workOrderObs'));
    let wo2 = asTrimmedString(getField('wo2'));
    let wo2Obs = asTrimmedString(getField('wo2Obs'));
    let wo3 = asTrimmedString(getField('wo3'));
    let wo3Obs = asTrimmedString(getField('wo3Obs'));
    let wo4 = asTrimmedString(getField('wo4'));
    let wo4Obs = asTrimmedString(getField('wo4Obs'));

    const wosArray = getField('wos', 'workOrders', 'ordensServico');
    if (Array.isArray(wosArray) && wosArray.length > 0) {
      const normalizedWos = wosArray.slice(0, 4).map((entry) => {
        if (typeof entry === 'string') {
          return { wo: entry.trim(), obs: '' };
        }
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          return {
            wo: asTrimmedString(obj.wo || obj.os || obj.number || obj.codigo),
            obs: asTrimmedString(obj.obs || obj.description || obj.descricao),
          };
        }
        return { wo: '', obs: '' };
      });
      if (!wo1 && normalizedWos[0]) {
        wo1 = normalizedWos[0].wo;
        wo1Obs = wo1Obs || normalizedWos[0].obs;
      }
      if (!wo2 && normalizedWos[1]) {
        wo2 = normalizedWos[1].wo;
        wo2Obs = wo2Obs || normalizedWos[1].obs;
      }
      if (!wo3 && normalizedWos[2]) {
        wo3 = normalizedWos[2].wo;
        wo3Obs = wo3Obs || normalizedWos[2].obs;
      }
      if (!wo4 && normalizedWos[3]) {
        wo4 = normalizedWos[3].wo;
        wo4Obs = wo4Obs || normalizedWos[3].obs;
      }
    }

    const extraOs = asTrimmedString(getField('os', 'workOrder', 'ordemServico'));

    // Mechanics matching against catalog (nomes somente do catálogo do sistema)
    const rawTeamNamesInput = Array.isArray(getField('teamNames'))
      ? (getField('teamNames') as unknown[]).map(asTrimmedString)
      : [];
    const rawTeamCodesInput = Array.isArray(getField('teamCodes'))
      ? (getField('teamCodes') as unknown[]).map(asTrimmedString)
      : [];
    const rawTeamOtInput = Array.isArray(getField('teamOvertimeMinutes'))
      ? (getField('teamOvertimeMinutes') as unknown[]).map((v) => Math.max(0, Math.round(Number(v) || 0)))
      : [];

    const rawTeamObjects = Array.isArray(getField('team', 'equipe', 'mechanics', 'mecanicos'))
      ? (getField('team', 'equipe', 'mechanics', 'mecanicos') as unknown[])
      : null;

    const candidateMembers: { name: string; code: string; ot: number }[] = [];
    if (rawTeamNamesInput.length > 0 || rawTeamCodesInput.length > 0) {
      const len = Math.max(rawTeamNamesInput.length, rawTeamCodesInput.length);
      for (let i = 0; i < len && i < 8; i++) {
        candidateMembers.push({
          name: rawTeamNamesInput[i] || '',
          code: rawTeamCodesInput[i] || '',
          ot: rawTeamOtInput[i] || 0,
        });
      }
    } else if (rawTeamObjects) {
      for (const entry of rawTeamObjects.slice(0, 8)) {
        if (typeof entry === 'string') {
          candidateMembers.push({ name: entry.trim(), code: '', ot: 0 });
        } else if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          candidateMembers.push({
            name: asTrimmedString(obj.name || obj.nome || obj.mechanicName),
            code: asTrimmedString(obj.codImp || obj.code || obj.codigo),
            ot: Math.max(0, Math.round(Number(obj.overtimeMinutes || obj.heMinutos) || 0)),
          });
        }
      }
    }

    const matchedTeamNames: string[] = [];
    const matchedTeamCodes: string[] = [];
    const matchedTeamOt: number[] = [];

    for (const member of candidateMembers) {
      if (!member.name && !member.code) continue;
      const mRes = matchMechanicInCatalog(member.name, member.code, context.mechanics);
      if (mRes.match) {
        if (!matchedTeamCodes.includes(mRes.match.codImp)) {
          matchedTeamNames.push(mRes.match.name);
          matchedTeamCodes.push(mRes.match.codImp);
          matchedTeamOt.push(member.ot);
        }
      } else {
        const label = [member.name, member.code ? `IMP ${member.code}` : '']
          .filter(Boolean)
          .join(' / ');
        uncertainReasons.push(
          mRes.ambiguous
            ? `Mecânico ambíguo no catálogo: "${label}".`
            : `Mecânico não encontrado no catálogo do sistema: "${label}".`
        );
        uncertainFields.add('equipe');
      }
    }

    if (matchedTeamNames.length === 0) {
      uncertainReasons.push('Equipe sem mecânico confirmado no catálogo do sistema.');
      uncertainFields.add('equipe');
    }

    // Explicit uncertainty flags from QualiArchive package
    const rawConfidence =
      typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? item.confidence
        : undefined;
    const isFlaggedUncertain =
      Boolean(item.uncertain) ||
      Boolean(item.isUncertain) ||
      Boolean(item.incerto) ||
      explicitStatus === 'INCERTO' ||
      explicitStatus === 'UNCERTAIN' ||
      (rawConfidence !== undefined && (rawConfidence <= 1 ? rawConfidence < 0.85 : rawConfidence < 85));

    const pkgUncertainFields = Array.isArray(item.uncertainFields)
      ? item.uncertainFields.map(asTrimmedString).filter(Boolean)
      : Array.isArray(item.camposIncertos)
      ? item.camposIncertos.map(asTrimmedString).filter(Boolean)
      : [];
    pkgUncertainFields.forEach((f) => uncertainFields.add(f));

    const pkgWarnings = [
      ...(Array.isArray(item.warnings) ? item.warnings : []),
      ...(Array.isArray(item.motivosIncerteza) ? item.motivosIncerteza : []),
      ...(Array.isArray(item.uncertainReasons) ? item.uncertainReasons : []),
    ]
      .map(asTrimmedString)
      .filter(Boolean);
    pkgWarnings.forEach((w) => uncertainReasons.push(w));

    if (isFlaggedUncertain && pkgWarnings.length === 0) {
      uncertainReasons.push(
        rawConfidence !== undefined
          ? `Pacote sinalizou baixa confiança (${rawConfidence <= 1 ? Math.round(rawConfidence * 100) : Math.round(rawConfidence)}%) para revisão do PCP.`
          : 'Item marcado como incerto pelo pacote QualiArchive.'
      );
    }

    // Catalog & field completeness checks
    if (!rawBase) {
      uncertainReasons.push('Base operacional não informada.');
      uncertainFields.add('base');
    } else if (!baseMatch) {
      uncertainReasons.push(`Base "${rawBase}" não encontrada no catálogo de bases.`);
      uncertainFields.add('base');
    }

    if (!rawEmpresa) {
      uncertainReasons.push('Empresa / companhia aérea não informada.');
      uncertainFields.add('empresa');
    } else if (companyMatch.ambiguous || !companyMatch.match) {
      uncertainReasons.push(
        companyMatch.ambiguous
          ? `Empresa "${rawEmpresa}" ambígua no catálogo.`
          : `Empresa "${rawEmpresa}" não localizada no catálogo.`
      );
      uncertainFields.add('empresa');
    }

    if (!rawMatricula || !FIELD_LIMITS.matriculaPattern.test(rawMatricula) || rawMatricula.length < 2) {
      if (isFlaggedUncertain || pkgUncertainFields.includes('matricula')) {
        uncertainReasons.push(
          rawMatricula
            ? `Matrícula "${rawMatricula}" precisa de ajuste pelo PCP.`
            : 'Matrícula da aeronave não identificada.'
        );
        uncertainFields.add('matricula');
      } else {
        errorReasons.push(
          rawMatricula
            ? `Matrícula inválida: "${rawMatricula}".`
            : 'Campo obrigatório "matricula" ausente.'
        );
      }
    }

    if (!cleanData) {
      if (isFlaggedUncertain || pkgUncertainFields.includes('data')) {
        uncertainReasons.push(
          rawData ? `Data "${rawData}" inválida ou incerta.` : 'Data do turno não identificada.'
        );
        uncertainFields.add('data');
      } else {
        errorReasons.push(
          rawData ? `Data inválida: "${rawData}" (use AAAA-MM-DD).` : 'Campo obrigatório "data" ausente.'
        );
      }
    }

    if (!cleanEntrada || !cleanSaida) {
      if (
        isFlaggedUncertain ||
        pkgUncertainFields.includes('entradaReal') ||
        pkgUncertainFields.includes('saidaReal')
      ) {
        uncertainReasons.push('Horário de entrada e/ou saída precisa de confirmação do PCP.');
        if (!cleanEntrada) uncertainFields.add('entradaReal');
        if (!cleanSaida) uncertainFields.add('saidaReal');
      } else {
        errorReasons.push('Entrada real e/ou Saída real ausentes ou inválidas (use HH:MM).');
      }
    }

    const rawCombustivel = Number(getField('combustivelKg', 'combustivel', 'fuelKg')) || 0;
    if (
      !Number.isFinite(rawCombustivel) ||
      rawCombustivel < 0 ||
      rawCombustivel > FIELD_LIMITS.combustivelMax
    ) {
      errorReasons.push(`Combustível (kg) fora dos limites (0 a ${FIELD_LIMITS.combustivelMax}).`);
    }

    const rawNextName = asTrimmedString(getField('nextResponsibleName', 'proximoResponsavel'));
    const rawNextCode = asTrimmedString(getField('nextResponsibleCodImp', 'proximoCodImp'));
    const nextMatch =
      rawNextName || rawNextCode
        ? matchMechanicInCatalog(rawNextName, rawNextCode, context.mechanics)
        : { match: null, ambiguous: false };

    const rawHoraExtra = asTrimmedString(getField('horaExtra', 'overtimeHHMM'));
    const parsedOtMin = parseOvertimeMinutes(rawHoraExtra);
    const totalTeamOt = matchedTeamOt.reduce((acc, v) => acc + v, 0);
    const effectiveHoraExtra =
      totalTeamOt > 0 ? formatMinutesToHHMM(totalTeamOt) : formatMinutesToHHMM(parsedOtMin);

    const draft: HandoverDraft = {
      base: baseMatch ? baseMatch.code : sanitizeString(rawBase.toUpperCase(), FIELD_LIMITS.baseMax),
      empresa: companyMatch.match
        ? companyMatch.match.name
        : sanitizeString(rawEmpresa, FIELD_LIMITS.empresaMax),
      matricula: sanitizeString(rawMatricula, FIELD_LIMITS.matriculaMax),
      data: cleanData,
      voo: sanitizeString(asTrimmedString(getField('voo', 'flight')).toUpperCase(), FIELD_LIMITS.vooMax),
      tipoAc: sanitizeString(
        asTrimmedString(getField('tipoAc', 'aircraftType', 'aeronave')).toUpperCase(),
        FIELD_LIMITS.tipoAcMax
      ),
      origem: sanitizeString(
        asTrimmedString(getField('origem', 'origin', 'origemVoo')).toUpperCase(),
        FIELD_LIMITS.iataMax
      ),
      destino: sanitizeString(
        asTrimmedString(getField('destino', 'destination')).toUpperCase(),
        FIELD_LIMITS.iataMax
      ),
      posicao: sanitizeString(
        asTrimmedString(getField('posicao', 'position', 'bay')).toUpperCase(),
        FIELD_LIMITS.posicaoMax
      ),
      combustivelKg: Math.max(0, Math.min(FIELD_LIMITS.combustivelMax, Math.round(rawCombustivel))),
      decolagem: sanitizeString(asTrimmedString(getField('decolagem', 'etd')), 10),
      tipoCheck: matchCheckType(asTrimmedString(getField('tipoCheck', 'check', 'checkType'))),
      wo1: sanitizeString(wo1, FIELD_LIMITS.woMax),
      wo1Obs: sanitizeString(wo1Obs, FIELD_LIMITS.woObsMax),
      wo2: sanitizeString(wo2, FIELD_LIMITS.woMax),
      wo2Obs: sanitizeString(wo2Obs, FIELD_LIMITS.woObsMax),
      wo3: sanitizeString(wo3, FIELD_LIMITS.woMax),
      wo3Obs: sanitizeString(wo3Obs, FIELD_LIMITS.woObsMax),
      wo4: sanitizeString(wo4, FIELD_LIMITS.woMax),
      wo4Obs: sanitizeString(wo4Obs, FIELD_LIMITS.woObsMax),
      entradaReal: cleanEntrada,
      saidaReal: cleanSaida,
      releaseNum: sanitizeString(asTrimmedString(getField('releaseNum', 'release')), FIELD_LIMITS.releaseMax),
      horaExtra: effectiveHoraExtra,
      referencias: sanitizeString(
        asTrimmedString(getField('referencias', 'references')),
        FIELD_LIMITS.referenciasMax
      ),
      taskParabrisas: normalizeTaskStatus(getField('taskParabrisas')),
      taskCalibragemRodas: normalizeTaskStatus(getField('taskCalibragemRodas')),
      taskOleoIdg: normalizeTaskStatus(getField('taskOleoIdg')),
      taskOleoMotores: normalizeTaskStatus(getField('taskOleoMotores')),
      taskOleoHidraulico: normalizeTaskStatus(getField('taskOleoHidraulico')),
      taskOleoApu: normalizeTaskStatus(getField('taskOleoApu')),
      taskOxigenio: normalizeTaskStatus(getField('taskOxigenio')),
      taskDespreservacao: normalizeTaskStatus(getField('taskDespreservacao')),
      materialEmbarcado: sanitizeString(
        asTrimmedString(getField('materialEmbarcado', 'material')),
        FIELD_LIMITS.materialMax
      ),
      outrosServicos: sanitizeString(
        asTrimmedString(getField('outrosServicos', 'servicosExecutados', 'services')),
        FIELD_LIMITS.outrosMax
      ),
      pendenciasProximoTurno: sanitizeString(
        asTrimmedString(getField('pendenciasProximoTurno', 'pendencias')),
        FIELD_LIMITS.pendenciasMax
      ),
      serviceStage: normalizeServiceStage(getField('serviceStage', 'situacao', 'stage')),
      whereStopped: sanitizeString(
        asTrimmedString(getField('whereStopped', 'ondeParou')),
        FIELD_LIMITS.whereStoppedMax
      ),
      nextResponsibleName: nextMatch.match
        ? nextMatch.match.name
        : '',
      nextResponsibleCodImp: nextMatch.match
        ? nextMatch.match.codImp
        : '',
      teamNames: matchedTeamNames,
      teamCodes: matchedTeamCodes,
      teamOvertimeMinutes: matchedTeamOt,
      overtimeScheduleMinutes: Math.max(
        0,
        Math.round(Number(getField('overtimeScheduleMinutes')) || 0)
      ),
      overtimeMaintenanceMinutes: Math.max(
        0,
        Math.round(Number(getField('overtimeMaintenanceMinutes')) || 0)
      ),
      additionalServices: sanitizeString(
        asTrimmedString(getField('additionalServices', 'servicosAdicionais')),
        FIELD_LIMITS.additionalServicesMax
      ),
      arrInfo: sanitizeString(asTrimmedString(getField('arrInfo')), FIELD_LIMITS.arrDepInfoMax),
      depInfo: sanitizeString(asTrimmedString(getField('depInfo')), FIELD_LIMITS.arrDepInfoMax),
      billable: normalizeBillable(getField('billable')),
      osReceived: Boolean(getField('osReceived')),
      maskReceived: Boolean(getField('maskReceived')),
      pcpObs: sanitizeString(asTrimmedString(getField('pcpObs')), FIELD_LIMITS.pcpObsMax),
      reportSummaryOverride: sanitizeString(
        asTrimmedString(getField('reportSummaryOverride')),
        FIELD_LIMITS.reportSummaryMax
      ),
    };

    // 1. Check Duplicates (always takes precedence over NOVO/INCERTO so reimporting = 0 creations)
    const duplicateInfo = checkDuplicateAgainstSources(
      idempotencyKey,
      draft,
      context.existingHandovers,
      priorNonErrorItems,
      extraOs
    );

    if (errorReasons.length > 0) {
      preparedItems.push({
        index,
        idempotencyKey,
        originalText,
        classification: 'ERRO',
        wasUncertain: false,
        resolvedByPcp: false,
        draft,
        reasons: errorReasons,
        uncertainFields: Array.from(uncertainFields),
        confidence: rawConfidence,
      });
      return;
    }

    if (duplicateInfo) {
      preparedItems.push({
        index,
        idempotencyKey,
        originalText,
        classification: 'DUPLICADO',
        wasUncertain: false,
        resolvedByPcp: false,
        draft,
        reasons: [
          duplicateInfo.matchedBy === 'IDEMPOTENCY_KEY'
            ? `Duplicado por idempotencyKey: ${duplicateInfo.matchedTarget}`
            : `Duplicado por OS + data + matrícula: ${duplicateInfo.matchedTarget}`,
        ],
        uncertainFields: Array.from(uncertainFields),
        duplicateInfo,
        confidence: rawConfidence,
      });
      return;
    }

    priorNonErrorItems.push({ index, idempotencyKey, draft });

    const dur = computeDurationMinutes(draft.entradaReal, draft.saidaReal);
    if (dur === 0 && cleanEntrada && cleanSaida && !uncertainReasons.length) {
      uncertainReasons.push('Entrada e Saída idênticas (duração 00:00). Confirme o horário.');
      uncertainFields.add('saidaReal');
    }

    if (uncertainReasons.length > 0) {
      preparedItems.push({
        index,
        idempotencyKey,
        originalText,
        classification: 'INCERTO',
        wasUncertain: true,
        resolvedByPcp: false,
        draft,
        reasons: Array.from(new Set(uncertainReasons)),
        uncertainFields: Array.from(uncertainFields),
        confidence: rawConfidence,
      });
      return;
    }

    preparedItems.push({
      index,
      idempotencyKey,
      originalText,
      classification: 'NOVO',
      wasUncertain: false,
      resolvedByPcp: false,
      draft,
      reasons: ['Pronto para importação como PENDENTE.'],
      uncertainFields: [],
      confidence: rawConfidence,
    });
  });

  const counts = {
    total: preparedItems.length,
    novo: preparedItems.filter((i) => i.classification === 'NOVO').length,
    duplicado: preparedItems.filter((i) => i.classification === 'DUPLICADO').length,
    incerto: preparedItems.filter((i) => i.classification === 'INCERTO').length,
    erro: preparedItems.filter((i) => i.classification === 'ERRO').length,
  };

  return {
    isPackageValid: true,
    schema,
    packageId,
    exportedAt,
    packageErrors: [],
    items: preparedItems,
    counts,
  };
}

export function revalidateEditedQualiArchiveItem(
  item: QualiArchivePreparedItem,
  editedDraft: HandoverDraft,
  existingHandovers: HandoverRecord[],
  allItems: QualiArchivePreparedItem[]
): {
  canPromoteToNovo: boolean;
  duplicateInfo?: QualiArchivePreparedItem['duplicateInfo'];
  validationErrors: string[];
} {
  const otherItems = allItems
    .filter((other) => other.index !== item.index && other.classification !== 'ERRO')
    .map((other) => ({
      index: other.index,
      idempotencyKey: other.idempotencyKey,
      draft: other.draft,
    }));

  const duplicateInfo = checkDuplicateAgainstSources(
    item.idempotencyKey,
    editedDraft,
    existingHandovers,
    otherItems
  );
  const validationErrors = validateDraftForImportCreation(editedDraft);

  return {
    canPromoteToNovo: !duplicateInfo && validationErrors.length === 0,
    duplicateInfo,
    validationErrors,
  };
}
