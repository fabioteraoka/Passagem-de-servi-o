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
  parseOvertimeMinutes,
  sanitizeString,
} from './handoverLogic';

export const QUALIARCHIVE_SCHEMA_VERSION = 'qualiarchive-passagem-v1';

export interface QualiArchivePreparedItem {
  index: number;
  idempotencyKey: string;
  originalText: string;
  classification: QualiArchiveItemClassification;
  hadUncertainties: boolean;
  uncertainties: string[];
  draft: HandoverDraft;
  reasons: string[];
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
    incerto: number;
    duplicado: number;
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

function matchCheckTypeWithoutGuess(rawCheck: string): string {
  const clean = asTrimmedString(rawCheck);
  if (!clean) return '';
  const norm = normalizeAscii(clean);
  const found = DEFAULT_CHECK_TYPES.find((c) => normalizeAscii(c) === norm);
  return found || sanitizeString(clean, FIELD_LIMITS.tipoCheckMax);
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
        matchedTarget: `Registro existente (${dbKeyMatch.matricula || 'sem matrícula'} · ${dbKeyMatch.data || 'sem data'} · ID ${dbKeyMatch.id})`,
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
    counts: { total: 0, novo: 0, incerto: 0, duplicado: 0, erro: 0 },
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
    packageErrors.push('O array "items" do pacote está vazio. Nenhuma passagem para importar.');
  }

  if (packageErrors.length > 0 || !rawItems) {
    return emptyResult(packageErrors, schema, packageId, exportedAt);
  }

  const preparedItems: QualiArchivePreparedItem[] = [];
  const priorNonErrorItems: { index: number; idempotencyKey: string; draft: HandoverDraft }[] = [];

  rawItems.forEach((rawEntry, index) => {
    const emptyDraft: HandoverDraft = {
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
      tipoCheck: '',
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
      horaExtra: '',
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
        hadUncertainties: false,
        uncertainties: [],
        draft: emptyDraft,
        reasons: ['Item não é um objeto JSON válido.'],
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

    // Structural errors (prevent creation and appear in receipt)
    if (!idempotencyKey) {
      errorReasons.push('Campo estrutural obrigatório "idempotencyKey" ausente ou vazio.');
    } else if (idempotencyKey.length > FIELD_LIMITS.idempotencyKeyMax) {
      errorReasons.push(
        `Campo "idempotencyKey" excede ${FIELD_LIMITS.idempotencyKeyMax} caracteres.`
      );
    }

    if (!originalText) {
      errorReasons.push('Campo estrutural obrigatório "originalText" ausente ou vazio.');
    } else if (originalText.length > FIELD_LIMITS.originalTextMax) {
      errorReasons.push(
        `Campo "originalText" excede ${FIELD_LIMITS.originalTextMax} caracteres.`
      );
    }

    const explicitStatus = normalizeAscii(asTrimmedString(item.status || item.classification));
    const explicitError = asTrimmedString(item.error || item.errorMessage || item.motivoErro);
    if (explicitStatus === 'ERRO' || explicitStatus === 'ERROR' || explicitError) {
      errorReasons.push(explicitError || 'Item marcado com erro estrutural pelo pacote QualiArchive.');
    }

    const rawCombustivelValue = getField('combustivelKg', 'combustivel', 'fuelKg');
    const rawCombustivel =
      rawCombustivelValue !== undefined && rawCombustivelValue !== ''
        ? Number(rawCombustivelValue)
        : 0;
    if (
      !Number.isFinite(rawCombustivel) ||
      rawCombustivel < 0 ||
      rawCombustivel > FIELD_LIMITS.combustivelMax
    ) {
      errorReasons.push(
        `Valor numérico inválido para "combustivelKg" (permitido 0 a ${FIELD_LIMITS.combustivelMax}).`
      );
    }

    // Parse operational fields without guessing unread values ("campo não lido vazio sem chute")
    const rawBase = asTrimmedString(getField('base', 'aeroporto'));
    const baseMatch = matchBaseInCatalog(rawBase, context.bases);
    const resolvedBase = baseMatch ? baseMatch.code : '';
    if (!rawBase) {
      uncertainReasons.push('Base operacional não lida (mantida vazia).');
    } else if (!baseMatch) {
      uncertainReasons.push(`Base lida "${rawBase}" não encontrada no catálogo (mantida vazia).`);
    }

    const rawEmpresa = asTrimmedString(getField('empresa', 'companhia', 'company', 'airline'));
    const companyMatch = matchCompanyInCatalog(rawEmpresa, context.companies);
    const resolvedEmpresa = companyMatch.match ? companyMatch.match.name : '';
    if (!rawEmpresa) {
      uncertainReasons.push('Empresa / companhia aérea não lida (mantida vazia).');
    } else if (companyMatch.ambiguous || !companyMatch.match) {
      uncertainReasons.push(
        companyMatch.ambiguous
          ? `Empresa "${rawEmpresa}" ambígua no catálogo (mantida vazia).`
          : `Empresa "${rawEmpresa}" não localizada no catálogo (mantida vazia).`
      );
    }

    const rawMatricula = asTrimmedString(getField('matricula', 'prefixo', 'aircraft', 'tail')).toUpperCase();
    const isValidMatricula =
      rawMatricula.length >= 2 &&
      rawMatricula.length <= FIELD_LIMITS.matriculaMax &&
      FIELD_LIMITS.matriculaPattern.test(rawMatricula);
    const resolvedMatricula = isValidMatricula ? rawMatricula : '';
    if (!rawMatricula) {
      uncertainReasons.push('Matrícula da aeronave não lida (mantida vazia).');
    } else if (!isValidMatricula) {
      uncertainReasons.push(`Matrícula "${rawMatricula}" não reconhecida no padrão (mantida vazia).`);
    }

    const rawData = asTrimmedString(getField('data', 'date', 'dataTurno'));
    const resolvedData = normalizeIsoDate(rawData);
    if (!rawData) {
      uncertainReasons.push('Data do turno não lida (mantida vazia).');
    } else if (!resolvedData) {
      uncertainReasons.push(`Data "${rawData}" não reconhecida no formato válido (mantida vazia).`);
    }

    const rawEntrada = asTrimmedString(getField('entradaReal', 'entrada', 'startTime', 'inicio'));
    const resolvedEntrada = normalizeTimeHHMM(rawEntrada);
    if (!rawEntrada) {
      uncertainReasons.push('Horário de entrada não lido (mantido vazio).');
    } else if (!resolvedEntrada) {
      uncertainReasons.push(`Entrada "${rawEntrada}" não reconhecida como HH:MM (mantida vazia).`);
    }

    const rawSaida = asTrimmedString(getField('saidaReal', 'saida', 'endTime', 'fim'));
    const resolvedSaida = normalizeTimeHHMM(rawSaida);
    if (!rawSaida) {
      uncertainReasons.push('Horário de saída não lido (mantido vazio).');
    } else if (!resolvedSaida) {
      uncertainReasons.push(`Saída "${rawSaida}" não reconhecida como HH:MM (mantida vazia).`);
    }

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

    // Mechanics matching against catalog ("nomes só no sistema" -> no unregistered name guessing)
    const rawTeamNamesInput = Array.isArray(getField('teamNames'))
      ? (getField('teamNames') as unknown[]).map(asTrimmedString)
      : [];
    const rawTeamCodesInput = Array.isArray(getField('teamCodes'))
      ? (getField('teamCodes') as unknown[]).map(asTrimmedString)
      : [];
    const rawTeamOtInput = Array.isArray(getField('teamOvertimeMinutes'))
      ? (getField('teamOvertimeMinutes') as unknown[]).map((v) =>
          Math.max(0, Math.round(Number(v) || 0))
        )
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
            ? `Mecânico ambíguo no catálogo: "${label}" (não preenchido).`
            : `Mecânico não encontrado no catálogo: "${label}" (não preenchido).`
        );
      }
    }

    if (matchedTeamNames.length === 0) {
      uncertainReasons.push('Equipe sem mecânico identificado no catálogo (mantida vazia).');
    }

    // Package-level uncertainty declarations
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
    if (pkgUncertainFields.length > 0) {
      uncertainReasons.push(`Campos sinalizados como incertos: ${pkgUncertainFields.join(', ')}.`);
    }

    const pkgWarnings = [
      ...(Array.isArray(item.warnings) ? item.warnings : []),
      ...(Array.isArray(item.motivosIncerteza) ? item.motivosIncerteza : []),
      ...(Array.isArray(item.uncertainReasons) ? item.uncertainReasons : []),
    ]
      .map(asTrimmedString)
      .filter(Boolean);
    pkgWarnings.forEach((w) => uncertainReasons.push(w));

    if (isFlaggedUncertain && pkgWarnings.length === 0 && pkgUncertainFields.length === 0) {
      uncertainReasons.push(
        rawConfidence !== undefined
          ? `Pacote sinalizou baixa confiança (${rawConfidence <= 1 ? Math.round(rawConfidence * 100) : Math.round(rawConfidence)}%) para verificação do PCP.`
          : 'Item sinalizado como incerto pelo pacote QualiArchive.'
      );
    }

    const rawNextName = asTrimmedString(getField('nextResponsibleName', 'proximoResponsavel'));
    const rawNextCode = asTrimmedString(getField('nextResponsibleCodImp', 'proximoCodImp'));
    const nextMatch =
      rawNextName || rawNextCode
        ? matchMechanicInCatalog(rawNextName, rawNextCode, context.mechanics)
        : { match: null, ambiguous: false };
    if ((rawNextName || rawNextCode) && !nextMatch.match) {
      uncertainReasons.push(
        `Responsável próximo turno não confirmado no catálogo: "${[rawNextName, rawNextCode].filter(Boolean).join(' / ')}" (mantido vazio).`
      );
    }

    const rawHoraExtra = asTrimmedString(getField('horaExtra', 'overtimeHHMM'));
    const totalTeamOt = matchedTeamOt.reduce((acc, v) => acc + v, 0);
    const effectiveHoraExtra =
      totalTeamOt > 0
        ? formatMinutesToHHMM(totalTeamOt)
        : rawHoraExtra
        ? formatMinutesToHHMM(parseOvertimeMinutes(rawHoraExtra))
        : '';

    const resolvedCheck = matchCheckTypeWithoutGuess(
      asTrimmedString(getField('tipoCheck', 'check', 'checkType'))
    );

    const draft: HandoverDraft = {
      base: resolvedBase,
      empresa: resolvedEmpresa,
      matricula: resolvedMatricula,
      data: resolvedData,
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
      tipoCheck: resolvedCheck,
      wo1: sanitizeString(wo1, FIELD_LIMITS.woMax),
      wo1Obs: sanitizeString(wo1Obs, FIELD_LIMITS.woObsMax),
      wo2: sanitizeString(wo2, FIELD_LIMITS.woMax),
      wo2Obs: sanitizeString(wo2Obs, FIELD_LIMITS.woObsMax),
      wo3: sanitizeString(wo3, FIELD_LIMITS.woMax),
      wo3Obs: sanitizeString(wo3Obs, FIELD_LIMITS.woObsMax),
      wo4: sanitizeString(wo4, FIELD_LIMITS.woMax),
      wo4Obs: sanitizeString(wo4Obs, FIELD_LIMITS.woObsMax),
      entradaReal: resolvedEntrada,
      saidaReal: resolvedSaida,
      releaseNum: sanitizeString(
        asTrimmedString(getField('releaseNum', 'release')),
        FIELD_LIMITS.releaseMax
      ),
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
      nextResponsibleName: nextMatch.match ? nextMatch.match.name : '',
      nextResponsibleCodImp: nextMatch.match ? nextMatch.match.codImp : '',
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

    if (errorReasons.length > 0) {
      preparedItems.push({
        index,
        idempotencyKey,
        originalText,
        classification: 'ERRO',
        hadUncertainties: false,
        uncertainties: [],
        draft,
        reasons: errorReasons,
        confidence: rawConfidence,
      });
      return;
    }

    const duplicateInfo = checkDuplicateAgainstSources(
      idempotencyKey,
      draft,
      context.existingHandovers,
      priorNonErrorItems,
      extraOs
    );

    if (duplicateInfo) {
      preparedItems.push({
        index,
        idempotencyKey,
        originalText,
        classification: 'DUPLICADO',
        hadUncertainties: false,
        uncertainties: [],
        draft,
        reasons: [
          duplicateInfo.matchedBy === 'IDEMPOTENCY_KEY'
            ? `Duplicado por idempotencyKey: ${duplicateInfo.matchedTarget}`
            : `Duplicado por OS + data + matrícula: ${duplicateInfo.matchedTarget}`,
        ],
        duplicateInfo,
        confidence: rawConfidence,
      });
      return;
    }

    priorNonErrorItems.push({ index, idempotencyKey, draft });

    const dur = computeDurationMinutes(draft.entradaReal, draft.saidaReal);
    if (dur === 0 && resolvedEntrada && resolvedSaida) {
      uncertainReasons.push('Entrada e Saída idênticas (duração 00:00).');
    }

    const dedupedUncertainties = Array.from(new Set(uncertainReasons))
      .map((u) => sanitizeString(u, 400))
      .filter(Boolean)
      .slice(0, 30);

    const hasUncertainties = dedupedUncertainties.length > 0;

    preparedItems.push({
      index,
      idempotencyKey,
      originalText,
      classification: hasUncertainties ? 'INCERTO' : 'NOVO',
      hadUncertainties: hasUncertainties,
      uncertainties: dedupedUncertainties,
      draft,
      reasons: hasUncertainties
        ? dedupedUncertainties
        : ['Importado diretamente como PENDENTE.'],
      confidence: rawConfidence,
    });
  });

  const counts = {
    total: preparedItems.length,
    novo: preparedItems.filter((i) => i.classification === 'NOVO').length,
    incerto: preparedItems.filter((i) => i.classification === 'INCERTO').length,
    duplicado: preparedItems.filter((i) => i.classification === 'DUPLICADO').length,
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
