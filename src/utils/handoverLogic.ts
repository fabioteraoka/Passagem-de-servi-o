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
  const parsed = parseHHMM(horaExtra.trim());
  return parsed ?? 0;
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
}

export function generateHandoverText(d: HandoverDraft): string {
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
    `ENTRADA: ${d.entradaReal || '--:--'} | SAÍDA: ${d.saidaReal || '--:--'} | H. EXTRA: ${d.horaExtra || '00:00'} | RELEASE: ${d.releaseNum || '-'}`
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
      lines.push(`- Técnico ${idx + 1}: ${name} (IMP ${code})`);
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

export function analyzeHandoverIssues(
  target: HandoverDraft & { id?: string },
  existingRecords: HandoverRecord[]
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const normMatricula = target.matricula.trim().toUpperCase();
  const normVoo = target.voo.trim().toUpperCase();
  const normRelease = target.releaseNum.trim().toUpperCase();
  const startMin = parseHHMM(target.entradaReal);
  const durMin = computeDurationMinutes(target.entradaReal, target.saidaReal);
  const otMin = parseOvertimeMinutes(target.horaExtra);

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

  if (otMin > durMin && durMin > 0) {
    issues.push({
      id: 'ot-gt-dur',
      severity: 'CRITICA',
      category: 'DIVERGENCIA',
      title: 'Hora extra maior que a duração do turno',
      description: `Hora extra (${target.horaExtra}) excede o tempo total trabalhado (${formatMinutesToHHMM(durMin)}).`,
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

  // 2. Cross-record checks (duplicity, schedule overlap, company divergence)
  for (const other of existingRecords) {
    if (target.id && other.id === target.id) continue;
    if (other.approvalStatus === 'REJEITADO') continue;

    const otherMat = other.matricula.trim().toUpperCase();
    const otherVoo = other.voo.trim().toUpperCase();
    const otherRelease = other.releaseNum.trim().toUpperCase();
    const otherStart = parseHHMM(other.entradaReal);
    const otherDur = other.durationMinutes;

    // Duplicate Release number
    if (normRelease && otherRelease && normRelease === otherRelease) {
      issues.push({
        id: `dup-release-${other.id}`,
        severity: 'CRITICA',
        category: 'DUPLICIDADE',
        title: `Release nº ${target.releaseNum} já lançado`,
        description: `Mesmo Release encontrado em ${other.matricula} (${other.data} · ${other.empresa}) por ${other.createdByName}.`,
        relatedHandoverId: other.id,
      });
    }

    // Same aircraft & same date checks
    if (other.data === target.data && normMatricula && otherMat === normMatricula) {
      const timeOverlap =
        startMin !== null &&
        otherStart !== null &&
        intervalsOverlap(startMin, durMin, otherStart, otherDur);

      if (normVoo && otherVoo && normVoo === otherVoo) {
        issues.push({
          id: `dup-flight-${other.id}`,
          severity: 'CRITICA',
          category: 'DUPLICIDADE',
          title: `Possível duplicidade: ${normMatricula} · Voo ${normVoo}`,
          description: `Já existe passagem em ${other.data} (${other.entradaReal}–${other.saidaReal}) lançada por ${other.createdByName}.`,
          relatedHandoverId: other.id,
        });
      } else if (timeOverlap) {
        issues.push({
          id: `dup-ac-overlap-${other.id}`,
          severity: 'CRITICA',
          category: 'DUPLICIDADE',
          title: `Sobreposição de horário na aeronave ${normMatricula}`,
          description: `Horário ${target.entradaReal}–${target.saidaReal} conflita com registro (${other.entradaReal}–${other.saidaReal}) de ${other.createdByName}.`,
          relatedHandoverId: other.id,
        });
      }

      if (other.empresa !== target.empresa) {
        issues.push({
          id: `div-empresa-${other.id}`,
          severity: 'ALERTA',
          category: 'DIVERGENCIA',
          title: `Divergência de empresa para ${normMatricula}`,
          description: `Na mesma data (${other.data}), ${normMatricula} foi lançada para "${other.empresa}" e agora para "${target.empresa}".`,
          relatedHandoverId: other.id,
        });
      }

      if (
        target.tipoAc.trim() &&
        other.tipoAc.trim() &&
        target.tipoAc.trim().toUpperCase() !== other.tipoAc.trim().toUpperCase()
      ) {
        issues.push({
          id: `div-ac-type-${other.id}`,
          severity: 'ALERTA',
          category: 'DIVERGENCIA',
          title: `Divergência de Tipo A/C para ${normMatricula}`,
          description: `Tipo A/C informado (${target.tipoAc}) difere do registro anterior (${other.tipoAc}).`,
          relatedHandoverId: other.id,
        });
      }
    }

    // Mechanic schedule overlap across records on same date
    if (
      other.data === target.data &&
      startMin !== null &&
      otherStart !== null &&
      intervalsOverlap(startMin, durMin, otherStart, otherDur)
    ) {
      const conflictingCodes = target.teamCodes.filter(
        (code) => code && other.teamCodes.includes(code)
      );
      if (conflictingCodes.length > 0 && otherMat !== normMatricula) {
        const names = conflictingCodes
          .map((code) => {
            const idx = target.teamCodes.indexOf(code);
            return `${target.teamNames[idx] || 'Mecânico'} (IMP ${code})`;
          })
          .join(', ');
        issues.push({
          id: `mec-overlap-${other.id}`,
          severity: 'CRITICA',
          category: 'CONFLITO_HORARIO',
          title: `Conflito de horário de mecânico`,
          description: `${names} já está alocado em ${other.matricula} (${other.entradaReal}–${other.saidaReal}) na data ${other.data}.`,
          relatedHandoverId: other.id,
        });
      }
    }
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

