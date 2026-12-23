import { PublicHandoverSummary } from '../types/handover';

export interface ParsedWorkOrder {
  code: string;
  obs: string;
}

export interface ParsedPublicSummaryDetails {
  aircraftType: string;
  route: string;
  position: string;
  checkType: string;
  workOrders: ParsedWorkOrder[];
  completedTasks: string[];
  pendingTasks: string[];
  additionalServices: string;
  hilsOpen: string[];
  hilsClosed: string[];
  hilsOther: string[];
  observations: string[];
  references: string;
  sanitizedGeneratedText: string;
}

const SECTION_HEADER_RE =
  /^(PASSAGEM DE SERVIÇO|BASE:|ACFT:|CHECK:|ENTRADA:|REFERÊNCIAS\s*\(|ORDENS DE SERVIÇO|SERVIÇOS EXECUTADOS:|ITENS PENDENTES DO CHECK:|SERVIÇOS ADICIONAIS:|MATERIAL EMBARCADO|OUTROS SERVIÇOS\s*\/\s*OBS:|SITUAÇÃO DO SERVIÇO:|ONDE PAROU:|PENDÊNCIAS P\/ PRÓXIMO TURNO:|RESPONSÁVEL PELA CONTINUAÇÃO:|EQUIPE:)/i;

/**
 * Removes sensitive or billing/overtime fragments from public-facing summary text
 * so unauthenticated mechanics only see operational shift continuity info.
 */
export function sanitizePublicText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\|\s*H\.?\s*EXTRA(?:\s+GERAL)?\s*:\s*[^|\n]*/gi, '')
    .replace(/H\.?\s*EXTRA(?:\s+GERAL)?\s*:\s*[^|\n]*\|?\s*/gi, '')
    .replace(/\s*·\s*HE\s+\d{1,3}:\d{2}/gi, '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email oculto]')
    .replace(/R\$\s*\d[\d.,]*/gi, '[valor oculto]')
    .replace(/\b(?:US\$|USD|EUR)\s*\d[\d.,]*/gi, '[valor oculto]')
    .replace(/\bvalor(?:es)?\s*(?:por|\/)\s*hora\s*[:=]?\s*[^|\n;]*/gi, '[valor oculto]')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isVisibleInPublicConsult(item: { approvalStatus?: string }): boolean {
  return item.approvalStatus === 'APROVADO' || item.approvalStatus === 'PENDENTE';
}

export function sortPublicSummariesDesc(items: PublicHandoverSummary[]): PublicHandoverSummary[] {
  return [...items].sort((a, b) => {
    const byDate = (b.data || '').localeCompare(a.data || '');
    if (byDate !== 0) return byDate;
    const byStart = (b.entradaReal || '').localeCompare(a.entradaReal || '');
    if (byStart !== 0) return byStart;
    return (b.handoverId || b.id || '').localeCompare(a.handoverId || a.id || '');
  });
}

export function mergePublicSummariesUnique(
  lists: PublicHandoverSummary[][]
): PublicHandoverSummary[] {
  const byId = new Map<string, PublicHandoverSummary>();
  for (const list of lists) {
    for (const item of list) {
      if (!isVisibleInPublicConsult(item)) continue;
      const key = item.id || item.handoverId;
      if (!key) continue;
      if (!byId.has(key)) {
        byId.set(key, item);
      }
    }
  }
  return sortPublicSummariesDesc(Array.from(byId.values()));
}

function collectSectionLines(lines: string[], headerPrefix: RegExp): string[] {
  const out: string[] = [];
  let inSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inSection) {
      if (headerPrefix.test(trimmed)) {
        inSection = true;
      }
      continue;
    }
    if (!trimmed) {
      if (out.length > 0) break;
      continue;
    }
    if (SECTION_HEADER_RE.test(trimmed)) break;
    out.push(trimmed);
  }
  return out;
}

function pushUnique(target: string[], raw: string): void {
  const clean = sanitizePublicText(raw).trim();
  if (!clean) return;
  const key = clean.toUpperCase();
  if (!target.some((v) => v.toUpperCase() === key)) {
    target.push(clean);
  }
}

export function parsePublicSummaryDetails(
  item: Pick<
    PublicHandoverSummary,
    'generatedText' | 'whereStopped' | 'pendenciasProximoTurno'
  >
): ParsedPublicSummaryDetails {
  const sanitizedGeneratedText = sanitizePublicText(item.generatedText || '');
  const lines = sanitizedGeneratedText.split(/\r?\n/);

  let aircraftType = '';
  let route = '';
  let position = '';
  let checkType = '';
  let references = '';
  let additionalServices = '';
  const workOrders: ParsedWorkOrder[] = [];
  const completedTasks: string[] = [];
  const pendingTasks: string[] = [];
  const hilsOpen: string[] = [];
  const hilsClosed: string[] = [];
  const hilsOther: string[] = [];
  const observations: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^ACFT:/i.test(line)) {
      const typeMatch = line.match(/\(([^)]+)\)/);
      if (typeMatch?.[1] && typeMatch[1].trim() !== '-') {
        aircraftType = typeMatch[1].trim();
      }
      const routeMatch = line.match(/ROTA:\s*([A-Z0-9-]+)\s*->\s*([A-Z0-9-]+)/i);
      if (routeMatch && (routeMatch[1] !== '-' || routeMatch[2] !== '-')) {
        route = `${routeMatch[1]} → ${routeMatch[2]}`;
      }
      const posMatch = line.match(/POS:\s*([^|\n]+)/i);
      if (posMatch?.[1] && posMatch[1].trim() !== '-') {
        position = posMatch[1].trim();
      }
    } else if (/^CHECK:/i.test(line)) {
      const checkMatch = line.match(/CHECK:\s*([^|\n]+)/i);
      if (checkMatch?.[1] && checkMatch[1].trim() !== '-') {
        checkType = checkMatch[1].trim();
      }
    } else if (/^REFERÊNCIAS\s*\(/i.test(line)) {
      const val = line.replace(/^REFERÊNCIAS\s*\([^)]*\):\s*/i, '').trim();
      if (val) references = val;
    } else if (/^ITENS PENDENTES DO CHECK:/i.test(line)) {
      const val = line.replace(/^ITENS PENDENTES DO CHECK:\s*/i, '').trim();
      val
        .split(/,\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => pushUnique(pendingTasks, s));
    } else if (/^SERVIÇOS ADICIONAIS:/i.test(line)) {
      additionalServices = line.replace(/^SERVIÇOS ADICIONAIS:\s*/i, '').trim();
    } else if (/^MATERIAL EMBARCADO/i.test(line)) {
      const val = line.replace(/^MATERIAL EMBARCADO(?:\s*\([^)]*\))?:\s*/i, '').trim();
      if (val) pushUnique(observations, `Material/Ferramentas: ${val}`);
    } else if (/^OUTROS SERVIÇOS\s*\/\s*OBS:/i.test(line)) {
      const val = line.replace(/^OUTROS SERVIÇOS\s*\/\s*OBS:\s*/i, '').trim();
      for (const seg of val.split(/\s*\|\s*/)) {
        const s = seg.trim();
        if (!s) continue;
        if (/^HILs?\s+(?:em\s+)?abert[ao]s?:/i.test(s)) {
          pushUnique(hilsOpen, s.replace(/^HILs?\s+(?:em\s+)?abert[ao]s?:\s*/i, ''));
        } else if (/^HILs?\s+fechad[ao]s?:/i.test(s)) {
          pushUnique(hilsClosed, s.replace(/^HILs?\s+fechad[ao]s?:\s*/i, ''));
        } else if (/\bHIL\b/i.test(s)) {
          pushUnique(hilsOther, s);
        } else {
          pushUnique(observations, s);
        }
      }
    }
  }

  // Work Orders section
  const woLines = collectSectionLines(lines, /^ORDENS DE SERVIÇO/i);
  for (const l of woLines) {
    const m = l.match(/^-\s*WO\s*\d+:\s*([^—-]+?)(?:\s+[—–-]\s+(.+))?$/i);
    if (m) {
      const code = (m[1] || '').trim();
      const obs = (m[2] || '').trim();
      if (code && code !== '-') {
        workOrders.push({ code, obs });
      } else if (obs) {
        workOrders.push({ code: '-', obs });
      }
      if (obs && /\bHIL\b/i.test(obs)) {
        pushUnique(hilsOther, obs);
      }
    }
  }

  // Completed tasks section
  const taskLines = collectSectionLines(lines, /^SERVIÇOS EXECUTADOS:/i);
  for (const l of taskLines) {
    const cleaned = l.replace(/^[•\-*]\s*/, '').trim();
    if (cleaned) pushUnique(completedTasks, cleaned);
  }

  // Check pendenciasProximoTurno and whereStopped for HIL mentions
  const pendText = sanitizePublicText(item.pendenciasProximoTurno || '');
  for (const seg of pendText.split(/\s*\|\s*|\r?\n/)) {
    const s = seg.trim();
    if (!s) continue;
    if (/^HILs?\s+(?:em\s+)?abert[ao]s?:/i.test(s)) {
      pushUnique(hilsOpen, s.replace(/^HILs?\s+(?:em\s+)?abert[ao]s?:\s*/i, ''));
    } else if (/^HILs?\s+fechad[ao]s?:/i.test(s)) {
      pushUnique(hilsClosed, s.replace(/^HILs?\s+fechad[ao]s?:\s*/i, ''));
    } else if (/\bHIL\b/i.test(s)) {
      pushUnique(hilsOpen, s);
    }
  }

  const whereText = sanitizePublicText(item.whereStopped || '');
  if (whereText && /\bHIL\b/i.test(whereText)) {
    pushUnique(hilsOther, whereText);
  }

  return {
    aircraftType,
    route,
    position,
    checkType,
    workOrders,
    completedTasks,
    pendingTasks,
    additionalServices,
    hilsOpen,
    hilsClosed,
    hilsOther,
    observations,
    references,
    sanitizedGeneratedText,
  };
}
