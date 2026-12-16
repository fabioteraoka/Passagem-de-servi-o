import { DEFAULT_CHECK_TYPES } from '../data/catalogDefaults';
import {
  BaseItem,
  CompanyItem,
  FIELD_LIMITS,
  MechanicItem,
  ServiceStage,
  TaskStatus,
} from '../types/handover';
import {
  computeDurationMinutes,
  formatMinutesToHHMM,
  HandoverDraft,
  parseOvertimeMinutes,
} from './handoverLogic';

export interface MechanicMatchCandidate {
  id: string;
  rawLine: string;
  rawName: string;
  status: 'MATCHED' | 'AMBIGUOUS' | 'NOT_FOUND';
  matchedMechanic?: MechanicItem;
  candidates: MechanicItem[];
  overtimeHHMM?: string;
  timeRange?: { start: string; end: string };
}

export interface ParseAnalysisItem {
  id: string;
  severity: 'OK' | 'ATENCAO' | 'PENDENTE';
  title: string;
  detail: string;
}

export interface ParsedHandoverResult {
  draftPatch: Partial<HandoverDraft>;
  extractedSummary: { label: string; value: string }[];
  missingFields: string[];
  mechanicMatches: MechanicMatchCandidate[];
  analysisItems: ParseAnalysisItem[];
  pousoTime?: string;
}

const MONTH_NAME_MAP: Record<string, number> = {
  JAN: 1,
  JANEIRO: 1,
  JANUARY: 1,
  FEV: 2,
  FEB: 2,
  FEVEREIRO: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCO: 3,
  MARCH: 3,
  ABR: 4,
  APR: 4,
  ABRIL: 4,
  APRIL: 4,
  MAI: 5,
  MAY: 5,
  MAIO: 5,
  JUN: 6,
  JUNHO: 6,
  JUNE: 6,
  JUL: 7,
  JULHO: 7,
  JULY: 7,
  AGO: 8,
  AUG: 8,
  AGOSTO: 8,
  AUGUST: 8,
  SET: 9,
  SEP: 9,
  SETEMBRO: 9,
  SEPTEMBER: 9,
  OUT: 10,
  OCT: 10,
  OUTUBRO: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBRO: 11,
  NOVEMBER: 11,
  DEZ: 12,
  DEC: 12,
  DEZEMBRO: 12,
  DECEMBER: 12,
};

const CITY_BASE_ALIASES: { keyword: string; code: string }[] = [
  { keyword: 'GUARULHOS', code: 'GRU' },
  { keyword: 'VIRACOPOS', code: 'VCP' },
  { keyword: 'CAMPINAS', code: 'VCP' },
  { keyword: 'GALEAO', code: 'GIG' },
  { keyword: 'RIO DE JANEIRO', code: 'GIG' },
  { keyword: 'CONFINS', code: 'CNF' },
  { keyword: 'BELO HORIZONTE', code: 'CNF' },
  { keyword: 'CURITIBA', code: 'CWB' },
  { keyword: 'PORTO ALEGRE', code: 'POA' },
  { keyword: 'BRASILIA', code: 'BSB' },
  { keyword: 'MANAUS', code: 'MAO' },
  { keyword: 'RECIFE', code: 'REC' },
  { keyword: 'SALVADOR', code: 'SSA' },
  { keyword: 'FORTALEZA', code: 'FOR' },
  { keyword: 'NATAL', code: 'NAT' },
  { keyword: 'FLORIANOPOLIS', code: 'FLN' },
  { keyword: 'BELEM', code: 'BEL' },
  { keyword: 'VITORIA', code: 'VIX' },
  { keyword: 'GOIANIA', code: 'GYN' },
  { keyword: 'CUIABA', code: 'CGB' },
];

function normalizeAscii(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function isNilValue(val: string): boolean {
  const norm = normalizeAscii(val).replace(/[.\-_:;]/g, '').trim();
  return (
    !norm ||
    norm === 'NIL' ||
    norm === 'NILL' ||
    norm === 'NONE' ||
    norm === 'NA' ||
    norm === 'N/A' ||
    norm === 'NADA' ||
    norm === 'SEM' ||
    norm === 'NENHUM' ||
    norm === 'NENHUMA' ||
    norm === 'ZERO' ||
    norm === '0' ||
    /^X+$/.test(norm)
  );
}

function normalizeTimeToken(raw: string): string | null {
  const match = raw.trim().match(/^(\d{1,2})[:hH.](\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function validateYMD(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

function parseDateToIso(raw: string): { iso: string | null; invalidReason?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { iso: null };

  // 1. YYYY-MM-DD
  const isoMatch = trimmed.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const valid = validateYMD(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return valid
      ? { iso: valid }
      : { iso: null, invalidReason: `Data inválida no texto (${trimmed}).` };
  }

  // 2. DD/MM/YYYY or DD/MM/YY
  const brMatch = trimmed.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (brMatch) {
    let y = Number(brMatch[3]);
    if (y < 100) y += 2000;
    const valid = validateYMD(y, Number(brMatch[2]), Number(brMatch[1]));
    return valid
      ? { iso: valid }
      : { iso: null, invalidReason: `Data inválida no texto (${trimmed}).` };
  }

  // 3. DD MMM YYYY or DD de MMM de YYYY (e.g. "14 DEZ 2026")
  const norm = normalizeAscii(trimmed);
  const textMonthMatch = norm.match(
    /(\d{1,2})\s*(?:DE\s+)?([A-Z]{3,12})\s*(?:DE\s+)?(\d{2,4})/
  );
  if (textMonthMatch) {
    const day = Number(textMonthMatch[1]);
    const monthNum = MONTH_NAME_MAP[textMonthMatch[2]];
    let year = Number(textMonthMatch[3]);
    if (year < 100) year += 2000;
    if (monthNum) {
      const valid = validateYMD(year, monthNum, day);
      return valid
        ? { iso: valid }
        : { iso: null, invalidReason: `Data inválida no texto (${trimmed}).` };
    }
  }

  return { iso: null, invalidReason: `Formato de data não reconhecido (${trimmed}).` };
}

function extractLabeledValue(line: string, labelPattern: string): string | null {
  const norm = line
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const regex = new RegExp(`^\\s*(?:${labelPattern})(?:[\\s.:=\\-]+(.*)|$)`, 'i');
  const match = norm.match(regex);
  if (!match) return null;
  const rawAfter = match[1] ?? '';
  const offset = line.length - rawAfter.length;
  const originalTail = offset >= 0 && offset <= line.length ? line.slice(offset) : rawAfter;
  return originalTail.replace(/^[\s.:=\-]+/, '').trim();
}

function mapCheckType(rawCheck: string): { checkType: string; mappedNote?: string } {
  const norm = normalizeAscii(rawCheck);
  if (!norm) return { checkType: DEFAULT_CHECK_TYPES[0] };

  if (/\b(T1|T-1|T2|T-2|T3|TRANSIT)\b/.test(norm)) {
    return {
      checkType: 'Transit Check',
      mappedNote: norm !== 'TRANSIT CHECK' ? `${rawCheck.trim()} → Transit Check` : undefined,
    };
  }
  if (/\b(DAILY|DY|DIARIO)\b/.test(norm)) {
    return {
      checkType: 'Daily Check',
      mappedNote: norm !== 'DAILY CHECK' ? `${rawCheck.trim()} → Daily Check` : undefined,
    };
  }
  if (/\b(WEEKLY|WK)\b/.test(norm)) {
    return {
      checkType: 'Weekly Check',
      mappedNote: norm !== 'WEEKLY CHECK' ? `${rawCheck.trim()} → Weekly Check` : undefined,
    };
  }
  if (/\bA[-\s]?CHECK\b/.test(norm)) {
    return { checkType: 'A-Check' };
  }
  if (/\bAOG\b/.test(norm)) {
    return { checkType: 'AOG Support' };
  }
  if (/\b(TROUBLE|TS)\b/.test(norm)) {
    return { checkType: 'Troubleshooting' };
  }
  if (/\b(DESPRESERV|PRESERV)\b/.test(norm)) {
    return { checkType: 'Despreservação / Preservação' };
  }
  if (/\b(PINO\s*E\s*FONE|PINO\/FONE|HEADSET)\b/.test(norm)) {
    return { checkType: 'Pino e Fone' };
  }
  if (/\b(DDT|DEDETIZ|DESINSETIZ)\b/.test(norm)) {
    return { checkType: 'DDT (Dedetização)' };
  }
  if (/\b(CARPETE|LIMPEZA\s*INTERNA)\b/.test(norm)) {
    return { checkType: 'Limpeza Carpete / Interna' };
  }
  if (/\bLIFT\b/.test(norm)) {
    return { checkType: 'Lift c/ Operador' };
  }
  if (/\b(NON[-\s]?ROUTINE|DEFECT|DEFEITO)\b/.test(norm)) {
    return { checkType: 'Non-Routine / Defect' };
  }
  return { checkType: rawCheck.trim().slice(0, FIELD_LIMITS.tipoCheckMax) };
}

function matchCompanyFromText(
  explicitValue: string | null,
  lines: string[],
  companies: CompanyItem[]
): { name: string; source: 'EXPLICIT' | 'HEADER' | 'NONE' } {
  const activeCompanies = companies.filter((c) => c.active);
  const pool = activeCompanies.length > 0 ? activeCompanies : companies;

  const findInCandidate = (text: string): CompanyItem | undefined => {
    const cleanText = normalizeAscii(text)
      .replace(/IMPACTO\s*(AVIATION|MNT|MANUTENCAO)?/g, ' ')
      .trim();
    if (!cleanText) return undefined;

    const cleanCompact = cleanText.replace(/[^A-Z0-9]/g, '');

    for (const c of pool) {
      const cname = normalizeAscii(c.name);
      const cCompact = cname.replace(/[^A-Z0-9]/g, '');
      if (cleanText.includes(cname) || (cCompact.length >= 4 && cleanCompact.includes(cCompact))) {
        return c;
      }
    }

    for (const c of pool) {
      const tokens = normalizeAscii(c.name)
        .split(/\s+/)
        .filter(
          (t) =>
            t.length >= 4 &&
            ![
              'AIRLINES',
              'AIRLINE',
              'LINES',
              'LINHAS',
              'AEREAS',
              'TRANSPORTE',
              'CARGO',
              'EXPRESS',
              'AVIATION',
            ].includes(t)
        );
      if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(cleanText))) {
        return c;
      }
    }

    for (const c of pool) {
      const code = normalizeAscii(c.code);
      if (code.length >= 2 && new RegExp(`\\b${code}\\b`).test(cleanText)) {
        return c;
      }
    }

    return undefined;
  };

  if (explicitValue) {
    const found = findInCandidate(explicitValue);
    if (found) return { name: found.name, source: 'EXPLICIT' };
  }

  for (const line of lines.slice(0, 6)) {
    const found = findInCandidate(line);
    if (found) return { name: found.name, source: 'HEADER' };
  }

  return { name: '', source: 'NONE' };
}

function detectBaseFromHeaderOrCity(
  lines: string[],
  bases: BaseItem[]
): { code: string; sourceLabel?: string; isRegistered: boolean } | null {
  const activeBases = bases.filter((b) => b.active);
  const pool = activeBases.length > 0 ? activeBases : bases;
  const codeSet = new Set(pool.map((b) => b.code.toUpperCase()));

  for (const line of lines.slice(0, 8)) {
    const norm = normalizeAscii(line);
    if (!norm) continue;

    // 1. Explicit "MANUT <CITY/CODE>"
    const manutMatch = norm.match(/\bMANUT(?:ENCAO)?\s+([A-Z\s]{3,30})/);
    if (manutMatch) {
      const rest = manutMatch[1].trim();
      const firstTok = rest.split(/\s+/)[0];
      if (codeSet.has(firstTok)) {
        return { code: firstTok, sourceLabel: line.trim(), isRegistered: true };
      }
      for (const b of pool) {
        const bName = normalizeAscii(b.name);
        if (bName && rest.includes(bName.split('(')[0].trim())) {
          return { code: b.code, sourceLabel: line.trim(), isRegistered: true };
        }
      }
      for (const alias of CITY_BASE_ALIASES) {
        if (rest.includes(alias.keyword)) {
          return {
            code: alias.code,
            sourceLabel: line.trim(),
            isRegistered: codeSet.has(alias.code),
          };
        }
      }
    }

    // 2. City name directly in header lines
    for (const alias of CITY_BASE_ALIASES) {
      if (new RegExp(`\\b${alias.keyword}\\b`).test(norm)) {
        return {
          code: alias.code,
          sourceLabel: line.trim(),
          isRegistered: codeSet.has(alias.code),
        };
      }
    }
  }

  return null;
}

function matchMechanicLine(
  rawLine: string,
  valuePart: string,
  index: number,
  mechanics: MechanicItem[]
): MechanicMatchCandidate {
  const activePool = mechanics.filter((m) => m.active);
  const pool = activePool.length > 0 ? activePool : mechanics;

  let timeRange: { start: string; end: string } | undefined;
  const rangeMatch = valuePart.match(
    /(\d{1,2}[:hH.]\d{2})\s*(?:as|às|a|-|ate|até|\/)\s*(\d{1,2}[:hH.]\d{2})/i
  );
  if (rangeMatch) {
    const start = normalizeTimeToken(rangeMatch[1]);
    const end = normalizeTimeToken(rangeMatch[2]);
    if (start && end) {
      timeRange = { start, end };
    }
  }

  let overtimeHHMM: string | undefined;
  const heMatch = valuePart.match(/\bH\.?E\.?\s*[:=]?\s*(\d{1,2})(?:[:hH](\d{2}))?\b/i);
  if (heMatch) {
    const hours = Number(heMatch[1]);
    const mins = heMatch[2] ? Number(heMatch[2]) : 0;
    if (
      !Number.isNaN(hours) &&
      !Number.isNaN(mins) &&
      hours >= 0 &&
      hours <= 23 &&
      mins >= 0 &&
      mins <= 59
    ) {
      overtimeHHMM = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    }
  }

  let explicitCodImp: string | null = null;
  const impMatch = valuePart.match(/\bIMP\s*[:#-]?\s*(\d{1,6})\b/i);
  if (impMatch) {
    explicitCodImp = impMatch[1];
  } else {
    const parenNum = valuePart.match(/\((\d{2,5})\)/);
    if (parenNum) {
      explicitCodImp = parenNum[1];
    }
  }

  const cleanedName = normalizeAscii(valuePart)
    .replace(/\(?\d{1,2}[:H.]\d{2}\s*(?:AS|A|-|ATE|\/)\s*\d{1,2}[:H.]\d{2}\)?/g, ' ')
    .replace(/\+?\s*\bH\.?E\.?\s*[:=]?\s*\d{1,2}(?:[:H]\d{2})?\b/g, ' ')
    .replace(/\bIMP\s*[:#-]?\s*\d{1,6}\b/g, ' ')
    .replace(/\(\d{2,5}\)/g, ' ')
    .replace(
      /\b(ATENDIMENTO|APOIO|LIBERACAO|RELEASE|TURNO|TECNICO|TEC|MECANICO|MEC|AUXILIAR|AUX|AJUDANTE|HORA|EXTRA|DAS|AS)\b/g,
      ' '
    )
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (explicitCodImp) {
    const byCode = pool.filter((m) => m.codImp.trim() === explicitCodImp);
    if (byCode.length === 1) {
      return {
        id: `mec-match-${index}`,
        rawLine,
        rawName: cleanedName || explicitCodImp,
        status: 'MATCHED',
        matchedMechanic: byCode[0],
        candidates: byCode,
        overtimeHHMM,
        timeRange,
      };
    }
  }

  const tokens = cleanedName.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return {
      id: `mec-match-${index}`,
      rawLine,
      rawName: valuePart.trim() || 'Não informado',
      status: 'NOT_FOUND',
      candidates: [],
      overtimeHHMM,
      timeRange,
    };
  }

  const matches = pool.filter((m) => {
    const mTokens = normalizeAscii(m.name).split(/\s+/);
    return tokens.every((inputTok) =>
      mTokens.some((mt) => mt === inputTok || mt.startsWith(inputTok))
    );
  });

  if (matches.length === 1) {
    return {
      id: `mec-match-${index}`,
      rawLine,
      rawName: cleanedName,
      status: 'MATCHED',
      matchedMechanic: matches[0],
      candidates: matches,
      overtimeHHMM,
      timeRange,
    };
  }

  if (matches.length > 1) {
    return {
      id: `mec-match-${index}`,
      rawLine,
      rawName: cleanedName,
      status: 'AMBIGUOUS',
      candidates: matches,
      overtimeHHMM,
      timeRange,
    };
  }

  return {
    id: `mec-match-${index}`,
    rawLine,
    rawName: cleanedName,
    status: 'NOT_FOUND',
    candidates: [],
    overtimeHHMM,
    timeRange,
  };
}

export function parseHandoverFromText(
  rawText: string,
  catalogs: {
    bases: BaseItem[];
    companies: CompanyItem[];
    mechanics: MechanicItem[];
  }
): ParsedHandoverResult {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const activeBases = catalogs.bases.filter((b) => b.active);
  const baseCodes = new Set(
    (activeBases.length > 0 ? activeBases : catalogs.bases).map((b) => b.code.toUpperCase())
  );

  let explicitBase = '';
  let explicitCompany: string | null = null;
  let matricula = '';
  let dataIso = '';
  let invalidDateReason: string | undefined;
  let voo = '';
  let tipoAc = '';
  let origem = '';
  let destino = '';
  let posicao = '';
  let combustivelKg = 0;
  let combMainPlaceholder = false;
  let combRemKg = 0;
  let pousoTime = '';
  let decolagem = '';
  let depAirportSkipped = '';
  let tipoCheck = '';
  let tipoCheckNote: string | undefined;
  let releaseNum = '';
  let explicitEntrada = '';
  let explicitSaida = '';
  let explicitHoraExtra = '';
  let referencias = '';
  let reportText = '';
  let actionText = '';
  let toolsText = '';
  let oleoText = '';
  let hilsAbertas = '';
  let hilsFechadas = '';
  let viaturaText = '';
  let kmInicial = '';
  let kmFinal = '';
  let crewOxyText = '';
  const apuDetails: string[] = [];
  const idgOilParts: string[] = [];
  const engOilParts: string[] = [];
  const miscTechNotes: string[] = [];
  const obsLines: string[] = [];
  const wos: { wo: string; obs: string }[] = [];

  interface TechRawEntry {
    rawLine: string;
    value: string;
    subEntrada?: string;
    subSaida?: string;
    subHe?: string;
  }
  const techRawEntries: TechRawEntry[] = [];

  let taskParabrisas: TaskStatus = 'N/A';
  let taskCalibragemRodas: TaskStatus = 'N/A';
  let taskOleoIdg: TaskStatus = 'N/A';
  let taskOleoMotores: TaskStatus = 'N/A';
  let taskOleoHidraulico: TaskStatus = 'N/A';
  let taskOleoApu: TaskStatus = 'N/A';
  let taskOxigenio: TaskStatus = 'N/A';
  let taskDespreservacao: TaskStatus = 'N/A';

  let currentMultilineSection: 'OBS' | 'REPORT' | 'ACTION' | 'IDG_OIL' | 'ENG_OIL' | null = null;
  let inTechContext = false;

  const isKnownLabelLine = (line: string): boolean => {
    const n = normalizeAscii(line);
    return /^(EMPRESA|CIA|AIRLINE|BASE|OS|WO\s*[1-4]?|ORDEM|DATA|DATE|MATRICULA|PREFIXO|ACFT|REG|A\/C|TIPO\s*A\/?C|VOO|FLT|FLIGHT|ORIG\/DEST|ROTA|ORIGEM|ORIG|DESTINO|DEST|COMB(?:\s*REM|\s*USTIVEL)?(?:\s*KG)?|FUEL|POSICAO|POS|GATE|STAND|BOX|POUSO|ARR(?:IVAL)?|LANDING|ATA|ON\s*BLOCK|DECOLOU|DECOLAGEM|ETD|ATD|DEP|CHECK|CHK|REPORT|REPORTE|DISCREPANCIA|ACTION|ACAO|TOOLS|FERRAMENTAS|MATERIAL|OBS|OBSERVACAO|OBSERVACOES|TEC(?:NICO|S)?(?:\s*\d+)?|MEC(?:ANICO|S)?(?:\s*\d+)?|EQUIPE|OLEO|OIL|APU\s*OIL|IDG\s*OIL|ENG\s*OIL|CREW\s*OXY|OXYGEN|OXIGENIO|HIL[S]?\s*ABERTAS?|HIL[S]?\s*FECHADAS?|RELEASE|REL|ENTRADA(?:\s*REAL)?|SAIDA(?:\s*REAL)?|H\.?E\.?|HORA\s*EXTRA|REFERENCIAS|REF|VIATURA|KM\s*INICIAL|KM\s*FINAL|HOUR|CYCLE|TAT|QTU|QTA)\b/.test(
      n
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      // Preserve IDG_OIL and ENG_OIL across blank lines (e.g. LH ... \n\n RH ...)
      if (currentMultilineSection !== 'IDG_OIL' && currentMultilineSection !== 'ENG_OIL') {
        currentMultilineSection = null;
      }
      continue;
    }

    // Handle IDG_OIL / ENG_OIL continuation lines (LH:, RH:, ENG1, etc.)
    if (currentMultilineSection === 'IDG_OIL' && !isKnownLabelLine(line)) {
      idgOilParts.push(line);
      if (/\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(line))) {
        taskOleoIdg = 'PEND';
      } else if (taskOleoIdg === 'N/A') {
        taskOleoIdg = 'OK';
      }
      continue;
    }
    if (currentMultilineSection === 'ENG_OIL' && !isKnownLabelLine(line)) {
      engOilParts.push(line);
      if (/\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(line))) {
        taskOleoMotores = 'PEND';
      } else if (taskOleoMotores === 'N/A') {
        taskOleoMotores = 'OK';
      }
      continue;
    }

    const obsVal = extractLabeledValue(line, 'OBS(?:ERVAC(?:AO|OES))?');
    if (obsVal !== null) {
      currentMultilineSection = 'OBS';
      inTechContext = false;
      if (obsVal && !isNilValue(obsVal)) obsLines.push(obsVal);
      continue;
    }

    const reportVal = extractLabeledValue(line, 'REPORT(?:E)?|DISCREPANCIA');
    if (reportVal !== null) {
      currentMultilineSection = 'REPORT';
      inTechContext = false;
      if (reportVal && !isNilValue(reportVal)) {
        reportText = reportText ? `${reportText} ${reportVal}` : reportVal;
      }
      continue;
    }

    const actionVal = extractLabeledValue(line, 'ACTION|ACAO');
    if (actionVal !== null) {
      currentMultilineSection = 'ACTION';
      inTechContext = false;
      if (actionVal && !isNilValue(actionVal)) {
        actionText = actionText ? `${actionText} ${actionVal}` : actionVal;
      }
      continue;
    }

    if (
      (currentMultilineSection === 'OBS' ||
        currentMultilineSection === 'REPORT' ||
        currentMultilineSection === 'ACTION') &&
      !isKnownLabelLine(line)
    ) {
      if (currentMultilineSection === 'OBS' && !isNilValue(line)) {
        obsLines.push(line);
        continue;
      }
      if (currentMultilineSection === 'REPORT' && !isNilValue(line)) {
        reportText = reportText ? `${reportText} ${line}` : line;
        continue;
      }
      if (currentMultilineSection === 'ACTION' && !isNilValue(line)) {
        actionText = actionText ? `${actionText} ${line}` : line;
        continue;
      }
    }

    currentMultilineSection = null;

    // Mechanic lines (e.g. "TEC 1. Marcondes", "TEC: KESLEY...")
    const tecVal = extractLabeledValue(
      line,
      'TEC(?:NICO|S)?(?:\\s*\\d+)?|MEC(?:ANICO|S)?(?:\\s*\\d+)?|EQUIPE'
    );
    if (tecVal !== null) {
      inTechContext = true;
      if (tecVal.includes('/') && !/\d{1,2}[:h]\d{2}/.test(tecVal)) {
        tecVal
          .split('/')
          .map((part) => part.trim())
          .filter(Boolean)
          .forEach((part) => techRawEntries.push({ rawLine: line, value: part }));
      } else {
        techRawEntries.push({ rawLine: line, value: tecVal });
      }
      continue;
    }

    // Sub-fields under a TEC block or standalone time fields
    const entVal = extractLabeledValue(line, 'ENTRADA(?:\\s*REAL)?');
    if (entVal !== null) {
      const t = normalizeTimeToken(entVal);
      if (t) {
        if (inTechContext && techRawEntries.length > 0) {
          techRawEntries[techRawEntries.length - 1].subEntrada = t;
        }
        if (!explicitEntrada) explicitEntrada = t;
      }
      continue;
    }

    const saiVal = extractLabeledValue(line, 'SAIDA(?:\\s*REAL)?');
    if (saiVal !== null) {
      const t = normalizeTimeToken(saiVal);
      if (t) {
        if (inTechContext && techRawEntries.length > 0) {
          techRawEntries[techRawEntries.length - 1].subSaida = t;
        }
        if (!explicitSaida) explicitSaida = t;
      }
      continue;
    }

    const heVal = extractLabeledValue(line, 'H\\.?E\\.?|HORA\\s*EXTRA');
    if (heVal !== null) {
      let parsedHe = normalizeTimeToken(heVal);
      if (!parsedHe) {
        const num = heVal.match(/(\d{1,2})/);
        if (num) parsedHe = `${String(Number(num[1])).padStart(2, '0')}:00`;
      }
      if (parsedHe) {
        if (inTechContext && techRawEntries.length > 0) {
          techRawEntries[techRawEntries.length - 1].subHe = parsedHe;
        }
        if (!explicitHoraExtra) explicitHoraExtra = parsedHe;
      }
      continue;
    }

    inTechContext = false;

    const compVal = extractLabeledValue(line, 'EMPRESA|CIA|AIRLINE');
    if (compVal !== null) {
      explicitCompany = compVal;
      continue;
    }

    const baseVal = extractLabeledValue(line, 'BASE');
    if (baseVal !== null) {
      const code = normalizeAscii(baseVal).split(/[\s/-]+/)[0];
      if (code) explicitBase = code;
      continue;
    }

    const osVal = extractLabeledValue(line, 'OS|ORDEM');
    if (osVal !== null) {
      const tokens = osVal.trim().split(/\s+/);
      if (tokens.length >= 2 && baseCodes.has(tokens[0].toUpperCase())) {
        if (!explicitBase) explicitBase = tokens[0].toUpperCase();
        const woNumber = tokens.slice(1).join(' ').slice(0, FIELD_LIMITS.woMax);
        if (woNumber) wos.push({ wo: woNumber, obs: '' });
      } else if (osVal && !isNilValue(osVal)) {
        wos.push({ wo: osVal.slice(0, FIELD_LIMITS.woMax), obs: '' });
      }
      continue;
    }

    const woVal = extractLabeledValue(line, 'WO\\s*[1-4]?');
    if (woVal !== null) {
      if (woVal && !isNilValue(woVal)) {
        const parts = woVal.split(/\s+[—-]\s+/);
        wos.push({
          wo: (parts[0] || '').trim().slice(0, FIELD_LIMITS.woMax),
          obs: (parts.slice(1).join(' - ') || '').trim().slice(0, FIELD_LIMITS.woObsMax),
        });
      }
      continue;
    }

    const dateVal = extractLabeledValue(line, 'DATA|DATE');
    if (dateVal !== null) {
      const parsed = parseDateToIso(dateVal);
      if (parsed.iso) dataIso = parsed.iso;
      if (parsed.invalidReason) invalidDateReason = parsed.invalidReason;
      continue;
    }

    const matVal = extractLabeledValue(line, 'MATRICULA|PREFIXO|ACFT|REG|TAIL');
    if (matVal !== null) {
      const token = normalizeAscii(matVal).split(/[\s,(]+/)[0];
      matricula = token.replace(/[^A-Z0-9-]/g, '').slice(0, FIELD_LIMITS.matriculaMax);
      continue;
    }

    const acVal = extractLabeledValue(line, 'TIPO\\s*A\\/?C|A\\/C|MODELO|AIRCRAFT');
    if (acVal !== null) {
      tipoAc = normalizeAscii(acVal).slice(0, FIELD_LIMITS.tipoAcMax);
      continue;
    }

    const vooVal = extractLabeledValue(line, 'VOO|FLT|FLIGHT');
    if (vooVal !== null) {
      voo = normalizeAscii(vooVal).replace(/\s+/g, '').slice(0, FIELD_LIMITS.vooMax);
      continue;
    }

    const routeVal = extractLabeledValue(line, 'ORIG\\/DEST|ROTA|ROUTE');
    if (routeVal !== null) {
      const parts = normalizeAscii(routeVal)
        .split(/\s*(?:\/|->|→|-)\s*/)
        .filter(Boolean);
      if (parts[0]) origem = parts[0].slice(0, FIELD_LIMITS.iataMax);
      if (parts[1]) destino = parts[1].slice(0, FIELD_LIMITS.iataMax);
      continue;
    }

    const origVal = extractLabeledValue(line, 'ORIGEM|ORIG');
    if (origVal !== null) {
      origem = normalizeAscii(origVal).slice(0, FIELD_LIMITS.iataMax);
      continue;
    }

    const destVal = extractLabeledValue(line, 'DESTINO|DEST');
    if (destVal !== null) {
      destino = normalizeAscii(destVal).slice(0, FIELD_LIMITS.iataMax);
      continue;
    }

    const combRemVal = extractLabeledValue(line, 'COMB\\.?\\s*REM\\.?');
    if (combRemVal !== null) {
      const digits = combRemVal.replace(/[^\d]/g, '');
      if (digits) {
        combRemKg = Math.min(FIELD_LIMITS.combustivelMax, Number(digits) || 0);
      }
      continue;
    }

    const fuelVal = extractLabeledValue(line, 'COMB(?:USTIVEL)?(?:\\s*KG)?|FUEL');
    if (fuelVal !== null) {
      const digits = fuelVal.replace(/[^\d]/g, '');
      if (digits) {
        combustivelKg = Math.min(FIELD_LIMITS.combustivelMax, Number(digits) || 0);
      } else if (/X{2,}/i.test(fuelVal)) {
        combMainPlaceholder = true;
      }
      continue;
    }

    const posVal = extractLabeledValue(line, 'POSICAO|POS|GATE|STAND|BOX');
    if (posVal !== null) {
      posicao = normalizeAscii(posVal).slice(0, FIELD_LIMITS.posicaoMax);
      continue;
    }

    const pousoVal = extractLabeledValue(line, 'POUSO|ARR(?:IVAL)?|LANDING|ATA|ON\\s*BLOCK');
    if (pousoVal !== null) {
      const t = normalizeTimeToken(pousoVal);
      if (t) pousoTime = t;
      continue;
    }

    const depVal = extractLabeledValue(line, 'DECOLOU|DECOLAGEM|ETD|ATD|DEP');
    if (depVal !== null) {
      const t = normalizeTimeToken(depVal);
      if (t) {
        decolagem = t;
      } else {
        const iata = normalizeAscii(depVal);
        if (/^[A-Z]{3,4}$/.test(iata)) {
          depAirportSkipped = iata;
          if (!destino) destino = iata.slice(0, FIELD_LIMITS.iataMax);
        }
      }
      continue;
    }

    const checkVal = extractLabeledValue(line, 'CHECK|CHK');
    if (checkVal !== null) {
      const mapped = mapCheckType(checkVal);
      tipoCheck = mapped.checkType;
      tipoCheckNote = mapped.mappedNote;
      continue;
    }

    const toolsVal = extractLabeledValue(line, 'TOOLS|FERRAMENTAS|MATERIAL(?:\\s*EMBARCADO)?');
    if (toolsVal !== null) {
      toolsText = toolsVal;
      continue;
    }

    const relVal = extractLabeledValue(line, 'RELEASE|REL');
    if (relVal !== null) {
      if (!isNilValue(relVal)) {
        releaseNum = relVal.slice(0, FIELD_LIMITS.releaseMax);
      }
      continue;
    }

    const refVal = extractLabeledValue(line, 'REFERENCIAS|REF(?:S)?');
    if (refVal !== null) {
      if (!isNilValue(refVal)) {
        referencias = refVal.slice(0, FIELD_LIMITS.referenciasMax);
      }
      continue;
    }

    // Specific oil / oxygen / technical blocks
    const crewOxyVal = extractLabeledValue(line, 'CREW\\s*OXY(?:GEN)?|OXIGENIO');
    if (crewOxyVal !== null) {
      crewOxyText = crewOxyVal;
      taskOxigenio = /\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(crewOxyVal)) ? 'PEND' : 'OK';
      continue;
    }

    const apuOilVal = extractLabeledValue(line, 'APU\\s*OIL|OLEO\\s*APU');
    if (apuOilVal !== null) {
      if (apuOilVal) apuDetails.push(`APU OIL: ${apuOilVal}`);
      taskOleoApu = /\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(apuOilVal)) ? 'PEND' : 'OK';
      continue;
    }

    const idgOilVal = extractLabeledValue(line, 'IDG\\s*OIL|OLEO\\s*IDG');
    if (idgOilVal !== null) {
      currentMultilineSection = 'IDG_OIL';
      if (idgOilVal) {
        idgOilParts.push(idgOilVal);
        taskOleoIdg = /\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(idgOilVal)) ? 'PEND' : 'OK';
      }
      continue;
    }

    const engOilVal = extractLabeledValue(line, 'ENG\\s*OIL|OLEO\\s*(?:DOS\\s*)?MOTORES?');
    if (engOilVal !== null) {
      currentMultilineSection = 'ENG_OIL';
      if (engOilVal) {
        engOilParts.push(engOilVal);
        taskOleoMotores = /\b(PEND|LOW|BAIXO)\b/.test(normalizeAscii(engOilVal)) ? 'PEND' : 'OK';
      }
      continue;
    }

    const oleoVal = extractLabeledValue(line, 'OLEO|OIL');
    if (oleoVal !== null) {
      oleoText = oleoText ? `${oleoText} | ${oleoVal}` : oleoVal;
      const normOil = normalizeAscii(oleoVal);
      if (/\b(ENG\s*\d*|MOT(?:OR|ORES)?\s*\d*|E\s*[12])\b/.test(normOil)) {
        taskOleoMotores = 'OK';
      }
      if (/\bIDG\b/.test(normOil)) {
        taskOleoIdg = 'OK';
      }
      if (/\bAPU\b/.test(normOil)) {
        taskOleoApu = 'OK';
      }
      if (/\b(HYD|HID|HIDRAULICO)\b/.test(normOil)) {
        taskOleoHidraulico = 'OK';
      }
      continue;
    }

    const hilsOpenVal = extractLabeledValue(line, 'HIL[S]?\\s*ABERTAS?');
    if (hilsOpenVal !== null) {
      hilsAbertas = hilsOpenVal;
      continue;
    }

    const hilsClosedVal = extractLabeledValue(line, 'HIL[S]?\\s*FECHADAS?');
    if (hilsClosedVal !== null) {
      hilsFechadas = hilsClosedVal;
      continue;
    }

    // Auxiliary operational telemetry (APU hour/cycle, TAT, QTU/QTA, Viatura/KM)
    const hourVal = extractLabeledValue(line, 'HOUR');
    if (hourVal !== null) {
      apuDetails.push(`Hour ${hourVal}`);
      continue;
    }
    const cycleVal = extractLabeledValue(line, 'CYCLE');
    if (cycleVal !== null) {
      apuDetails.push(`Cycle ${cycleVal}`);
      continue;
    }
    const tatVal = extractLabeledValue(line, 'TAT');
    if (tatVal !== null) {
      miscTechNotes.push(`TAT: ${tatVal}`);
      continue;
    }
    const qtuVal = extractLabeledValue(line, 'QTU');
    if (qtuVal !== null) {
      miscTechNotes.push(`QTU: ${qtuVal}`);
      continue;
    }
    const qtaVal = extractLabeledValue(line, 'QTA');
    if (qtaVal !== null) {
      miscTechNotes.push(`QTA: ${qtaVal}`);
      continue;
    }
    const viaturaVal = extractLabeledValue(line, 'VIATURA');
    if (viaturaVal !== null) {
      viaturaText = `Viatura ${viaturaVal}`;
      continue;
    }
    const kmIniVal = extractLabeledValue(line, 'KM\\s*INICIAL');
    if (kmIniVal !== null) {
      kmInicial = kmIniVal;
      continue;
    }
    const kmFinVal = extractLabeledValue(line, 'KM\\s*FINAL');
    if (kmFinVal !== null) {
      kmFinal = kmFinVal;
      continue;
    }
  }

  // Fallback fuel to COMB REM if primary fuel wasn't numeric
  let usedCombRem = false;
  if (combustivelKg === 0 && combRemKg > 0) {
    combustivelKg = combRemKg;
    usedCombRem = true;
  }

  // Detect check type from header if explicit CHECK was absent (e.g. "resumo diário")
  if (!tipoCheck) {
    const headerNorm = normalizeAscii(lines.slice(0, 6).join(' '));
    if (/\bRESUMO\s*DIARIO\b/.test(headerNorm)) {
      tipoCheck = 'Daily Check';
      tipoCheckNote = '"resumo diário" → Daily Check';
    }
  }

  // Detect check tasks mentioned in OBS / REPORT / ACTION safely
  const bodyNorm = normalizeAscii([actionText, ...obsLines].join(' '));
  if (/\b(PARABRISA|WINDSHIELD)\b/.test(bodyNorm)) taskParabrisas = 'OK';
  if (/\b(CALIBRAGEM|PNEU|ROD[AE]S|TIRE)\b/.test(bodyNorm)) taskCalibragemRodas = 'OK';
  if (/\bDESPRESERV/.test(bodyNorm)) taskDespreservacao = 'OK';

  // Match company
  const companyMatch = matchCompanyFromText(explicitCompany, lines, catalogs.companies);

  // Match or infer base
  let base = explicitBase;
  let baseNotice: { id: string; severity: 'OK' | 'ATENCAO'; title: string; detail: string } | null = null;
  if (!base) {
    const headerCityBase = detectBaseFromHeaderOrCity(lines, catalogs.bases);
    if (headerCityBase) {
      base = headerCityBase.code;
      baseNotice = headerCityBase.isRegistered
        ? {
            id: 'base-city-ok',
            severity: 'OK',
            title: `Base ${headerCityBase.code} identificada por "${headerCityBase.sourceLabel}"`,
            detail: 'Base localizada automaticamente no texto.',
          }
        : {
            id: 'base-city-unregistered',
            severity: 'ATENCAO',
            title: `Base ${headerCityBase.code} detectada em "${headerCityBase.sourceLabel}"`,
            detail: `${headerCityBase.code} ainda não está cadastrada em Catálogos > Bases (pré-preenchida no campo Base para conferência).`,
          };
    } else if (destino && baseCodes.has(destino)) {
      base = destino;
      baseNotice = {
        id: 'base-inferred',
        severity: 'ATENCAO',
        title: `Base ${base} inferida pela rota (${origem || '-'}/${destino})`,
        detail: 'Não havia código de base explícito na OS; confirme se o atendimento ocorreu nessa base.',
      };
    } else if (origem && baseCodes.has(origem)) {
      base = origem;
      baseNotice = {
        id: 'base-inferred',
        severity: 'ATENCAO',
        title: `Base ${base} inferida pela rota (${origem}/${destino || '-'})`,
        detail: 'Não havia código de base explícito na OS; confirme se o atendimento ocorreu nessa base.',
      };
    }
  }

  // Match mechanics and merge sub-line shift details (Entrada real / Saída real / HE)
  const mechanicMatches = techRawEntries.map((entry, idx) => {
    const matched = matchMechanicLine(entry.rawLine, entry.value, idx, catalogs.mechanics);
    if (!matched.timeRange && entry.subEntrada && entry.subSaida) {
      matched.timeRange = { start: entry.subEntrada, end: entry.subSaida };
    }
    if (!matched.overtimeHHMM && entry.subHe) {
      matched.overtimeHHMM = entry.subHe;
    }
    return matched;
  });

  const foundRanges = mechanicMatches
    .map((m) => m.timeRange)
    .filter((r): r is { start: string; end: string } => Boolean(r));
  let entradaReal = explicitEntrada || foundRanges[0]?.start || '';
  let saidaReal = explicitSaida || foundRanges[0]?.end || '';
  let timesInferredFromFlight = false;

  if (!entradaReal && !saidaReal && pousoTime && decolagem) {
    entradaReal = pousoTime;
    saidaReal = decolagem;
    timesInferredFromFlight = true;
  }

  const foundHe = mechanicMatches
    .map((m) => m.overtimeHHMM)
    .filter((h): h is string => Boolean(h));
  const summedTeamHeMinutes = foundHe.reduce((acc, hhmm) => acc + parseOvertimeMinutes(hhmm), 0);
  const horaExtra =
    summedTeamHeMinutes > 0
      ? formatMinutesToHHMM(Math.min(5999, summedTeamHeMinutes))
      : explicitHoraExtra || '00:00';

  // Attach REPORT + ACTION to wo1Obs
  const reportActionParts: string[] = [];
  if (reportText) reportActionParts.push(`REPORT: ${reportText}`);
  if (actionText) reportActionParts.push(`ACTION: ${actionText}`);
  const combinedReportAction = reportActionParts.join(' | ');

  if (combinedReportAction) {
    if (wos.length === 0) {
      wos.push({
        wo: 'ATENDIMENTO',
        obs: combinedReportAction.slice(0, FIELD_LIMITS.woObsMax),
      });
    } else if (!wos[0].obs) {
      wos[0].obs = combinedReportAction.slice(0, FIELD_LIMITS.woObsMax);
    }
  }

  // Build outrosServicos & materialEmbarcado & pendencias
  const extraNotes: string[] = [];
  if (pousoTime) extraNotes.push(`POUSO/ARR: ${pousoTime}`);
  if (crewOxyText) extraNotes.push(`CREW OXY: ${crewOxyText}`);
  if (apuDetails.length > 0) extraNotes.push(apuDetails.join(' · '));
  if (idgOilParts.length > 0) extraNotes.push(`IDG OIL: ${idgOilParts.join(' / ')}`);
  if (engOilParts.length > 0) extraNotes.push(`ENG OIL: ${engOilParts.join(' / ')}`);
  if (oleoText) extraNotes.push(`OLEO: ${oleoText}`);
  if (miscTechNotes.length > 0) extraNotes.push(miscTechNotes.join(' · '));
  if (viaturaText || kmInicial || kmFinal) {
    const kmStr = kmInicial || kmFinal ? ` (KM ${kmInicial || '?'}–${kmFinal || '?'})` : '';
    extraNotes.push(`${viaturaText || 'Viatura'}${kmStr}`);
  }
  if (toolsText && !isNilValue(toolsText)) {
    extraNotes.push(`TOOLS: ${toolsText}`);
  }
  if (obsLines.length > 0) {
    extraNotes.push(`OBS: ${obsLines.join(' / ')}`);
  }
  if (hilsFechadas && !isNilValue(hilsFechadas)) {
    extraNotes.push(`HILs FECHADAS: ${hilsFechadas}`);
  }
  if (combinedReportAction.length > FIELD_LIMITS.woObsMax) {
    extraNotes.push(combinedReportAction);
  }

  const materialEmbarcado =
    toolsText && !isNilValue(toolsText) ? toolsText.slice(0, FIELD_LIMITS.materialMax) : '';

  const openHilsClean = hilsAbertas && !isNilValue(hilsAbertas) ? hilsAbertas.trim() : '';
  const pendenciasProximoTurno = openHilsClean
    ? `HIL ABERTA: ${openHilsClean}`.slice(0, FIELD_LIMITS.pendenciasMax)
    : '';

  const statusContext = normalizeAscii(`${actionText} ${obsLines.join(' ')}`);
  let serviceStage: ServiceStage = 'CONCLUIDO';
  if (
    /\b(AGUARDANDO PECA|AGUARDANDO MATERIAL|WAITING PART|AWAITING PART|AOG)\b/.test(statusContext)
  ) {
    serviceStage = 'AGUARDANDO_PECA';
  } else if (/\b(PAUSADO|PROXIMO TURNO)\b/.test(statusContext)) {
    serviceStage = 'PAUSADO';
  } else if (
    openHilsClean ||
    (/\b(EM ANDAMENTO|PENDENTE|OPEN|DEFERRED|TROUBLESHOOTING)\b/.test(statusContext) &&
      !/\b(PASSED|CONCLUIDO|LIBERADO|OK|CLOSED)\b/.test(statusContext))
  ) {
    serviceStage = 'EM_ANDAMENTO';
  }

  const teamNames: string[] = [];
  const teamCodes: string[] = [];
  const teamOvertimeMinutes: number[] = [];
  const seenNames = new Set<string>();
  mechanicMatches.forEach((m) => {
    if (m.status === 'MATCHED' && m.matchedMechanic) {
      if (!seenNames.has(m.matchedMechanic.name)) {
        seenNames.add(m.matchedMechanic.name);
        teamNames.push(m.matchedMechanic.name);
        teamCodes.push(m.matchedMechanic.codImp);
        teamOvertimeMinutes.push(m.overtimeHHMM ? parseOvertimeMinutes(m.overtimeHHMM) : 0);
      }
    }
  });

  const hasAnyTeamOt = teamOvertimeMinutes.some((v) => v > 0);
  if (teamOvertimeMinutes.length > 0 && !hasAnyTeamOt && explicitHoraExtra) {
    teamOvertimeMinutes[0] = parseOvertimeMinutes(explicitHoraExtra);
  }

  const additionalHints: string[] = [];
  if (/\b(NITROGENIO|GARRAFA\s*DE\s*N2|\bN2\b)\b/.test(bodyNorm)) additionalHints.push('Nitrogênio (N2)');
  if (/\bLIFT\b/.test(bodyNorm)) additionalHints.push('Lift c/ Operador');
  if (/\b(DDT|DEDETIZ)\b/.test(bodyNorm)) additionalHints.push('DDT');
  const additionalServices = additionalHints
    .join(', ')
    .slice(0, FIELD_LIMITS.additionalServicesMax);

  const draftPatch: Partial<HandoverDraft> = {
    ...(base ? { base } : {}),
    ...(companyMatch.name ? { empresa: companyMatch.name } : {}),
    ...(matricula ? { matricula } : {}),
    ...(dataIso ? { data: dataIso } : {}),
    ...(voo ? { voo } : {}),
    ...(tipoAc ? { tipoAc } : {}),
    ...(origem ? { origem } : {}),
    ...(destino ? { destino } : {}),
    ...(posicao ? { posicao } : {}),
    ...(combustivelKg > 0 ? { combustivelKg } : {}),
    ...(decolagem ? { decolagem } : {}),
    ...(tipoCheck ? { tipoCheck } : {}),
    ...(wos[0] ? { wo1: wos[0].wo, wo1Obs: wos[0].obs } : {}),
    ...(wos[1] ? { wo2: wos[1].wo, wo2Obs: wos[1].obs } : {}),
    ...(wos[2] ? { wo3: wos[2].wo, wo3Obs: wos[2].obs } : {}),
    ...(wos[3] ? { wo4: wos[3].wo, wo4Obs: wos[3].obs } : {}),
    ...(entradaReal ? { entradaReal } : {}),
    ...(saidaReal ? { saidaReal } : {}),
    ...(releaseNum ? { releaseNum } : {}),
    horaExtra,
    ...(referencias ? { referencias } : {}),
    taskParabrisas,
    taskCalibragemRodas,
    taskOleoIdg,
    taskOleoMotores,
    taskOleoHidraulico,
    taskOleoApu,
    taskOxigenio,
    taskDespreservacao,
    ...(materialEmbarcado ? { materialEmbarcado } : {}),
    ...(extraNotes.length > 0
      ? { outrosServicos: extraNotes.join(' | ').slice(0, FIELD_LIMITS.outrosMax) }
      : {}),
    ...(pendenciasProximoTurno ? { pendenciasProximoTurno } : {}),
    serviceStage,
    ...(teamNames.length > 0 ? { teamNames, teamCodes, teamOvertimeMinutes } : {}),
    ...(additionalServices ? { additionalServices } : {}),
    ...(pousoTime ? { arrInfo: pousoTime.slice(0, FIELD_LIMITS.arrDepInfoMax) } : {}),
    ...(decolagem ? { depInfo: decolagem.slice(0, FIELD_LIMITS.arrDepInfoMax) } : {}),
  };

  // Extracted summary grid
  const extractedSummary: { label: string; value: string }[] = [];
  if (companyMatch.name) extractedSummary.push({ label: 'Empresa', value: companyMatch.name });
  if (base) extractedSummary.push({ label: 'Base', value: base });
  if (dataIso) extractedSummary.push({ label: 'Data', value: dataIso });
  if (matricula) extractedSummary.push({ label: 'Matrícula', value: matricula });
  if (tipoAc) extractedSummary.push({ label: 'A/C', value: tipoAc });
  if (voo) extractedSummary.push({ label: 'Voo', value: voo });
  if (origem || destino)
    extractedSummary.push({ label: 'Rota', value: `${origem || '-'} → ${destino || '-'}` });
  if (combustivelKg > 0)
    extractedSummary.push({
      label: usedCombRem ? 'Comb. Rem.' : 'Combustível',
      value: `${combustivelKg} kg`,
    });
  if (posicao) extractedSummary.push({ label: 'Posição', value: posicao });
  if (decolagem) extractedSummary.push({ label: 'Decolagem', value: decolagem });
  if (tipoCheck) extractedSummary.push({ label: 'Check', value: tipoCheck });
  if (wos[0]) extractedSummary.push({ label: 'OS / WO 1', value: wos[0].wo });
  if (wos[1]) extractedSummary.push({ label: 'WO 2', value: wos[1].wo });
  if (entradaReal && saidaReal)
    extractedSummary.push({ label: 'Horário', value: `${entradaReal} – ${saidaReal}` });
  if (horaExtra !== '00:00') extractedSummary.push({ label: 'Hora Extra', value: horaExtra });
  if (taskOleoMotores === 'OK') extractedSummary.push({ label: 'Óleo Motores', value: 'OK' });
  if (taskOleoIdg === 'OK') extractedSummary.push({ label: 'Óleo IDG', value: 'OK' });
  if (taskOleoApu === 'OK') extractedSummary.push({ label: 'Óleo APU', value: 'OK' });
  if (taskOxigenio === 'OK') extractedSummary.push({ label: 'Oxigênio', value: 'OK' });

  // Build Error-Prevention Analysis Items
  const analysisItems: ParseAnalysisItem[] = [];
  const missingFields: string[] = [];

  if (!companyMatch.name) {
    missingFields.push('Empresa');
    analysisItems.push({
      id: 'missing-company',
      severity: 'PENDENTE',
      title: 'Empresa não identificada automaticamente',
      detail: 'Selecione a companhia aérea manualmente no campo Empresa.',
    });
  }

  if (!base) {
    missingFields.push('Base');
    analysisItems.push({
      id: 'missing-base',
      severity: 'PENDENTE',
      title: 'Base não identificada',
      detail: 'Confirme a base operacional antes de salvar.',
    });
  } else if (baseNotice) {
    analysisItems.push(baseNotice);
  }

  if (invalidDateReason) {
    missingFields.push('Data');
    analysisItems.push({
      id: 'invalid-date',
      severity: 'PENDENTE',
      title: 'Data inválida no texto',
      detail: invalidDateReason,
    });
  } else if (!dataIso) {
    missingFields.push('Data');
    analysisItems.push({
      id: 'missing-date',
      severity: 'PENDENTE',
      title: 'Data não encontrada',
      detail: 'Informe ou confira a data do atendimento.',
    });
  }

  if (!matricula || !FIELD_LIMITS.matriculaPattern.test(matricula)) {
    missingFields.push('Matrícula');
    analysisItems.push({
      id: 'missing-matricula',
      severity: 'PENDENTE',
      title: 'Matrícula da aeronave ausente ou inválida',
      detail: 'Verifique o prefixo da aeronave antes de registrar.',
    });
  }

  if (combMainPlaceholder && usedCombRem) {
    analysisItems.push({
      id: 'comb-rem-used',
      severity: 'ATENCAO',
      title: `Combustível principal marcado como Xxxxx — usado COMB REM (${combRemKg} kg)`,
      detail: 'Confirme se houve abastecimento adicional ou mantenha o remanescente.',
    });
  }

  if (depAirportSkipped && !decolagem) {
    analysisItems.push({
      id: 'dep-airport-not-time',
      severity: 'ATENCAO',
      title: `Decolagem não informada ("DEP: ${depAirportSkipped}" refere-se ao aeroporto de destino)`,
      detail: 'Preencha o horário de decolagem manualmente se desejar.',
    });
  }

  mechanicMatches.forEach((m) => {
    if (m.status === 'MATCHED' && m.matchedMechanic) {
      analysisItems.push({
        id: `${m.id}-ok`,
        severity: 'OK',
        title: `Técnico identificado: ${m.matchedMechanic.name} (IMP ${m.matchedMechanic.codImp})`,
        detail: `Reconhecido a partir de "${m.rawLine}".`,
      });
    } else if (m.status === 'AMBIGUOUS') {
      analysisItems.push({
        id: `${m.id}-ambiguous`,
        severity: 'PENDENTE',
        title: `Nome ambíguo na equipe: "${m.rawName}"`,
        detail: `Existem ${m.candidates.length} mecânicos cadastrados com "${m.rawName}". Escolha o técnico exato abaixo para evitar lançamento no nome errado.`,
      });
    } else {
      analysisItems.push({
        id: `${m.id}-notfound`,
        severity: 'PENDENTE',
        title: `Técnico "${m.rawName}" não encontrado no catálogo`,
        detail: 'Selecione o técnico manualmente no campo Equipe Executante.',
      });
    }
  });

  if (mechanicMatches.length === 0) {
    missingFields.push('Equipe');
    analysisItems.push({
      id: 'missing-team',
      severity: 'PENDENTE',
      title: 'Nenhum técnico (TEC:) encontrado no texto',
      detail: 'Selecione manualmente quem executou o atendimento.',
    });
  }

  if (!entradaReal || !saidaReal) {
    missingFields.push('Entrada / Saída real');
    analysisItems.push({
      id: 'missing-times',
      severity: 'PENDENTE',
      title: 'Horário de entrada e saída não encontrado',
      detail: 'Preencha Entrada real e Saída real no formato HH:MM.',
    });
  } else {
    const durMin = computeDurationMinutes(entradaReal, saidaReal);
    const heMin = parseOvertimeMinutes(horaExtra);

    if (timesInferredFromFlight) {
      analysisItems.push({
        id: 'times-flight-fallback',
        severity: 'ATENCAO',
        title: `Horário estimado pelo Pouso/Decolagem (${entradaReal}–${saidaReal})`,
        detail: 'Não havia intervalo de horário na linha TEC; confira Entrada real e Saída real.',
      });
    } else if (pousoTime && decolagem) {
      const depAfterStart = computeDurationMinutes(entradaReal, decolagem);
      const endAfterDep = computeDurationMinutes(decolagem, saidaReal);
      const looksCoherent = depAfterStart <= durMin && endAfterDep <= 12 * 60;
      analysisItems.push({
        id: 'times-coherent',
        severity: looksCoherent ? 'OK' : 'ATENCAO',
        title: looksCoherent
          ? `Turno ${entradaReal}–${saidaReal} (${formatMinutesToHHMM(durMin)}) coerente com voo`
          : `Confira horários: Turno ${entradaReal}–${saidaReal} vs Pouso ${pousoTime} / Decolagem ${decolagem}`,
        detail: looksCoherent
          ? `Pouso ${pousoTime} e Decolagem ${decolagem} compatíveis com a janela de atendimento.`
          : 'A decolagem parece fora do intervalo Entrada–Saída informado.',
      });
    } else if (pousoTime) {
      analysisItems.push({
        id: 'times-with-arr',
        severity: 'OK',
        title: `Turno ${entradaReal}–${saidaReal} (${formatMinutesToHHMM(durMin)})`,
        detail: `Pouso/ARR registrado às ${pousoTime}.`,
      });
    }

    if (foundRanges.length > 1) {
      const uniqueRanges = new Set(foundRanges.map((r) => `${r.start}-${r.end}`));
      if (uniqueRanges.size > 1) {
        analysisItems.push({
          id: 'multiple-ranges',
          severity: 'ATENCAO',
          title: 'Mais de um intervalo de horário encontrado entre técnicos',
          detail: `Foi utilizado ${entradaReal}–${saidaReal}. Confira se os demais técnicos cumpriram outro horário.`,
        });
      }
    }

    if (durMin === 0) {
      analysisItems.push({
        id: 'dur-zero',
        severity: 'PENDENTE',
        title: 'Duração zerada entre Entrada e Saída',
        detail: 'Entrada real e Saída real estão iguais.',
      });
    } else if (durMin > 14 * 60) {
      analysisItems.push({
        id: 'dur-long',
        severity: 'ATENCAO',
        title: `Duração longa detectada (${formatMinutesToHHMM(durMin)})`,
        detail: 'Confirme se Entrada e Saída não estão invertidas.',
      });
    }

    const maxTeamDurMin = durMin * Math.max(1, mechanicMatches.length);
    if (heMin > maxTeamDurMin && durMin > 0) {
      analysisItems.push({
        id: 'he-exceeds-dur',
        severity: 'PENDENTE',
        title: `Hora extra (${horaExtra}) maior que o tempo da equipe (${formatMinutesToHHMM(maxTeamDurMin)})`,
        detail: 'Verifique o valor de HE informado no texto.',
      });
    } else if (heMin > 0) {
      const heTechs = mechanicMatches
        .filter((m) => Boolean(m.overtimeHHMM))
        .map((m) => m.matchedMechanic?.name || m.rawName);
      analysisItems.push({
        id: 'he-detected',
        severity: 'OK',
        title: `Hora extra detectada: ${horaExtra}`,
        detail:
          heTechs.length > 0
            ? `Informada para: ${heTechs.join(', ')}. Confirme se aplica ao lançamento.`
            : 'Valor extraído automaticamente do texto.',
      });
    }
  }

  if (tipoCheckNote) {
    analysisItems.push({
      id: 'check-mapped',
      severity: 'OK',
      title: `Check mapeado (${tipoCheckNote})`,
      detail: 'Convertido para o padrão do formulário.',
    });
  }

  if (openHilsClean) {
    analysisItems.push({
      id: 'open-hil',
      severity: 'ATENCAO',
      title: 'HIL aberta detectada no texto',
      detail: `"${openHilsClean}" foi adicionada em Pendências p/ próximo turno e a situação foi marcada como Em Andamento.`,
    });
  }

  if (!releaseNum) {
    analysisItems.push({
      id: 'no-release',
      severity: 'ATENCAO',
      title: 'Nº de Release não informado no texto',
      detail: 'Campo opcional (mantenha em branco se foi apenas apoio ou sem liberação).',
    });
  }

  return {
    draftPatch,
    extractedSummary,
    missingFields,
    mechanicMatches,
    analysisItems,
    pousoTime: pousoTime || undefined,
  };
}
