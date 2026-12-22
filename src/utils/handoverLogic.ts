import { CHECK_TASKS, SERVICE_STAGE_LABELS } from '../data/catalogDefaults';
import { AuditIssue, FIELD_LIMITS, HandoverRecord, ServiceStage, TaskStatus } from '../types/handover';

export function parseHHMM(value: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function parseFlexibleDurationHHMM(value: string): number {
  const trimmed = (value || '').trim();
  if (!trimmed) return 0;
  const match = trimmed.match(/^(\d{1,3}):(\d{2})$/);
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || m < 0 || m > 59) return 0;
  return h * 60 + m;
}

export function computeDurationMinutes(entrada: string, saida: string): number {
  const start = parseHHMM(entrada);
  const end = parseHHMM(saida);
  if (start === null || end === null) return 0;
  if (end >= start) return end - start;
  // Overnight shift (e.g. 22:00 -> 04:30)
  return 24 * 60 - start + end;
}

export function parseOvertimeMinutes(horaExtra: string): number {
  if (!horaExtra || !horaExtra.trim()) return 0;
  const parsed = parseFlexibleDurationHHMM(horaExtra.trim());
  return parsed;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatMinutesToDecimalHours(totalMinutes: number): string {
  return (Math.max(0, totalMinutes) / 60).toFixed(2);
}

export function getTeamOvertimeArray(
  teamCount: number,
  teamOvertimeMinutes?: number[],
  fallbackTotalOvertimeMinutes = 0
): number[] {
  const len = Math.max(1, teamCount);
  if (teamOvertimeMinutes && teamOvertimeMinutes.length > 0) {
    return Array.from({ length: len }, (_, i) =>
      Math.max(0, Math.min(1440, Math.round(Number(teamOvertimeMinutes[i]) || 0)))
    );
  }
  return Array.from({ length: len }, (_, i) =>
    i === 0 ? Math.max(0, Math.min(1440, Math.round(fallbackTotalOvertimeMinutes))) : 0
  );
}

export function getTotalOvertimeMinutesFromRecord(r: {
  overtimeMinutes: number;
  teamOvertimeMinutes?: number[];
  overtimeScheduleMinutes?: number;
  overtimeMaintenanceMinutes?: number;
}): number {
  const perMechSum = (r.teamOvertimeMinutes || []).reduce(
    (acc, v) => acc + Math.max(0, Number(v) || 0),
    0
  );
  if (perMechSum > 0) return perMechSum;
  const splitSum =
    Math.max(0, Number(r.overtimeScheduleMinutes) || 0) +
    Math.max(0, Number(r.overtimeMaintenanceMinutes) || 0);
  if (splitSum > 0) return splitSum;
  return Math.max(0, Number(r.overtimeMinutes) || 0);
}

export function extractOsNumbersFromHandover(r: {
  wo1?: string;
  wo2?: string;
  wo3?: string;
  wo4?: string;
  referencias?: string;
  releaseNum?: string;
}): string {
  const wos = [r.wo1, r.wo2, r.wo3, r.wo4]
    .map((v) => (v || '').trim())
    .filter((v) => v.length > 0 && v.toUpperCase() !== 'ATENDIMENTO');
  if (wos.length > 0) {
    return wos.join(' / ');
  }
  const refMatch = (r.referencias || '').match(/\bOS[:\s-]*([A-Z0-9/-]{3,20})/i);
  if (refMatch?.[1]) return refMatch[1].trim();
  if (r.releaseNum && r.releaseNum.trim()) return r.releaseNum.trim();
  return '-';
}

export function buildUnifiedSummaryText(r: HandoverRecord): string {
  if (r.reportSummaryOverride && r.reportSummaryOverride.trim()) {
    return r.reportSummaryOverride.trim();
  }
  const parts: string[] = [];

  const woDetails = [
    { wo: r.wo1, obs: r.wo1Obs },
    { wo: r.wo2, obs: r.wo2Obs },
    { wo: r.wo3, obs: r.wo3Obs },
    { wo: r.wo4, obs: r.wo4Obs },
  ]
    .filter((item) => item.wo.trim() || item.obs.trim())
    .map((item) => {
      const code = item.wo.trim();
      const obs = item.obs.trim();
      if (code && obs) return `${code === 'ATENDIMENTO' ? '' : `WO ${code}: `}${obs}`;
      if (code && code !== 'ATENDIMENTO') return `WO ${code}`;
      return obs;
    })
    .filter(Boolean);

  if (woDetails.length > 0) {
    parts.push(woDetails.join(' | '));
  }

  const completedTasks = CHECK_TASKS.filter((t) => r[t.key] === 'OK').map((t) => t.label);
  const pendingTasks = CHECK_TASKS.filter((t) => r[t.key] === 'PEND').map((t) => t.label);
  if (completedTasks.length > 0) {
    parts.push(`Check OK: ${completedTasks.join(', ')}`);
  }
  if (pendingTasks.length > 0) {
    parts.push(`Check PEND: ${pendingTasks.join(', ')}`);
  }

  if (r.additionalServices && r.additionalServices.trim()) {
    parts.push(`Adicional: ${r.additionalServices.trim()}`);
  }
  if (r.materialEmbarcado && r.materialEmbarcado.trim()) {
    parts.push(`Material/Tools: ${r.materialEmbarcado.trim()}`);
  }
  if (r.outrosServicos && r.outrosServicos.trim()) {
    parts.push(r.outrosServicos.trim());
  }
  if (r.whereStopped && r.whereStopped.trim()) {
    parts.push(`Parou em: ${r.whereStopped.trim()}`);
  }
  if (r.pendenciasProximoTurno && r.pendenciasProximoTurno.trim()) {
    parts.push(`Pendências: ${r.pendenciasProximoTurno.trim()}`);
  }
  if (r.referencias && r.referencias.trim()) {
    parts.push(`Ref: ${r.referencias.trim()}`);
  }

  return parts.length > 0 ? parts.join(' | ').slice(0, FIELD_LIMITS.reportSummaryMax) : 'N/A';
}

export interface HandoverDraft {
  base: string;
  empresa: string;
  matricula: string;
  data: string;
  voo: string;
  tipoAc: string;
  origem: string;
  destino: string;
  posicao: string;
  combustivelKg: number;
  decolagem: string;
  tipoCheck: string;
  wo1: string;
  wo1Obs: string;
  wo2: string;
  wo2Obs: string;
  wo3: string;
  wo3Obs: string;
  wo4: string;
  wo4Obs: string;
  entradaReal: string;
  saidaReal: string;
  releaseNum: string;
  horaExtra: string;
  referencias: string;
  taskParabrisas: TaskStatus;
  taskCalibragemRodas: TaskStatus;
  taskOleoIdg: TaskStatus;
  taskOleoMotores: TaskStatus;
  taskOleoHidraulico: TaskStatus;
  taskOleoApu: TaskStatus;
  taskOxigenio: TaskStatus;
  taskDespreservacao: TaskStatus;
  materialEmbarcado: string;
  outrosServicos: string;
  pendenciasProximoTurno: string;
  serviceStage: ServiceStage;
  whereStopped: string;
  nextResponsibleName: string;
  nextResponsibleCodImp: string;
  teamNames: string[];
  teamCodes: string[];
  teamOvertimeMinutes?: number[];
  overtimeScheduleMinutes?: number;
  overtimeMaintenanceMinutes?: number;
  additionalServices?: string;
  arrInfo?: string;
  depInfo?: string;
  billable?: 'SIM' | 'NAO' | 'N/A';
  osReceived?: boolean;
  maskReceived?: boolean;
  pcpObs?: string;
  reportSummaryOverride?: string;
}

export function generateHandoverText(d: HandoverDraft): string {
  const teamOt = d.teamOvertimeMinutes || [];
  const perMechSum = teamOt.reduce((acc, m) => acc + Math.max(0, Number(m) || 0), 0);
  const splitSum =
    Math.max(0, Number(d.overtimeScheduleMinutes) || 0) +
    Math.max(0, Number(d.overtimeMaintenanceMinutes) || 0);
  const effectiveHe =
    perMechSum > 0
      ? formatMinutesToHHMM(perMechSum)
      : splitSum > 0
      ? formatMinutesToHHMM(splitSum)
      : d.horaExtra || '00:00';

  const lines: string[] = [];
  lines.push(`PASSAGEM DE SERVIÇO – IMPACTO MNT`);
  lines.push(
    `BASE: ${d.base || '-'} | EMPRESA: ${d.empresa || '-'} | DATA: ${d.data || '-'}`
  );
  lines.push(
    `ACFT: ${d.matricula || '-'} (${d.tipoAc || '-'}) | VOO: ${d.voo || '-'} | ROTA: ${d.origem || '-'} -> ${d.destino || '-'} | POS: ${d.posicao || '-'}`
  );
  lines.push(
    `CHECK: ${d.tipoCheck || '-'} | COMBUSTÍVEL: ${d.combustivelKg ? `${d.combustivelKg} kg` : '-'} | DECOLAGEM: ${d.decolagem || '-'}`
  );
  lines.push(
    `ENTRADA: ${d.entradaReal || '--:--'} | SAÍDA: ${d.saidaReal || '--:--'} | H. EXTRA GERAL: ${effectiveHe} | RELEASE: ${d.releaseNum || '-'}`
  );

  if (d.referencias.trim()) {
    lines.push(`REFERÊNCIAS (AMM/PMA/AD): ${d.referencias.trim()}`);
  }

  const wos = [
    { wo: d.wo1, obs: d.wo1Obs },
    { wo: d.wo2, obs: d.wo2Obs },
    { wo: d.wo3, obs: d.wo3Obs },
    { wo: d.wo4, obs: d.wo4Obs },
  ].filter((item) => item.wo.trim() || item.obs.trim());

  if (wos.length > 0) {
    lines.push('');
    lines.push('ORDENS DE SERVIÇO (WOs):');
    wos.forEach((item, idx) => {
      lines.push(`- WO ${idx + 1}: ${item.wo.trim() || '-'} ${item.obs.trim() ? `— ${item.obs.trim()}` : ''}`);
    });
  }

  const okPhrases: string[] = [];
  const pendTasks: string[] = [];
  CHECK_TASKS.forEach((task) => {
    const val = d[task.key];
    if (val === 'OK') okPhrases.push(`• ${task.okPhrase}`);
    if (val === 'PEND') pendTasks.push(task.label);
  });

  if (okPhrases.length > 0) {
    lines.push('');
    lines.push('SERVIÇOS EXECUTADOS:');
    lines.push(...okPhrases);
  }

  if (pendTasks.length > 0) {
    lines.push('');
    lines.push(`ITENS PENDENTES DO CHECK: ${pendTasks.join(', ')}`);
  }

  if (d.additionalServices && d.additionalServices.trim()) {
    lines.push(`SERVIÇOS ADICIONAIS: ${d.additionalServices.trim()}`);
  }

  if (d.materialEmbarcado.trim()) {
    lines.push(`MATERIAL EMBARCADO (AKE): ${d.materialEmbarcado.trim()}`);
  }

  if (d.outrosServicos.trim()) {
    lines.push('');
    lines.push(`OUTROS SERVIÇOS / OBS: ${d.outrosServicos.trim()}`);
  }

  lines.push('');
  lines.push(`SITUAÇÃO DO SERVIÇO: ${SERVICE_STAGE_LABELS[d.serviceStage]}`);
  if (d.whereStopped.trim()) {
    lines.push(`ONDE PAROU: ${d.whereStopped.trim()}`);
  }
  if (d.pendenciasProximoTurno.trim()) {
    lines.push(`PENDÊNCIAS P/ PRÓXIMO TURNO: ${d.pendenciasProximoTurno.trim()}`);
  }
  if (d.nextResponsibleName.trim()) {
    lines.push(
      `RESPONSÁVEL PELA CONTINUAÇÃO: ${d.nextResponsibleName.trim()}${
        d.nextResponsibleCodImp ? ` (Cód. IMP ${d.nextResponsibleCodImp})` : ''
      }`
    );
  }

  if (d.teamNames.length > 0) {
    lines.push('');
    lines.push('EQUIPE:');
    d.teamNames.forEach((name, idx) => {
      const code = d.teamCodes[idx] || '-';
      const mechHe = teamOt[idx] ? ` · HE ${formatMinutesToHHMM(teamOt[idx])}` : '';
      lines.push(`- Técnico ${idx + 1}: ${name} (IMP ${code})${mechHe}`);
    });
  }

  return lines.join('\n').slice(0, FIELD_LIMITS.generatedTextMax);
}

function intervalsOverlap(
  startA: number,
  durA: number,
  startB: number,
  durB: number
): boolean {
  if (durA <= 0 || durB <= 0) return false;
  const endA = startA + durA;
  const endB = startB + durB;
  // Compare within a 48h timeline to handle midnight wrap cleanly
  const check = (a1: number, a2: number, b1: number, b2: number) =>
    Math.max(a1, b1) < Math.min(a2, b2);
  return (
    check(startA, endA, startB, endB) ||
    check(startA + 1440, endA + 1440, startB, endB) ||
    check(startA, endA, startB + 1440, endB + 1440)
  );
}

function normalizeAuditText(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function isPlaceholderToken(value: string): boolean {
  return (
    !value ||
    value === '-' ||
    value === '--' ||
    value === 'N/A' ||
    value === 'NA' ||
    value === 'S/N' ||
    value === 'SEM' ||
    value === 'NONE'
  );
}

function normalizeOsToken(value?: string): string {
  const norm = normalizeAuditText(value).replace(/\s+/g, '');
  if (isPlaceholderToken(norm) || norm === 'ATENDIMENTO') return '';
  return norm;
}

function extractNormalizedOsList(r: {
  wo1?: string;
  wo2?: string;
  wo3?: string;
  wo4?: string;
}): string[] {
  const set = new Set<string>();
  for (const raw of [r.wo1, r.wo2, r.wo3, r.wo4]) {
    const token = normalizeOsToken(raw);
    if (token) set.add(token);
  }
  return Array.from(set).sort();
}

interface NormalizedTech {
  code: string;
  name: string;
  display: string;
}

function extractNormalizedTechnicians(
  names: string[] = [],
  codes: string[] = []
): NormalizedTech[] {
  const len = Math.max(names.length, codes.length);
  const result: NormalizedTech[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < len; i++) {
    const rawCode = normalizeAuditText(codes[i]).replace(/\s+/g, '');
    const code =
      isPlaceholderToken(rawCode) || rawCode === '0' || rawCode === '00'
        ? ''
        : rawCode;
    const rawName = normalizeAuditText(names[i]);
    const name = isPlaceholderToken(rawName) ? '' : rawName;
    if (!code && !name) continue;

    const dedupeKey = code ? `C:${code}` : `N:${name}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const displayName = (names[i] || '').trim();
    const display =
      displayName && code
        ? `${displayName} (IMP ${codes[i]?.trim()})`
        : displayName || `IMP ${codes[i]?.trim()}`;

    result.push({ code, name, display });
  }

  return result;
}

function techsMatch(a: NormalizedTech, b: NormalizedTech): boolean {
  if (a.code && b.code) return a.code === b.code;
  return Boolean(a.name && b.name && a.name === b.name);
}

function findSharedTechnicians(
  targetTechs: NormalizedTech[],
  otherTechs: NormalizedTech[]
): string[] {
  const matched: string[] = [];
  const seen = new Set<string>();

  for (const tA of targetTechs) {
    if (otherTechs.some((tB) => techsMatch(tA, tB))) {
      const key = tA.code ? `C:${tA.code}` : `N:${tA.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        matched.push(tA.display);
      }
    }
  }

  return matched;
}

function areTechnicianSetsEqual(
  a: NormalizedTech[],
  b: NormalizedTech[]
): boolean {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  const used = new Set<number>();
  for (const techA of a) {
    const idx = b.findIndex((techB, j) => !used.has(j) && techsMatch(techA, techB));
    if (idx === -1) return false;
    used.add(idx);
  }
  return true;
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function analyzeHandoverIssues(
  target: HandoverDraft & {
    id?: string;
    idempotencyKey?: string;
    originalText?: string;
  },
  existingRecords: HandoverRecord[]
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const normMatricula = normalizeAuditText(target.matricula);
  const normVoo = normalizeAuditText(target.voo);
  const normRelease = normalizeAuditText(target.releaseNum);
  const normTargetIdemp = (target.idempotencyKey || '').trim();
  const normTargetOrig = normalizeAuditText(target.originalText);
  const targetOsList = extractNormalizedOsList(target);
  const targetTechs = extractNormalizedTechnicians(target.teamNames, target.teamCodes);
  const targetContentSig = [
    target.wo1Obs,
    target.wo2Obs,
    target.wo3Obs,
    target.wo4Obs,
    target.outrosServicos,
  ]
    .map((v) => normalizeAuditText(v))
    .join('|');
  const startMin = parseHHMM(target.entradaReal);
  const durMin = computeDurationMinutes(target.entradaReal, target.saidaReal);
  const otMin = getTotalOvertimeMinutesFromRecord({
    overtimeMinutes: parseOvertimeMinutes(target.horaExtra),
    teamOvertimeMinutes: target.teamOvertimeMinutes,
    overtimeScheduleMinutes: target.overtimeScheduleMinutes,
    overtimeMaintenanceMinutes: target.overtimeMaintenanceMinutes,
  });
  const teamCount = Math.max(1, target.teamNames.filter((n) => n.trim().length > 0).length);

  // 1. Internal consistency checks
  if (startMin !== null && durMin === 0) {
    issues.push({
      id: 'dur-zero',
      severity: 'CRITICA',
      category: 'DIVERGENCIA',
      title: 'Horário de entrada e saída idênticos',
      description: 'A duração calculada está zerada (00:00). Verifique Entrada Real e Saída Real.',
    });
  } else if (durMin > 14 * 60) {
    issues.push({
      id: 'dur-excessive',
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: `Duração muito longa (${formatMinutesToHHMM(durMin)})`,
      description: 'Turno superior a 14 horas. Confirme se não houve inversão entre Entrada e Saída.',
    });
  }

  if (otMin > durMin * teamCount && durMin > 0) {
    issues.push({
      id: 'ot-gt-dur',
      severity: 'CRITICA',
      category: 'DIVERGENCIA',
      title: 'Hora extra maior que a duração total da equipe',
      description: `Hora extra geral (${formatMinutesToHHMM(otMin)}) excede o limite de Homem-Hora do turno (${formatMinutesToHHMM(durMin * teamCount)}).`,
    });
  }

  const hasPendingTask = CHECK_TASKS.some((t) => target[t.key] === 'PEND');
  if (
    (hasPendingTask || target.serviceStage !== 'CONCLUIDO') &&
    !target.pendenciasProximoTurno.trim() &&
    !target.whereStopped.trim()
  ) {
    issues.push({
      id: 'missing-pending-detail',
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: 'Serviço em aberto sem descrição de parada',
      description:
        'Há tarefa PEND ou o status não está concluído, mas os campos "Onde parou" e "Pendências" estão vazios.',
    });
  }

  if (target.serviceStage !== 'CONCLUIDO' && !target.nextResponsibleName.trim()) {
    issues.push({
      id: 'missing-next-resp',
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: 'Sem responsável pela continuação',
      description: 'Serviço não concluído precisa indicar o responsável pelo próximo turno.',
    });
  }

  const woPairs = [
    { label: 'WO 1', wo: target.wo1, obs: target.wo1Obs },
    { label: 'WO 2', wo: target.wo2, obs: target.wo2Obs },
    { label: 'WO 3', wo: target.wo3, obs: target.wo3Obs },
    { label: 'WO 4', wo: target.wo4, obs: target.wo4Obs },
  ];
  for (const item of woPairs) {
    if (item.wo.trim() && !item.obs.trim()) {
      issues.push({
        id: `wo-no-obs-${item.label}`,
        severity: 'ALERTA',
        category: 'DIVERGENCIA',
        title: `${item.label} sem observação`,
        description: `A ordem ${item.wo} foi informada sem descrição na observação.`,
      });
    }
  }

  // 2. Cross-record checks (grouped: max 1 issue per real conflict)
  interface CriticalConflictGroup {
    key: string;
    isIdentical: boolean;
    matricula: string;
    data: string;
    osLabel: string;
    relatedIds: string[];
    relatedLabels: Set<string>;
    sharedTechs: Set<string>;
    timeRanges: Set<string>;
  }

  const criticalGroups = new Map<string, CriticalConflictGroup>();
  const techOverlapAlerts = new Map<
    string,
    {
      relatedIds: string[];
      sharedTechs: Set<string>;
      locations: Set<string>;
    }
  >();
  let releaseAlert: { relatedIds: string[]; refs: Set<string> } | null = null;
  let companyDivergence: { relatedIds: string[]; empresas: Set<string> } | null = null;
  let acTypeDivergence: { relatedIds: string[]; tipos: Set<string> } | null = null;

  const ensureCriticalGroup = (
    key: string,
    meta: { matricula: string; data: string; osLabel: string }
  ): CriticalConflictGroup => {
    let group = criticalGroups.get(key);
    if (!group) {
      group = {
        key,
        isIdentical: false,
        matricula: meta.matricula,
        data: meta.data,
        osLabel: meta.osLabel,
        relatedIds: [],
        relatedLabels: new Set<string>(),
        sharedTechs: new Set<string>(),
        timeRanges: new Set<string>(),
      };
      criticalGroups.set(key, group);
    }
    return group;
  };

  for (const other of existingRecords) {
    if (target.id && other.id === target.id) continue;
    if (other.approvalStatus === 'REJEITADO') continue;

    const otherMat = normalizeAuditText(other.matricula);
    const otherVoo = normalizeAuditText(other.voo);
    const otherRelease = normalizeAuditText(other.releaseNum);
    const otherIdemp = (other.idempotencyKey || '').trim();
    const otherOrig = normalizeAuditText(other.originalText);
    const otherOsList = extractNormalizedOsList(other);
    const otherTechs = extractNormalizedTechnicians(other.teamNames, other.teamCodes);
    const otherContentSig = [
      other.wo1Obs,
      other.wo2Obs,
      other.wo3Obs,
      other.wo4Obs,
      other.outrosServicos,
    ]
      .map((v) => normalizeAuditText(v))
      .join('|');
    const otherStart = parseHHMM(other.entradaReal);
    const otherDur =
      other.durationMinutes > 0
        ? other.durationMinutes
        : computeDurationMinutes(other.entradaReal, other.saidaReal);

    const sameDate = Boolean(target.data && other.data === target.data);
    const sameMatricula = Boolean(normMatricula && otherMat && otherMat === normMatricula);
    const sharedOs = targetOsList.filter((os) => otherOsList.includes(os));
    const sharedTechs = findSharedTechnicians(targetTechs, otherTechs);
    const timeOverlap =
      startMin !== null &&
      otherStart !== null &&
      intervalsOverlap(startMin, durMin, otherStart, otherDur);

    const sameIdempotency = Boolean(normTargetIdemp && otherIdemp && normTargetIdemp === otherIdemp);
    const sameExactTime =
      Boolean(target.entradaReal && target.saidaReal) &&
      target.entradaReal === other.entradaReal &&
      target.saidaReal === other.saidaReal;
    const sameTeam = areTechnicianSetsEqual(targetTechs, otherTechs);
    const eitherHasTeam = targetTechs.length > 0 || otherTechs.length > 0;
    const sameOrigOrContent =
      normTargetOrig || otherOrig
        ? normTargetOrig === otherOrig
        : targetContentSig === otherContentSig &&
          (targetContentSig.replace(/\|/g, '').length > 0 || targetOsList.length > 0);
    const isIdentical =
      sameIdempotency ||
      (sameDate &&
        sameMatricula &&
        sameExactTime &&
        normVoo === otherVoo &&
        areStringArraysEqual(targetOsList, otherOsList) &&
        (eitherHasTeam ? sameTeam : sameOrigOrContent));

    const sameOsContext =
      sharedOs.length > 0 || (targetOsList.length === 0 && otherOsList.length === 0);
    const isSameTechRealConflict =
      sameDate && sameMatricula && timeOverlap && sharedTechs.length > 0 && sameOsContext;

    if (isIdentical || isSameTechRealConflict) {
      const osLabel =
        sharedOs.length > 0
          ? sharedOs.join('/')
          : targetOsList.length > 0
          ? targetOsList.join('/')
          : 'SEM OS';
      const conflictKey = sameIdempotency
        ? `IDEMP|${normTargetIdemp}`
        : `${normMatricula || 'SEM-MAT'}|${target.data || 'SEM-DATA'}|${osLabel}`;
      const group = ensureCriticalGroup(conflictKey, {
        matricula: normMatricula || otherMat || '-',
        data: target.data || other.data || '-',
        osLabel,
      });
      if (isIdentical) group.isIdentical = true;
      group.relatedIds.push(other.id);
      if (other.entradaReal || other.saidaReal) {
        group.timeRanges.add(`${other.entradaReal || '--:--'}–${other.saidaReal || '--:--'}`);
      }
      if (other.createdByName) group.relatedLabels.add(other.createdByName);
      sharedTechs.forEach((t) => group.sharedTechs.add(t));
      continue;
    }

    // Same technician overlapping at same date on different aircraft OR strictly different OS -> ALERTA (not CRITICA)
    if (sameDate && timeOverlap && sharedTechs.length > 0) {
      const alertKey = target.data;
      let bucket = techOverlapAlerts.get(alertKey);
      if (!bucket) {
        bucket = {
          relatedIds: [],
          sharedTechs: new Set<string>(),
          locations: new Set<string>(),
        };
        techOverlapAlerts.set(alertKey, bucket);
      }
      bucket.relatedIds.push(other.id);
      sharedTechs.forEach((t) => bucket.sharedTechs.add(t));
      const osTag = otherOsList.length > 0 ? ` OS ${otherOsList.join('/')}` : '';
      bucket.locations.add(
        `${other.matricula || '-'}${osTag} (${other.entradaReal || '--:--'}–${other.saidaReal || '--:--'})`
      );
    }

    // Duplicate Release number across DIFFERENT aircraft or DIFFERENT date -> grouped ALERTA
    if (
      normRelease &&
      otherRelease &&
      normRelease === otherRelease &&
      !(sameDate && sameMatricula)
    ) {
      if (!releaseAlert) {
        releaseAlert = { relatedIds: [], refs: new Set<string>() };
      }
      releaseAlert.relatedIds.push(other.id);
      releaseAlert.refs.add(`${other.matricula || '-'} (${other.data || '-'})`);
    }

    // Same aircraft & same date metadata divergences (ALERTA only, grouped)
    if (sameDate && sameMatricula) {
      if (
        other.empresa &&
        target.empresa &&
        normalizeAuditText(other.empresa) !== normalizeAuditText(target.empresa)
      ) {
        if (!companyDivergence) {
          companyDivergence = { relatedIds: [], empresas: new Set<string>() };
        }
        companyDivergence.relatedIds.push(other.id);
        companyDivergence.empresas.add(other.empresa);
      }

      if (
        target.tipoAc.trim() &&
        other.tipoAc.trim() &&
        normalizeAuditText(target.tipoAc) !== normalizeAuditText(other.tipoAc)
      ) {
        if (!acTypeDivergence) {
          acTypeDivergence = { relatedIds: [], tipos: new Set<string>() };
        }
        acTypeDivergence.relatedIds.push(other.id);
        acTypeDivergence.tipos.add(other.tipoAc);
      }
    }
  }

  for (const group of criticalGroups.values()) {
    const count = group.relatedIds.length;
    const suffix = count > 1 ? ` (${count} registros conflitantes)` : '';
    const techText =
      group.sharedTechs.size > 0
        ? `Técnico(s): ${Array.from(group.sharedTechs).join(', ')}. `
        : '';
    const timeText =
      group.timeRanges.size > 0
        ? `Horário(s): ${Array.from(group.timeRanges).join(', ')}. `
        : '';
    const authorText =
      group.relatedLabels.size > 0
        ? `Lançado por: ${Array.from(group.relatedLabels).slice(0, 3).join(', ')}.`
        : '';

    const title = group.isIdentical
      ? `Registro duplicado: ${group.matricula} · ${group.osLabel}${suffix}`
      : `Conflito de duplicidade (mesmo técnico): ${group.matricula} · ${group.osLabel}${suffix}`;

    issues.push({
      id: `dup-conflict-${group.key}`,
      severity: 'CRITICA',
      category: 'DUPLICIDADE',
      title,
      description: `${group.data} · ${techText}${timeText}${authorText}`.trim(),
      relatedHandoverId: group.relatedIds[0],
    });
  }

  for (const [dateKey, bucket] of techOverlapAlerts.entries()) {
    const count = bucket.relatedIds.length;
    issues.push({
      id: `mec-overlap-${dateKey}`,
      severity: 'ALERTA',
      category: 'CONFLITO_HORARIO',
      title: `Sobreposição de horário de técnico (${dateKey})${count > 1 ? ` · ${count} registros` : ''}`,
      description: `${Array.from(bucket.sharedTechs).join(', ')} também alocado em: ${Array.from(
        bucket.locations
      )
        .slice(0, 3)
        .join('; ')}.`,
      relatedHandoverId: bucket.relatedIds[0],
    });
  }

  if (releaseAlert) {
    const count = releaseAlert.relatedIds.length;
    issues.push({
      id: `dup-release-${normRelease}`,
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: `Release nº ${target.releaseNum} repetido em outra OS/data${count > 1 ? ` (${count})` : ''}`,
      description: `Encontrado também em: ${Array.from(releaseAlert.refs).slice(0, 3).join('; ')}.`,
      relatedHandoverId: releaseAlert.relatedIds[0],
    });
  }

  if (companyDivergence) {
    issues.push({
      id: `div-empresa-${normMatricula}-${target.data}`,
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: `Divergência de empresa para ${normMatricula}`,
      description: `Na data ${target.data}, ${normMatricula} aparece como "${Array.from(
        companyDivergence.empresas
      ).join('", "')}" e agora como "${target.empresa}".`,
      relatedHandoverId: companyDivergence.relatedIds[0],
    });
  }

  if (acTypeDivergence) {
    issues.push({
      id: `div-ac-type-${normMatricula}-${target.data}`,
      severity: 'ALERTA',
      category: 'DIVERGENCIA',
      title: `Divergência de Tipo A/C para ${normMatricula}`,
      description: `Tipo A/C informado (${target.tipoAc}) difere de: ${Array.from(
        acTypeDivergence.tipos
      ).join(', ')}.`,
      relatedHandoverId: acTypeDivergence.relatedIds[0],
    });
  }

  return issues;
}

export function summarizeAuditIssues(issues: AuditIssue[]): string {
  if (issues.length === 0) return 'Sem duplicidades ou divergências detectadas.';
  return issues
    .slice(0, 4)
    .map((i) => `[${i.severity}] ${i.title}`)
    .join(' | ')
    .slice(0, FIELD_LIMITS.auditSummaryMax);
}

export function sanitizeString(val: string, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

export interface ContinuityRecordLike {
  id: string;
  base: string;
  empresa: string;
  matricula: string;
  voo: string;
  data: string;
  entradaReal: string;
  saidaReal: string;
  serviceStage: ServiceStage;
  whereStopped: string;
  pendenciasProximoTurno: string;
  nextResponsibleName: string;
  nextResponsibleCodImp: string;
  approvalStatus: string;
  generatedText?: string;
  createdAt?: unknown;
}

function getCreatedAtMillis(createdAt: unknown): number {
  if (!createdAt || typeof createdAt !== 'object') return 0;
  const maybe = createdAt as { toMillis?: () => number; seconds?: number };
  if (typeof maybe.toMillis === 'function') {
    return maybe.toMillis();
  }
  if (typeof maybe.seconds === 'number') {
    return maybe.seconds * 1000;
  }
  return 0;
}

function compareRecordsChronologicallyDesc(
  a: ContinuityRecordLike,
  b: ContinuityRecordLike
): number {
  const byDate = (b.data || '').localeCompare(a.data || '');
  if (byDate !== 0) return byDate;
  const msA = getCreatedAtMillis(a.createdAt);
  const msB = getCreatedAtMillis(b.createdAt);
  if (msA !== msB) return msB - msA;
  const byStart = (b.entradaReal || '').localeCompare(a.entradaReal || '');
  if (byStart !== 0) return byStart;
  return (b.saidaReal || '').localeCompare(a.saidaReal || '');
}

/**
 * Groups handovers by Base + Empresa + Matrícula and inspects ONLY the latest
 * non-rejected record for each aircraft. If the next shift recorded a newer
 * handover marked as CONCLUIDO, the previous PAUSADO/EM_ANDAMENTO alert clears automatically.
 */
export function findOpenAircraftServices<T extends ContinuityRecordLike>(records: T[]): T[] {
  const latestByAircraft = new Map<string, T>();
  const ordered = [...records]
    .filter((r) => r.approvalStatus !== 'REJEITADO' && r.matricula.trim().length > 0)
    .sort(compareRecordsChronologicallyDesc);

  for (const rec of ordered) {
    const key = [
      rec.base.trim().toUpperCase(),
      rec.empresa.trim().toUpperCase(),
      rec.matricula.trim().toUpperCase(),
    ].join('::');
    if (!latestByAircraft.has(key)) {
      latestByAircraft.set(key, rec);
    }
  }

  return Array.from(latestByAircraft.values())
    .filter((r) => r.serviceStage !== 'CONCLUIDO')
    .sort(compareRecordsChronologicallyDesc);
}

export function extractContinuationHintsFromText(generatedText?: string): Partial<HandoverDraft> {
  if (!generatedText) return {};
  const patch: Partial<HandoverDraft> = {};

  const acftLine = generatedText.match(/ACFT:\s*([^\n]+)/i)?.[1] || '';
  const tipoAcMatch = acftLine.match(/\(([^)]+)\)/)?.[1]?.trim();
  if (tipoAcMatch && tipoAcMatch !== '-') {
    patch.tipoAc = tipoAcMatch;
  }
  const rotaMatch = acftLine.match(/ROTA:\s*([A-Z0-9-]+)\s*->\s*([A-Z0-9-]+)/i);
  if (rotaMatch) {
    if (rotaMatch[1] && rotaMatch[1] !== '-') patch.origem = rotaMatch[1].toUpperCase();
    if (rotaMatch[2] && rotaMatch[2] !== '-') patch.destino = rotaMatch[2].toUpperCase();
  }
  const posMatch = acftLine.match(/POS:\s*([^\n|]+)/i)?.[1]?.trim();
  if (posMatch && posMatch !== '-') {
    patch.posicao = posMatch;
  }

  const checkMatch = generatedText.match(/CHECK:\s*([^\n|]+)/i)?.[1]?.trim();
  if (checkMatch && checkMatch !== '-') {
    patch.tipoCheck = checkMatch;
  }

  const refMatch = generatedText.match(/REFERÊNCIAS\s*\(AMM\/PMA\/AD\):\s*([^\n]+)/i)?.[1]?.trim();
  if (refMatch) {
    patch.referencias = refMatch;
  }

  const wo1Match = generatedText.match(/-\s*WO\s*1:\s*([^\n—]+?)(?:\s+—\s+([^\n]+))?$/im);
  if (wo1Match) {
    const woCode = wo1Match[1]?.trim();
    const woObs = wo1Match[2]?.trim();
    if (woCode && woCode !== '-') patch.wo1 = woCode;
    if (woObs) patch.wo1Obs = woObs;
  }

  return patch;
}

export function formatElapsedSinceHandover(data: string, entradaReal: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return '';
  const [y, m, d] = data.split('-').map(Number);
  const [hh, mm] = /^\d{2}:\d{2}$/.test(entradaReal)
    ? entradaReal.split(':').map(Number)
    : [0, 0];
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  const diffMs = Date.now() - dt.getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Recente';
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffHours < 1) return 'Há menos de 1h';
  if (diffHours < 24) return `Há ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  const remHours = diffHours % 24;
  return remHours > 0 ? `Há ${diffDays}d ${remHours}h` : `Há ${diffDays}d`;
}

